"""Prueba HTTP del flujo completo usando exclusivamente cuentas y un PDF sintéticos.

Requiere httpx (incluido en la imagen de inferencia). No imprime contraseñas ni tokens.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import secrets
import time
import uuid

import httpx


class SmokeFailure(Exception):
    pass


CONTEXTS = {
    "profesional": ("Java", "Tengo tres años de experiencia desarrollando aplicaciones Java.", None, "MET"),
    "aprendizaje": ("Java", "Estoy aprendiendo Java.", None, "PARTIAL"),
    "negacion": ("Java", "No tengo experiencia profesional con Java.", None, "NOT_MET"),
    "academico": ("Java", "Utilicé Java durante un proyecto universitario.", None, "PARTIAL"),
    "duracion": ("Spring Boot", "Tengo cinco años de experiencia laboral, pero solo tres meses con Spring Boot.", 12, "PARTIAL"),
    "contradiccion": ("Java", "No tengo experiencia con Java. Desarrollé aplicaciones con Java.", None, "UNKNOWN"),
    "incompleto": ("Java", "Perfil de desarrollo de aplicaciones.", None, "UNKNOWN"),
}


def synthetic_pdf(lines: list[str]) -> bytes:
    content = "BT /F1 11 Tf 40 760 Td " + " 0 -18 Td ".join(f"({line}) Tj" for line in lines) + " ET"
    stream = content.encode("cp1252")
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>",
               b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
               b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(pdf)


def run(api_url: str, provider: str, timeout: float, structured: bool = False, case: str = "profesional") -> dict:
    started = time.monotonic()
    skill, statement, minimum, expected_assessment = CONTEXTS[case]
    lines = ["CV SINTETICO - prueba de integracion, no representa a una persona real.", statement]
    with httpx.Client(base_url=api_url.rstrip("/") + "/api/v1/", timeout=15, trust_env=False) as client:
        def call(method, path, token=None, expected=200, **kwargs):
            headers = kwargs.pop("headers", {})
            if token:
                headers["Authorization"] = f"Bearer {token}"
            res = client.request(method, path, headers=headers, **kwargs)
            if res.status_code != expected:
                try:
                    code = res.json().get("code", f"http.{res.status_code}")
                except (ValueError, AttributeError):
                    code = f"http.{res.status_code}"
                raise SmokeFailure(f"{method} {path}: esperaba {expected}, recibió {res.status_code} ({code})")
            return res.json() if res.content else None

        def login(email, password):
            return call("POST", "auth/login", json={"email": email, "password": password})["accessToken"]

        deadline = time.monotonic() + timeout
        while True:
            try:
                health = client.get(api_url.rstrip("/") + "/actuator/health")
                if health.status_code == 200:
                    break
            except httpx.RequestError:
                pass
            if time.monotonic() >= deadline:
                raise SmokeFailure("La API no estuvo lista dentro del tiempo de espera")
            time.sleep(1)

        run_id = uuid.uuid4().hex
        password = "Sintetico-" + secrets.token_urlsafe(18)
        admin_email = f"empresa-{run_id}@ejemplo.test"
        candidate_email = f"candidato-{run_id}@ejemplo.test"
        call("POST", "companies", expected=201,
             json={"companyName": f"Empresa sintetica {run_id[:8]}", "email": admin_email, "password": password})
        admin = login(admin_email, password)
        call("POST", "auth/register", expected=201, json={"email": candidate_email, "password": password})
        candidate = login(candidate_email, password)
        criteria = [{"label": "Java", "question": "¿Tiene experiencia profesional con Java?", "kind": "YES_NO"}]
        if structured:
            criteria = [
                {"label": label, "question": f"¿Hay experiencia profesional documentada con {label}?",
                 "kind": "REQUIREMENT", "requirement": {"description": f"Desarrollar aplicaciones con {label}",
                 "competencyType": "EXPERIENCE", "required": required, "weight": weight,
                 "evidenceRequired": "Una tarea profesional explícita con la tecnología", "minimumMonths": minimum if required else None}}
                for label, required, weight in [(skill, True, 3), ("Kubernetes", False, 1)]]
        vacancy = call("POST", "companies/me/vacancies", admin, expected=201, json={
            "title": "Backend Java - prueba sintetica", "description": "Desarrollo backend con Java y Spring Boot.",
            "location": "Remoto", "modality": "REMOTO", "criteria": criteria,
            "offer": {"contractType": "INDEFINITE", "workSchedule": "FULL_TIME",
                      "responsibilities": "Desarrollo de aplicaciones internas", "requirements": "Experiencia con Java"}})
        vacancy_id = vacancy["id"]
        base = f"companies/me/vacancies/{vacancy_id}"
        call("POST", base + "/publish", admin)
        pdf = synthetic_pdf(lines)
        cv = call("POST", "candidates/me/cv", candidate, expected=201,
                  files={"file": ("cv-sintetico.pdf", pdf, "application/pdf")})
        call("PUT", "candidates/me/consents", candidate, json={"shareWithRecruiters": True, "githubLink": False})
        application = call("POST", f"vacancies/{vacancy_id}/applications", candidate, expected=201, json={"cvId": cv["id"]})
        application_id = application["id"]
        call("POST", f"vacancies/{vacancy_id}/applications", candidate, expected=409, json={"cvId": cv["id"]})
        cv_link = call("GET", base + f"/applications/{application_id}/cv", admin)
        # El enlace presignado se usa sin el token del reclutador y no se imprime.
        downloaded = client.get(cv_link["url"])
        if downloaded.status_code != 200 or hashlib.sha256(downloaded.content).digest() != hashlib.sha256(pdf).digest():
            raise SmokeFailure("El enlace temporal no devolvió el PDF original")

        key = str(uuid.uuid4())
        batch = call("POST", base + "/screenings", admin, expected=202, json={}, headers={"Idempotency-Key": key})
        if len(batch["requests"]) != 1 or batch["requests"][0]["provider"] != provider:
            raise SmokeFailure("La solicitud no utilizó el proveedor esperado")
        replay = call("POST", base + "/screenings", admin, expected=202, json={}, headers={"Idempotency-Key": key})
        if not replay["replayed"] or replay["requests"][0]["id"] != batch["requests"][0]["id"]:
            raise SmokeFailure("El reintento idempotente no conservó la solicitud original")
        analysis_started = time.monotonic()
        deadline = analysis_started + timeout
        while True:
            ranking = call("GET", base + "/ranking", admin)
            if ranking["failed"]:
                raise SmokeFailure("El worker marcó el análisis FAILED; revisa sus registros y los de inferencia")
            if ranking["candidates"]:
                result = ranking["candidates"][0]
                break
            if time.monotonic() >= deadline:
                raise SmokeFailure("El análisis no terminó dentro del tiempo de espera")
            time.sleep(1)
        analysis_seconds = round(time.monotonic() - analysis_started, 3)
        if result["applicationId"] != application_id or not result["answers"] or not result["modelVersion"]:
            raise SmokeFailure("El ranking no contiene el análisis completo de la postulación")
        if (result["overallScore"] is not None and not 0 <= result["overallScore"] <= 1) or not 0 <= result["confidence"] <= 1:
            raise SmokeFailure("El resultado contiene puntuaciones fuera de rango")
        review_base = base + f"/ranking/{application_id}"
        if result["decision"] is not None:
            raise SmokeFailure("Hay una decisión humana antes de la revisión")
        if structured:
            principal, missing = result["answers"]
            evidence = principal["evidence"]
            source = "\n".join(lines)
            if (result["formulaVersion"] != "requirements-v2" or result["provider"] != provider or not result["evaluatedAt"]
                    or missing["assessment"] != "UNKNOWN" or missing["score"] is not None or missing["evidence"]["snippets"]
                    or bool(evidence["snippets"]) != (case != "incompleto")
                    or evidence["sourceTextSha256"] != hashlib.sha256(source.encode()).hexdigest()
                    or any(s["text"] != source[s["startOffset"]:s["endOffset"]] for s in evidence["snippets"])):
                raise SmokeFailure("Los estados, la huella o las posiciones no corresponden al texto sintético")
            evaluated = principal["assessment"] != "UNKNOWN"
            if (result["overallScore"] != principal["score"] or result["evidenceCoverage"] != (0.75 if evaluated else 0)
                    or result["requiredPending"] != int(principal["assessment"] != "MET")):
                raise SmokeFailure("La puntuación o la cobertura ponderada no son reproducibles")
            call("POST", review_base + "/criteria/q1/reviews", admin, expected=204,
                 json={"assessment": "MET", "note": "Verifiqué la tarea profesional en el CV sintético."})
        call("GET", review_base + "/reviews", candidate, expected=403)
        call("PATCH", base + f"/applications/{application_id}/progress", admin, expected=400,
             json={"expectedStage": "RECEIVED", "stage": "HIRED", "message": "Salto de etapa sintético"})
        decision_path = base + f"/ranking/{application_id}/decision"
        call("PUT", decision_path, admin, expected=204, json={"decision": "preseleccionado"})
        persisted = call("GET", base + "/ranking", admin)["candidates"][0]
        if persisted["decision"] != "preseleccionado":
            raise SmokeFailure("La decisión humana no se recuperó desde la API")
        history = call("GET", review_base + "/reviews", admin)
        if not history or history[0]["value"] != "preseleccionado" or any(
                item["reviewerEmail"] != admin_email or not item["at"] for item in history):
            raise SmokeFailure("El historial no identifica la decisión y su responsable")
        if structured and (len(history) != 2 or history[1]["criterionId"] != "q1"
                           or not history[1]["note"] or history[1]["value"] != "MET" or result["answers"] != persisted["answers"]):
            raise SmokeFailure("La revisión humana no quedó separada del resultado del modelo")
        call("PUT", "candidates/me/consents", candidate, json={"shareWithRecruiters": False, "githubLink": False})
        if call("GET", base + "/ranking", admin)["candidates"]:
            raise SmokeFailure("El ranking expuso el resultado después de retirar el consentimiento")
        call("GET", base + f"/applications/{application_id}/cv", admin, expected=403)
        call("GET", review_base + "/reviews", admin, expected=404)
        # Solo se limpian los datos creados por esta ejecución.
        call("DELETE", f"candidates/me/applications/{application_id}", candidate, expected=204)
        call("DELETE", f"candidates/me/cv/{cv['id']}", candidate, expected=204)
        call("POST", base + "/close", admin)
        if structured:
            reference = expected_assessment if provider == "laya" else "UNKNOWN"
            if principal["assessment"] != reference:
                raise SmokeFailure(f"{case}: se esperaba {reference}, se obtuvo {principal['assessment']} (modelo: {principal['answer']})")
        return {"status": "ok", "case": case, "provider": provider, "model_version": result["modelVersion"],
                "analysis_status": result["status"], "score": result["overallScore"],
                "confidence": result["confidence"], "answers": result["answers"],
                "analysis_seconds": analysis_seconds, "total_seconds": round(time.monotonic() - started, 3),
                "formula": result["formulaVersion"], "coverage": result["evidenceCoverage"],
                "verified": ["pdf_upload_and_download", "duplicate_application", "idempotency", "worker_to_ranking",
                             "invalid_stage", "persisted_decision", "review_history", "consent_revocation"],
                "cleanup": "PDF y postulación eliminados; vacante cerrada. Las dos cuentas sintéticas permanecen."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-url", default="http://localhost:8080")
    parser.add_argument("--provider", choices=["baseline", "laya"], default="baseline")
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--structured", action="store_true", help="Comprueba la rúbrica, sus citas y la revisión humana")
    parser.add_argument("--contexts", action="store_true", help="Ejecuta los siete casos de contexto con rúbricas")
    args = parser.parse_args()
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("--timeout debe ser positivo")
    try:
        if args.contexts:
            failed = []
            for case in CONTEXTS:
                try:
                    result = run(args.api_url, args.provider, args.timeout, True, case)
                    print(json.dumps({"case": case, "assessment": result["answers"][0]["assessment"],
                                      "score": result["score"], "coverage": result["coverage"],
                                      "model": result["model_version"]}, ensure_ascii=False), flush=True)
                except SmokeFailure as error:
                    failed.append(str(error))
            if failed:
                raise SmokeFailure(" | ".join(failed))
        else:
            print(json.dumps(run(args.api_url, args.provider, args.timeout, args.structured), ensure_ascii=False, indent=2))
    except (SmokeFailure, httpx.RequestError, KeyError, ValueError) as error:
        # Los errores HTTP no incluyen los cuerpos ni las cabeceras de autenticación.
        detail = str(error) if isinstance(error, SmokeFailure) else "Error de conexión o contrato inesperado"
        print(json.dumps({"status": "failed", "detail": detail}, ensure_ascii=False))
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()

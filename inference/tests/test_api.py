"""Pruebas de contrato de /v1/decide, /healthz y /metrics."""

import pytest
from fastapi.testclient import TestClient

from app.adapters.baseline import BaselineProvider
from app.domain.models import FailureKind, ProviderFailure
from app.main import create_app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("INFERENCE_PROVIDERS", raising=False)
    monkeypatch.delenv("LAYA_BASE_URL", raising=False)
    monkeypatch.delenv("LAYA_MODEL_VERSION", raising=False)
    return TestClient(create_app())


def _request(provider="baseline", **overrides):
    body = {
        "provider": provider,
        "state": {
            "cv_text": "Desarrollador sintético con experiencia en Java y Spring Boot.",
            "job_description": "Vacante backend Java.",
        },
        "questions": {
            "cumple_java": {
                "type": "choice",
                "instructions": "¿El CV demuestra experiencia con Java?",
                "criteria": {"yes": "experiencia comprobable", "no": "sin evidencia"},
            },
            "compatibilidad": {"type": "score", "instructions": "Compatibilidad general con la vacante"},
        },
    }
    body.update(overrides)
    return body


def test_openapi_usa_la_marca(client):
    assert client.get("/openapi.json").json()["info"]["title"] == "Worksy Inference"


def test_healthz(client):
    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert "baseline" in res.json()["providers"]


def test_decide_respeta_el_contrato(client):
    res = client.post("/v1/decide", json=_request())

    assert res.status_code == 200
    assert res.headers["X-Model-Version"] == "baseline-bow-1"
    body = res.json()
    assert body["model_version"] == "baseline-bow-1"
    assert isinstance(body["latency_ms"], int)
    assert body["answers"]["cumple_java"]["choice"] in {"yes", "no"}
    assert 0.0 <= body["answers"]["cumple_java"]["probability"] <= 1.0
    assert 0.0 <= body["answers"]["compatibilidad"]["score"] <= 1.0


def test_proveedor_desconocido_devuelve_problem_detail(client):
    res = client.post("/v1/decide", json=_request(provider="inexistente"))
    assert res.status_code == 400
    assert res.headers["content-type"].startswith("application/problem+json")
    assert res.json()["status"] == 400


def test_laya_sin_configuracion_no_disponible(client):
    res = client.post("/v1/decide", json=_request(provider="laya"))
    assert res.status_code == 501
    assert res.json()["title"] == "Proveedor no disponible"
    assert res.json()["code"] == "provider_not_configured"
    assert res.json()["retryable"] is False


def test_problem_detail_incluye_codigo_y_si_es_reintentable(client):
    body = client.post("/v1/decide", json=_request(provider="inexistente")).json()
    assert body == {"type": "about:blank", "title": "Proveedor desconocido", "status": 400,
                    "detail": body["detail"], "code": "unknown_provider", "retryable": False}


class _Falla:
    name = "falla"

    def __init__(self, error):
        self.error = error

    def model_version(self):
        return "falla-1"

    def decide(self, state, questions):
        raise self.error


@pytest.mark.parametrize("kind", list(FailureKind))
def test_cada_tipo_de_fallo_tiene_estado_codigo_y_reintento(kind):
    with TestClient(create_app([_Falla(ProviderFailure(kind, "Mensaje seguro"))])) as c:
        res = c.post("/v1/decide", json=_request(provider="falla"))
    assert res.status_code == kind.status
    assert res.headers["content-type"].startswith("application/problem+json")
    assert res.json()["code"] == kind.code
    assert res.json()["retryable"] is kind.retryable
    assert res.json()["detail"] == "Mensaje seguro"


def test_solo_los_fallos_temporales_son_reintentables():
    assert {k for k in FailureKind if k.retryable} == {FailureKind.UNAVAILABLE, FailureKind.RATE_LIMITED}


@pytest.mark.parametrize("en_version", [False, True])
def test_error_inesperado_no_filtra_el_cv_ni_usa_otro_proveedor(caplog, monkeypatch, en_version):
    secreto = "Texto privado del CV sintético"
    falla = _Falla(RuntimeError(secreto))
    if en_version:
        def version_invalida():
            raise RuntimeError(secreto)
        monkeypatch.setattr(falla, "model_version", version_invalida)
    with TestClient(create_app([falla, BaselineProvider()])) as c:
        res = c.post("/v1/decide", json=_request(provider="falla"))
        metrics = c.get("/metrics").text
    assert res.status_code == 500
    assert res.json()["code"] == "provider_internal_error"
    assert secreto not in res.text + caplog.text + metrics
    assert res.headers["X-Request-ID"] in caplog.text
    assert "answers" not in res.json()
    assert 'outcome="error",provider="falla"' in metrics


def test_openapi_documenta_los_errores_de_decide(client):
    spec = client.get("/openapi.json").json()
    responses = spec["paths"]["/v1/decide"]["post"]["responses"]
    for status in ["400", "422", "424", "429", "500", "501", "502", "503"]:
        assert responses[status]["content"] == {
            "application/problem+json": {"schema": {"$ref": "#/components/schemas/ProblemOut"}}
        }
    problem = spec["components"]["schemas"]["ProblemOut"]["properties"]
    assert {"code", "retryable", "status", "detail"} <= problem.keys()


def test_sin_preguntas_es_invalido(client):
    assert client.post("/v1/decide", json=_request(questions={})).status_code == 422


def test_validacion_de_entrada_no_devuelve_el_texto_recibido(client, caplog):
    secreto = "texto-privado-de-prueba"
    body = _request(state={"cv_text": secreto})
    del body["provider"]
    res = client.post("/v1/decide", json=body)
    assert res.status_code == 422
    assert res.headers["content-type"] == "application/problem+json"
    assert (res.json()["code"], res.json()["retryable"]) == ("invalid_request", False)
    assert secreto not in res.text + caplog.text


def test_json_con_codificacion_invalida_usa_problem_detail(client):
    res = client.post("/v1/decide", content=b'{"cv_text":"\xff-CV-ficticio"}',
                      headers={"Content-Type": "application/json"})
    assert res.status_code == 400
    assert (res.json()["code"], res.json()["retryable"]) == ("invalid_request", False)
    assert "CV-ficticio" not in res.text


def test_choice_con_una_sola_opcion_es_invalido(client):
    questions = {"q": {"type": "choice", "instructions": "x", "criteria": {"yes": "y"}}}
    assert client.post("/v1/decide", json=_request(questions=questions)).status_code == 422


def test_campos_desconocidos_se_rechazan(client):
    assert client.post("/v1/decide", json=_request(extra="x")).status_code == 422


def test_metrics_cuenta_decisiones(client):
    client.post("/v1/decide", json=_request())
    res = client.get("/metrics")
    assert res.status_code == 200
    assert 'inference_decisions_total{model_version="baseline-bow-1",outcome="ok",provider="baseline"} 1.0' in res.text

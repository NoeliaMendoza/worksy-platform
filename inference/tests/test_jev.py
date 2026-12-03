"""Contrato de Jev con transporte HTTP simulado y contenido exclusivamente ficticio."""

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from threading import Event

import httpx
import pytest
from fastapi.testclient import TestClient

from app.adapters.baseline import BaselineProvider
from app.adapters.jev import JevProvider, JevSettings
from app.domain.models import DecisionState, FailureKind, ProviderFailure, Question, QuestionType
from app.main import create_app


def request_json():
    return {
        "provider": "jev", "state": {"cv_text": "Texto-CV-ficticio", "job_description": "Vacante de prueba"},
        "questions": {
            "java": {"type": "choice", "instructions": "¿Hay evidencia de Java?",
                     "criteria": {"si": "Evidencia en el CV", "no": "Sin evidencia"}},
            "nivel": {"type": "score", "instructions": "Nivel de evidencia",
                      "criteria": {"bajo": "Bajo", "medio": "Medio", "alto": "Alto"}},
        },
    }


def reply():
    return {
        "model": "jev-1.14.0", "usage": {"input_tokens": 47, "output_tokens": 8},
        "answers": {
            "java": {"type": "choice", "choice": "si", "confidence": 0.6, "probabilities": {"si": 0.8, "no": 0.2}},
            "nivel": {"type": "score", "score": 1.7, "confidence": 0.5,
                      "legend": {"0": "Bajo", "1": "Medio", "2": "Alto"},
                      "probabilities": {"0": 0.1, "1": 0.1, "2": 0.8}},
        },
    }


def make_provider(handler, **settings):
    config = JevSettings(**{"api_key": "clave-ficticia", **settings})
    return JevProvider(config, transport=httpx.MockTransport(handler))


def test_contrato_fijado_con_bearer_rubrica_y_metricas(caplog):
    sent = []

    def handler(req):
        assert req.method == "POST" and str(req.url) == "https://api.typesafe.ai/v1/systemone"
        assert req.headers["Authorization"] == "Bearer clave-ficticia"
        assert req.extensions["timeout"]["read"] == 3
        sent.append(json.loads(req.content))
        return httpx.Response(200, json=reply())

    caplog.set_level(logging.INFO)
    with TestClient(create_app([make_provider(handler, timeout_seconds=3, model="jev-latest")])) as client:
        res = client.post("/v1/decide", json=request_json())
        metrics = client.get("/metrics").text
    source = request_json()
    assert sent == [{"model": "jev-latest", "state": source["state"], "questions": {
        "java": source["questions"]["java"],
        "nivel": {"type": "score", "instructions": "Nivel de evidencia", "criteria": ["Bajo", "Medio", "Alto"]},
    }}]
    assert res.status_code == 200
    assert res.headers["X-Model-Version"] == res.json()["model_version"] == "jev-1.14.0"
    assert res.json()["answers"]["java"] == {"choice": "si", "probability": 0.8, "score": None}
    assert res.json()["answers"]["nivel"]["score"] == 0.85
    assert 'inference_provider_requests_total{provider="jev"} 1.0' in metrics
    assert 'inference_provider_tokens_total{direction="input",provider="jev"} 47.0' in metrics
    assert 'inference_provider_tokens_total{direction="output",provider="jev"} 8.0' in metrics
    assert res.headers["X-Request-ID"] in caplog.text
    for private in ["Texto-CV-ficticio", "clave-ficticia", "Vacante de prueba"]:
        assert private not in res.text + metrics + caplog.text


def test_sin_rubrica_se_envian_cinco_niveles_en_orden():
    def handler(req):
        levels = json.loads(req.content)["questions"]["nivel"]["criteria"]
        assert len(levels) == 5
        raw = reply()
        raw["answers"]["nivel"].update(score=3, legend={str(i): v for i, v in enumerate(levels)},
                                       probabilities={"0": 0, "1": 0, "2": 0, "3": 1, "4": 0})
        return httpx.Response(200, json=raw)

    body = request_json()
    del body["questions"]["nivel"]["criteria"]
    with TestClient(create_app([make_provider(handler)])) as client:
        res = client.post("/v1/decide", json=body)
    assert res.json()["answers"]["nivel"]["score"] == 0.75


@pytest.mark.parametrize(("path", "value"), [
    (("model",), ""), (("model",), "jev-1.13.0"), (("model",), "versión\nprivada"),
    (("usage",), None), (("usage", "input_tokens"), True), (("usage", "output_tokens"), -1),
    (("usage", "input_tokens"), 10**400),
    (("answers",), []), (("answers", "java", "type"), "score"),
    (("answers", "java", "choice"), "tal vez"), (("answers", "java", "choice"), "no"),
    (("answers", "java", "confidence"), 2),
    (("answers", "java", "probabilities"), {"si": 0.8}),
    (("answers", "java", "probabilities"), {"si": 0.2, "no": 0.2}),
    (("answers", "java", "probabilities"), {"si": 0.9, "no": -0.1}),
    (("answers", "java", "probabilities"), {"si": True, "no": 0}),
    (("answers", "nivel", "score"), 3), (("answers", "nivel", "score"), "1"),
    (("answers", "nivel", "probabilities"), {"0": -0.1, "1": 0.2, "2": 0.9}),
    (("answers", "nivel", "legend"), {"0": "Alto", "1": "Medio", "2": "Bajo"}),
])
def test_respuesta_invalida_no_produce_decision(path, value):
    raw = reply()
    target = raw
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    with TestClient(create_app([make_provider(lambda req: httpx.Response(200, json=raw))])) as client:
        res = client.post("/v1/decide", json=request_json())
        metrics = client.get("/metrics").text
    assert res.status_code == 502
    assert res.json()["code"] == "provider_invalid_response" and res.json()["retryable"] is False
    assert "answers" not in res.json()
    if path[0] == "answers":
        assert 'inference_provider_tokens_total{direction="input",provider="jev"} 47.0' in metrics


@pytest.mark.parametrize("field", ["model", "usage", "answers", "java", "probabilities", "confidence"])
def test_campo_obligatorio_ausente(field):
    raw = reply()
    if field in raw:
        del raw[field]
    elif field == "java":
        del raw["answers"][field]
    else:
        del raw["answers"]["java"][field]
    with TestClient(create_app([make_provider(lambda req: httpx.Response(200, json=raw))])) as client:
        assert client.post("/v1/decide", json=request_json()).status_code == 502


@pytest.mark.parametrize(("upstream", "expected", "code", "retry"), [
    (400, 422, "provider_rejected_input", False), (413, 422, "provider_rejected_input", False),
    (422, 422, "provider_rejected_input", False), (401, 424, "provider_authentication_failed", False),
    (403, 424, "provider_authentication_failed", False), (402, 424, "provider_insufficient_credits", False),
    (429, 429, "provider_rate_limited", True), (529, 503, "provider_unavailable", True),
    (500, 503, "provider_unavailable", True), (408, 503, "provider_unavailable", True),
    (307, 502, "provider_invalid_response", False), (200, 502, "provider_invalid_response", False),
])
def test_fallos_http_sin_redireccion_reintento_o_fallback(upstream, expected, code, retry, caplog):
    sent = []

    def handler(req):
        sent.append(str(req.url))
        return httpx.Response(upstream, text="Mensaje privado del servidor",
                              headers={"Retry-After": "8", "Location": "https://otro.invalid"})

    with TestClient(create_app([make_provider(handler), BaselineProvider()])) as client:
        res = client.post("/v1/decide", json=request_json())
        metrics = client.get("/metrics").text
    assert sent == ["https://api.typesafe.ai/v1/systemone"]
    assert (res.status_code, res.json()["code"], res.json()["retryable"]) == (expected, code, retry)
    assert res.headers.get("Retry-After") == ("8" if retry else None)
    assert f'inference_provider_failures_total{{code="{code}",provider="jev"}} 1.0' in metrics
    assert "Mensaje privado" not in res.text + caplog.text + metrics
    assert "answers" not in res.json()


@pytest.mark.parametrize("valid_date", [True, False])
def test_retry_after_fecha_o_cabecera_ilegible(valid_date):
    value = format_datetime(datetime.now(timezone.utc) + timedelta(minutes=1), usegmt=True) if valid_date else "privado"
    with TestClient(create_app([make_provider(lambda req: httpx.Response(429, headers={"Retry-After": value}))])) as client:
        res = client.post("/v1/decide", json=request_json())
    if valid_date:
        assert 0 < int(res.headers["Retry-After"]) <= 60
    else:
        assert "Retry-After" not in res.headers


def test_demasiadas_opciones_se_rechazan_antes_de_consumir_el_intento():
    body = request_json()
    body["questions"]["java"]["criteria"] = {str(i): "Opción ficticia" for i in range(256)}
    with TestClient(create_app([make_provider(lambda req: httpx.Response(200, json=reply()))])) as client:
        res = client.post("/v1/decide", json=body)
        assert (res.status_code, res.json()["code"]) == (422, "provider_rejected_input")
        assert client.post("/v1/decide", json=request_json()).status_code == 200
        assert 'inference_provider_requests_total{provider="jev"} 1.0' in client.get("/metrics").text


@pytest.mark.parametrize("error", [httpx.ReadTimeout, httpx.ConnectError])
def test_fallo_de_red_reserva_el_intento_y_el_tope_bloquea_el_siguiente(error):
    sent = []

    def handler(req):
        sent.append(req)
        raise error("Contenido privado", request=req)

    with TestClient(create_app([make_provider(handler)])) as client:
        first = client.post("/v1/decide", json=request_json())
        second = client.post("/v1/decide", json=request_json())
        metrics = client.get("/metrics").text
    assert (first.status_code, first.json()["retryable"]) == (503, True)
    assert "Contenido privado" not in first.text
    assert (second.status_code, second.json()["code"], second.json()["retryable"]) == (
        429, "provider_request_limit_reached", False)
    assert len(sent) == 1
    assert 'inference_provider_requests_total{provider="jev"} 1.0' in metrics


def test_limite_atomico_con_dos_peticiones_simultaneas():
    entered, release = Event(), Event()
    sent = []

    def handler(req):
        sent.append(req)
        entered.set()
        assert release.wait(5)
        return httpx.Response(200, json=reply())

    provider = make_provider(handler)
    raw = request_json()
    state = DecisionState(**raw["state"])
    questions = [Question(key, QuestionType(q["type"]), q["instructions"], q["criteria"])
                 for key, q in raw["questions"].items()]
    with ThreadPoolExecutor(max_workers=1) as pool:
        first = pool.submit(provider.decide, state, questions)
        try:
            assert entered.wait(5)
            with pytest.raises(ProviderFailure) as exc:
                provider.decide(state, questions)
            assert exc.value.kind is FailureKind.REQUEST_LIMIT_REACHED
        finally:
            release.set()
        assert first.result().model_version == "jev-1.14.0"
    assert len(sent) == 1


@pytest.mark.parametrize(("settings", "expected"), [({"api_key": ""}, 501), ({"max_requests": 0}, 429)])
def test_sin_clave_o_presupuesto_no_hay_trafico(settings, expected):
    sent = []
    with TestClient(create_app([make_provider(sent.append, **settings)])) as client:
        res = client.post("/v1/decide", json=request_json())
        assert res.status_code == expected and res.json()["retryable"] is False
        assert 'inference_provider_requests_total{provider="jev"}' not in client.get("/metrics").text
    assert sent == []


@pytest.mark.parametrize("settings", [
    {"base_url": "http://api.typesafe.ai"}, {"base_url": "https://user:password@host.invalid"},
    {"base_url": "https://host.invalid?key=x"}, {"base_url": "https://host.invalid/#x"},
    {"base_url": "https://host.invalid/v1"}, {"model": ""}, {"model": "x" * 65},
    {"timeout_seconds": float("nan")}, {"timeout_seconds": 0}, {"max_requests": -1},
    {"api_key": "clave\nprivada"},
])
def test_configuracion_invalida(settings):
    with pytest.raises(ValueError):
        JevSettings(**settings)


def test_lee_configuracion_del_servidor_y_oculta_la_clave_en_repr(monkeypatch):
    monkeypatch.setenv("TYPESAFE_API_KEY", "solo-prueba")
    monkeypatch.setenv("JEV_BASE_URL", "https://jev.invalid/")
    monkeypatch.setenv("JEV_MODEL", "jev-preview")
    monkeypatch.setenv("JEV_TIMEOUT_SECONDS", "2.5")
    monkeypatch.setenv("JEV_MAX_REQUESTS", "2")
    settings = JevSettings.from_env()
    assert (settings.base_url, settings.model, settings.timeout_seconds, settings.max_requests) == (
        "https://jev.invalid/", "jev-preview", 2.5, 2)
    assert settings.api_key == "solo-prueba" and "solo-prueba" not in repr(settings)

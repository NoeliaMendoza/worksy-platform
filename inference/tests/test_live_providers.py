"""Pruebas opcionales con modelos reales. Solo envían el ejemplo ficticio de este archivo."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.adapters.jev import JevProvider, JevSettings
from app.adapters.laya import LayaProvider, LayaSettings
from app.main import create_app


def _example(provider):
    return {
        "provider": provider,
        "state": {"cv_text": "Perfil ficticio de pruebas. Desarrollé servicios en Java y Spring Boot.",
                  "job_description": "Vacante ficticia de desarrollo de servicios en Java."},
        "questions": {
            "java": {"type": "choice", "instructions": "¿Se documenta experiencia con Java?",
                     "criteria": {"si": "Experiencia documentada", "no": "Sin evidencia"}},
            "nivel": {"type": "score", "instructions": "Valora la evidencia de experiencia con Java",
                      "criteria": {"bajo": "Sin evidencia", "medio": "Mención", "alto": "Experiencia documentada"}},
        },
    }


def _decide(client, provider):
    res = client.post("/v1/decide", json=_example(provider))
    assert res.status_code == 200, res.text
    data = res.json()
    assert res.headers["X-Model-Version"] == data["model_version"]
    assert data["answers"]["java"]["choice"] in {"si", "no"}
    assert 0 <= data["answers"]["java"]["probability"] <= 1
    assert 0 <= data["answers"]["nivel"]["score"] <= 1
    print(f"{provider} modelo={data['model_version']} latencia_ms={data['latency_ms']} id={res.headers['X-Request-ID']}")
    return data


@pytest.fixture
def laya_settings(pytestconfig):
    if not pytestconfig.getoption("--live-laya"):
        pytest.skip("Usa --live-laya para probar con pesos reales")
    settings = LayaSettings.from_env()
    assert settings.base_url and settings.model_version, "Configura LAYA_BASE_URL y LAYA_MODEL_VERSION"
    return settings


def test_laya_real_choice_score_y_concurrencia(laya_settings):
    with TestClient(create_app([LayaProvider(laya_settings)])) as client:
        with ThreadPoolExecutor(max_workers=2) as pool:
            calls = [pool.submit(_decide, client, "laya") for _ in range(2)]
            for call in calls:
                assert call.result()["model_version"] == laya_settings.model_version


def test_laya_real_detecta_documento_recortado(laya_settings):
    settings = replace(laya_settings, max_len=128)
    body = _example("laya")
    body["state"]["cv_text"] = "Desarrollé proyectos en Java y Spring Boot. " * 120
    with TestClient(create_app([LayaProvider(settings)])) as client:
        res = client.post("/v1/decide", json=body)
    assert res.status_code == 422, res.text
    assert res.json()["code"] == "provider_rejected_input" and "recortó" in res.json()["detail"]


def test_jev_real_una_peticion_con_datos_ficticios(pytestconfig):
    if not pytestconfig.getoption("--live-jev"):
        pytest.skip("Usa --live-jev solo con autorización para consumir créditos")
    settings = JevSettings.from_env()
    assert settings.api_key, "Configura TYPESAFE_API_KEY en el entorno del servidor"
    assert settings.base_url.rstrip("/") == "https://api.typesafe.ai", "La prueba real utiliza la API oficial"
    with TestClient(create_app([JevProvider(settings)])) as client:
        _decide(client, "jev")
        metrics = client.get("/metrics").text
    assert 'inference_provider_requests_total{provider="jev"} 1.0' in metrics
    for line in metrics.splitlines():
        if line.startswith("inference_provider_tokens_total{"):
            print(line)

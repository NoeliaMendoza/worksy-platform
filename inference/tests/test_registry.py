"""Registro configurable de proveedores (INFERENCE_PROVIDERS)."""

import pytest
from fastapi.testclient import TestClient

from app.adapters.baseline import BaselineProvider
from app.main import create_app
from app.registry import provider_names, providers_from_env


def test_sin_configuracion_conserva_los_proveedores_locales():
    assert provider_names(None) == ["baseline", "laya"]


def test_lista_explicita_normaliza_espacios_y_mayusculas():
    assert provider_names(" Baseline , ") == ["baseline"]


@pytest.mark.parametrize("raw", ["baseline,inventado", "baseline,baseline", "", "  ", " , , "])
def test_configuracion_invalida_falla_al_arrancar(monkeypatch, raw):
    monkeypatch.setenv("INFERENCE_PROVIDERS", raw)
    with pytest.raises(ValueError):
        create_app()


def test_jev_es_opcional_y_solo_lee_el_entorno_al_registrarlo(monkeypatch):
    monkeypatch.delenv("INFERENCE_PROVIDERS", raising=False)
    monkeypatch.delenv("LAYA_BASE_URL", raising=False)
    monkeypatch.setenv("JEV_MAX_REQUESTS", "valor-invalido")
    assert [p.name for p in providers_from_env()] == ["baseline", "laya"]
    monkeypatch.setenv("INFERENCE_PROVIDERS", " Baseline, JEV ")
    with pytest.raises(ValueError):
        create_app()
    monkeypatch.setenv("JEV_MAX_REQUESTS", "1")
    monkeypatch.delenv("TYPESAFE_API_KEY", raising=False)
    with TestClient(create_app()) as client:
        assert client.get("/healthz").json()["providers"] == ["baseline", "jev"]
        res = client.post("/v1/decide", json={"provider": "jev", "state": {"cv_text": "CV ficticio"},
                                              "questions": {"q": {"type": "score", "instructions": "Evidencia"}}})
        assert (res.status_code, res.json()["code"]) == (501, "provider_not_configured")


def test_solo_baseline_no_lee_la_configuracion_de_laya(monkeypatch):
    # Una URL de Laya inválida no impide arrancar si Laya no está registrado.
    monkeypatch.setenv("INFERENCE_PROVIDERS", "baseline")
    monkeypatch.setenv("LAYA_BASE_URL", "ftp://invalida")
    providers = providers_from_env()
    assert [p.name for p in providers] == ["baseline"]
    with TestClient(create_app()) as client:
        assert client.get("/healthz").json()["providers"] == ["baseline"]
        res = client.post("/v1/decide", json={"provider": "laya", "state": {"cv_text": "CV sintético"},
                                              "questions": {"q": {"type": "score", "instructions": "x"}}})
    assert res.status_code == 400
    assert res.json()["code"] == "unknown_provider"


def test_proveedor_registrado_dos_veces_es_un_error():
    with pytest.raises(ValueError):
        create_app([BaselineProvider(), BaselineProvider()])


def test_registro_vacio_es_un_error():
    with pytest.raises(ValueError):
        create_app([])

"""Registro de proveedores de decisión: qué adaptadores atiende este servicio.

Se configura con ``INFERENCE_PROVIDERS`` (lista separada por comas). Jev requiere activación explícita.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Mapping

from app.adapters.baseline import BaselineProvider
from app.adapters.jev import JevProvider
from app.adapters.laya import LayaProvider
from app.domain.ports import DecisionProvider

# Fábricas perezosas: un adaptador no registrado no lee ni valida su configuración.
KNOWN_PROVIDERS: Mapping[str, Callable[[], DecisionProvider]] = {
    "baseline": BaselineProvider,
    "laya": LayaProvider,
    "jev": JevProvider,
}

DEFAULT_PROVIDERS = "baseline,laya"


def provider_names(raw: str | None) -> list[str]:
    """Nombres pedidos en ``INFERENCE_PROVIDERS``, validados y sin duplicados."""
    value = DEFAULT_PROVIDERS if raw is None else raw
    names = [n.strip().lower() for n in value.split(",") if n.strip()]
    if not names:
        raise ValueError("INFERENCE_PROVIDERS necesita al menos un proveedor")
    unknown = sorted(set(names) - KNOWN_PROVIDERS.keys())
    if unknown:
        raise ValueError(f"INFERENCE_PROVIDERS contiene proveedores desconocidos: {', '.join(unknown)}. "
                         f"Conocidos: {', '.join(KNOWN_PROVIDERS)}")
    if len(set(names)) != len(names):
        raise ValueError("INFERENCE_PROVIDERS repite un proveedor")
    return names


def providers_from_env() -> list[DecisionProvider]:
    return [KNOWN_PROVIDERS[name]() for name in provider_names(os.getenv("INFERENCE_PROVIDERS"))]


def index_providers(providers: list[DecisionProvider]) -> dict[str, DecisionProvider]:
    if not providers:
        raise ValueError("Registra al menos un proveedor de decisión")
    registry: dict[str, DecisionProvider] = {}
    for provider in providers:
        if provider.name in registry:
            raise ValueError(f"Proveedor registrado dos veces: {provider.name}")
        registry[provider.name] = provider
    return registry

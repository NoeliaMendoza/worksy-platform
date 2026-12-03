"""Elementos del protocolo HTTP que comparten Laya y Jev."""

import math
from collections.abc import Collection

import httpx

from app.domain.models import DecisionState, FailureKind, ProviderCall, ProviderFailure, Question, QuestionType

DEFAULT_SCORE_LEVELS = ("Ninguna compatibilidad", "Compatibilidad baja", "Compatibilidad media",
                        "Compatibilidad alta", "Compatibilidad muy alta")


def score_levels(question: Question) -> list[str]:
    return list(question.criteria.values()) if question.criteria else list(DEFAULT_SCORE_LEVELS)


def request_body(model: str, state: DecisionState, questions: list[Question]) -> dict:
    return {
        "model": model,
        "state": {"cv_text": state.cv_text, "job_description": state.job_description},
        "questions": {
            q.key: {"instructions": q.instructions, "type": q.type.value,
                    "criteria": score_levels(q) if q.type is QuestionType.SCORE else q.criteria}
            for q in questions
        },
    }


def bounded_number(value: object, upper: int = 1) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= upper:
        raise ValueError("valor fuera de escala")
    return float(value)


def validate_distribution(probabilities: object, options: Collection[str]) -> None:
    if not isinstance(probabilities, dict) or probabilities.keys() != set(options):
        raise ValueError("distribución incompleta")
    total = sum(bounded_number(p) for p in probabilities.values())
    # Tolerancia local para la suma de valores serializados. Se conserva cada valor recibido.
    if not math.isclose(total, 1.0, abs_tol=0.01):
        raise ValueError("suma de probabilidades")


def normalized_score(value: object, question: Question) -> float:
    upper = len(score_levels(question)) - 1
    if upper < 1:
        raise ValueError("la escala necesita al menos dos niveles")
    return round(bounded_number(value, upper) / upper, 4)


def post_systemone(provider: str, base_url: str, body: dict, *, api_key: str, timeout: float,
                   transport: httpx.BaseTransport | None) -> httpx.Response:
    headers = {"Accept": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    try:
        with httpx.Client(timeout=timeout, transport=transport, follow_redirects=False, trust_env=False) as client:
            response = client.post(base_url.rstrip("/") + "/v1/systemone", json=body, headers=headers)
    except httpx.RequestError:
        raise ProviderFailure(FailureKind.UNAVAILABLE, f"No se pudo conectar con {provider} o se agotó el tiempo",
                              call=ProviderCall()) from None
    if response.status_code in {401, 403}:
        raise ProviderFailure(FailureKind.AUTHENTICATION_FAILED, f"Revisa las credenciales y el acceso a {provider}",
                              call=ProviderCall())
    if response.status_code in {400, 413, 422}:
        raise ProviderFailure(FailureKind.REJECTED_INPUT, f"{provider} rechazó el tamaño o formato de la solicitud",
                              call=ProviderCall())
    return response

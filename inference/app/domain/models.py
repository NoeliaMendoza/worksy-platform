"""Modelo de dominio del servicio de inferencia. Sin dependencias de FastAPI."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class QuestionType(str, Enum):
    CHOICE = "choice"
    SCORE = "score"


@dataclass(frozen=True)
class Question:
    key: str
    type: QuestionType
    instructions: str
    # Para CHOICE: opción -> descripción del criterio. Para SCORE puede ir vacío.
    criteria: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class DecisionState:
    cv_text: str
    job_description: str


@dataclass(frozen=True)
class Answer:
    """Respuesta a una pregunta. CHOICE usa choice y probability; SCORE usa score."""

    choice: str | None = None
    probability: float | None = None
    score: float | None = None


@dataclass(frozen=True)
class ProviderCall:
    """Una petición enviada al proveedor. Los contadores de tokens solo existen si los comunicó."""

    input_tokens: int | None = None
    output_tokens: int | None = None


@dataclass(frozen=True)
class Decision:
    answers: dict[str, Answer]
    model_version: str
    call: ProviderCall | None = None


class FailureKind(Enum):
    """Clases de fallo comunes a todos los proveedores: estado HTTP, código estable y si reintentar sirve.

    ``retryable`` indica al cliente (el worker) si repetir la misma petición puede dar otro resultado.
    Ningún fallo se sustituye por la respuesta de otro proveedor.
    """

    NOT_CONFIGURED = (501, "provider_not_configured", False)
    REJECTED_INPUT = (422, "provider_rejected_input", False)
    AUTHENTICATION_FAILED = (424, "provider_authentication_failed", False)
    INSUFFICIENT_CREDITS = (424, "provider_insufficient_credits", False)
    REQUEST_LIMIT_REACHED = (429, "provider_request_limit_reached", False)
    RATE_LIMITED = (429, "provider_rate_limited", True)
    INVALID_RESPONSE = (502, "provider_invalid_response", False)
    UNAVAILABLE = (503, "provider_unavailable", True)
    INTERNAL_ERROR = (500, "provider_internal_error", False)

    def __init__(self, status: int, code: str, retryable: bool):
        self.status = status
        self.code = code
        self.retryable = retryable


class ProviderFailure(Exception):
    """Fallo de un proveedor con un mensaje seguro para la respuesta HTTP."""

    def __init__(self, kind: FailureKind, detail: str, *, call: ProviderCall | None = None,
                 retry_after: int | None = None):
        super().__init__(detail)
        self.kind = kind
        self.call = call
        self.retry_after = retry_after

    @property
    def status(self) -> int:
        return self.kind.status


class ProviderNotAvailable(ProviderFailure):
    """El proveedor registrado necesita configuración."""

    def __init__(self, detail: str):
        super().__init__(FailureKind.NOT_CONFIGURED, detail)

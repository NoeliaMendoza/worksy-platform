"""Adaptador HTTP de TypeSafe System One. Véase https://docs.typesafe.ai/api/system-one."""

from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from threading import Lock

import httpx

from app.adapters.systemone import (
    bounded_number, normalized_score, post_systemone, request_body, score_levels, validate_distribution,
)
from app.domain.models import (
    Answer, Decision, DecisionState, FailureKind, ProviderCall, ProviderFailure, ProviderNotAvailable, Question,
    QuestionType,
)

_MODEL_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}")
_VERSIONED_MODEL = re.compile(r"jev-\d+\.\d+\.\d+")


@dataclass(frozen=True)
class JevSettings:
    api_key: str = field(default="", repr=False)
    base_url: str = "https://api.typesafe.ai"
    model: str = "jev-1.14.0"
    timeout_seconds: float = 4.0
    max_requests: int = 1

    def __post_init__(self):
        try:
            url = httpx.URL(self.base_url)
        except httpx.InvalidURL:
            raise ValueError("JEV_BASE_URL debe ser un origen HTTPS válido") from None
        if (url.scheme != "https" or not url.host or url.userinfo or url.query or url.fragment
                or url.path not in {"", "/"}):
            raise ValueError("JEV_BASE_URL debe ser un origen HTTPS sin credenciales, ruta, consulta ni fragmento")
        if not _MODEL_ID.fullmatch(self.model):
            raise ValueError("JEV_MODEL debe ser un identificador de modelo de hasta 64 caracteres")
        if self.api_key and (not self.api_key.isascii() or not self.api_key.isprintable() or " " in self.api_key):
            raise ValueError("TYPESAFE_API_KEY contiene caracteres inválidos")
        if not math.isfinite(self.timeout_seconds) or not 0 < self.timeout_seconds <= 120:
            raise ValueError("JEV_TIMEOUT_SECONDS debe ser mayor que 0 y como máximo 120")
        if type(self.max_requests) is not int or self.max_requests < 0:
            raise ValueError("JEV_MAX_REQUESTS debe ser un entero no negativo")

    @classmethod
    def from_env(cls) -> JevSettings:
        return cls(api_key=os.getenv("TYPESAFE_API_KEY", "").strip(),
                   base_url=os.getenv("JEV_BASE_URL", cls.base_url).strip(),
                   model=os.getenv("JEV_MODEL", cls.model).strip(),
                   timeout_seconds=float(os.getenv("JEV_TIMEOUT_SECONDS", str(cls.timeout_seconds))),
                   max_requests=int(os.getenv("JEV_MAX_REQUESTS", str(cls.max_requests))))


def _retry_after_seconds(value: str | None) -> int | None:
    if not value:
        return None
    if value.isascii() and value.isdigit() and len(value) <= 9:
        return int(value)
    try:
        date = parsedate_to_datetime(value)
        return max(0, math.ceil((date - datetime.now(timezone.utc)).total_seconds()))
    except (ValueError, TypeError, OverflowError):
        return None


def _check_status(response: httpx.Response) -> None:
    status = response.status_code
    if status == 200:
        return
    if status == 402:
        kind, detail = FailureKind.INSUFFICIENT_CREDITS, "Revisa los créditos o la facturación de la cuenta de Jev"
    elif status == 429:
        kind, detail = FailureKind.RATE_LIMITED, "Jev alcanzó su límite temporal de solicitudes"
    elif status == 408 or 500 <= status < 600:
        kind, detail = FailureKind.UNAVAILABLE, "Jev no está disponible temporalmente"
    elif 400 <= status < 500:
        kind, detail = FailureKind.REJECTED_INPUT, "Jev rechazó la solicitud o el modelo seleccionado"
    else:
        kind, detail = FailureKind.INVALID_RESPONSE, "Jev devolvió un estado HTTP inesperado"
    wait = _retry_after_seconds(response.headers.get("Retry-After")) if kind.retryable else None
    raise ProviderFailure(kind, detail, call=ProviderCall(), retry_after=wait)


def _token_count(value: object) -> int:
    # Los contadores de Prometheus representan enteros exactamente hasta este límite.
    if type(value) is not int or not 0 <= value < 2**53:
        raise ValueError("tokens inválidos")
    return value


def _answer(raw: dict, question: Question) -> Answer:
    if raw["type"] != question.type.value:
        raise ValueError("tipo de respuesta")
    bounded_number(raw["confidence"])
    if question.type is QuestionType.CHOICE:
        expected = question.criteria.keys()
    else:
        legend = {str(i): level for i, level in enumerate(score_levels(question))}
        if raw["legend"] != legend:
            raise ValueError("leyenda de la escala")
        expected = legend.keys()
    probabilities = raw["probabilities"]
    validate_distribution(probabilities, expected)
    if question.type is QuestionType.CHOICE:
        choice = raw["choice"]
        if probabilities[choice] < max(probabilities.values()):
            raise ValueError("la opción elegida no tiene probabilidad máxima")
        return Answer(choice=choice, probability=probabilities[choice])
    return Answer(score=normalized_score(raw["score"], question))


class JevProvider:
    name = "jev"

    def __init__(self, settings: JevSettings | None = None, *, transport: httpx.BaseTransport | None = None):
        self.settings = settings if settings is not None else JevSettings.from_env()
        self.transport = transport
        self._attempts = 0
        self._lock = Lock()

    def model_version(self) -> str:
        return self.settings.model

    def decide(self, state: DecisionState, questions: list[Question]) -> Decision:
        if not self.settings.api_key:
            raise ProviderNotAvailable("Configura TYPESAFE_API_KEY en el servidor para utilizar Jev")
        if any(q.type is QuestionType.CHOICE and len(q.criteria) > 255 for q in questions):
            raise ProviderFailure(FailureKind.REJECTED_INPUT, "Jev admite hasta 255 opciones por pregunta")
        body = request_body(self.settings.model, state, questions)
        # Un timeout puede haber consumido créditos. Cada envío conserva su plaza, aunque falle.
        with self._lock:
            if self._attempts >= self.settings.max_requests:
                raise ProviderFailure(FailureKind.REQUEST_LIMIT_REACHED, "Se alcanzó JEV_MAX_REQUESTS en este proceso")
            self._attempts += 1
        response = post_systemone("Jev", self.settings.base_url, body, api_key=self.settings.api_key,
                                  timeout=self.settings.timeout_seconds, transport=self.transport)
        _check_status(response)
        call = ProviderCall()
        try:
            result = response.json()
            usage = result["usage"]
            call = ProviderCall(input_tokens=_token_count(usage["input_tokens"]),
                                output_tokens=_token_count(usage["output_tokens"]))
            version = result["model"]
            if not _MODEL_ID.fullmatch(version):
                raise ValueError("identificador del modelo")
            if _VERSIONED_MODEL.fullmatch(self.settings.model) and version != self.settings.model:
                raise ValueError("versión distinta de la solicitada")
            raw_answers = result["answers"]
            if not isinstance(raw_answers, dict) or raw_answers.keys() != body["questions"].keys():
                raise ValueError("preguntas sin correspondencia")
            answers = {q.key: _answer(raw_answers[q.key], q) for q in questions}
            return Decision(answers, version, call=call)
        except (KeyError, TypeError, ValueError):
            raise ProviderFailure(FailureKind.INVALID_RESPONSE, "Jev devolvió una respuesta incompleta o inválida",
                                  call=call) from None

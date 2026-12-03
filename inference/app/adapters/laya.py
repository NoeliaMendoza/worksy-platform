"""Adaptador del servidor local de Laya: POST /v1/systemone.

Contrato verificado en laya/laya/serve.py y laya/tests/test_serve.py del repositorio
local. No necesita importar torch ni descargar modelos en el servicio de inferencia.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx

from app.adapters.systemone import (
    bounded_number, normalized_score, post_systemone, request_body, score_levels, validate_distribution,
)
from app.domain.models import (
    Answer, Decision, DecisionState, FailureKind, ProviderCall, ProviderFailure, ProviderNotAvailable, Question, QuestionType,
)


@dataclass(frozen=True)
class LayaSettings:
    base_url: str = ""
    model: str = "multilingual"
    model_version: str = ""
    api_key: str = field(default="", repr=False)
    timeout_seconds: float = 4.0
    max_len: int = 8192

    def __post_init__(self):
        if self.base_url:
            url = urlsplit(self.base_url)
            if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password or url.query or url.fragment:
                raise ValueError("LAYA_BASE_URL debe ser una URL HTTP(S) sin credenciales, consulta ni fragmento")
            if (not self.model.strip() or not self.model_version.strip() or len(self.model_version) > 64
                    or not self.model_version.isascii() or not self.model_version.isprintable()):
                raise ValueError("Configura LAYA_MODEL y LAYA_MODEL_VERSION (máximo 64 caracteres)")
        if not math.isfinite(self.timeout_seconds) or not 0 < self.timeout_seconds <= 120:
            raise ValueError("LAYA_TIMEOUT_SECONDS debe estar entre 0 y 120 segundos")
        if not 1 <= self.max_len <= 8192:
            raise ValueError("LAYA_MAX_LEN debe estar entre 1 y 8192")

    @classmethod
    def from_env(cls) -> LayaSettings:
        return cls(
            base_url=os.getenv("LAYA_BASE_URL", "").strip().rstrip("/"),
            model=os.getenv("LAYA_MODEL", "multilingual").strip(),
            model_version=os.getenv("LAYA_MODEL_VERSION", "").strip(),
            api_key=os.getenv("LAYA_API_KEY", ""),
            timeout_seconds=float(os.getenv("LAYA_TIMEOUT_SECONDS", "4")),
            max_len=int(os.getenv("LAYA_MAX_LEN", "8192")),
        )


class LayaProvider:
    name = "laya"

    def __init__(self, settings: LayaSettings | None = None, *, transport: httpx.BaseTransport | None = None):
        self.settings = settings if settings is not None else LayaSettings.from_env()
        self.transport = transport

    def model_version(self) -> str:
        return self.settings.model_version or "laya-no-configurado"

    def decide(self, state: DecisionState, questions: list[Question]) -> Decision:
        if not self.settings.base_url:
            raise ProviderNotAvailable("Configura LAYA_BASE_URL y LAYA_MODEL_VERSION para utilizar Laya")
        body = request_body(self.settings.model, state, questions)
        body["max_len"] = self.settings.max_len
        response = post_systemone("Laya", self.settings.base_url, body, api_key=self.settings.api_key,
                                  timeout=self.settings.timeout_seconds, transport=self.transport)
        if response.status_code != 200:
            raise ProviderFailure(FailureKind.UNAVAILABLE, "El servidor de Laya no está disponible", call=ProviderCall())
        try:
            result = response.json()
            if not isinstance(result, dict) or not isinstance(result.get("answers"), dict):
                raise ValueError("answers")
            usage = result.get("usage", {})
            if not isinstance(usage, dict):
                raise ValueError("usage")
            if usage.get("truncated") or usage.get("state_tokens_dropped", 0) or usage.get("truncated_questions"):
                raise ProviderFailure(FailureKind.REJECTED_INPUT, "Laya recortó el CV o sus preguntas. Revisa el documento manualmente",
                                      call=ProviderCall())
            answers = {}
            for q in questions:
                raw = result["answers"][q.key]
                if not isinstance(raw, dict) or raw.get("type", q.type.value) != q.type.value:
                    raise ValueError("tipo de respuesta")
                if q.type is QuestionType.CHOICE:
                    choice = raw["choice"]
                    if choice not in q.criteria:
                        raise ValueError("choice")
                    if "probabilities" in raw:
                        validate_distribution(raw["probabilities"], q.criteria)
                    # confidence es entropía normalizada en Laya, no probabilidad de la respuesta.
                    probability = raw.get("answer_confidence")
                    if probability is None:
                        probability = raw["probabilities"][choice]
                    answers[q.key] = Answer(choice=choice, probability=bounded_number(probability))
                else:
                    if "probabilities" in raw:
                        validate_distribution(raw["probabilities"], [str(i) for i in range(len(score_levels(q)))])
                    answers[q.key] = Answer(score=normalized_score(raw["score"], q))
            return Decision(answers=answers, model_version=self.model_version(), call=ProviderCall())
        except (KeyError, TypeError, ValueError):
            raise ProviderFailure(FailureKind.INVALID_RESPONSE, "Laya devolvió una respuesta incompleta o inválida",
                                  call=ProviderCall()) from None

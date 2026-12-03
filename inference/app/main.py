"""Servicio de inferencia: POST /v1/decide, GET /healthz y GET /metrics."""

from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Counter, Histogram, generate_latest
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.schemas import AnswerOut, DecideRequest, DecideResponse, ProblemOut
from app.domain.models import (
    DecisionState, FailureKind, ProviderCall, ProviderFailure, Question, QuestionType,
)
from app.domain.ports import DecisionProvider
from app.registry import index_providers, providers_from_env

log = logging.getLogger("uvicorn.error.inference")

UNKNOWN_PROVIDER_CODE = "unknown_provider"

_PROBLEM = {"content": {"application/problem+json": {"schema": {"$ref": "#/components/schemas/ProblemOut"}}}}
_DECIDE_RESPONSES = {
    200: {"headers": {"X-Model-Version": {"schema": {"type": "string"}},
                      "X-Request-ID": {"schema": {"type": "string"}}}},
    400: {**_PROBLEM, "description": "Proveedor desconocido (`unknown_provider`) o cuerpo ilegible (`invalid_request`)"},
    422: {**_PROBLEM, "description": "Petición inválida (`invalid_request`) o rechazada (`provider_rejected_input`)"},
    424: {**_PROBLEM, "description": "Acceso denegado (`provider_authentication_failed`) o saldo insuficiente "
                                     "(`provider_insufficient_credits`)"},
    429: {**_PROBLEM, "description": "Límite temporal (`provider_rate_limited`) o límite local de envíos "
                                     "(`provider_request_limit_reached`)"},
    500: {**_PROBLEM, "description": "Error inesperado del adaptador (`provider_internal_error`)"},
    501: {**_PROBLEM, "description": "Proveedor registrado sin configurar (`provider_not_configured`)"},
    502: {**_PROBLEM, "description": "Respuesta incompleta o inválida del proveedor (`provider_invalid_response`)"},
    503: {**_PROBLEM, "description": "Proveedor inaccesible o agotó el tiempo (`provider_unavailable`, reintentable)"},
}


def _problem(status: int, title: str, detail: str, code: str, retryable: bool) -> JSONResponse:
    """Errores en formato ProblemDetail (RFC 7807), igual que la API Java, con ``code`` y ``retryable``."""
    return JSONResponse(
        status_code=status,
        content=ProblemOut(title=title, status=status, detail=detail, code=code, retryable=retryable).model_dump(),
        media_type="application/problem+json",
    )


class InferenceAPI(FastAPI):
    def openapi(self) -> dict:
        if self.openapi_schema is None:
            schema = super().openapi()
            schema["components"]["schemas"]["ProblemOut"] = ProblemOut.model_json_schema()
        return self.openapi_schema


def create_app(providers: list[DecisionProvider] | None = None) -> FastAPI:
    registry_providers = index_providers(providers if providers is not None else providers_from_env())

    metrics = CollectorRegistry()
    decisions = Counter(
        "inference_decisions_total", "Decisiones por proveedor, versión y resultado",
        ["provider", "model_version", "outcome"], registry=metrics,
    )
    latency = Histogram(
        "inference_decision_seconds", "Latencia de decisión por proveedor y versión",
        ["provider", "model_version"], registry=metrics,
    )
    failures = Counter("inference_provider_failures_total", "Fallos por código de Worksy",
                       ["provider", "code"], registry=metrics)
    calls = Counter("inference_provider_requests_total", "Peticiones HTTP enviadas al proveedor",
                    ["provider"], registry=metrics)
    tokens = Counter("inference_provider_tokens_total", "Tokens comunicados por el proveedor",
                     ["provider", "direction"], registry=metrics)

    app = InferenceAPI(title="Worksy Inference", version="0.1.0")

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Los errores estándar de FastAPI pueden incluir íntegramente el cuerpo recibido.
        return _problem(422, "Petición inválida", "Revisa el proveedor, el estado y las preguntas de la solicitud",
                        "invalid_request", False)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
        if exc.status_code == 400 and request.url.path == "/v1/decide":
            return _problem(400, "Petición inválida", "El cuerpo debe ser JSON válido con codificación UTF-8",
                            "invalid_request", False)
        return await http_exception_handler(request, exc)

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok", "providers": sorted(registry_providers)}

    @app.get("/metrics")
    def prometheus() -> Response:
        return Response(generate_latest(metrics), media_type=CONTENT_TYPE_LATEST)

    @app.post("/v1/decide", response_model=DecideResponse, responses=_DECIDE_RESPONSES)
    def decide(body: DecideRequest, response: Response):
        provider = registry_providers.get(body.provider)
        if provider is None:
            return _problem(400, "Proveedor desconocido",
                            f"Proveedores disponibles: {', '.join(sorted(registry_providers))}",
                            UNKNOWN_PROVIDER_CODE, False)

        state = DecisionState(cv_text=body.state.cv_text, job_description=body.state.job_description)
        questions = [
            Question(key=k, type=QuestionType(q.type), instructions=q.instructions, criteria=q.criteria)
            for k, q in body.questions.items()
        ]

        start = time.perf_counter()
        run_id = uuid4().hex
        version = "desconocida"
        call: ProviderCall | None = None
        failure = None
        try:
            version = provider.model_version()
            decision = provider.decide(state, questions)
            call = decision.call
            result = DecideResponse(
                answers={k: AnswerOut(choice=a.choice, probability=a.probability, score=a.score)
                         for k, a in decision.answers.items()},
                model_version=decision.model_version,
                latency_ms=round((time.perf_counter() - start) * 1000),
            )
            version = result.model_version
        except ProviderFailure as exc:
            failure, call = exc, exc.call
        except Exception:
            failure = ProviderFailure(FailureKind.INTERNAL_ERROR, "El proveedor falló de forma inesperada. Revisa el CV manualmente")
        elapsed = time.perf_counter() - start
        outcome = "ok"
        if failure:
            outcome = "unavailable" if failure.kind is FailureKind.NOT_CONFIGURED else "error"
            failures.labels(provider.name, failure.kind.code).inc()
        latency.labels(provider.name, version).observe(elapsed)
        decisions.labels(provider.name, version, outcome).inc()
        if call is not None:
            calls.labels(provider.name).inc()
            for direction, count in (("input", call.input_tokens), ("output", call.output_tokens)):
                if count is not None:
                    tokens.labels(provider.name, direction).inc(count)
        log.log(logging.WARNING if failure else logging.INFO,
                "inference run_id=%s utc=%s provider=%s model=%s outcome=%s code=%s latency_ms=%d",
                run_id, datetime.now(timezone.utc).isoformat(), provider.name, version, outcome,
                failure.kind.code if failure else "ok", round(elapsed * 1000))
        if failure:
            kind = failure.kind
            title = "Proveedor no disponible" if kind is FailureKind.NOT_CONFIGURED else "Error del proveedor"
            problem = _problem(kind.status, title, str(failure), kind.code, kind.retryable)
            problem.headers["X-Request-ID"] = run_id
            if failure.retry_after is not None:
                problem.headers["Retry-After"] = str(failure.retry_after)
            return problem
        response.headers["X-Request-ID"] = run_id
        response.headers["X-Model-Version"] = version
        return result

    return app


app = create_app()

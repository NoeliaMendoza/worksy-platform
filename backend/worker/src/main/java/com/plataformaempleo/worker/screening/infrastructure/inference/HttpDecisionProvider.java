package com.plataformaempleo.worker.screening.infrastructure.inference;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.plataformaempleo.worker.screening.domain.model.Criterion;
import com.plataformaempleo.worker.screening.domain.model.RequirementRubric;
import com.plataformaempleo.worker.screening.domain.model.Decision;
import com.plataformaempleo.worker.screening.domain.model.ScreeningFailure;
import com.plataformaempleo.worker.screening.domain.port.out.DecisionProvider;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/**
 * Cliente del servicio de inferencia (POST /v1/decide). Contrato de la sección 7 del diseño:
 * cada criterio es una pregunta {@code choice} y sus opciones son las de la vacante.
 * <ul>
 *   <li>Tiempo límite de 5 s por llamada (lo fija el RestClient).</li>
 *   <li>Hasta 3 intentos con espera creciente y aleatoria (sección 5, paso 6).</li>
 *   <li>ProblemDetail indica si procede otro intento. Para respuestas antiguas se usa el estado HTTP.</li>
 * </ul>
 */
public class HttpDecisionProvider implements DecisionProvider {

    public static final int MAX_ATTEMPTS = 3;
    private static final Logger log = LoggerFactory.getLogger(HttpDecisionProvider.class);

    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    record Question(String type, String instructions, Map<String, String> criteria) {
    }

    record State(@JsonProperty("cv_text") String cvText, @JsonProperty("job_description") String jobDescription) {
    }

    record DecideRequest(String provider, State state, Map<String, Question> questions) {
    }

    record AnswerOut(String choice, Double probability, Double score) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Problem(Boolean retryable) { }

    record DecideResponse(Map<String, AnswerOut> answers, @JsonProperty("model_version") String modelVersion,
                          @JsonProperty("latency_ms") Integer latencyMs) {
    }

    private final RestClient http;
    private final Duration baseBackoff;

    public HttpDecisionProvider(RestClient http, Duration baseBackoff) {
        this.http = http;
        this.baseBackoff = baseBackoff;
    }

    @Override
    public Decision decide(String provider, String cvText, String jobDescription, List<Criterion> criteria) {
        DecideRequest body = new DecideRequest(provider, new State(cvText, jobDescription), questions(criteria));
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                ResponseEntity<DecideResponse> response = http.post().uri("/v1/decide")
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(body)
                        .retrieve()
                        .toEntity(DecideResponse.class);
                return toDecision(response);
            } catch (RestClientResponseException e) {
                int status = e.getStatusCode().value();
                if (!retryable(e)) {
                    String code = switch (status) {
                        case 501 -> "INFERENCE_NOT_CONFIGURED";
                        case 502 -> "INFERENCE_INVALID_RESPONSE";
                        default -> "INFERENCE_REJECTED";
                    };
                    throw ScreeningFailure.permanent(code, "Inferencia rechazó la solicitud (" + status + ")");
                }
                log.warn("Inferencia con error {} (intento {}/{})", e.getStatusCode().value(), attempt, MAX_ATTEMPTS);
                if (attempt < MAX_ATTEMPTS) {
                    pause(attempt);
                }
            } catch (RestClientException e) {
                log.warn("Inferencia no disponible (intento {}/{})", attempt, MAX_ATTEMPTS);
                if (attempt < MAX_ATTEMPTS) {
                    pause(attempt);
                }
            }
        }
        throw new ScreeningFailure("INFERENCE_UNAVAILABLE", "El servicio de inferencia no respondió tras " + MAX_ATTEMPTS
                + " intentos", true, null);
    }

    private static boolean retryable(RestClientResponseException error) {
        try {
            Problem problem = error.getResponseBodyAs(Problem.class);
            if (problem != null && problem.retryable() != null) return problem.retryable();
        } catch (RestClientException | IllegalStateException ignored) {
            // Una pasarela o una versión anterior puede responder sin ProblemDetail.
        }
        return error.getStatusCode().is5xxServerError() && error.getStatusCode().value() != 501;
    }

    /** Espera creciente con variación aleatoria ("full jitter") para no sincronizar reintentos de varias réplicas. */
    private void pause(int attempt) {
        long cap = baseBackoff.toMillis() * (1L << (attempt - 1));
        long wait = ThreadLocalRandom.current().nextLong(cap / 2, cap + 1);
        try {
            Thread.sleep(wait);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw ScreeningFailure.transientFailure("Interrumpido mientras esperaba para reintentar", e);
        }
    }

    static Map<String, Question> questions(List<Criterion> criteria) {
        Map<String, Question> questions = new LinkedHashMap<>();
        for (Criterion c : criteria) {
            Map<String, String> options = new LinkedHashMap<>();
            if (c.requirement() != null) {
                options.putAll(RequirementRubric.options(c));
            } else if (c.kind() == Criterion.Kind.YES_NO) {
                // Convención del contrato: la primera opción es la afirmativa y describe la evidencia buscada.
                options.put(c.options().get(0), c.label());
                options.put(c.options().get(1), "Sin evidencia en el CV");
            } else {
                c.options().forEach(o -> options.put(o, o));
            }
            questions.put(c.key(), new Question("choice", c.question(), options));
        }
        return questions;
    }

    private static Decision toDecision(ResponseEntity<DecideResponse> response) {
        DecideResponse body = response.getBody();
        if (body == null || body.answers() == null) {
            throw ScreeningFailure.permanent("INFERENCE_INVALID_RESPONSE", "Respuesta vacía del servicio de inferencia");
        }
        Map<String, Decision.Answer> answers = new LinkedHashMap<>();
        body.answers().forEach((key, a) -> {
            if (a == null || a.choice() == null || a.probability() == null || !Double.isFinite(a.probability())
                    || a.probability() < 0 || a.probability() > 1) {
                throw ScreeningFailure.permanent("INFERENCE_INVALID_RESPONSE", "Respuesta de criterio inválida");
            }
            answers.put(key, new Decision.Answer(a.choice(), a.probability()));
        });
        String header = response.getHeaders().getFirst("X-Model-Version");
        String version = header != null ? header : body.modelVersion();
        return new Decision(answers, version == null ? "desconocida" : version,
                body.latencyMs() == null ? 0 : body.latencyMs());
    }
}

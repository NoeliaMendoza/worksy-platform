package com.plataformaempleo.worker.screening.domain.model;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.LinkedHashMap;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;

/**
 * Resultado de una preselección: puntuación por criterio, puntuación global y confianza.
 * No decide nada sobre la persona: ordena y señala dudas para la revisión humana.
 *
 * <ul>
 *   <li>Puntuación de un criterio: favorabilidad de la opción elegida (1 = la más favorable).</li>
 *   <li>Media clásica en v1. En v2, media ponderada de requisitos evaluables y cobertura separada.</li>
 *   <li>Confianza: media de las probabilidades del proveedor.</li>
 *   <li>En v2 también requieren revisión las dudas documentales y los obligatorios pendientes.</li>
 * </ul>
 */
public record ScreeningOutcome(List<CriterionResult> results, Double overallScore, double confidence,
                               boolean needsReview, String modelVersion, CvEvidence evidence, String formulaVersion,
                               Double coverage, Integer requiredPending) {

    public ScreeningOutcome(List<CriterionResult> results, double overallScore, double confidence,
                            boolean needsReview, String modelVersion) {
        this(results, overallScore, confidence, needsReview, modelVersion, null, "choice-mean-v1", null, null);
    }

    public ScreeningOutcome withEvidence(String extractedText, List<Criterion> criteria) {
        return new ScreeningOutcome(results, overallScore, confidence, needsReview, modelVersion,
                CvEvidence.collect(extractedText, criteria), formulaVersion, coverage, requiredPending);
    }

    public record CriterionResult(String questionKey, String choice, double probability, Double score, int latencyMs,
                                  Assessment assessment) {
        CriterionResult(String key, String choice, double probability, double score, int latencyMs) {
            this(key, choice, probability, score, latencyMs, null);
        }
    }

    public ScreeningOutcome {
        results = List.copyOf(results);
    }

    public static ScreeningOutcome of(List<Criterion> criteria, Decision decision, double reviewThreshold) {
        Objects.requireNonNull(decision, "decision");
        if (criteria.isEmpty()) {
            throw new IllegalArgumentException("La vacante no tiene criterios");
        }
        List<CriterionResult> results = new ArrayList<>();
        for (Criterion c : criteria) {
            Decision.Answer answer = decision.answers().get(c.key());
            if (answer == null) {
                throw new IllegalArgumentException("El proveedor no respondió el criterio " + c.key());
            }
            Double score = c.favorability(answer.choice());
            if (score == null) {
                throw new IllegalArgumentException("El proveedor respondió una opción inexistente en " + c.key());
            }
            results.add(new CriterionResult(c.key(), answer.choice(), clamp(answer.probability()), score,
                    decision.latencyMs()));
        }
        double overall = results.stream().mapToDouble(CriterionResult::score).average().orElse(0);
        double confidence = results.stream().mapToDouble(CriterionResult::probability).average().orElse(0);
        return new ScreeningOutcome(results, round(overall), round(confidence), confidence < reviewThreshold,
                decision.modelVersion());
    }

    public static ScreeningOutcome evaluate(List<Criterion> criteria, Decision decision, double threshold,
                                            CvEvidence evidence, String provider) {
        if (criteria.stream().noneMatch(c -> c.requirement() != null)) {
            var old = of(criteria, decision, threshold);
            return new ScreeningOutcome(old.results, old.overallScore, old.confidence, old.needsReview,
                    old.modelVersion, evidence, old.formulaVersion, null, null);
        }
        var items = new ArrayList<RequirementScore.Item>();
        var results = new ArrayList<CriterionResult>();
        var excerpts = new LinkedHashMap<String, List<CvEvidence.Snippet>>();
        double probabilitySum = 0;
        boolean review = false;
        for (var c : criteria) {
            var a = decision.answers().get(c.key());
            if (a == null || !Double.isFinite(a.probability()) || a.probability() < 0 || a.probability() > 1) {
                throw new IllegalArgumentException("Respuesta inválida para " + c.key());
            }
            List<CvEvidence.Snippet> snippets = evidence.forCriterion(c.key());
            Assessment assessment = null;
            Double score;
            if (c.requirement() != null) {
                var finding = RequirementRubric.interpret(c, snippets, a.choice(), provider);
                assessment = evidence.incomplete().contains(c.key()) ? Assessment.UNKNOWN : finding.assessment();
                snippets = finding.snippets();
                score = assessment.score;
                items.add(new RequirementScore.Item(c.requirement().weight(), c.requirement().required(), assessment));
                probabilitySum += a.probability();
                review |= assessment == Assessment.UNKNOWN || a.probability() < threshold;
            } else {
                score = c.favorability(a.choice());
                if (score == null) throw new IllegalArgumentException("Opción inexistente para " + c.key());
            }
            excerpts.put(c.key(), snippets);
            results.add(new CriterionResult(c.key(), a.choice(), a.probability(), score, decision.latencyMs(), assessment));
        }
        var aggregate = RequirementScore.of(items);
        return new ScreeningOutcome(results, aggregate.match(), round(probabilitySum / items.size()),
                review || aggregate.requiredPending() > 0, decision.modelVersion(),
                new CvEvidence(CvEvidence.REQUIREMENT_METHOD, evidence.sourceTextSha256(), excerpts),
                RequirementScore.VERSION, aggregate.coverage(), aggregate.requiredPending());
    }

    private static double clamp(double v) {
        return Math.max(0, Math.min(1, v));
    }

    private static double round(double v) {
        return Math.round(v * 10_000) / 10_000.0;
    }
}

package com.plataformaempleo.api.screening.domain.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;

/** Resultado visible para la empresa mientras el candidato mantiene su consentimiento. */
public record RankingResult(UUID applicationId, String fullName, String email, String headline, String location,
                            Instant appliedAt, ScreeningRequest.Status status, String modelVersion,
                            BigDecimal overallScore, BigDecimal confidence, List<Answer> answers,
                            Decision decision, String formulaVersion, BigDecimal evidenceCoverage, Integer requiredPending,
                            String provider, Instant evaluatedAt) {
    public enum Decision { preseleccionado, en_espera, descartado }

    public record Answer(String criterionId, String answer, BigDecimal score, BigDecimal probability, Evidence evidence,
                         Assessment assessment) { }

    public record Review(String kind, String criterionId, String value, String note, UUID reviewerId,
                         String reviewerEmail, Instant at) { }

    public record Evidence(String method, String sourceTextSha256, List<Snippet> snippets) {
        public Evidence {
            snippets = List.copyOf(snippets);
        }

        @Override
        public String toString() { return "Evidence[method=" + method + ", snippets=" + snippets.size() + "]"; }
    }

    public record Snippet(String text, int startOffset, int endOffset) {
        @Override
        public String toString() { return "Snippet[startOffset=" + startOffset + ", endOffset=" + endOffset + "]"; }
    }

    public boolean analyzed() {
        return (status == ScreeningRequest.Status.COMPLETED || status == ScreeningRequest.Status.NEEDS_REVIEW)
                && confidence != null && (overallScore != null || evidenceCoverage != null);
    }
}

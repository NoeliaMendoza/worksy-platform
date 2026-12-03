package com.plataformaempleo.common.domain;

import java.util.Arrays;
import java.util.List;

/** Rúbrica profesional que comparten la vacante y el consumidor de preselecciones. */
public record RequirementSpec(String description, Competency competencyType, Boolean required, int weight,
                              String evidenceRequired, Integer minimumMonths) {
    public enum Competency { TECHNICAL, EXPERIENCE, EDUCATION, CERTIFICATION, LANGUAGE, OTHER }

    public enum Assessment {
        MET("Cumple", 1.0), PARTIAL("Cumple parcialmente", 0.5),
        NOT_MET("No cumple", 0.0), UNKNOWN("Sin evidencia suficiente", null);

        public final String label;
        public final Double score;

        Assessment(String label, Double score) {
            this.label = label;
            this.score = score;
        }
    }

    public static final List<String> OPTIONS = Arrays.stream(Assessment.values()).map(a -> a.label).toList();

    public RequirementSpec {
        description = clean(description);
        evidenceRequired = clean(evidenceRequired);
        if (description.isEmpty() || evidenceRequired.isEmpty() || description.length() > 500
                || evidenceRequired.length() > 500 || competencyType == null || required == null
                || weight < 1 || weight > 100 || (minimumMonths != null
                && (competencyType != Competency.EXPERIENCE || minimumMonths < 1 || minimumMonths > 600))) {
            throw new DomainException("vacancy.criterion.invalid", "Completa el requisito, la evidencia y un peso entre 1 y 100. "
                    + "El mínimo de experiencia, si se indica, debe ser de 1 a 600 meses.");
        }
    }

    private static String clean(String value) { return value == null ? "" : value.strip(); }
}

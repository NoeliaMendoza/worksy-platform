package com.plataformaempleo.worker.screening.domain.model;

import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import java.util.List;

public record RequirementScore(Double match, double coverage, int requiredPending) {
    public static final String VERSION = "requirements-v2";
    public record Item(int weight, boolean required, Assessment assessment) { }

    public static RequirementScore of(List<Item> items) {
        int total = 0, evaluated = 0, pending = 0;
        double points = 0;
        for (Item item : items) {
            total += item.weight();
            if (item.required() && item.assessment() != Assessment.MET) pending++;
            if (item.assessment().score != null) {
                evaluated += item.weight();
                points += item.weight() * item.assessment().score;
            }
        }
        if (total == 0) throw new IllegalArgumentException("Se necesita al menos un requisito ponderado");
        return new RequirementScore(evaluated == 0 ? null : round(points / evaluated),
                round((double) evaluated / total), pending);
    }

    private static double round(double value) { return Math.round(value * 10_000) / 10_000.0; }
}

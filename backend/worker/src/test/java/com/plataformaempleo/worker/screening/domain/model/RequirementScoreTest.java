package com.plataformaempleo.worker.screening.domain.model;

import static org.assertj.core.api.Assertions.assertThat;
import static com.plataformaempleo.common.domain.RequirementSpec.Assessment.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class RequirementScoreTest {
    @Test
    void separaPesoCoberturaYRevisionDelObligatorio() {
        var results = List.of(new RequirementScore.Item(3, true, MET), new RequirementScore.Item(1, false, PARTIAL),
                new RequirementScore.Item(4, true, UNKNOWN));
        var score = RequirementScore.of(results);
        assertThat(score.match()).isEqualTo(.875);
        assertThat(score.coverage()).isEqualTo(.5);
        assertThat(score.requiredPending()).isEqualTo(1);
        assertThat(RequirementScore.of(results.reversed())).isEqualTo(score);
        assertThat(RequirementScore.of(results.stream()
                .map(r -> new RequirementScore.Item(2*r.weight(), r.required(), r.assessment())).toList())).isEqualTo(score);
    }

    @Test
    void distingueUnaIncompatibilidadDeLaAusenciaDeEvidencia() {
        var missing = RequirementScore.of(List.of(new RequirementScore.Item(1, true, UNKNOWN)));
        assertThat(missing.match()).isNull();
        assertThat(missing.coverage()).isZero();
        var conflict = RequirementScore.of(List.of(new RequirementScore.Item(1, true, NOT_MET)));
        assertThat(conflict.match()).isZero();
        assertThat(conflict.coverage()).isOne();
        assertThat(conflict.requiredPending()).isOne();
    }
}

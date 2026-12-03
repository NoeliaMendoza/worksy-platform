package com.plataformaempleo.worker.screening.domain.model;

import com.plataformaempleo.common.domain.RequirementSpec;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequirementRubricTest {
    private Criterion requirement(String label, Integer minimum) {
        return new Criterion("q1", label, "¿Declara experiencia profesional con " + label + "?",
                Criterion.Kind.REQUIREMENT, RequirementSpec.OPTIONS, new RequirementSpec("Desarrollo profesional",
                RequirementSpec.Competency.EXPERIENCE, true, 3, "Tarea profesional documentada", minimum));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
          Java|Tengo tres años de experiencia desarrollando aplicaciones Java.|Sí|MET
          Java|Estoy aprendiendo Java.|Sí|PARTIAL
          Java|No tengo experiencia profesional con Java.|No|NOT_MET
          Java|No tengo experiencia profesional con Java.|Sí|UNKNOWN
          Java|Utilicé Java durante un proyecto universitario.|Sí|PARTIAL
          Spring Boot|Tengo cinco años de experiencia laboral, pero solo tres meses con Spring Boot.|Sí|PARTIAL
          Java|Java.|Sí|UNKNOWN
          Java|No tengo experiencia con Java. Desarrollé una aplicación con Java.|No|UNKNOWN
          Spring Boot|Cinco años de experiencia laboral y Spring Boot.|Sí|UNKNOWN
          """)
    void contrastaLaOpcionDelProveedorConTextoLiteral(String label, String text, String choice, Assessment expected) {
        var c = requirement(label, 12);
        var snippets = CvEvidence.collect(text, List.of(c)).forCriterion(c.key());
        assertThat(RequirementRubric.options(c)).containsKey(choice);
        var finding = RequirementRubric.interpret(c, snippets, choice, "laya");
        assertThat(finding.assessment()).isEqualTo(expected);
        assertThat(finding.snippets()).allSatisfy(s ->
                assertThat(text.substring(s.startOffset(), s.endOffset())).isEqualTo(s.text()));
    }

    @Test
    void ausenciasBaselineYOpcionesInexistentes() {
        var c = requirement("Java", null);
        var noJava = CvEvidence.collect("Desarrollé aplicaciones JavaScript.", List.of(c)).forCriterion("q1");
        assertThat(noJava).isEmpty();
        assertThat(RequirementRubric.interpret(c, noJava, "Sí", "jev").assessment()).isEqualTo(Assessment.UNKNOWN);
        var java = CvEvidence.collect("Desarrollé aplicaciones Java.", List.of(c)).forCriterion("q1");
        assertThat(RequirementRubric.interpret(c, java, "Sí", "baseline").assessment()).isEqualTo(Assessment.UNKNOWN);
        assertThatThrownBy(() -> RequirementRubric.interpret(c, java, "opción inexistente", "laya")).isInstanceOf(IllegalArgumentException.class);
    }
}

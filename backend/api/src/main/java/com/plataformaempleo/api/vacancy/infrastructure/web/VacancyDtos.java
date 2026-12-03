package com.plataformaempleo.api.vacancy.infrastructure.web;

import com.plataformaempleo.api.vacancy.domain.model.Criterion;
import com.plataformaempleo.common.domain.RequirementSpec;
import com.plataformaempleo.api.vacancy.domain.model.Vacancy;
import com.plataformaempleo.api.vacancy.domain.model.OfferDetails;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/** Contratos JSON de vacantes. Las reglas de negocio las valida el dominio. */
final class VacancyDtos {

    private VacancyDtos() {
    }

    @Schema(name = "VacancyRequest", description = "Contenido editable de una vacante (solo en borrador)")
    record VacancyRequest(
            @Schema(example = "Desarrollador/a backend Java") String title,
            @Schema(example = "Buscamos una persona para el equipo de pagos...") @Size(max = 50_000) String description,
            @Schema(example = "Lima") String location,
            @Schema(example = "HIBRIDO") @NotNull Vacancy.Modality modality,
            @Valid @Size(max = Vacancy.MAX_CRITERIA) List<CriterionRequest> criteria,
            @Schema(description = "Condiciones públicas de empleo; salario opcional. Para publicar: contrato, jornada, responsabilidades y requisitos. Ausente en vacantes antiguas.") OfferDetails offer) {

        Vacancy.Content toContent() {
            List<Vacancy.CriterionInput> inputs = criteria == null ? List.of()
                    : criteria.stream().map(c -> new Vacancy.CriterionInput(c.label(), c.question(), c.kind(), c.options(), c.requirement())).toList();
            var base = Vacancy.Content.of(title, description, location, modality, inputs);
            return new Vacancy.Content(base.title(), base.description(), base.location(), base.modality(), base.criteria(), offer);
        }
    }

    @Schema(name = "CriterionRequest")
    record CriterionRequest(
            @Schema(example = "Spring Boot") String label,
            @Schema(example = "¿Tiene experiencia profesional con Spring Boot?") String question,
            @Schema(example = "YES_NO") @NotNull Criterion.Kind kind,
            @Schema(description = "Opciones ordenadas para CHOICE") List<String> options,
            @Schema(description = "Rúbrica de REQUIREMENT, con prioridad, peso y evidencia que se debe contrastar") RequirementSpec requirement) {
    }

    @Schema(name = "Criterion")
    record CriterionResponse(String key, String label, String question, Criterion.Kind kind, List<String> options, RequirementSpec requirement) {
        static CriterionResponse from(Criterion c) {
            return new CriterionResponse(c.key(), c.label(), c.question(), c.kind(), c.options(), c.requirement());
        }
        static CriterionResponse publicSummary(Criterion c) {
            return new CriterionResponse(c.key(), c.label(), c.question(), c.kind(), c.options(), null);
        }
    }

    @Schema(name = "CompanyVacancy", description = "Vacante vista por su empresa")
    record CompanyVacancyResponse(UUID id, String title, String description, String location, Vacancy.Modality modality,
                                  Vacancy.Status status, List<CriterionResponse> criteria, Instant createdAt,
                                  Instant updatedAt, Instant publishedAt, Instant closedAt, OfferDetails offer) {
        static CompanyVacancyResponse from(Vacancy v) {
            var c = v.content();
            return new CompanyVacancyResponse(v.id(), c.title(), c.description(), c.location(), c.modality(), v.status(),
                    c.criteria().stream().map(CriterionResponse::from).toList(), v.createdAt(), v.updatedAt(),
                    v.publishedAt(), v.closedAt(), c.offer());
        }
    }

    @Schema(name = "PublicVacancySummary", description = "Vacante publicada en la lista pública")
    record PublicSummary(UUID id, String title, String companyName, String location, Vacancy.Modality modality,
                         Instant publishedAt, OfferDetails.ContractType contractType, OfferDetails.WorkSchedule workSchedule,
                         String experienceLevel, BigDecimal salaryMin, BigDecimal salaryMax, String currency,
                         OfferDetails.SalaryPeriod salaryPeriod) {
    }

    @Schema(name = "PublicVacancy", description = "Vacante publicada con descripción y condiciones públicas de empleo")
    record PublicDetail(UUID id, String title, String companyName, String description, String location,
                        Vacancy.Modality modality, Instant publishedAt, List<CriterionResponse> criteria, OfferDetails offer) {
    }
}

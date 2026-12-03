package com.plataformaempleo.api.vacancy.infrastructure.web;

import com.plataformaempleo.api.shared.infrastructure.web.CurrentActor;
import com.plataformaempleo.api.vacancy.application.VacancyService;
import com.plataformaempleo.api.vacancy.application.VacancyService.PublishedVacancy;
import com.plataformaempleo.api.vacancy.domain.model.OfferDetails;
import com.plataformaempleo.api.vacancy.domain.model.Vacancy;
import com.plataformaempleo.api.vacancy.domain.port.out.PublicVacancySearchQuery;
import com.plataformaempleo.api.vacancy.infrastructure.web.VacancyDtos.CompanyVacancyResponse;
import com.plataformaempleo.api.vacancy.infrastructure.web.VacancyDtos.CriterionResponse;
import com.plataformaempleo.api.vacancy.infrastructure.web.VacancyDtos.PublicDetail;
import com.plataformaempleo.api.vacancy.infrastructure.web.VacancyDtos.PublicSummary;
import com.plataformaempleo.api.vacancy.infrastructure.web.VacancyDtos.VacancyRequest;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Adaptadores de entrada REST para vacantes: lista pública y gestión de la empresa. */
final class VacancyControllers {

    private VacancyControllers() {
    }

    @RestController
    @RequestMapping("/api/v1/vacancies")
    @Tag(name = "Vacantes públicas", description = "Vacantes publicadas, visibles sin iniciar sesión")
    static class PublicVacancyController {

        private final VacancyService service;

        PublicVacancyController(VacancyService service) {
            this.service = service;
        }

        @GetMapping
        @Operation(summary = "Vacantes publicadas", description = "Sin parámetros conserva la lista histórica de hasta 100. Con filtros o paginación, busca en todas las vacantes publicadas y devuelve el total en X-Total-Count. El salario exige moneda, período y al menos un importe; compara rangos que se solapan.")
        @ApiResponse(responseCode = "200", description = "Lista de vacantes publicadas",
                headers = @Header(name = "X-Total-Count", description = "Total de coincidencias cuando se usan filtros o paginación"))
        @ApiResponse(responseCode = "400", description = "Filtros o paginación no válidos")
        ResponseEntity<List<PublicSummary>> list(
                @Parameter(description = "Palabras en puesto, empresa, descripción o requisitos (máximo 120 caracteres)") @RequestParam(required = false) String q,
                @Parameter(description = "Ciudad o ubicación (máximo 100 caracteres)") @RequestParam(required = false) String ubicacion,
                @RequestParam(required = false) Vacancy.Modality modalidad,
                @RequestParam(required = false) OfferDetails.ContractType contrato,
                @Parameter(description = "Texto de experiencia publicado (máximo 120 caracteres)") @RequestParam(required = false) String experiencia,
                @Parameter(description = "Publicadas desde este instante ISO 8601") @RequestParam(required = false) Instant desde,
                @Parameter(description = "Moneda ISO del salario") @RequestParam(required = false) String moneda,
                @RequestParam(required = false) OfferDetails.SalaryPeriod periodo,
                @RequestParam(required = false) BigDecimal salarioMin,
                @RequestParam(required = false) BigDecimal salarioMax,
                @RequestParam(required = false) PublicVacancySearchQuery.Order orden,
                @Parameter(description = "Página desde 1") @RequestParam(required = false) Integer pagina,
                @Parameter(description = "Resultados por página, de 1 a 100") @RequestParam(required = false) Integer tamano) {
            if (q == null && ubicacion == null && modalidad == null && contrato == null && experiencia == null
                    && desde == null && moneda == null && periodo == null && salarioMin == null && salarioMax == null
                    && orden == null && pagina == null && tamano == null) {
                return ResponseEntity.ok(service.listPublished().stream().map(PublicVacancyController::summary).toList());
            }
            var filter = new PublicVacancySearchQuery.Filter(q, ubicacion, modalidad, contrato, experiencia, desde,
                    moneda, periodo, salarioMin, salarioMax, orden == null ? PublicVacancySearchQuery.Order.RECIENTES : orden,
                    pagina == null ? 1 : pagina, tamano == null ? 12 : tamano);
            var page = service.searchPublished(filter);
            return ResponseEntity.ok().header("X-Total-Count", Long.toString(page.total()))
                    .header("Access-Control-Expose-Headers", "X-Total-Count")
                    .body(page.items().stream().map(PublicVacancyController::summary).toList());
        }

        @GetMapping("/{id}")
        @Operation(summary = "Detalle de una vacante publicada", description = "Incluye las preguntas con las que se evaluará cada CV.")
        @ApiResponse(responseCode = "404", description = "No existe o no está publicada")
        @ApiResponse(responseCode = "410", description = "La vacante fue publicada y posteriormente cerrada")
        PublicDetail get(@PathVariable UUID id) {
            PublishedVacancy p = service.getPublished(id);
            var v = p.vacancy();
            var c = v.content();
            return new PublicDetail(v.id(), c.title(), p.companyName(), c.description(), c.location(), c.modality(),
                    v.publishedAt(), c.criteria().stream().map(CriterionResponse::publicSummary).toList(), c.offer());
        }

        private static PublicSummary summary(PublishedVacancy p) {
            var v = p.vacancy();
            var offer = v.content().offer();
            return new PublicSummary(v.id(), v.content().title(), p.companyName(), v.content().location(),
                    v.content().modality(), v.publishedAt(), offer == null ? null : offer.contractType(),
                    offer == null ? null : offer.workSchedule(), offer == null ? null : offer.experienceLevel(),
                    offer == null ? null : offer.salaryMin(), offer == null ? null : offer.salaryMax(),
                    offer == null ? null : offer.currency(), offer == null ? null : offer.salaryPeriod());
        }

        private static PublicSummary summary(PublicVacancySearchQuery.Summary p) {
            return new PublicSummary(p.id(), p.title(), p.companyName(), p.location(), p.modality(), p.publishedAt(),
                    p.contractType(), p.workSchedule(), p.experienceLevel(), p.salaryMin(), p.salaryMax(), p.currency(), p.salaryPeriod());
        }
    }

    @RestController
    @RequestMapping("/api/v1/companies/me/vacancies")
    @Tag(name = "Vacantes de la empresa", description = "Crear, editar, publicar y cerrar vacantes")
    static class CompanyVacancyController {

        private final VacancyService service;

        CompanyVacancyController(VacancyService service) {
            this.service = service;
        }

        @GetMapping
        @Operation(summary = "Vacantes de la empresa", security = @SecurityRequirement(name = "bearer"))
        List<CompanyVacancyResponse> list(@AuthenticationPrincipal Jwt jwt) {
            return service.listForCompany(CurrentActor.from(jwt)).stream().map(CompanyVacancyResponse::from).toList();
        }

        @PostMapping
        @Operation(summary = "Crear una vacante en borrador", security = @SecurityRequirement(name = "bearer"))
        @ApiResponse(responseCode = "201", description = "Vacante creada")
        @ApiResponse(responseCode = "400", description = "Datos o criterios no válidos")
        @ApiResponse(responseCode = "403", description = "La cuenta no pertenece a una empresa")
        ResponseEntity<CompanyVacancyResponse> create(@AuthenticationPrincipal Jwt jwt,
                                                      @Valid @RequestBody VacancyRequest body) {
            var created = service.create(CurrentActor.from(jwt), body.toContent());
            return ResponseEntity.created(URI.create("/api/v1/companies/me/vacancies/" + created.id()))
                    .body(CompanyVacancyResponse.from(created));
        }

        @GetMapping("/{id}")
        @Operation(summary = "Vacante de la empresa", security = @SecurityRequirement(name = "bearer"))
        @ApiResponse(responseCode = "404", description = "No existe en esta empresa")
        CompanyVacancyResponse get(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
            return CompanyVacancyResponse.from(service.getForCompany(CurrentActor.from(jwt), id));
        }

        @PutMapping("/{id}")
        @Operation(summary = "Editar una vacante en borrador", security = @SecurityRequirement(name = "bearer"))
        @ApiResponse(responseCode = "400", description = "Datos no válidos o la vacante ya no está en borrador")
        CompanyVacancyResponse update(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                      @Valid @RequestBody VacancyRequest body) {
            return CompanyVacancyResponse.from(service.update(CurrentActor.from(jwt), id, body.toContent()));
        }

        @PostMapping("/{id}/publish")
        @Operation(summary = "Publicar una vacante", description = "Necesita al menos un criterio.",
                security = @SecurityRequirement(name = "bearer"))
        CompanyVacancyResponse publish(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
            return CompanyVacancyResponse.from(service.publish(CurrentActor.from(jwt), id));
        }

        @PostMapping("/{id}/close")
        @Operation(summary = "Cerrar una vacante publicada", security = @SecurityRequirement(name = "bearer"))
        CompanyVacancyResponse close(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
            return CompanyVacancyResponse.from(service.close(CurrentActor.from(jwt), id));
        }
    }
}

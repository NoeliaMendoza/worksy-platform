package com.plataformaempleo.api.screening.infrastructure.web;

import com.plataformaempleo.api.screening.application.RankingService;
import com.plataformaempleo.api.screening.domain.model.RankingResult;
import com.plataformaempleo.api.shared.infrastructure.web.CurrentActor;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import java.util.UUID;
import java.util.List;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/companies/me/vacancies/{id}/ranking")
class RankingController {
    private final RankingService service;
    RankingController(RankingService service) { this.service = service; }

    record DecisionBody(RankingResult.Decision decision) { }
    record ReviewBody(@NotNull Assessment assessment, @NotBlank @Size(max = 1500) String note) { }

    @PostMapping("/{applicationId}/criteria/{criterionId}/reviews")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Registrar una valoración humana del criterio con su justificación", security = @SecurityRequirement(name = "bearer"))
    void review(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @PathVariable UUID applicationId,
                @PathVariable String criterionId, @Valid @RequestBody ReviewBody body) {
        service.review(CurrentActor.from(jwt), id, applicationId, criterionId, body.assessment(), body.note());
    }

    @GetMapping("/{applicationId}/reviews")
    @Operation(summary = "Consultar el historial de valoraciones y decisiones del equipo", security = @SecurityRequirement(name = "bearer"))
    List<RankingResult.Review> reviews(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @PathVariable UUID applicationId) {
        return service.history(CurrentActor.from(jwt), id, applicationId);
    }

    @GetMapping
    @Operation(summary = "Ranking y fragmentos del texto extraído del CV",
            description = "Incluye proveedor, fecha, fórmula, cobertura y pasajes literales con posiciones UTF-16 y SHA-256 del texto extraído. "
                    + "requirements-v2 devuelve puntuación nula cuando no hay requisitos evaluables. Solo con consentimiento actual.",
            security = @SecurityRequirement(name = "bearer"))
    RankingService.Ranking get(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.get(CurrentActor.from(jwt), id);
    }

    @PutMapping("/{applicationId}/decision")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void decide(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @PathVariable UUID applicationId,
                @RequestBody DecisionBody body) {
        service.decide(CurrentActor.from(jwt), id, applicationId, body.decision());
    }
}

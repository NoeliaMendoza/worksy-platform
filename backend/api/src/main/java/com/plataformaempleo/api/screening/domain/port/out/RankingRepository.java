package com.plataformaempleo.api.screening.domain.port.out;

import com.plataformaempleo.api.screening.domain.model.RankingResult;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface RankingRepository {
    List<RankingResult> findSharedByVacancy(UUID vacancyId, String provider);
    Optional<UUID> sharedResult(UUID vacancyId, UUID applicationId, String provider);
    boolean addReview(UUID requestId, String criterionId, Assessment assessment, String note, UUID reviewerId, Instant at);
    List<RankingResult.Review> history(UUID requestId, UUID applicationId, UUID companyId);
    void saveDecision(UUID applicationId, RankingResult.Decision decision, UUID reviewerId, Instant at);
}

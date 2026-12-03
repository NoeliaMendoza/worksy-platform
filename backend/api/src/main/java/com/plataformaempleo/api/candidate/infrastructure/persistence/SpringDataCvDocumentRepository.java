package com.plataformaempleo.api.candidate.infrastructure.persistence;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface SpringDataCvDocumentRepository extends JpaRepository<CvDocumentJpaEntity, UUID> {

    List<CvDocumentJpaEntity> findByCandidateIdOrderByUploadedAtDesc(UUID candidateId);

    boolean existsByCandidateIdAndSha256(UUID candidateId, String sha256);

    long countByCandidateId(UUID candidateId);

    @Modifying
    @Query("update CvDocumentJpaEntity c set c.displayName = :name where c.id = :id and c.candidateId = :candidateId")
    int rename(@Param("id") UUID id, @Param("candidateId") UUID candidateId, @Param("name") String name);
}

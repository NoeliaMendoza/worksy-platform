package com.plataformaempleo.api.vacancy.infrastructure.persistence;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface SpringDataVacancyRepository extends JpaRepository<VacancyJpaEntity, UUID> {

    List<VacancyJpaEntity> findByCompanyIdOrderByCreatedAtDesc(UUID companyId);

    List<VacancyJpaEntity> findByStatusOrderByPublishedAtDesc(String status, Pageable page);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select v from VacancyJpaEntity v where v.id = :id")
    Optional<VacancyJpaEntity> findForApplication(@Param("id") UUID id);
}

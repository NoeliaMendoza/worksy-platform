package com.plataformaempleo.api.screening.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import com.plataformaempleo.api.screening.domain.model.RankingResult;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import com.plataformaempleo.api.screening.domain.model.ScreeningRequest;
import com.plataformaempleo.api.screening.domain.port.out.RankingRepository;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class JdbcRankingRepository implements RankingRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    JdbcRankingRepository(JdbcTemplate jdbc, ObjectMapper json) { this.jdbc = jdbc; this.json = json; }

    private RankingResult.Evidence evidence(String method, String fingerprint, String raw) {
        if (method == null || fingerprint == null) return null;
        try {
            List<RankingResult.Snippet> snippets = json.readValue(raw, new TypeReference<List<RankingResult.Snippet>>() { });
            return new RankingResult.Evidence(method, fingerprint, snippets);
        } catch (JsonProcessingException e) {
            // No adjuntar la excepción de Jackson: podría incluir texto privado del CV.
            throw new IllegalStateException("No se pudieron leer los fragmentos del análisis");
        }
    }

    @Override
    public List<RankingResult> findSharedByVacancy(UUID vacancyId, String provider) {
        Map<UUID, List<RankingResult.Answer>> answers = new HashMap<>();
        jdbc.query("""
                select r.id, s.question_key, s.choice, s.score, s.probability, s.evidence::text as evidence,
                       r.evidence_method, r.source_text_sha256, s.assessment
                from screening_answers s join screening_requests r on r.id = s.request_id
                join applications a on a.id = r.application_id
                join candidate_profiles p on p.user_id = a.candidate_id
                where r.vacancy_id = ? and r.provider = ? and p.consent_share = true
                order by s.question_key
                """, (org.springframework.jdbc.core.RowCallbackHandler) rs ->
                answers.computeIfAbsent(rs.getObject("id", UUID.class), key -> new ArrayList<>())
                        .add(new RankingResult.Answer(rs.getString("question_key"), rs.getString("choice"),
                                rs.getBigDecimal("score"), rs.getBigDecimal("probability"),
                                evidence(rs.getString("evidence_method"), rs.getString("source_text_sha256"), rs.getString("evidence")),
                                rs.getString("assessment") == null ? null : Assessment.valueOf(rs.getString("assessment")))), vacancyId, provider);
        return jdbc.query("""
                select a.id, a.applied_at, p.full_name, p.headline, p.location, u.email,
                       r.id as request_id, r.status, r.model_version, r.overall_score, r.confidence, d.decision,
                       coalesce(r.formula_version,'choice-mean-v1') as formula_version, r.evidence_coverage, r.required_pending,
                       r.updated_at as evaluated_at
                from applications a join candidate_profiles p on p.user_id = a.candidate_id
                join users u on u.id = a.candidate_id
                left join screening_requests r on r.application_id = a.id and r.provider = ?
                left join application_reviews d on d.application_id = a.id
                where a.vacancy_id = ? and p.consent_share = true
                """, (rs, n) -> new RankingResult(rs.getObject("id", UUID.class), rs.getString("full_name"),
                rs.getString("email"), rs.getString("headline"), rs.getString("location"),
                rs.getTimestamp("applied_at").toInstant(),
                rs.getString("status") == null ? null : ScreeningRequest.Status.valueOf(rs.getString("status")),
                rs.getString("model_version"), rs.getBigDecimal("overall_score"), rs.getBigDecimal("confidence"),
                List.copyOf(answers.getOrDefault(rs.getObject("request_id", UUID.class), List.of())),
                rs.getString("decision") == null ? null : RankingResult.Decision.valueOf(rs.getString("decision")),
                rs.getString("formula_version"), rs.getBigDecimal("evidence_coverage"), rs.getObject("required_pending", Integer.class),
                provider, rs.getTimestamp("evaluated_at") == null ? null : rs.getTimestamp("evaluated_at").toInstant()),
                provider, vacancyId);
    }

    @Override
    public Optional<UUID> sharedResult(UUID vacancyId, UUID applicationId, String provider) {
        return jdbc.query("""
                select r.id from screening_requests r join applications a on a.id=r.application_id
                join candidate_profiles p on p.user_id=a.candidate_id
                where a.vacancy_id=? and a.id=? and r.vacancy_id=a.vacancy_id and r.provider=?
                  and p.consent_share and r.status in ('COMPLETED','NEEDS_REVIEW') and r.confidence is not null
                  and (r.overall_score is not null or r.evidence_coverage is not null)
                for share of p, r
                """, (rs, n) -> rs.getObject(1, UUID.class), vacancyId, applicationId, provider).stream().findFirst();
    }

    @Override
    public boolean addReview(UUID requestId, String criterionId, Assessment assessment, String note, UUID reviewerId, Instant at) {
        return jdbc.update("""
                insert into criterion_reviews(id, request_id, question_key, assessment, note, reviewer_id, reviewed_at)
                select ?, request_id, question_key, ?, ?, ?, ? from screening_answers
                where request_id=? and question_key=?
                """, UUID.randomUUID(), assessment.name(), note, reviewerId, Timestamp.from(at), requestId, criterionId) == 1;
    }

    @Override
    public List<RankingResult.Review> history(UUID requestId, UUID applicationId, UUID companyId) {
        return jdbc.query("""
                select 'CRITERION' as kind, c.question_key, c.assessment as value, c.note, u.id as actor,
                       u.email, c.reviewed_at as at, c.id as event_id
                from criterion_reviews c join users u on u.id=c.reviewer_id where c.request_id=?
                union all
                select 'DECISION', null, case e.action when 'REVIEW_PRESELECTED' then 'preseleccionado'
                       when 'REVIEW_WAITLISTED' then 'en_espera' when 'REVIEW_REJECTED' then 'descartado' end,
                       null, u.id, u.email, e.occurred_at, e.id
                from audit_events e join users u on u.id=e.actor_id where e.target_id=? and e.company_id=?
                  and e.action in ('REVIEW_PRESELECTED','REVIEW_WAITLISTED','REVIEW_REJECTED','REVIEW_CLEARED')
                order by at desc, event_id
                """, (rs,n) -> new RankingResult.Review(rs.getString("kind"), rs.getString("question_key"),
                rs.getString("value"), rs.getString("note"), rs.getObject("actor", UUID.class), rs.getString("email"),
                rs.getTimestamp("at").toInstant()), requestId, applicationId, companyId);
    }

    @Override
    public void saveDecision(UUID applicationId, RankingResult.Decision decision, UUID reviewerId, Instant at) {
        jdbc.update("""
                insert into application_reviews (application_id, decision, reviewed_by, reviewed_at)
                values (?, ?, ?, ?) on conflict (application_id) do update
                set decision = excluded.decision, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at
                """, applicationId, decision == null ? null : decision.name(), reviewerId, Timestamp.from(at));
    }
}

package com.plataformaempleo.api.vacancy.infrastructure.persistence;

import com.plataformaempleo.api.vacancy.domain.model.OfferDetails;
import com.plataformaempleo.api.vacancy.domain.model.Vacancy;
import com.plataformaempleo.api.vacancy.domain.port.out.PublicVacancySearchQuery;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Búsqueda paginada sobre ofertas publicadas, sin cargar todas las vacantes en memoria. */
@Repository
class JdbcPublicVacancySearchQuery implements PublicVacancySearchQuery {
    private static final String FOLD = "translate(lower(%s), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc')";
    private static final String FROM = " from vacancies v join companies c on c.id = v.company_id where v.status = 'PUBLISHED'";
    private final NamedParameterJdbcTemplate jdbc;

    JdbcPublicVacancySearchQuery(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    public Page search(Filter f) {
        var params = new MapSqlParameterSource();
        var where = new StringBuilder();
        if (f.text() != null) {
            int i = 0;
            for (String word : fold(f.text()).split("\\s+")) {
                String param = "word" + i++;
                where.append(" and (").append(FOLD.formatted("v.title")).append(" like :").append(param).append(" escape '\\'")
                        .append(" or ").append(FOLD.formatted("c.name")).append(" like :").append(param).append(" escape '\\'")
                        .append(" or ").append(FOLD.formatted("v.description")).append(" like :").append(param).append(" escape '\\'")
                        .append(" or ").append(FOLD.formatted("coalesce(v.offer_details->>'requirements', '')"))
                        .append(" like :").append(param).append(" escape '\\')");
                params.addValue(param, "%" + escapeLike(word) + "%");
            }
        }
        if (f.location() != null) {
            where.append(" and ").append(FOLD.formatted("v.location")).append(" like :location escape '\\'");
            params.addValue("location", "%" + escapeLike(fold(f.location())) + "%");
        }
        if (f.modality() != null) { where.append(" and v.modality = :modality"); params.addValue("modality", f.modality().name()); }
        if (f.contract() != null) { where.append(" and v.offer_details->>'contractType' = :contract"); params.addValue("contract", f.contract().name()); }
        if (f.experience() != null) {
            where.append(" and ").append(FOLD.formatted("coalesce(v.offer_details->>'experienceLevel', '')")).append(" like :experience escape '\\'");
            params.addValue("experience", "%" + escapeLike(fold(f.experience())) + "%");
        }
        if (f.publishedFrom() != null) { where.append(" and v.published_at >= :publishedFrom"); params.addValue("publishedFrom", Timestamp.from(f.publishedFrom())); }
        if (f.currency() != null) {
            where.append(" and v.offer_details->>'currency' = :currency and v.offer_details->>'salaryPeriod' = :period");
            params.addValue("currency", f.currency()).addValue("period", f.salaryPeriod().name());
            if (f.salaryMin() != null) { where.append(" and (v.offer_details->>'salaryMax')::numeric >= :salaryMin"); params.addValue("salaryMin", f.salaryMin()); }
            if (f.salaryMax() != null) { where.append(" and (v.offer_details->>'salaryMin')::numeric <= :salaryMax"); params.addValue("salaryMax", f.salaryMax()); }
        }
        Long total = jdbc.queryForObject("select count(*)" + FROM + where, params, Long.class);
        params.addValue("limit", f.size()).addValue("offset", ((long) f.page() - 1) * f.size());
        String order = switch (f.order()) {
            case RECIENTES -> "v.published_at desc, v.id";
            case ANTIGUAS -> "v.published_at asc, v.id";
            case TITULO -> "lower(v.title), v.id";
        };
        String select = """
                select v.id, v.title, c.name as company_name, v.location, v.modality, v.published_at,
                       v.offer_details->>'contractType' as contract_type,
                       v.offer_details->>'workSchedule' as work_schedule,
                       v.offer_details->>'experienceLevel' as experience_level,
                       (v.offer_details->>'salaryMin')::numeric as salary_min,
                       (v.offer_details->>'salaryMax')::numeric as salary_max,
                       v.offer_details->>'currency' as currency,
                       v.offer_details->>'salaryPeriod' as salary_period
                """;
        List<Summary> items = jdbc.query(select + FROM + where + " order by " + order + " limit :limit offset :offset", params,
                JdbcPublicVacancySearchQuery::row);
        return new Page(items, total == null ? 0 : total);
    }

    private static String fold(String value) {
        return Normalizer.normalize(value.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
    }

    private static String escapeLike(String value) { return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_"); }

    private static Summary row(ResultSet rs, int n) throws SQLException {
        String contract = rs.getString("contract_type");
        String schedule = rs.getString("work_schedule");
        String period = rs.getString("salary_period");
        return new Summary(rs.getObject("id", UUID.class), rs.getString("title"), rs.getString("company_name"),
                rs.getString("location"), Vacancy.Modality.valueOf(rs.getString("modality")), rs.getTimestamp("published_at").toInstant(),
                contract == null ? null : OfferDetails.ContractType.valueOf(contract),
                schedule == null ? null : OfferDetails.WorkSchedule.valueOf(schedule), rs.getString("experience_level"),
                rs.getBigDecimal("salary_min"), rs.getBigDecimal("salary_max"), rs.getString("currency"),
                period == null ? null : OfferDetails.SalaryPeriod.valueOf(period));
    }
}

package com.plataformaempleo.api.conversation.infrastructure.persistence;

import com.plataformaempleo.api.conversation.domain.model.ConversationSummary;
import com.plataformaempleo.api.conversation.domain.model.Message;
import com.plataformaempleo.api.conversation.domain.model.MessageCursor;
import com.plataformaempleo.api.conversation.domain.port.out.MessageRepository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Conversaciones en PostgreSQL ({@code application_messages} y {@code conversation_reads}, V12 y V23).
 * Todo se ordena por (momento, id): así dos mensajes del mismo instante nunca se pierden ni se empatan.
 */
@Repository
class JdbcMessageRepository implements MessageRepository {

    /** Lecturas antiguas (antes de V23) guardaban solo el momento: cuentan como «leído todo ese instante». */
    private static final String MAX_ID = "'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid";
    private static final String MIN_ID = "'00000000-0000-0000-0000-000000000000'::uuid";

    /** Mensajes del otro lado posteriores a la última lectura de quien consulta. */
    private static final String UNREAD = "(select count(*) from application_messages x where x.application_id = a.id and x.sender_id <> ? "
            + "and (x.sent_at, x.id) > (coalesce(r.last_read_at, '-infinity'::timestamptz), coalesce(r.last_read_message_id, " + MAX_ID + ")))";

    private static final String FROM = """
             from applications a
             join vacancies v on v.id = a.vacancy_id
             join companies c on c.id = v.company_id
             join users u on u.id = a.candidate_id
             left join candidate_profiles p on p.user_id = a.candidate_id
             join lateral (select body, sent_at, from_candidate from application_messages
                            where application_id = a.id order by sent_at desc, id desc limit 1) m on true
             left join conversation_reads r on r.application_id = a.id and r.user_id = ?
            """;

    private final JdbcTemplate jdbc;

    JdbcMessageRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean insert(Message m, UUID clientMessageId) {
        return jdbc.update("insert into application_messages (id, application_id, sender_id, from_candidate, body, sent_at, client_message_id) "
                        + "values (?, ?, ?, ?, ?, ?, ?) on conflict (sender_id, client_message_id) where client_message_id is not null do nothing",
                m.id(), m.applicationId(), m.senderId(), m.fromCandidate(), m.body(), Timestamp.from(m.sentAt()), clientMessageId) == 1;
    }

    @Override
    public Optional<Message> findByClientId(UUID senderId, UUID clientMessageId) {
        return jdbc.query("select * from application_messages where sender_id = ? and client_message_id = ?",
                JdbcMessageRepository::message, senderId, clientMessageId).stream().findFirst();
    }

    @Override
    public Optional<Message> find(UUID applicationId, UUID messageId) {
        return jdbc.query("select * from application_messages where application_id = ? and id = ?",
                JdbcMessageRepository::message, applicationId, messageId).stream().findFirst();
    }

    @Override
    public List<Message> findBefore(UUID applicationId, MessageCursor before, int limit) {
        if (before == null) {
            return jdbc.query("select * from application_messages where application_id = ? order by sent_at desc, id desc limit ?",
                    JdbcMessageRepository::message, applicationId, limit);
        }
        return jdbc.query("select * from application_messages where application_id = ? and (sent_at, id) < (?, ?) "
                        + "order by sent_at desc, id desc limit ?", JdbcMessageRepository::message,
                applicationId, Timestamp.from(before.at()), before.id(), limit);
    }

    @Override
    public List<Message> findAfter(UUID applicationId, MessageCursor after, int limit) {
        return jdbc.query("select * from application_messages where application_id = ? and (sent_at, id) > (?, ?) "
                        + "order by sent_at asc, id asc limit ?", JdbcMessageRepository::message,
                applicationId, Timestamp.from(after.at()), after.id(), limit);
    }

    @Override
    public Optional<Message> latest(UUID applicationId) {
        return findBefore(applicationId, null, 1).stream().findFirst();
    }

    @Override
    public boolean hasCompanyMessage(UUID applicationId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists (select 1 from application_messages "
                + "where application_id = ? and not from_candidate)", Boolean.class, applicationId));
    }

    @Override
    public void markRead(UUID applicationId, UUID userId, MessageCursor upTo) {
        jdbc.update("insert into conversation_reads (application_id, user_id, last_read_at, last_read_message_id) values (?, ?, ?, ?) "
                        + "on conflict (application_id, user_id) do update set last_read_at = excluded.last_read_at, "
                        + "last_read_message_id = excluded.last_read_message_id "
                        + "where (conversation_reads.last_read_at, coalesce(conversation_reads.last_read_message_id, " + MIN_ID + ")) "
                        + "< (excluded.last_read_at, excluded.last_read_message_id)",
                applicationId, userId, Timestamp.from(upTo.at()), upTo.id());
    }

    @Override
    public Optional<MessageCursor> readByOtherSide(UUID applicationId, UUID candidateId, boolean viewerIsCandidate) {
        String who = viewerIsCandidate ? "user_id <> ?" : "user_id = ?";
        return jdbc.query("select last_read_at, coalesce(last_read_message_id, " + MAX_ID + ") as id from conversation_reads "
                        + "where application_id = ? and " + who + " order by last_read_at desc, id desc limit 1",
                (rs, n) -> new MessageCursor(rs.getTimestamp("last_read_at").toInstant(), rs.getObject("id", UUID.class)),
                applicationId, candidateId).stream().findFirst();
    }

    @Override
    public int countSentSince(UUID senderId, Instant since) {
        Integer count = jdbc.queryForObject("select count(*) from application_messages where sender_id = ? and sent_at >= ?",
                Integer.class, senderId, Timestamp.from(since));
        return count == null ? 0 : count;
    }

    @Override
    public List<ConversationSummary> summariesForCandidate(UUID candidateId, InboxQuery query) {
        return summaries(false, candidateId, "a.candidate_id = ?", candidateId, query);
    }

    @Override
    public List<ConversationSummary> summariesForCompany(UUID companyId, UUID userId, InboxQuery query) {
        return summaries(true, userId, "v.company_id = ? and p.consent_share = true", companyId, query);
    }

    private List<ConversationSummary> summaries(boolean company, UUID viewer, String scope, UUID scopeId, InboxQuery q) {
        List<Object> args = new ArrayList<>(List.of(company, viewer, viewer, scopeId));
        StringBuilder where = new StringBuilder(scope);
        if (q.search() != null && !q.search().isBlank()) {
            String like = "%" + q.search().strip().toLowerCase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            where.append(company ? " and (lower(v.title) like ? or lower(u.email) like ?)" : " and (lower(v.title) like ? or lower(c.name) like ?)");
            args.add(like);
            args.add(like);
        }
        if (q.vacancyId() != null) {
            where.append(" and v.id = ?");
            args.add(q.vacancyId());
        }
        if (q.before() != null) {
            where.append(" and (m.sent_at, a.id) < (?, ?)");
            args.add(Timestamp.from(q.before().at()));
            args.add(q.before().id());
        }
        String outer = switch (q.filter()) {
            case unread -> " where s.unread > 0";
            // Por responder: el último mensaje es del otro lado.
            case awaiting -> company ? " where s.from_candidate" : " where not s.from_candidate";
            default -> "";
        };
        args.add(q.limit());
        String sql = "select * from (select a.id as application_id, v.title as vacancy_title, c.name as company_name, "
                + "case when ? then u.email end as candidate_email, m.body, m.sent_at, m.from_candidate, " + UNREAD + " as unread"
                + FROM + "where " + where + ") s" + outer + " order by s.sent_at desc, s.application_id desc limit ?";
        return jdbc.query(sql, JdbcMessageRepository::summary, args.toArray());
    }

    @Override
    public long unreadForCandidate(UUID candidateId) {
        return unreadTotal(candidateId, "a.candidate_id = ?", candidateId);
    }

    @Override
    public long unreadForCompany(UUID companyId, UUID userId) {
        return unreadTotal(userId, "v.company_id = ? and p.consent_share = true", companyId);
    }

    private long unreadTotal(UUID viewer, String scope, UUID scopeId) {
        Long total = jdbc.queryForObject("select coalesce(sum(" + UNREAD + "), 0)" + FROM + "where " + scope, Long.class, viewer, viewer, scopeId);
        return total == null ? 0 : total;
    }

    private static Message message(ResultSet rs, int row) throws SQLException {
        return new Message(rs.getObject("id", UUID.class), rs.getObject("application_id", UUID.class),
                rs.getObject("sender_id", UUID.class), rs.getBoolean("from_candidate"), rs.getString("body"),
                rs.getTimestamp("sent_at").toInstant());
    }

    private static ConversationSummary summary(ResultSet rs, int row) throws SQLException {
        return new ConversationSummary(rs.getObject("application_id", UUID.class), rs.getString("vacancy_title"),
                rs.getString("company_name"), rs.getString("candidate_email"), rs.getString("body"),
                rs.getTimestamp("sent_at").toInstant(), rs.getBoolean("from_candidate"), rs.getInt("unread"));
    }
}

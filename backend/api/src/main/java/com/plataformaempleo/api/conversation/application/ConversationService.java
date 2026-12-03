package com.plataformaempleo.api.conversation.application;

import com.plataformaempleo.api.candidate.domain.model.CandidateConsents;
import com.plataformaempleo.api.candidate.domain.port.out.CandidateProfileRepository;
import com.plataformaempleo.api.conversation.domain.model.ConversationSummary;
import com.plataformaempleo.api.conversation.domain.model.Message;
import com.plataformaempleo.api.conversation.domain.model.MessageCursor;
import com.plataformaempleo.api.conversation.domain.port.out.MessageRepository;
import com.plataformaempleo.api.conversation.domain.port.out.MessageRepository.InboxQuery;
import com.plataformaempleo.api.identity.domain.model.Role;
import com.plataformaempleo.api.identity.domain.model.User;
import com.plataformaempleo.api.identity.domain.port.out.UserRepository;
import com.plataformaempleo.api.jobapplication.domain.model.ApplicationStage;
import com.plataformaempleo.api.jobapplication.domain.model.JobApplication;
import com.plataformaempleo.api.jobapplication.domain.port.out.ApplicationProgressRepository;
import com.plataformaempleo.api.jobapplication.domain.port.out.JobApplicationRepository;
import com.plataformaempleo.api.shared.application.Actor;
import com.plataformaempleo.api.shared.domain.port.out.EventOutbox;
import com.plataformaempleo.api.vacancy.domain.port.out.VacancyRepository;
import com.plataformaempleo.common.domain.DomainException;
import com.plataformaempleo.common.events.EventTypes;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.transaction.annotation.Transactional;

/**
 * Conversaciones entre la empresa y la persona candidata, una por postulación.
 * <ul>
 *   <li>La empresa escribe primero; la persona candidata solo responde.</li>
 *   <li>La empresa solo lee y escribe mientras la persona mantenga el permiso de compartir sus datos.</li>
 *   <li>Con el proceso cerrado (contratada o rechazada) la conversación queda archivada: se lee, no se escribe.</li>
 *   <li>Reenviar un mensaje con el mismo id de cliente devuelve el mismo mensaje (sin duplicados ni avisos dobles).</li>
 *   <li>Cada mensaje deja un evento {@code message.sent} en el outbox con ids (nunca el texto).</li>
 * </ul>
 */
public class ConversationService {

    /** VALOR SUPUESTO: cuántos mensajes se devuelven por página. */
    public static final int PAGE_SIZE = 50;
    /** VALOR SUPUESTO: tope al recuperar mensajes tras una reconexión. */
    public static final int CATCH_UP_LIMIT = 200;
    /** VALORES SUPUESTOS: como mucho 10 mensajes por persona cada 30 segundos. */
    public static final int RATE_LIMIT = 10;
    public static final Duration RATE_WINDOW = Duration.ofSeconds(30);

    private final MessageRepository messages;
    private final JobApplicationRepository applications;
    private final VacancyRepository vacancies;
    private final CandidateProfileRepository profiles;
    private final ApplicationProgressRepository progress;
    private final UserRepository users;
    private final EventOutbox outbox;
    private final Clock clock;

    public ConversationService(MessageRepository messages, JobApplicationRepository applications,
                               VacancyRepository vacancies, CandidateProfileRepository profiles,
                               ApplicationProgressRepository progress, UserRepository users, EventOutbox outbox, Clock clock) {
        this.messages = Objects.requireNonNull(messages);
        this.applications = Objects.requireNonNull(applications);
        this.vacancies = Objects.requireNonNull(vacancies);
        this.profiles = Objects.requireNonNull(profiles);
        this.progress = Objects.requireNonNull(progress);
        this.users = Objects.requireNonNull(users);
        this.outbox = Objects.requireNonNull(outbox);
        this.clock = Objects.requireNonNull(clock);
    }

    /** Página de la bandeja, de la conversación con actividad más reciente a la más antigua. */
    @Transactional(readOnly = true)
    public List<ConversationSummary> inbox(Actor actor, InboxQuery query) {
        if (query.limit() < 1 || query.limit() > 100) throw new DomainException("message.page.invalid", "Pide de 1 a 100 conversaciones");
        if (actor.role() == Role.CANDIDATE) return messages.summariesForCandidate(actor.userId(), query);
        UUID companyId = actor.requireCompany(Role.COMPANY_ADMIN, Role.RECRUITER);
        return messages.summariesForCompany(companyId, actor.userId(), query);
    }

    /** Total de mensajes sin leer (para el menú), sin descargar la bandeja. */
    @Transactional(readOnly = true)
    public long unread(Actor actor) {
        if (actor.role() == Role.CANDIDATE) return messages.unreadForCandidate(actor.userId());
        UUID companyId = actor.requireCompany(Role.COMPANY_ADMIN, Role.RECRUITER);
        return messages.unreadForCompany(companyId, actor.userId());
    }

    /**
     * Una página de la conversación en orden cronológico. Con {@code after} trae lo posterior a esa posición
     * (lo que llegó mientras no había conexión); si no, la página anterior a {@code before} o la más reciente.
     */
    @Transactional(readOnly = true)
    public ConversationPage thread(Actor actor, UUID applicationId, MessageCursor before, MessageCursor after) {
        Participant me = readable(actor, applicationId);
        List<Message> chronological;
        boolean hasMore;
        if (after != null) {
            List<Message> page = messages.findAfter(applicationId, after, CATCH_UP_LIMIT + 1);
            hasMore = page.size() > CATCH_UP_LIMIT;
            chronological = List.copyOf(page.subList(0, Math.min(page.size(), CATCH_UP_LIMIT)));
        } else {
            List<Message> page = messages.findBefore(applicationId, before, PAGE_SIZE + 1);
            hasMore = page.size() > PAGE_SIZE;
            chronological = new ArrayList<>(page.subList(0, Math.min(page.size(), PAGE_SIZE)));
            Collections.reverse(chronological);
        }
        MessageCursor peerRead = messages.readByOtherSide(applicationId, me.application().candidateId(), me.candidate()).orElse(null);
        boolean closed = closed(me);
        return new ConversationPage(chronological, hasMore, !closed && canWrite(me), closed, peerRead);
    }

    @Transactional
    public Message send(Actor actor, UUID applicationId, String text, UUID clientMessageId) {
        Participant me = participant(actor, applicationId);
        if (clientMessageId != null) {
            var previous = messages.findByClientId(actor.userId(), clientMessageId);
            if (previous.isPresent()) {
                if (!previous.get().applicationId().equals(applicationId)) throw notFound();
                return previous.get(); // reintento del mismo mensaje
            }
        }
        if (closed(me)) {
            throw new DomainException("message.closed", "El proceso terminó: la conversación quedó archivada y ya no admite mensajes");
        }
        if (me.candidate() && !messages.hasCompanyMessage(applicationId)) {
            throw new DomainException("message.company-first", "Podrás responder cuando la empresa te escriba por esta postulación");
        }
        if (!me.candidate() && !sharesWithRecruiters(me.application().candidateId())) {
            throw new DomainException("access.cv-not-shared", "La persona retiró el permiso de compartir sus datos; no se le pueden enviar mensajes");
        }
        if (messages.countSentSince(actor.userId(), clock.instant().minus(RATE_WINDOW)) >= RATE_LIMIT) {
            throw new DomainException("message.rate-limited", "Enviaste muchos mensajes seguidos. Espera unos segundos y vuelve a intentarlo");
        }
        Message message = Message.write(applicationId, actor.userId(), me.candidate(), text, clock.instant());
        if (!messages.insert(message, clientMessageId)) {
            // Otro envío con el mismo id ganó la carrera: se devuelve ese.
            return messages.findByClientId(actor.userId(), clientMessageId).orElseThrow();
        }
        messages.markRead(applicationId, actor.userId(), MessageCursor.of(message));
        outbox.append("application", applicationId, EventTypes.MESSAGE_SENT, Map.of(
                "messageId", message.id().toString(),
                "applicationId", applicationId.toString(),
                "recipientIds", recipients(me, actor.userId()).stream().map(UUID::toString).toList()));
        return message;
    }

    /**
     * Marca como leído hasta un mensaje concreto (el último que la persona vio). Sin mensaje, hasta el último que
     * existe ahora. Nunca retrocede.
     */
    @Transactional
    public void markRead(Actor actor, UUID applicationId, UUID upToMessageId) {
        readable(actor, applicationId);
        var target = upToMessageId == null ? messages.latest(applicationId)
                : messages.find(applicationId, upToMessageId);
        if (upToMessageId != null && target.isEmpty()) throw new DomainException("message.not-found", "El mensaje no existe en esta conversación");
        target.ifPresent(m -> messages.markRead(applicationId, actor.userId(), MessageCursor.of(m)));
    }

    /** Página de mensajes en orden cronológico. {@code peerRead}: hasta dónde leyó el otro lado. */
    public record ConversationPage(List<Message> messages, boolean hasMore, boolean canWrite, boolean closed, MessageCursor peerRead) {
    }

    // ---- reglas ----

    private record Participant(JobApplication application, UUID companyId, boolean candidate) {
    }

    /**
     * Solo participan la persona que se postuló y el equipo de la empresa dueña de la vacante.
     * A cualquier otra persona la postulación le "no existe", para no revelar que existe.
     */
    private Participant participant(Actor actor, UUID applicationId) {
        JobApplication application = applications.findById(applicationId).orElseThrow(ConversationService::notFound);
        UUID companyId = vacancies.findById(application.vacancyId()).orElseThrow(ConversationService::notFound).companyId();
        if (actor.role() == Role.CANDIDATE && application.belongsTo(actor.userId())) {
            return new Participant(application, companyId, true);
        }
        if ((actor.role() == Role.COMPANY_ADMIN || actor.role() == Role.RECRUITER) && companyId.equals(actor.companyId())) {
            return new Participant(application, companyId, false);
        }
        throw notFound();
    }

    /** Para leer: la empresa necesita además que la persona siga compartiendo sus datos. */
    private Participant readable(Actor actor, UUID applicationId) {
        Participant me = participant(actor, applicationId);
        if (!me.candidate() && !sharesWithRecruiters(me.application().candidateId())) {
            throw new DomainException("access.cv-not-shared", "La persona retiró el permiso de compartir sus datos; la conversación ya no está disponible");
        }
        return me;
    }

    private boolean closed(Participant me) {
        ApplicationStage stage = progress.stage(me.application().id());
        return stage == ApplicationStage.HIRED || stage == ApplicationStage.REJECTED;
    }

    private boolean canWrite(Participant me) {
        return me.candidate() ? messages.hasCompanyMessage(me.application().id()) : sharesWithRecruiters(me.application().candidateId());
    }

    /** Todos los del otro lado y el resto del equipo de la empresa, menos quien escribe. */
    private Set<UUID> recipients(Participant me, UUID senderId) {
        Set<UUID> ids = new LinkedHashSet<>();
        ids.add(me.application().candidateId());
        users.findActiveByCompany(me.companyId()).stream().map(User::id).forEach(ids::add);
        ids.remove(senderId);
        return ids;
    }

    private boolean sharesWithRecruiters(UUID candidateId) {
        return profiles.findConsents(candidateId).map(CandidateConsents::shareWithRecruiters).orElse(false);
    }

    private static DomainException notFound() {
        return new DomainException("application.not-found", "La postulación no existe");
    }
}

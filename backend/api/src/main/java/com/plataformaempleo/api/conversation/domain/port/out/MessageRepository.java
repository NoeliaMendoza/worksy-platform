package com.plataformaempleo.api.conversation.domain.port.out;

import com.plataformaempleo.api.conversation.domain.model.ConversationSummary;
import com.plataformaempleo.api.conversation.domain.model.Message;
import com.plataformaempleo.api.conversation.domain.model.MessageCursor;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Puerto de salida de las conversaciones. */
public interface MessageRepository {

    /** Filtros de la bandeja: búsqueda, solo sin leer, solo por responder, vacante y página. */
    record InboxQuery(String search, Filter filter, UUID vacancyId, MessageCursor before, int limit) {
        public enum Filter { all, unread, awaiting }
    }

    /**
     * Guarda el mensaje si ese remitente no envió ya otro con el mismo {@code clientMessageId}.
     * @return false si ya existía (reintento): no se guarda otra vez
     */
    boolean insert(Message message, UUID clientMessageId);

    Optional<Message> findByClientId(UUID senderId, UUID clientMessageId);

    Optional<Message> find(UUID applicationId, UUID messageId);

    /** Mensajes de una postulación, del más reciente al más antiguo, anteriores a {@code before} (o desde el último). */
    List<Message> findBefore(UUID applicationId, MessageCursor before, int limit);

    /** Mensajes posteriores a {@code after}, del más antiguo al más reciente (recuperar lo perdido al reconectar). */
    List<Message> findAfter(UUID applicationId, MessageCursor after, int limit);

    Optional<Message> latest(UUID applicationId);

    /** Si alguien de la empresa ya escribió en esta postulación (la persona candidata solo puede responder). */
    boolean hasCompanyMessage(UUID applicationId);

    /** Leído hasta ese mensaje (incluido). Nunca retrocede. */
    void markRead(UUID applicationId, UUID userId, MessageCursor upTo);

    /** Hasta dónde leyó el otro lado de la conversación (la persona candidata o cualquiera de la empresa). */
    Optional<MessageCursor> readByOtherSide(UUID applicationId, UUID candidateId, boolean viewerIsCandidate);

    /** Mensajes enviados por esa persona desde {@code since} (límite de frecuencia). */
    int countSentSince(UUID senderId, Instant since);

    List<ConversationSummary> summariesForCandidate(UUID candidateId, InboxQuery query);

    /** Solo conversaciones de personas que comparten sus datos con las empresas. */
    List<ConversationSummary> summariesForCompany(UUID companyId, UUID userId, InboxQuery query);

    long unreadForCandidate(UUID candidateId);

    long unreadForCompany(UUID companyId, UUID userId);
}

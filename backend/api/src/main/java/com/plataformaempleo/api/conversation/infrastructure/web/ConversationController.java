package com.plataformaempleo.api.conversation.infrastructure.web;

import com.plataformaempleo.api.conversation.application.ConversationService;
import com.plataformaempleo.api.conversation.application.ConversationService.ConversationPage;
import com.plataformaempleo.api.conversation.domain.model.ConversationSummary;
import com.plataformaempleo.api.conversation.domain.model.Message;
import com.plataformaempleo.api.conversation.domain.model.MessageCursor;
import com.plataformaempleo.api.conversation.domain.port.out.MessageRepository.InboxQuery;
import com.plataformaempleo.api.shared.infrastructure.web.CurrentActor;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Adaptador de entrada REST de las conversaciones.
 * Contrato aprobado el 2026-11-15 (fase F3) y ampliado en la Entrega 4 (2026-11-26) de forma compatible.
 * El tiempo real solo avisa de que hay mensajes nuevos; leerlos y escribirlos siempre pasa por aquí.
 */
@RestController
@Tag(name = "Mensajes", description = "Conversaciones entre la empresa y la persona candidata, una por postulación")
class ConversationController {

    @Schema(name = "SendMessageRequest")
    record SendMessageRequest(
            @Schema(description = "Texto plano, de 1 a 2000 caracteres") @NotNull String body,
            @Schema(description = "Id generado por el navegador para este mensaje. Reenviarlo devuelve el mismo mensaje")
            UUID clientMessageId) {
        @Override public String toString() { return "SendMessageRequest[redacted]"; }
    }

    @Schema(name = "MarkReadRequest")
    record MarkReadRequest(@Schema(description = "Último mensaje que la persona vio. Sin valor, el último que existe") UUID upToMessageId) {
    }

    @Schema(name = "Message")
    record MessageResponse(
            UUID id,
            UUID applicationId,
            String body,
            Instant sentAt,
            @Schema(description = "true si lo escribió la persona candidata; false si alguien de la empresa") boolean fromCandidate,
            @Schema(description = "true si lo escribió quien consulta") boolean mine,
            @Schema(description = "Posición del mensaje para pedir lo anterior (before) o lo posterior (after)") String cursor) {
        static MessageResponse from(Message m, UUID me) {
            return new MessageResponse(m.id(), m.applicationId(), m.body(), m.sentAt(), m.fromCandidate(),
                    m.senderId().equals(me), MessageCursor.of(m).encode());
        }
    }

    @Schema(name = "PeerRead", description = "Hasta dónde leyó el otro lado de la conversación")
    record PeerRead(Instant sentAt, UUID messageId) {
    }

    @Schema(name = "MessagePage", description = "Mensajes en orden cronológico")
    record MessagePageResponse(
            List<MessageResponse> messages,
            @Schema(description = "Hay más mensajes en la dirección pedida") boolean hasMore,
            @Schema(description = "Si quien consulta puede escribir ahora") boolean canWrite,
            @Schema(description = "El proceso terminó: la conversación está archivada (solo lectura)") boolean closed,
            PeerRead peerRead) {
    }

    @Schema(name = "Conversation", description = "Una conversación en la bandeja de mensajes")
    record ConversationResponse(
            UUID applicationId,
            String vacancyTitle,
            String companyName,
            @Schema(description = "Solo para la empresa") String candidateEmail,
            String lastMessage,
            Instant lastSentAt,
            boolean lastFromCandidate,
            @Schema(description = "Mensajes de otras personas sin leer") int unread,
            @Schema(description = "Para pedir las conversaciones siguientes (before)") String cursor) {
        static ConversationResponse from(ConversationSummary s) {
            return new ConversationResponse(s.applicationId(), s.vacancyTitle(), s.companyName(), s.candidateEmail(),
                    s.lastBody(), s.lastSentAt(), s.lastFromCandidate(), s.unread(),
                    new MessageCursor(s.lastSentAt(), s.applicationId()).encode());
        }
    }

    record UnreadCount(long unread) { }

    private final ConversationService service;

    ConversationController(ConversationService service) {
        this.service = service;
    }

    @GetMapping("/api/v1/conversations")
    @Operation(summary = "Mi bandeja de mensajes",
            description = "Conversaciones con al menos un mensaje, de la más reciente a la más antigua, en páginas (limit, before). "
                    + "q busca por vacante y empresa (o correo, para la empresa); filter: all, unread o awaiting (por responder). "
                    + "La empresa solo ve conversaciones de personas que comparten sus datos.",
            security = @SecurityRequirement(name = "bearer"))
    @ApiResponse(responseCode = "403", description = "La cuenta no es de candidato ni de una empresa")
    List<ConversationResponse> inbox(@AuthenticationPrincipal Jwt jwt,
                                     @RequestParam(required = false) @Size(max = 100) String q,
                                     @RequestParam(defaultValue = "all") InboxQuery.Filter filter,
                                     @RequestParam(required = false) UUID vacancyId,
                                     @RequestParam(required = false) String before,
                                     @RequestParam(defaultValue = "100") int limit) {
        var query = new InboxQuery(q, filter, vacancyId, MessageCursor.parse(before), limit);
        return service.inbox(CurrentActor.from(jwt), query).stream().map(ConversationResponse::from).toList();
    }

    @GetMapping("/api/v1/conversations/unread-count")
    @Operation(summary = "Total de mensajes sin leer", security = @SecurityRequirement(name = "bearer"))
    UnreadCount unread(@AuthenticationPrincipal Jwt jwt) {
        return new UnreadCount(service.unread(CurrentActor.from(jwt)));
    }

    @GetMapping("/api/v1/applications/{applicationId}/messages")
    @Operation(summary = "Mensajes de una postulación",
            description = "Hasta 50 por página hacia atrás (before) o hasta 200 posteriores a una posición (after, para recuperar "
                    + "lo que llegó sin conexión). Solo la persona que se postuló y el equipo de la empresa.",
            security = @SecurityRequirement(name = "bearer"))
    @ApiResponse(responseCode = "403", description = "La persona retiró el permiso de compartir sus datos (empresa)")
    @ApiResponse(responseCode = "404", description = "La postulación no existe o no participas en ella")
    MessagePageResponse thread(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID applicationId,
                               @Parameter(description = "Posición (cursor) o instante ISO: mensajes anteriores")
                               @RequestParam(required = false) String before,
                               @Parameter(description = "Posición (cursor): mensajes posteriores")
                               @RequestParam(required = false) String after) {
        var actor = CurrentActor.from(jwt);
        ConversationPage page = service.thread(actor, applicationId, MessageCursor.parse(before), MessageCursor.parse(after));
        return new MessagePageResponse(
                page.messages().stream().map(m -> MessageResponse.from(m, actor.userId())).toList(),
                page.hasMore(), page.canWrite(), page.closed(),
                page.peerRead() == null ? null : new PeerRead(page.peerRead().at(), page.peerRead().id()));
    }

    @PostMapping("/api/v1/applications/{applicationId}/messages")
    @Operation(summary = "Enviar un mensaje",
            description = "La empresa escribe primero; la persona candidata responde. Con clientMessageId, reenviar no duplica.",
            security = @SecurityRequirement(name = "bearer"))
    @ApiResponse(responseCode = "201", description = "Mensaje enviado (o el mismo, si era un reintento)")
    @ApiResponse(responseCode = "400", description = "Mensaje vacío o demasiado largo, o la empresa aún no escribió")
    @ApiResponse(responseCode = "403", description = "La persona retiró el permiso de compartir sus datos")
    @ApiResponse(responseCode = "409", description = "El proceso terminó: conversación archivada")
    @ApiResponse(responseCode = "429", description = "Demasiados mensajes seguidos")
    ResponseEntity<MessageResponse> send(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID applicationId,
                                         @Valid @RequestBody SendMessageRequest body) {
        var actor = CurrentActor.from(jwt);
        Message sent = service.send(actor, applicationId, body.body(), body.clientMessageId());
        return ResponseEntity.created(URI.create("/api/v1/applications/" + applicationId + "/messages"))
                .body(MessageResponse.from(sent, actor.userId()));
    }

    @PostMapping("/api/v1/applications/{applicationId}/messages/read")
    @Operation(summary = "Marcar como leído hasta un mensaje", security = @SecurityRequirement(name = "bearer"))
    @ApiResponse(responseCode = "204", description = "Marcada como leída hasta ese mensaje (nunca retrocede)")
    @ApiResponse(responseCode = "404", description = "La postulación o el mensaje no existen, o no participas en ella")
    ResponseEntity<Void> markRead(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID applicationId,
                                  @RequestBody(required = false) MarkReadRequest body) {
        service.markRead(CurrentActor.from(jwt), applicationId, body == null ? null : body.upToMessageId());
        return ResponseEntity.noContent().build();
    }
}

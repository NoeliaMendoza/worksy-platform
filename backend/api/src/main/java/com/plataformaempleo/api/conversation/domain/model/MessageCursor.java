package com.plataformaempleo.api.conversation.domain.model;

import com.plataformaempleo.common.domain.DomainException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;

/**
 * Posición en una lista ordenada por (momento, id). Con solo el momento, dos mensajes enviados en el mismo
 * microsegundo se pisaban y uno se perdía al paginar; con el id como desempate, cada posición es única.
 * Se entrega opaco al cliente (texto base64url) para poder cambiar su formato sin romper contratos.
 */
public record MessageCursor(Instant at, UUID id) {

    public static MessageCursor of(Message message) {
        return new MessageCursor(message.sentAt(), message.id());
    }

    public String encode() {
        long micros = ChronoUnit.MICROS.between(Instant.EPOCH, at);
        return Base64.getUrlEncoder().withoutPadding().encodeToString((micros + "_" + id).getBytes(StandardCharsets.UTF_8));
    }

    /** Acepta el cursor opaco o, por compatibilidad, un instante ISO-8601 (contrato anterior de {@code before}). */
    public static MessageCursor parse(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            if (Character.isDigit(value.charAt(0)) && value.contains("T")) {
                return new MessageCursor(Instant.parse(value), new UUID(0, 0));
            }
            String raw = new String(Base64.getUrlDecoder().decode(value), StandardCharsets.UTF_8);
            int split = raw.indexOf('_');
            long micros = Long.parseLong(raw.substring(0, split));
            return new MessageCursor(Instant.EPOCH.plus(micros, ChronoUnit.MICROS), UUID.fromString(raw.substring(split + 1)));
        } catch (RuntimeException e) {
            throw new DomainException("message.cursor.invalid", "La posición indicada no es válida");
        }
    }
}

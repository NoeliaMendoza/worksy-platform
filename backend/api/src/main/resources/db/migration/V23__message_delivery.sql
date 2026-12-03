-- V23: entrega confiable de mensajes (Entrega 4, aprobada el 2026-11-25).
-- client_message_id: el navegador genera un id por mensaje; reenviarlo (doble clic, reintento, otra pestaña)
-- devuelve el mismo mensaje en lugar de guardarlo dos veces.
-- last_read_message_id: «leído hasta este mensaje» (no «hasta ahora»), para no marcar como leído algo que llegó
-- y no se vio, ni empatar mensajes enviados en el mismo instante.

alter table application_messages add column client_message_id uuid;
create unique index ux_application_messages_client on application_messages (sender_id, client_message_id)
    where client_message_id is not null;
-- Límite de frecuencia: mensajes recientes de cada persona.
create index ix_application_messages_sender_time on application_messages (sender_id, sent_at desc);

alter table conversation_reads add column last_read_message_id uuid;

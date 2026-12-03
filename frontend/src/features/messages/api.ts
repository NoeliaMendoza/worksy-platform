import { apiRequest } from '@/lib/http'

/** Una conversación en la bandeja (una por postulación). */
export interface Conversation {
  applicationId: string
  vacancyTitle: string
  companyName: string
  /** Solo para la empresa. */
  candidateEmail: string | null
  lastMessage: string
  lastSentAt: string
  lastFromCandidate: boolean
  unread: number
  /** Posición para pedir las conversaciones siguientes. */
  cursor?: string
}

export interface Message {
  id: string
  applicationId: string
  body: string
  sentAt: string
  fromCandidate: boolean
  mine: boolean
  /** Posición del mensaje (para pedir lo anterior o lo posterior). */
  cursor?: string
}

/** Mensajes en orden cronológico. */
export interface MessagePage {
  messages: Message[]
  hasMore: boolean
  /** Si quien consulta puede escribir ahora (la empresa escribe primero). */
  canWrite: boolean
  /** El proceso terminó: conversación archivada, solo lectura. */
  closed?: boolean
  /** Hasta dónde leyó el otro lado. */
  peerRead?: { sentAt: string; messageId: string } | null
}

export type InboxFilter = 'all' | 'unread' | 'awaiting'

/** VALOR SUPUESTO de la API: largo máximo de un mensaje. */
export const MESSAGE_MAX = 2000
/** Conversaciones por página en la bandeja. */
export const INBOX_PAGE = 30

export const messagesApi = {
  inbox: (token: string, query: { q?: string; filter?: InboxFilter; before?: string; limit?: number } = {}) => {
    const params = new URLSearchParams()
    if (query.q?.trim()) params.set('q', query.q.trim())
    if (query.filter && query.filter !== 'all') params.set('filter', query.filter)
    if (query.before) params.set('before', query.before)
    if (query.limit) params.set('limit', String(query.limit))
    const search = params.toString()
    return apiRequest<Conversation[]>(`/conversations${search ? `?${search}` : ''}`, { token })
  },
  unreadCount: (token: string) => apiRequest<{ unread: number }>('/conversations/unread-count', { token }),
  page: (token: string, applicationId: string, position: { before?: string; after?: string } = {}) => {
    const key = position.after ? 'after' : position.before ? 'before' : null
    const value = position.after ?? position.before
    return apiRequest<MessagePage>(`/applications/${applicationId}/messages${key ? `?${key}=${encodeURIComponent(value!)}` : ''}`, { token })
  },
  send: (token: string, applicationId: string, body: string, clientMessageId?: string) =>
    apiRequest<Message>(`/applications/${applicationId}/messages`, { method: 'POST', body: { body, clientMessageId }, token }),
  markRead: (token: string, applicationId: string, upToMessageId?: string) =>
    apiRequest<void>(`/applications/${applicationId}/messages/read`, { method: 'POST', body: upToMessageId ? { upToMessageId } : undefined, token }),
}

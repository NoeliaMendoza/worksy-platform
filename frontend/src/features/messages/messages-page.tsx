import { ArrowLeft, Info, LoaderCircle, MessagesSquare, Search, SendHorizontal } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AppLink } from '@/components/app-link'
import { StateMessage } from '@/components/state-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ApiError } from '@/features/auth/api'
import { useAuth } from '@/features/auth/auth-context'
import { interviewsApi, type InterviewEvent, type InterviewItem } from '@/features/interviews/api'
import { historyLine, interviewState } from '@/features/interviews/interview-labels'
import { dayKey, relativeWhen } from '@/features/interviews/interview-time'
import { cn } from '@/lib/cn'
import { errorMessage } from '@/lib/http'
import { useRealtime, useRealtimeNotices } from '@/lib/realtime-context'
import { navigate } from '@/lib/router'
import { INBOX_PAGE, MESSAGE_MAX, messagesApi, type Conversation, type InboxFilter, type Message, type MessagePage } from './api'

const time = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const shortDay = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' })

function when(iso: string) {
  const date = new Date(iso)
  return dayKey(date) === dayKey(new Date()) ? time.format(date) : shortDay.format(date)
}

function daySeparator(iso: string) {
  const day = dayKey(iso)
  if (day === dayKey(new Date())) return 'Hoy'
  if (day === dayKey(new Date(Date.now() - 86_400_000))) return 'Ayer'
  const text = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso))
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Con quién es la conversación, visto desde cada lado. */
function counterpart(c: Conversation | undefined, candidate: boolean) {
  if (!c) return 'Conversación'
  return candidate ? c.companyName : (c.candidateEmail ?? 'Persona candidata')
}

/** Ocupa el alto visible que queda bajo los avisos, para que el cuadro de escritura nunca quede fuera de la pantalla. */
function useFillHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current
      if (!el || window.innerWidth < 1024) return setHeight(null)
      const top = el.getBoundingClientRect().top + window.scrollY
      // Lo que los contenedores agregan debajo (márgenes, rellenos y bordes) también ocupa pantalla.
      let below = 0
      for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
        const css = getComputedStyle(node)
        below += parseFloat(css.marginBottom) + (node === el ? 0 : parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth))
      }
      setHeight(Math.max(480, window.innerHeight - top - below))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return { ref, height }
}

/**
 * Mensajes entre la empresa y la persona candidata, uno por postulación, en tres zonas: bandeja, conversación y
 * contexto del proceso (ocultable). En móvil, una cosa a la vez.
 */
export function MessagesPage({ applicationId }: { applicationId?: string }) {
  const { state: auth } = useAuth()
  const token = auth.status === 'authenticated' ? auth.accessToken : ''
  const candidate = auth.status === 'authenticated' ? auth.user.role === 'CANDIDATE' : true
  const [showContext, setShowContext] = useState(true)
  const { ref, height } = useFillHeight<HTMLDivElement>()
  const inbox = useInbox(token)
  const open = inbox.items.find((c) => c.applicationId === applicationId)

  return <div ref={ref} style={height ? { height } : undefined} className="flex w-full max-w-[1440px] flex-col lg:flex-row lg:overflow-hidden">
    <section aria-label="Conversaciones" className={cn('flex min-h-0 flex-col border-ink-100 lg:w-[21rem] lg:shrink-0 lg:border-r', applicationId && 'hidden lg:flex')}>
      <InboxPanel inbox={inbox} candidate={candidate} current={applicationId} />
    </section>
    <section aria-label="Conversación" className={cn('flex min-h-0 min-w-0 flex-1 flex-col', !applicationId && 'hidden lg:flex')}>
      {applicationId
        ? <Thread key={applicationId} token={token} applicationId={applicationId} candidate={candidate} conversation={open}
          showContext={showContext} onToggleContext={() => setShowContext((v) => !v)} onRead={inbox.refresh} />
        : <StateMessage icon={MessagesSquare} title="Elige una conversación" description="Los mensajes de cada postulación aparecen aquí." className="m-auto" />}
    </section>
    {applicationId && showContext && <aside aria-label="Contexto del proceso" className="hidden w-80 shrink-0 overflow-y-auto border-l border-ink-100 px-6 py-6 xl:block">
      <ContextPanel token={token} applicationId={applicationId} candidate={candidate} conversation={open} />
    </aside>}
  </div>
}

// ---- bandeja ----

function useInbox(token: string) {
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [items, setItems] = useState<Conversation[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [hasMore, setHasMore] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(q), 300)
    return () => window.clearTimeout(timer)
  }, [q])

  useEffect(() => {
    let active = true
    messagesApi.inbox(token, { q: search, filter, limit: INBOX_PAGE }).then((page) => {
      if (!active) return
      setItems(page)
      setHasMore(page.length === INBOX_PAGE)
      setStatus('ready')
    }, () => active && setStatus('error'))
    return () => { active = false }
  }, [token, search, filter, version])

  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  useRealtimeNotices((n) => { if (n.type === 'message.sent' || n.type === 'reconnected' || n.type === 'conversation.read') refresh() })

  const more = useCallback(async () => {
    const last = items.at(-1)
    if (!last?.cursor) return
    const page = await messagesApi.inbox(token, { q: search, filter, before: last.cursor, limit: INBOX_PAGE })
    setItems((all) => [...all, ...page.filter((p) => !all.some((a) => a.applicationId === p.applicationId))])
    setHasMore(page.length === INBOX_PAGE)
  }, [items, token, search, filter])

  return { q, setQ, filter, setFilter, items, status, hasMore, more, refresh, retry: refresh, searching: search.trim().length > 0 }
}

function InboxPanel({ inbox, candidate, current }: { inbox: ReturnType<typeof useInbox>; candidate: boolean; current?: string }) {
  const searchId = useId()
  const filters: [InboxFilter, string][] = [['all', 'Todas'], ['unread', 'Sin leer'], ['awaiting', 'Por responder']]
  return <>
    <div className="flex flex-col gap-3.5 px-4 pt-6 pb-3 sm:px-5">
      <h1 className="text-2xl font-bold tracking-tight text-navy-900">Mensajes</h1>
      <label htmlFor={searchId} className="flex min-h-11 items-center gap-2.5 rounded-[0.625rem] px-3.5 text-ink-500 ring-1 ring-ink-300 ring-inset focus-within:ring-2 focus-within:ring-azure-500">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">Buscar</span>
        <input id={searchId} type="search" value={inbox.q} onChange={(e) => inbox.setQ(e.target.value)}
          placeholder={candidate ? 'Buscar empresa o vacante' : 'Buscar persona o vacante'}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink-900 placeholder:text-ink-500 focus:outline-none" />
      </label>
      <div role="tablist" aria-label="Filtrar conversaciones" className="flex gap-5">
        {filters.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={inbox.filter === key} onClick={() => inbox.setFilter(key)}
          className={cn('min-h-10 cursor-pointer text-sm font-semibold', inbox.filter === key ? 'text-navy-900 shadow-[inset_0_-2px_0_var(--color-azure-600)]' : 'text-ink-700 hover:text-navy-900')}>{label}</button>)}
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {inbox.status === 'loading' && <p role="status" className="px-3 py-4 text-sm text-ink-700">Cargando conversaciones…</p>}
      {inbox.status === 'error' && <div role="alert" className="flex flex-col items-start gap-3 px-3 py-4 text-sm text-ink-700">
        <p>No pudimos cargar tus conversaciones. Revisa tu conexión.</p><Button size="sm" variant="secondary" onClick={inbox.retry}>Intentar de nuevo</Button></div>}
      {inbox.status === 'ready' && inbox.items.length === 0 && <p className="px-3 py-6 text-sm leading-relaxed text-ink-700">
        {inbox.searching ? `Ninguna conversación coincide con «${inbox.q.trim()}».`
          : inbox.filter === 'unread' ? 'No tienes mensajes sin leer.'
            : inbox.filter === 'awaiting' ? 'No hay conversaciones esperando tu respuesta.'
              : candidate ? 'Todavía no hay conversaciones. Las empresas te escriben aquí cuando avanzan con tu postulación.'
                : 'Todavía no hay conversaciones. Escribe a una persona desde su postulación.'}</p>}
      <ul className="flex flex-col gap-0.5">
        {inbox.items.map((c) => <li key={c.applicationId}><InboxRow conversation={c} candidate={candidate} current={c.applicationId === current} /></li>)}
      </ul>
      {inbox.hasMore && <Button variant="secondary" size="sm" className="mx-3 mt-3" onClick={() => void inbox.more()}>Ver más conversaciones</Button>}
    </div>
  </>
}

function InboxRow({ conversation: c, candidate, current }: { conversation: Conversation; candidate: boolean; current: boolean }) {
  const mineLast = candidate ? c.lastFromCandidate : !c.lastFromCandidate
  return <AppLink href={`/mensajes/${c.applicationId}`} aria-current={current ? 'page' : undefined}
    className={cn('flex flex-col rounded-[0.625rem] px-3 py-3 font-normal text-ink-900 no-underline hover:bg-azure-50 hover:text-ink-900 hover:no-underline', current && 'bg-azure-100 hover:bg-azure-100')}>
    <span className="flex items-baseline gap-2">
      <span className={cn('min-w-0 flex-1 truncate text-[0.9375rem]', c.unread ? 'font-bold' : 'font-semibold')}>{counterpart(c, candidate)}</span>
      <time dateTime={c.lastSentAt} className="shrink-0 text-xs text-ink-500">{when(c.lastSentAt)}</time>
    </span>
    <span className="truncate text-[0.8125rem] text-ink-500">{c.vacancyTitle}</span>
    <span className="flex items-center gap-2">
      <span className={cn('min-w-0 flex-1 truncate text-sm', c.unread ? 'font-semibold text-ink-900' : 'text-ink-700')}>
        {mineLast && <span className="font-normal text-ink-500">{candidate ? 'Tú: ' : 'Tu equipo: '}</span>}{c.lastMessage}</span>
      {c.unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-azure-600 px-1.5 text-xs font-semibold text-white">{c.unread}<span className="sr-only"> sin leer</span></span>}
    </span>
  </AppLink>
}

// ---- conversación ----

/** Mensaje en pantalla: confirmado por la API o propio en camino. */
type Shown = Message & { state: 'sent' | 'sending' | 'failed'; clientId?: string }
type Entry = { kind: 'day'; key: string; label: string } | { kind: 'message'; key: string; message: Shown } | { kind: 'event'; key: string; at: string; text: string; interviewId: string }

const byPosition = (a: { sentAt: string; id: string }, b: { sentAt: string; id: string }) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id)

function useThread(token: string, applicationId: string) {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error' | 'missing' | 'hidden'; message?: string }>({ status: 'loading' })
  const [messages, setMessages] = useState<Shown[]>([])
  const [meta, setMeta] = useState<Omit<MessagePage, 'messages'>>({ hasMore: false, canWrite: false })
  const confirmed = useRef<Shown[]>([])

  const merge = useCallback((incoming: Message[]) => setMessages((all) => {
    const byId = new Map(all.filter((m) => m.state === 'sent').map((m) => [m.id, m]))
    incoming.forEach((m) => byId.set(m.id, { ...m, state: 'sent' }))
    const sent = [...byId.values()].sort(byPosition)
    confirmed.current = sent
    const pending = all.filter((m) => m.state !== 'sent' && !incoming.some((i) => i.id === m.id))
    return [...sent, ...pending]
  }), [])

  const load = useCallback(async () => {
    try {
      const page = await messagesApi.page(token, applicationId)
      merge(page.messages)
      setMeta({ hasMore: page.hasMore, canWrite: page.canWrite, closed: page.closed, peerRead: page.peerRead })
      setState({ status: 'ready' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setState({ status: 'missing' })
      else if (err instanceof ApiError && err.status === 403) setState({ status: 'hidden', message: err.message })
      else setState((s) => s.status === 'ready' ? s : { status: 'error', message: errorMessage(err, 'No se pudo cargar la conversación.') })
    }
  }, [token, applicationId, merge])

  /** Lo nuevo desde el último mensaje confirmado, sin huecos aunque hayan llegado muchos sin conexión. */
  const catchUp = useCallback(async () => {
    const last = confirmed.current.at(-1)
    if (!last?.cursor) return load()
    let after = last.cursor
    for (let round = 0; round < 10; round++) {
      const page = await messagesApi.page(token, applicationId, { after })
      merge(page.messages)
      setMeta((m) => ({ ...m, canWrite: page.canWrite, closed: page.closed, peerRead: page.peerRead }))
      const next = page.messages.at(-1)?.cursor
      if (!page.hasMore || !next) break
      after = next
    }
  }, [token, applicationId, merge, load])

  const older = useCallback(async () => {
    const first = confirmed.current[0]
    if (!first?.cursor) return
    const page = await messagesApi.page(token, applicationId, { before: first.cursor })
    merge(page.messages)
    setMeta((m) => ({ ...m, hasMore: page.hasMore }))
  }, [token, applicationId, merge])

  useEffect(() => { void load() }, [load])

  const send = useCallback(async (body: string, clientId: string = crypto.randomUUID()) => {
    const temp: Shown = { id: `local-${clientId}`, applicationId, body, sentAt: new Date().toISOString(), fromCandidate: false, mine: true, state: 'sending', clientId }
    setMessages((all) => [...all.filter((m) => m.clientId !== clientId), temp])
    try {
      const saved = await messagesApi.send(token, applicationId, body, clientId)
      setMessages((all) => all.filter((m) => m.clientId !== clientId))
      merge([saved])
      return null
    } catch (err) {
      const text = errorMessage(err, 'No se pudo enviar el mensaje.')
      setMessages((all) => all.map((m) => m.clientId === clientId ? { ...m, state: 'failed' } : m))
      if (err instanceof ApiError && (err.code === 'message.closed' || err.code === 'access.cv-not-shared')) void load()
      return text
    }
  }, [token, applicationId, merge, load])

  return { state, messages, meta, catchUp, older, send, reload: load }
}

function Thread({ token, applicationId, candidate, conversation, showContext, onToggleContext, onRead }: {
  token: string; applicationId: string; candidate: boolean; conversation: Conversation | undefined
  showContext: boolean; onToggleContext: () => void; onRead: () => void
}) {
  const thread = useThread(token, applicationId)
  const realtime = useRealtime()
  const emit = realtime?.emit
  const log = useRef<HTMLOListElement>(null)
  const stickToBottom = useRef(true)
  const [olderLoading, setOlderLoading] = useState(false)
  const events = useProcessEvents(token, applicationId, candidate)
  const title = counterpart(conversation, candidate)

  useRealtimeNotices((notice) => {
    if (notice.type === 'reconnected' || (notice.type === 'message.sent' && notice.applicationId === applicationId)) void thread.catchUp()
  })

  // Leído hasta el último mensaje del otro lado que está en pantalla, solo con la pestaña visible.
  const lastFromOther = [...thread.messages].reverse().find((m) => m.state === 'sent' && !(candidate ? m.fromCandidate : !m.fromCandidate))
  const readKey = useRef('')
  useEffect(() => {
    if (!lastFromOther) return
    function mark() {
      if (document.visibilityState !== 'visible' || !lastFromOther || readKey.current === lastFromOther.id) return
      readKey.current = lastFromOther.id
      messagesApi.markRead(token, applicationId, lastFromOther.id).then(() => { emit?.({ type: 'conversation.read', applicationId }); onRead() },
        () => { readKey.current = '' })
    }
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [lastFromOther, token, applicationId, emit, onRead])

  const entries = useMemo(() => {
    const items: (Entry & { at: string })[] = [
      ...thread.messages.map((m) => ({ kind: 'message' as const, key: m.id, message: m, at: m.sentAt })),
      ...events.map((e) => ({ ...e, kind: 'event' as const })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    const withDays: Entry[] = []
    let day = ''
    for (const item of items) {
      const key = dayKey(item.at)
      if (key !== day) { withDays.push({ kind: 'day', key: `day-${key}`, label: daySeparator(item.at) }); day = key }
      withDays.push(item)
    }
    return withDays
  }, [thread.messages, events])

  useLayoutEffect(() => {
    const el = log.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [entries.length])

  const peer = thread.meta.peerRead
  const isRead = (m: Shown) => !!peer && m.state === 'sent' && (m.sentAt < peer.sentAt || (m.sentAt === peer.sentAt && m.id <= peer.messageId))

  return <>
    <header className="flex items-center gap-3 border-b border-ink-100 px-4 py-3.5 sm:px-7">
      <AppLink href="/mensajes" className="grid size-11 shrink-0 place-items-center rounded-full text-navy-700 hover:bg-azure-50 lg:hidden">
        <ArrowLeft className="size-5" aria-hidden="true" /><span className="sr-only">Volver a mensajes</span></AppLink>
      <div className="min-w-0">
        <h2 className="truncate text-[1.0625rem] font-bold text-navy-900">{title}</h2>
        {conversation && <p className="truncate text-[0.8125rem] text-ink-500">{conversation.vacancyTitle}</p>}
      </div>
      {!candidate && thread.meta.canWrite && <Button variant="secondary" size="sm" className="ml-auto hidden min-h-11 sm:inline-flex" onClick={() => navigate(`/entrevistas?postulacion=${applicationId}`)}>Agendar entrevista</Button>}
      <Button variant="secondary" size="sm" aria-expanded={showContext} onClick={onToggleContext} className={cn('hidden min-h-11 xl:inline-flex', candidate || !thread.meta.canWrite ? 'ml-auto' : '')}>
        {showContext ? 'Ocultar contexto' : 'Ver contexto'}</Button>
    </header>
    {realtime?.status === 'offline' && <p role="status" className="bg-mid-100 px-5 py-2 text-[0.8125rem] text-mid-700 sm:px-7">Reconectando. Puedes seguir escribiendo; al volver traeremos todo lo que falte.</p>}

    {thread.state.status === 'loading' && <p role="status" className="p-7 text-sm text-ink-700">Cargando la conversación…</p>}
    {thread.state.status === 'error' && <div role="alert" className="flex flex-col items-start gap-3 p-7 text-sm text-ink-700">
      <p>{thread.state.message}</p><Button variant="secondary" onClick={() => void thread.reload()}>Intentar de nuevo</Button></div>}
    {thread.state.status === 'missing' && <StateMessage icon={MessagesSquare} title="Esta conversación no existe" description="Puede que la postulación se haya retirado."
      action={<Button onClick={() => navigate('/mensajes')}>Ver mis mensajes</Button>} className="m-auto" />}
    {thread.state.status === 'hidden' && <p className="m-7 rounded-lg bg-ink-100 px-4 py-3 text-sm leading-relaxed text-ink-700">Esta persona dejó de compartir sus datos. La conversación ya no está disponible.</p>}
    {thread.state.status === 'ready' && <>
      <ol ref={log} role="log" aria-label={`Mensajes con ${title}`} onScroll={(e) => {
        const el = e.currentTarget
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-6 sm:px-7">
        {thread.meta.hasMore && <li className="self-center"><Button variant="secondary" size="sm" disabled={olderLoading} onClick={async () => {
          setOlderLoading(true); stickToBottom.current = false
          try { await thread.older() } finally { setOlderLoading(false) }
        }}>{olderLoading && <LoaderCircle className="animate-spin" aria-hidden="true" />}Ver mensajes anteriores</Button></li>}
        {entries.length === 0 && <li className="m-auto max-w-sm text-center text-sm text-ink-500">
          {candidate ? 'Todavía no hay mensajes en esta postulación.' : 'Todavía no hay mensajes. Escribe el primero: la persona podrá responderte aquí.'}</li>}
        {entries.map((entry) => entry.kind === 'day'
          ? <li key={entry.key} className="self-center py-2 text-[0.8125rem] font-semibold text-ink-500">{entry.label}</li>
          : entry.kind === 'event'
            ? <li key={entry.key} className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-1 text-center text-[0.8125rem] leading-5 text-ink-700">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full border-2 border-azure-600" />{entry.text}
              <AppLink href={`/entrevistas?cita=${entry.interviewId}`} className="text-[0.8125rem]">Ver entrevista</AppLink></li>
            : <Bubble key={entry.key} message={entry.message} candidate={candidate} read={isRead(entry.message)}
              onRetry={() => void thread.send(entry.message.body, entry.message.clientId)} />)}
      </ol>
      <Composer canWrite={thread.meta.canWrite} closed={!!thread.meta.closed} candidate={candidate}
        onSend={async (text) => { stickToBottom.current = true; return thread.send(text) }} />
    </>}
  </>
}

function Bubble({ message: m, candidate, read, onRetry }: { message: Shown; candidate: boolean; read: boolean; onRetry: () => void }) {
  const ownSide = m.state !== 'sent' || (candidate ? m.fromCandidate : !m.fromCandidate)
  const status = m.state === 'sending' ? 'Enviando…' : m.state === 'failed' ? null : `${time.format(new Date(m.sentAt))}${m.mine ? (read ? ', leído' : ', enviado') : ''}`
  return <li className={cn('flex max-w-[88%] flex-col gap-1 sm:max-w-[65%]', ownSide ? 'items-end self-end' : 'items-start self-start')}>
    {!m.mine && ownSide && <span className="px-1 text-xs font-medium text-ink-500">Tu equipo</span>}
    <p className={cn('px-3.5 py-2.5 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap',
      ownSide ? 'rounded-[14px_14px_4px_14px] bg-navy-900 text-white' : 'rounded-[4px_14px_14px_14px] bg-azure-100 text-ink-900',
      m.state === 'sending' && 'opacity-70')}>
      <span className="sr-only">{m.mine ? 'Tú' : ownSide ? 'Tu equipo' : 'La otra persona'}: </span>{m.body}</p>
    {status && <span className="px-1 text-xs text-ink-500">{status}</span>}
    {m.state === 'failed' && <span role="alert" className="flex items-center gap-2 px-1 text-xs text-low-700">No se envió
      <button type="button" onClick={onRetry} className="min-h-8 cursor-pointer font-semibold text-azure-600 underline underline-offset-2">Reintentar</button></span>}
  </li>
}

function Composer({ canWrite, closed, candidate, onSend }: {
  canWrite: boolean; closed: boolean; candidate: boolean; onSend: (text: string) => Promise<string | null>
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const id = useId()
  const remaining = MESSAGE_MAX - [...text].length

  if (!canWrite) {
    return <p className="flex gap-3 border-t border-ink-100 px-5 py-4 text-sm leading-relaxed text-ink-700 sm:px-7">
      <Info className="mt-0.5 size-4 shrink-0 text-navy-700" aria-hidden="true" />
      {closed ? 'Este proceso terminó. Puedes leer la conversación, pero ya no se pueden enviar mensajes.'
        : candidate ? 'Podrás responder cuando la empresa te escriba por esta postulación.'
          : 'La persona retiró el permiso de compartir sus datos. No se le pueden enviar mensajes.'}
    </p>
  }

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const body = text.trim()
    if (!body || remaining < 0) return
    setText('')
    setError('')
    // El mensaje aparece al momento como «Enviando…»; si falla, queda con «Reintentar» y no se pierde.
    const problem = await onSend(body)
    if (problem) setError(problem)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  return <form onSubmit={(e) => void send(e)} className="flex flex-col gap-2 border-t border-ink-100 px-4 pt-3.5 pb-5 sm:px-7">
    {error && <p role="alert" className="text-sm text-low-700">{error}</p>}
    <div className="flex items-end gap-2.5">
      <label htmlFor={id} className="sr-only">Escribe un mensaje</label>
      <Textarea id={id} rows={2} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
        placeholder={candidate ? 'Escribe tu respuesta' : 'Escribe un mensaje'} aria-describedby={`${id}-ayuda`}
        aria-invalid={remaining < 0 ? true : undefined} className="max-h-40 min-h-12 resize-none text-[0.9375rem]" />
      <Button type="submit" disabled={!text.trim() || remaining < 0} className="min-h-12 px-5">
        <SendHorizontal aria-hidden="true" />Enviar</Button>
    </div>
    <p id={`${id}-ayuda`} className="flex flex-wrap justify-between gap-x-4 px-1 text-xs text-ink-500">
      <span>Enter envía; Mayús + Enter, nueva línea. La hora de una entrevista se confirma en Entrevistas.</span>
      {remaining <= 200 && <span aria-live="polite" className={cn(remaining < 0 && 'font-semibold text-low-700')}>
        {remaining < 0 ? `Sobran ${-remaining} caracteres` : `Quedan ${remaining} caracteres`}</span>}
    </p>
  </form>
}

// ---- proceso: entrevistas de la postulación ----

/** Eventos de las entrevistas de esta postulación, para mostrarlos en la conversación sin copiarlos al chat. */
function useProcessEvents(token: string, applicationId: string, candidate: boolean) {
  const [events, setEvents] = useState<{ key: string; at: string; text: string; interviewId: string }[]>([])
  const [version, setVersion] = useState(0)
  useRealtimeNotices((n) => { if (n.type === 'interview.changed' && n.applicationId === applicationId) setVersion((v) => v + 1) })
  useEffect(() => {
    let active = true
    interviewsApi.forApplication(token, applicationId).then(async (page) => {
      const histories = await Promise.all(page.items.map((item) => interviewsApi.history(token, item.interview.id)
        .then((h) => ({ id: item.interview.id, h }), () => ({ id: item.interview.id, h: [] as InterviewEvent[] }))))
      if (!active) return
      setEvents(histories.flatMap(({ id, h }) => h.map((e, n) => ({
        key: `${id}-${e.version}`, at: e.changedAt, interviewId: id, text: `${historyLine(e, h[n - 1], !candidate)}.`,
      }))))
    }, () => active && setEvents([]))
    return () => { active = false }
  }, [token, applicationId, candidate, version])
  return events
}

function ContextPanel({ token, applicationId, candidate, conversation }: {
  token: string; applicationId: string; candidate: boolean; conversation: Conversation | undefined
}) {
  const [items, setItems] = useState<InterviewItem[] | null>(null)
  useEffect(() => {
    let active = true
    interviewsApi.forApplication(token, applicationId).then((p) => active && setItems(p.items), () => active && setItems([]))
    return () => { active = false }
  }, [token, applicationId])
  const [now] = useState(() => Date.now())
  const next = items?.filter((i) => ['INVITED', 'CONFIRMED'].includes(i.interview.status) && Date.parse(i.interview.startsAt) > now)[0]
  const state = next ? interviewState(next, !candidate) : null
  return <div className="flex flex-col gap-7">
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-semibold text-ink-500">Próxima entrevista</h3>
      {items === null ? <p className="text-sm text-ink-500">Cargando…</p> : next && state ? <>
        <strong className="text-lg font-bold text-navy-900">{relativeWhen(next.interview.startsAt)}</strong>
        <span className="text-sm text-ink-700">{next.interview.title}, {next.interview.durationMinutes} min</span>
        <span className="mt-1"><Badge tone={state.tone}>{state.label}</Badge></span>
        <AppLink href={`/entrevistas?cita=${next.interview.id}`} className="inline-flex min-h-10 items-center text-sm">Abrir en Entrevistas</AppLink>
      </> : <p className="text-sm leading-relaxed text-ink-700">{candidate ? 'No hay entrevistas agendadas.' : 'No hay entrevistas agendadas.'}
        {!candidate && <> <AppLink href={`/entrevistas?postulacion=${applicationId}`} className="text-sm">Agendar una</AppLink></>}</p>}
    </section>
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-semibold text-ink-500">{candidate ? 'Tu postulación' : 'Candidatura'}</h3>
      {conversation && <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-sm leading-relaxed">
        <dt className="text-ink-500">Vacante</dt><dd>{conversation.vacancyTitle}</dd>
        <dt className="text-ink-500">{candidate ? 'Empresa' : 'Persona'}</dt><dd className="break-words">{candidate ? conversation.companyName : conversation.candidateEmail}</dd>
      </dl>}
      {candidate && <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(applicationId)}`} className="inline-flex min-h-10 items-center text-sm">Ver mi postulación</AppLink>}
    </section>
    <p className="text-[0.8125rem] leading-relaxed text-ink-500">{candidate
      ? 'Los mensajes no cambian tu etapa ni la decisión de la empresa.'
      : 'Tu equipo también ve esta conversación. Los mensajes no cambian la etapa ni la decisión.'}</p>
  </div>
}

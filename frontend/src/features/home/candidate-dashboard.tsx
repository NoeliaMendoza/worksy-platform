import { ArrowRight, BriefcaseBusiness, CalendarDays, FileText, MessageSquare, type LucideIcon } from 'lucide-react'
import { useCallback, useContext, useEffect, useState } from 'react'
import { AppLink } from '@/components/app-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/ui/section-card'
import { useAuth } from '@/features/auth/auth-context'
import { applicationsApi } from '@/features/application/api'
import { ApplicationUpdatesContext } from '@/features/application/application-updates-context'
import { stageLabel } from '@/features/application/stage-labels'
import { cvApi, MAX_CVS } from '@/features/cv/api'
import { interviewsApi } from '@/features/interviews/api'
import { interviewTime } from '@/features/interviews/interview-time'
import { messagesApi } from '@/features/messages/api'
import { formatDate } from '@/features/vacancy/labels'
import { useRealtime, useRealtimeNotices } from '@/lib/realtime-context'
import { useResource, type Resource } from '@/lib/use-resource'

export function CandidateDashboard() {
  const { state } = useAuth()
  if (state.status !== 'authenticated' || state.user.role !== 'CANDIDATE') return null
  return <Dashboard token={state.accessToken} />
}

function Dashboard({ token }: { token: string }) {
  const applications = useResource(() => applicationsApi.mine(token), `home-apps:${token}`, 'No se pudieron cargar tus procesos.')
  const agenda = useResource(() => interviewsApi.list(token, 'upcoming'), `home-agenda:${token}`, 'No se pudo cargar tu agenda.')
  const messages = useResource(() => messagesApi.inbox(token), `home-messages:${token}`, 'No se pudieron cargar tus mensajes.')
  const cv = useResource(async () => {
    const [files, consents] = await Promise.all([cvApi.list(token), cvApi.consents(token)])
    return { files, consents }
  }, `home-cv:${token}`, 'No se pudo comprobar tu CV y sus permisos.')
  const updates = useContext(ApplicationUpdatesContext)
  const status = useRealtime()?.status
  const [now, setNow] = useState(() => Date.now())
  const refreshApps = applications.refresh
  const refreshAgenda = agenda.refresh
  const refreshMessages = messages.refresh
  const refreshCv = cv.refresh
  const refreshUpdates = updates?.refresh
  const refreshAll = useCallback(() => {
    // El proveedor de novedades ya atiende foco, conexión y reconexión.
    refreshApps(); refreshAgenda(); refreshMessages(); refreshCv()
  }, [refreshApps, refreshAgenda, refreshMessages, refreshCv])
  useRealtimeNotices((notice) => {
    if (notice.type === 'reconnected') refreshAll()
    if (notice.type === 'application.stage.changed') refreshApps()
    if (notice.type === 'interview.changed') refreshAgenda()
    if (notice.type === 'message.sent' || notice.type === 'conversation.read') refreshMessages()
  })
  useEffect(() => {
    window.addEventListener('focus', refreshAll)
    function visible() { if (document.visibilityState === 'visible') { refreshAll(); refreshUpdates?.() } }
    document.addEventListener('visibilitychange', visible)
    return () => { window.removeEventListener('focus', refreshAll); document.removeEventListener('visibilitychange', visible) }
  }, [refreshAll, refreshUpdates])
  useEffect(() => { if (status === 'online') refreshAll() }, [status, refreshAll])
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); refreshAgenda() }, 60_000)
    return () => window.clearInterval(timer)
  }, [refreshAgenda])
  const active = applications.state.status === 'ready' ? applications.state.data.filter((a) => a.stage !== 'HIRED' && a.stage !== 'REJECTED') : []
  const upcoming = agenda.state.status === 'ready' ? agenda.state.data.items.filter((item) => ['INVITED', 'CONFIRMED'].includes(item.interview.status)
    && Date.parse(item.interview.startsAt) > now).sort((a, b) => Date.parse(a.interview.startsAt) - Date.parse(b.interview.startsAt)) : []
  const unreadMessages = messages.state.status === 'ready' ? messages.state.data.reduce((sum, item) => sum + item.unread, 0) : 0
  const unreadConversations = messages.state.status === 'ready' ? messages.state.data.filter((item) => item.unread > 0)
    .sort((a, b) => Date.parse(b.lastSentAt) - Date.parse(a.lastSentAt)) : []
  const recent = applications.state.status === 'ready' ? [...applications.state.data].sort((a, b) => Date.parse(b.appliedAt) - Date.parse(a.appliedAt) || a.id.localeCompare(b.id)).slice(0, 3) : []
  const invitation = upcoming.find((item) => item.interview.status === 'INVITED')
  const latestUpdate = updates?.state.status === 'ready' ? [...updates.state.data.updates].sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt))[0] : undefined
  const noActivity = agenda.state.status === 'ready' && upcoming.length === 0 && !agenda.state.data.hasMore
    && messages.state.status === 'ready' && unreadMessages === 0
    && updates?.state.status === 'ready' && updates.state.data.unread === 0 && updates.state.data.updates.length === 0
  const nextAction = invitation
    ? { title: 'Tienes una entrevista por confirmar', description: `Revisa la invitación de ${invitation.companyName} y responde desde tu agenda.`, label: 'Revisar invitación', href: '/entrevistas' }
    : unreadMessages > 0 ? { title: 'Hay mensajes que requieren tu atención', description: 'Consulta las conversaciones pendientes con las empresas.', label: 'Leer mensajes', href: '/mensajes' }
      : latestUpdate ? { title: 'Hay novedades en tus postulaciones', description: 'Revisa los cambios de etapa compartidos por las empresas.', label: 'Revisar novedades', href: `/postulaciones?postulacion=${encodeURIComponent(latestUpdate.applicationId)}` }
      : cv.state.status === 'ready' && cv.state.data.files.length === 0 ? { title: 'Prepara tu CV para postular', description: 'Añade un PDF y revisa el permiso para compartirlo con las empresas a las que te postules.', label: 'Preparar mi CV', href: '/mi-cv' }
        : cv.state.status === 'ready' && !cv.state.data.consents.shareWithRecruiters ? { title: 'Revisa el permiso de tu CV', description: 'Tienes un archivo guardado. Comprueba su visibilidad antes de enviar una postulación.', label: 'Revisar permisos', href: '/mi-cv' }
          : { title: 'Encuentra tu próxima oportunidad', description: 'Explora vacantes y consulta sus requisitos antes de postular.', label: 'Buscar vacantes', href: '/vacantes' }
  return <div className="app-page">
    <header aria-labelledby="candidate-welcome-title" className="relative flex items-center overflow-hidden rounded-card border border-azure-200 bg-azure-50 px-5 py-6 sm:px-6 md:min-h-50 md:py-7">
      <div className="relative z-10 min-w-0 md:max-w-[calc(100%-18rem)] xl:max-w-[calc(100%-22rem)]">
        <h1 id="candidate-welcome-title" className="text-2xl font-bold leading-tight tracking-tight text-navy-900 sm:text-[2rem]">Bienvenido a Worksy</h1>
        <p className="mt-2 max-w-[55ch] text-sm leading-relaxed text-ink-700 sm:text-base">Encuentra oportunidades y sigue tus procesos de selección.</p>
        <Button asChild variant="accent" className="mt-4"><AppLink href="/vacantes" className="text-white hover:text-white hover:no-underline">Explorar vacantes<ArrowRight aria-hidden="true" /></AppLink></Button>
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 hidden w-80 md:block xl:w-96">
        <img src="/illustrations/candidate-welcome.webp" width={640} height={480} alt="" decoding="async" className="absolute -top-2 right-0 h-auto w-full xl:-top-3" />
      </div>
    </header>
    <div className="grid grid-cols-2 overflow-hidden rounded-card border border-ink-100 bg-white shadow-soft xl:grid-cols-4">
      <Summary title="Procesos en curso" icon={BriefcaseBusiness} state={applications.state} value={String(active.length)} href="/postulaciones" action="Ver procesos" onRetry={applications.retry} />
      <Summary title="Próximas entrevistas" icon={CalendarDays} state={agenda.state} value={`${upcoming.length}${agenda.state.status === 'ready' && agenda.state.data.hasMore ? '+' : ''}`} href="/entrevistas" action="Ver entrevistas" onRetry={agenda.retry} />
      <Summary title="Mensajes sin leer" icon={MessageSquare} state={messages.state} value={String(unreadMessages)} href="/mensajes" action="Ver mensajes" onRetry={messages.retry} />
      <Summary title="Archivos de CV" icon={FileText} state={cv.state} value={`${cv.state.status === 'ready' ? cv.state.data.files.length : '—'} / ${MAX_CVS}`} href="/mi-cv" action="Gestionar CV" onRetry={cv.retry} />
    </div>
    {nextAction.href !== '/vacantes' && <section aria-label="Acción prioritaria" className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-ink-100 border-l-4 border-l-azure-600 bg-white px-4 py-3">
      <div className="min-w-0 flex-1 basis-60"><p className="text-xs font-semibold text-azure-600">Tu siguiente paso</p>
        <h2 className="mt-1 text-base font-semibold text-navy-900">{nextAction.title}</h2>
        <p className="mt-1 max-w-[65ch] break-words text-sm leading-relaxed text-ink-700">{nextAction.description}</p></div>
      <Button asChild><AppLink href={nextAction.href} className="text-white hover:text-white hover:no-underline">{nextAction.label}<ArrowRight aria-hidden="true" /></AppLink></Button>
    </section>}
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel title="Postulaciones recientes" href="/postulaciones" action="Ver todas las postulaciones">
          <ResourceMessage state={applications.state} onRetry={applications.retry} />
          {applications.state.status === 'ready' && (recent.length === 0 ? <div className="text-sm leading-relaxed text-ink-700"><p>Aún no has enviado postulaciones.</p><AppLink href="/vacantes" className="mt-2 inline-flex min-h-8 items-center">Buscar una vacante</AppLink></div>
            : <ul className="divide-y divide-ink-100">{recent.map((a) => <li key={a.id} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0"><p className="break-words text-sm font-semibold">{a.vacancyTitle}</p><p className="mt-1 break-words text-sm text-ink-700">{a.companyName}</p>
                <p className="mt-1 text-xs text-ink-500">Enviada el <time dateTime={a.appliedAt}>{formatDate(a.appliedAt)}</time></p></div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 sm:max-w-44 sm:flex-col sm:items-end">
                <div className="flex flex-wrap items-center gap-2 sm:justify-end"><Badge tone={a.stage === 'HIRED' ? 'high' : a.stage === 'REJECTED' ? 'neutral' : 'azure'}>{stageLabel[a.stage ?? 'RECEIVED']}</Badge>
                {updates?.state.status === 'ready' && updates.state.data.updates.some((u) => u.applicationId === a.id) && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-azure-600"><span aria-hidden="true" className="size-1.5 rounded-full bg-azure-600" />Cambio sin leer</span>}</div>
                <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(a.id)}`} aria-label={`Ver seguimiento de ${a.vacancyTitle}`} className="inline-flex min-h-10 items-center gap-1 text-xs font-medium">Seguimiento<ArrowRight className="size-3" aria-hidden="true" /></AppLink></div>
            </li>)}</ul>)}
        </Panel>
        <Panel title="Prepara tu próxima postulación" href="/mi-cv" action="Revisar mi CV">
          <ResourceMessage state={cv.state} onRetry={cv.retry} />
          {cv.state.status === 'ready' && <>
            <Badge tone={cv.state.data.files.length > 0 && cv.state.data.consents.shareWithRecruiters ? 'high' : 'mid'}>
              {cv.state.data.files.length === 0 ? 'Falta subir un CV' : cv.state.data.consents.shareWithRecruiters ? 'CV y permiso disponibles' : 'Revisa el permiso para compartir'}
            </Badge>
            {(!cv.state.data.files.length || !cv.state.data.consents.shareWithRecruiters) && <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-700">{cv.state.data.files.length === 0 ? 'Sube un PDF para poder elegirlo al postular.'
                : 'Tienes un CV guardado. Revisa el permiso para compartirlo con las empresas a las que te postules.'}</p>}
          </>}
        </Panel>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <SectionCard title="Actividades pendientes">
          {noActivity ? <p className="text-sm leading-relaxed text-ink-700">No tienes actividades pendientes. Las invitaciones, mensajes y novedades aparecerán aquí.</p> : <div className="flex flex-col gap-4 divide-y divide-ink-100 [&>section+section]:pt-4">
        <ActivityGroup title="Tu agenda" icon={CalendarDays} href="/entrevistas" action="Ver todas las entrevistas">
          <ResourceMessage state={agenda.state} onRetry={agenda.retry} />
          {agenda.state.status === 'ready' && (upcoming.length === 0 ? <p className="text-sm leading-relaxed text-ink-700">No tienes entrevistas próximas en esta consulta.</p>
            : <><ol className="divide-y divide-ink-100">{[...upcoming].sort((a, b) => Number(b.interview.status === 'INVITED') - Number(a.interview.status === 'INVITED')).slice(0, 3).map(({ interview: i, vacancyTitle, companyName }) => <li key={i.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2"><p className="break-words text-sm font-semibold">{i.title}</p><Badge tone={i.status === 'INVITED' ? 'mid' : 'high'}>{i.status === 'INVITED' ? 'Por confirmar' : 'Confirmada'}</Badge></div>
              <p className="mt-1 break-words text-sm text-ink-700">{companyName} · {vacancyTitle}</p>
              <p className="mt-2 text-sm font-medium text-navy-900"><time dateTime={i.startsAt}>{interviewTime(i.startsAt, i.zoneId)}</time></p>
              <p className="mt-1 text-xs text-ink-500">{i.zoneId} · {i.durationMinutes} min</p>
              <AppLink href="/entrevistas" className="mt-1 inline-flex min-h-8 items-center text-sm">{i.status === 'INVITED' ? 'Revisar invitación y responder' : 'Consultar detalles de la cita'}</AppLink>
            </li>)}</ol>
              {(upcoming.length > 3 || agenda.state.data.hasMore) && <p className="mt-3 text-xs leading-5 text-ink-500">Mostramos hasta tres citas de esta consulta, priorizando las invitaciones por confirmar.{agenda.state.data.hasMore && ' El contador es parcial: hay más páginas.'} Consulta la agenda completa para ver el resto.</p>}
            </>)}
        </ActivityGroup>
        <ActivityGroup title="Mensajes pendientes" icon={MessageSquare} href="/mensajes" action="Abrir bandeja">
          <ResourceMessage state={messages.state} onRetry={messages.retry} />
          {messages.state.status === 'ready' && (unreadConversations.length === 0 ? <p className="text-sm text-ink-700">No tienes mensajes sin leer.</p>
            : <ul className="divide-y divide-ink-100">{unreadConversations.slice(0, 3).map((item) => <li key={item.applicationId} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-2"><p className="min-w-0 break-words text-sm font-semibold">{item.companyName}</p><Badge tone="azure">{item.unread} sin leer</Badge></div>
              <p className="mt-1 break-words text-sm text-ink-700">{item.vacancyTitle}</p>
              <AppLink href={`/mensajes/${item.applicationId}`} className="mt-1 inline-flex min-h-8 items-center text-sm">Abrir conversación</AppLink>
            </li>)}</ul>)}
        </ActivityGroup>
        <ActivityGroup title="Novedades de tus procesos" icon={BriefcaseBusiness} href="/postulaciones" action="Ver postulaciones">
          {!updates ? <p className="text-sm text-ink-700">Consulta tus postulaciones para revisar el seguimiento.</p> : <>
            <ResourceMessage state={updates.state} onRetry={updates.refresh} />
            {updates.state.status === 'ready' && (updates.state.data.updates.length === 0 ? <p className="text-sm text-ink-700">No tienes cambios de etapa sin leer.</p>
              : <ul className="divide-y divide-ink-100">{updates.state.data.updates.slice(0, 3).map((u) => <li key={u.applicationId} className="py-3 first:pt-0 last:pb-0">
                <p className="break-words text-sm font-semibold">{u.vacancyTitle}</p><p className="mt-1 text-sm text-ink-700">{u.companyName}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2"><Badge tone="azure">{stageLabel[u.stage]}</Badge><time dateTime={u.changedAt} className="text-xs text-ink-500">{formatDate(u.changedAt)}</time></div>
                <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(u.applicationId)}`} className="inline-flex min-h-8 items-center text-xs">Revisar cambio</AppLink>
              </li>)}</ul>)}
          </>}
        </ActivityGroup>
          </div>}
        </SectionCard>
      </div>
    </div>
  </div>
}

function Summary({ title, icon: Icon, state, value, href, action, onRetry }: { title: string; icon: LucideIcon; state: Resource<unknown>; value: string; href: string; action: string; onRetry: () => void }) {
  return <section aria-label={title} className="flex min-w-0 flex-col border-r border-b border-ink-100 px-4 py-3 even:border-r-0 [&:nth-last-child(-n+2)]:border-b-0 xl:border-b-0 xl:even:border-r xl:last:border-r-0">
    <div className="flex items-start justify-between gap-2"><h2 className="min-h-10 text-xs font-medium leading-5 text-ink-700 sm:text-sm md:min-h-5">{title}</h2><Icon className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden="true" /></div>
    <p className="mt-1 text-2xl font-semibold text-navy-900 tabular-nums">{state.status === 'loading' ? '…' : state.status === 'error' ? '—' : value}</p>
    {state.status === 'error' && <p className="mt-1 text-xs text-ink-500">Datos no disponibles. <button className="cursor-pointer underline" onClick={onRetry}>Reintentar</button></p>}
    <AppLink href={href} className="mt-auto inline-flex min-h-10 items-center text-xs">{action}<ArrowRight className="ml-1 size-3 shrink-0" aria-hidden="true" /></AppLink>
  </section>
}

function ResourceMessage({ state, onRetry }: { state: Resource<unknown>; onRetry: () => void }) {
  if (state.status === 'loading') return <p role="status" className="text-sm text-ink-500">Cargando información…</p>
  if (state.status === 'error') return <p role="status" className="text-sm leading-relaxed text-ink-700">{state.message} <button className="cursor-pointer font-medium underline" onClick={onRetry}>Volver a consultar</button></p>
  return null
}

function Panel({ title, href, action, children }: { title: string; href: string; action: string; children: React.ReactNode }) {
  return <SectionCard title={title} action={<AppLink href={href} className="inline-flex min-h-8 items-center text-xs">{action}</AppLink>}>{children}</SectionCard>
}

function ActivityGroup({ title, icon: Icon, href, action, children }: { title: string; icon: LucideIcon; href: string; action: string; children: React.ReactNode }) {
  return <section aria-label={title} className="min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><h3 className="flex items-center gap-2 text-sm font-semibold text-navy-900"><Icon className="size-4 shrink-0 text-ink-500" aria-hidden="true" />{title}</h3><AppLink href={href} className="inline-flex min-h-9 items-center text-xs">{action}</AppLink></div>
    {children}
  </section>
}

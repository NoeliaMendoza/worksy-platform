import { useEffect, useState } from 'react'
import { BriefcaseBusiness, Building2, CalendarDays, Info, MapPin, SearchX } from 'lucide-react'
import { AppLink } from '@/components/app-link'
import { StateMessage } from '@/components/state-message'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ApplyPanel } from '@/features/application/apply-panel'
import { ApiError } from '@/features/auth/api'
import { errorMessage } from '@/lib/http'
import { publicVacancies, type PublicVacancy } from './api'
import { formatDate, modalityLabel } from './labels'
import { OfferContent } from './offer-details'
import { LoadingRows } from './resource-states'

type DetailState = { status: 'loading' } | { status: 'ready'; vacancy: PublicVacancy }
  | { status: 'closed' } | { status: 'unavailable' } | { status: 'error'; message: string }

/** El detalle se vuelve a consultar al cambiar de vacante; una respuesta antigua nunca sustituye a la selección actual. */
export function VacancyDetail({ id, signedIn, onApplicationChange, applicationId, standalone = false }: { id: string; signedIn: boolean; onApplicationChange?: () => void; applicationId?: string; standalone?: boolean }) {
  const [load, setLoad] = useState<{ id: string; value: DetailState }>({ id, value: { status: 'loading' } })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    publicVacancies.get(id).then(
      (vacancy) => { if (active) setLoad({ id, value: { status: 'ready', vacancy } }) },
      (error: unknown) => {
        if (!active) return
        const value: DetailState = error instanceof ApiError && error.status === 410 ? { status: 'closed' }
          : error instanceof ApiError && error.status === 404 ? { status: 'unavailable' }
            : { status: 'error', message: errorMessage(error, 'No se pudo cargar el detalle de la vacante.') }
        setLoad({ id, value })
      },
    )
    return () => { active = false }
  }, [id, attempt])
  useEffect(() => {
    const update = () => setAttempt((n) => n + 1)
    window.addEventListener('focus', update)
    return () => window.removeEventListener('focus', update)
  }, [id])
  const state: DetailState = load.id === id ? load.value : { status: 'loading' }
  if (state.status === 'loading') return <div aria-label="Cargando detalle"><LoadingRows /></div>
  if (state.status === 'closed' || state.status === 'unavailable') return <StateMessage
    icon={state.status === 'closed' ? BriefcaseBusiness : SearchX}
    title={state.status === 'closed' ? 'Esta vacante está cerrada' : 'Esta vacante ya no está disponible'}
    description={state.status === 'closed' ? 'La empresa ya no recibe postulaciones para esta oferta.' : 'La oferta no existe o dejó de estar disponible.'}
    action={applicationId ? <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(applicationId)}`}>Ver mi postulación</AppLink> : undefined} />
  if (state.status === 'error') return <StateMessage icon={Info} title="No se pudo cargar la vacante" description={state.message} tone="error"
    action={<Button variant="secondary" onClick={() => { setLoad({ id, value: { status: 'loading' } }); setAttempt((n) => n + 1) }}>Reintentar detalle</Button>} />

  const v = state.vacancy
  const Title = standalone ? 'h1' : 'h2'
  return <article className="min-w-0 space-y-4" aria-label={`Detalle de ${v.title}`}>
    <header className="rounded-card border border-ink-100 bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><Title className="break-words text-xl font-semibold leading-tight text-navy-900">{v.title}</Title>
          <p className="mt-2 flex items-start gap-2 break-words text-sm font-medium text-ink-700"><Building2 className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden="true" />{v.companyName}</p></div>
        <Badge tone="high">Abierta</Badge>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-700" aria-label="Datos de la vacante">
        <li className="inline-flex items-center gap-1.5"><MapPin className="size-4 shrink-0 text-ink-500" aria-hidden="true" />{v.location || 'Ubicación no indicada'} · {modalityLabel[v.modality]}</li>
        <li className="inline-flex items-center gap-1.5"><CalendarDays className="size-4 shrink-0 text-ink-500" aria-hidden="true" />Publicada el {formatDate(v.publishedAt)}</li>
      </ul>
    </header>
    {signedIn ? <ApplyPanel key={v.id} vacancyId={v.id} vacancyTitle={v.title} companyName={v.companyName} onApplicationChange={onApplicationChange} />
      : <p className="flex gap-3 rounded-card bg-azure-100 p-5 text-sm leading-relaxed text-ink-700"><Info className="mt-0.5 size-4 shrink-0 text-navy-700" aria-hidden="true" />
        <span><AppLink href="/">Inicia sesión</AppLink> con una cuenta de candidato para postularte. Las decisiones corresponden al equipo de selección.</span></p>}
    <section aria-labelledby={`sobre-puesto-${v.id}`} className="rounded-card border border-ink-100 bg-white p-5 shadow-soft">
      <h3 id={`sobre-puesto-${v.id}`} className="text-base font-semibold text-ink-900">Sobre el puesto</h3>
      <p className="mt-2 break-words text-sm leading-relaxed whitespace-pre-line text-ink-700">{v.description}</p>
    </section>
    {v.offer && <OfferContent offer={v.offer} />}
  </article>
}

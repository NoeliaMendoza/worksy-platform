import { useContext, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { BriefcaseBusiness, Building2, CalendarDays, MapPin, Search, SearchX, SlidersHorizontal, X } from 'lucide-react'
import { StateMessage } from '@/components/state-message'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { applicationsApi } from '@/features/application/api'
import { AuthContext } from '@/features/auth/auth-context'
import { ApiError } from '@/features/auth/api'
import { navigate, useLocation } from '@/lib/router'
import { useResource } from '@/lib/use-resource'
import { useRealtimeNotices } from '@/lib/realtime-context'
import { cn } from '@/lib/cn'
import { publicVacancies, type Modality, type OfferDetails, type PublicVacancySearch, type PublicVacancySummary } from './api'
import { formatDate, modalityLabel } from './labels'
import { contractLabels, periodLabels } from './offer-draft'
import { LoadError, LoadingRows } from './resource-states'
import { VacancyDetail } from './vacancy-detail'

const PAGE_SIZE = 12
const selectClass = 'h-10 min-w-0 w-full rounded-md border border-ink-100 bg-white px-3 text-sm text-ink-900'
const modalities: Modality[] = ['PRESENCIAL', 'HIBRIDO', 'REMOTO']
const contracts = Object.keys(contractLabels) as NonNullable<OfferDetails['contractType']>[]
const periods = Object.keys(periodLabels) as NonNullable<OfferDetails['salaryPeriod']>[]

function desktopViewport() { return typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)').matches : window.innerWidth >= 1024 }
function useDesktopViewport() {
  const [wide, setWide] = useState(desktopViewport)
  useEffect(() => {
    const update = () => setWide(desktopViewport())
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return wide
}

function dateInstant(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T00:00:00`)
  const [year, month, day] = value.split('-').map(Number)
  return Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day ? undefined : date.toISOString()
}

function parseFilters(params: URLSearchParams) {
  const q = (params.get('q') ?? '').slice(0, 120).trim()
  const ubicacion = (params.get('ubicacion') ?? '').slice(0, 100).trim()
  const modalidad = params.get('modalidad') ?? ''
  const contrato = params.get('contrato') ?? ''
  const experiencia = (params.get('experiencia') ?? '').slice(0, 120).trim()
  const date = params.get('fecha') ?? ''
  const moneda = (params.get('moneda') ?? '').trim().toUpperCase()
  const periodo = params.get('periodo') ?? ''
  const salarioMin = (params.get('salarioMin') ?? '').trim()
  const salarioMax = (params.get('salarioMax') ?? '').trim()
  const hasSalary = !!(moneda || periodo || salarioMin || salarioMax)
  const amountValid = (value: string) => !value || (/^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 999999999999.99)
  const salaryValid = !hasSalary || (/^[A-Z]{3}$/.test(moneda) && periods.includes(periodo as NonNullable<OfferDetails['salaryPeriod']>)
    && !!(salarioMin || salarioMax) && amountValid(salarioMin) && amountValid(salarioMax)
    && (!salarioMin || !salarioMax || Number(salarioMin) <= Number(salarioMax)))
  const rawPage = Number(params.get('pagina') || 1)
  const pagina = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1
  const order = params.get('orden')
  const orden = order === 'ANTIGUAS' || order === 'TITULO' ? order : 'RECIENTES'
  const filter: PublicVacancySearch = { q: q || undefined, ubicacion: ubicacion || undefined,
    modalidad: modalities.includes(modalidad as Modality) ? modalidad as Modality : undefined,
    contrato: contracts.includes(contrato as NonNullable<OfferDetails['contractType']>) ? contrato as NonNullable<OfferDetails['contractType']> : undefined,
    experiencia: experiencia || undefined, desde: dateInstant(date),
    moneda: hasSalary ? moneda : undefined, periodo: hasSalary ? periodo as NonNullable<OfferDetails['salaryPeriod']> : undefined,
    salarioMin: salarioMin || undefined, salarioMax: salarioMax || undefined, orden, pagina, tamano: PAGE_SIZE }
  return { filter, date, hasSalary, salaryValid, active: !!(q || ubicacion || filter.modalidad || filter.contrato || experiencia || filter.desde || hasSalary) }
}

function applyParams(params: URLSearchParams, changes: Record<string, string>, resetPage = true) {
  const next = new URLSearchParams(params)
  Object.entries(changes).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key))
  if (resetPage) { next.delete('pagina'); next.delete('vacante') }
  navigate(`/vacantes${next.size ? `?${next}` : ''}`, { replace: resetPage })
}

/** Lista pública para visitantes y candidatos, con datos y paginación de la API. */
export function VacancyExplorer() {
  const { params } = useLocation()
  const parsed = parseFilters(params)
  const filterKey = JSON.stringify(parsed.filter)
  const { state, retry, refresh } = useResource(() => parsed.salaryValid
    ? publicVacancies.search(parsed.filter)
    : Promise.reject(new ApiError(400, 'vacancy.search.invalid', 'Indica moneda, período y al menos un importe salarial válido.')),
  `vacantes:${filterKey}`, 'No se pudieron cargar las vacantes.')
  const auth = useContext(AuthContext)?.state
  const candidate = auth?.status === 'authenticated' && auth.user.role === 'CANDIDATE'
  const token = auth?.status === 'authenticated' ? auth.accessToken : ''
  const applications = useResource(() => candidate ? applicationsApi.mine(token) : Promise.resolve([]), `vacantes-postulaciones:${candidate}:${token}`, 'No se pudieron consultar tus postulaciones.')
  const refreshApplications = applications.refresh
  useRealtimeNotices((notice) => {
    if (notice.type === 'reconnected') { refresh(); refreshApplications() }
    if (notice.type === 'application.stage.changed') refreshApplications()
  })
  useEffect(() => {
    const update = () => { refresh(); if (candidate) refreshApplications() }
    window.addEventListener('focus', update)
    return () => window.removeEventListener('focus', update)
  }, [candidate, refresh, refreshApplications])
  const wide = useDesktopViewport()
  const resultsRef = useRef<HTMLDivElement>(null)
  const apps = applications.state.status === 'ready' ? applications.state.data : []
  const items = state.status === 'ready' ? state.data.items : []
  const selected = items.find((item) => item.id === params.get('vacante')) ?? items[0]
  const selectedApplication = apps.find((application) => application.vacancyId === selected?.id)
  const total = state.status === 'ready' ? state.data.total : 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  function selectVacancy(event: MouseEvent<HTMLAnchorElement>, vacancyId: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (wide) {
      applyParams(params, { vacante: vacancyId }, false)
    } else navigate(event.currentTarget.getAttribute('href')!)
  }

  function changePage(page: number) {
    applyParams(params, { pagina: String(page), vacante: '' }, false)
    requestAnimationFrame(() => { resultsRef.current?.focus({ preventScroll: true }); resultsRef.current?.scrollIntoView?.({ block: 'start' }) })
  }

  return <div className="app-page">
    <section aria-labelledby="explorador-titulo" className="relative overflow-hidden rounded-panel bg-navy-900 px-5 py-5 text-white sm:px-6">
      <div aria-hidden="true" className="pointer-events-none absolute -top-16 -right-8 size-48 rounded-full border border-white/10 bg-azure-500/10" />
      <div className="relative max-w-3xl">
        <p className="text-xs font-semibold tracking-wider text-azure-200 uppercase">Oportunidades laborales</p>
        <h1 id="explorador-titulo" className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Encuentra tu próxima oportunidad</h1>
        <p className="mt-1 text-sm leading-relaxed text-azure-200">Explora vacantes que se ajusten a tus intereses y objetivos profesionales.</p>
        <form key={parsed.filter.q ?? ''} onSubmit={(event) => {
          event.preventDefault()
          applyParams(params, { q: String(new FormData(event.currentTarget).get('q') ?? '').trim().slice(0, 120) })
        }} className="mt-4 flex max-w-2xl flex-wrap gap-2">
          <label htmlFor="buscar-vacantes" className="sr-only">Puesto, empresa o palabras clave</label>
          <div className="relative min-w-[12rem] flex-1"><Search className="pointer-events-none absolute top-3 left-3 size-4 text-ink-500" aria-hidden="true" />
            <Input id="buscar-vacantes" name="q" type="search" maxLength={120} defaultValue={parsed.filter.q ?? ''} placeholder="Puesto, empresa o palabra clave" className="w-full bg-white pl-10 text-ink-900" /></div>
          <Button type="submit" variant="accent"><Search aria-hidden="true" />Buscar</Button>
        </form>
      </div>
    </section>

    <VacancyFilters key={filterKey} params={params} parsed={parsed} />
    {parsed.active && <ActiveFilters params={params} parsed={parsed} />}
    {candidate && applications.state.status === 'error' && <div className="rounded-card border border-mid-700/20 bg-mid-100 px-4 py-3 text-sm text-mid-700">
      No pudimos comprobar cuáles vacantes ya postulaste. <button type="button" onClick={applications.retry} className="font-semibold underline">Reintentar consulta</button>
    </div>}
    {state.status === 'loading' && <LoadingRows />}
    {state.status === 'error' && <LoadError title="No se pudieron cargar las vacantes" message={state.message} onRetry={retry} />}
    {state.status === 'ready' && <>
      <div ref={resultsRef} tabIndex={-1} className="flex scroll-mt-4 flex-wrap items-center justify-between gap-3 focus:outline-none">
        <p role="status" className="text-sm font-medium text-ink-700">{total} {total === 1 ? 'vacante encontrada' : 'vacantes encontradas'}</p>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="orden-vacantes" className="text-sm text-ink-700">Ordenar por</label>
          <select id="orden-vacantes" value={parsed.filter.orden} onChange={(event) => applyParams(params, { orden: event.target.value === 'RECIENTES' ? '' : event.target.value })} className="h-10 rounded-md border border-ink-100 bg-white px-3 text-sm">
            <option value="RECIENTES">Más recientes</option><option value="ANTIGUAS">Más antiguas</option><option value="TITULO">Título: A–Z</option>
          </select>
        </div>
      </div>
      {total === 0 ? <StateMessage icon={SearchX} title={parsed.active ? 'No encontramos vacantes con esos filtros' : 'No hay vacantes abiertas ahora'}
        description={parsed.active ? 'Prueba otros términos o elimina algunos filtros.' : 'Todavía no hay ofertas publicadas. Vuelve a consultar más tarde.'}
        action={parsed.active ? <Button variant="secondary" onClick={() => navigate('/vacantes', { replace: true })}>Limpiar filtros</Button> : undefined} />
        : items.length === 0 ? <StateMessage icon={SearchX} title="Esta página ya no tiene resultados" description="Puede que las ofertas hayan cambiado. Vuelve a una página anterior."
          action={<Button variant="secondary" onClick={() => changePage(Math.min(pages, Math.max(1, parsed.filter.pagina - 1)))}>Volver a los resultados</Button>} />
          : <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(260px,0.85fr)_minmax(0,1.3fr)]">
            <div className="min-w-0 space-y-4">
              <ul className="space-y-2" aria-label="Vacantes abiertas">{items.map((vacancy) => <li key={vacancy.id}>
                <VacancyRow vacancy={vacancy} selected={wide && selected?.id === vacancy.id} applied={apps.some((a) => a.vacancyId === vacancy.id)}
                  href={`/vacantes/${vacancy.id}?volver=${encodeURIComponent(`/vacantes${params.size ? `?${params}` : ''}`)}`}
                  onClick={(event) => selectVacancy(event, vacancy.id)} />
              </li>)}</ul>
              {pages > 1 && <nav aria-label="Páginas de vacantes" className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-ink-500">Página {parsed.filter.pagina} de {pages}</p>
                <div className="flex gap-2"><Button variant="secondary" size="sm" disabled={parsed.filter.pagina <= 1} onClick={() => changePage(parsed.filter.pagina - 1)}>Anterior</Button>
                  <Button variant="secondary" size="sm" disabled={parsed.filter.pagina >= pages} onClick={() => changePage(parsed.filter.pagina + 1)}>Siguiente</Button></div>
              </nav>}
            </div>
            {wide && selected && <div className="min-w-0"><VacancyDetail id={selected.id} signedIn={!!candidate} applicationId={selectedApplication?.id} onApplicationChange={refreshApplications} /></div>}
          </div>}
    </>}
  </div>
}

function VacancyFilters({ params, parsed }: { params: URLSearchParams; parsed: ReturnType<typeof parseFilters> }) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const names = ['ubicacion', 'modalidad', 'contrato', 'experiencia', 'fecha', 'moneda', 'periodo', 'salarioMin', 'salarioMax']
    const changes = Object.fromEntries(names.map((name) => [name, String(data.get(name) ?? '').trim()]))
    changes.moneda = changes.moneda!.toUpperCase()
    const next = new URLSearchParams(params)
    Object.entries(changes).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key))
    if (!parseFilters(next).salaryValid) { setError('Para filtrar por salario, indica moneda, período y al menos un importe válido.'); return }
    setError('')
    applyParams(params, changes)
  }
  const f = parsed.filter
  return <details className="rounded-card border border-ink-100 bg-white shadow-soft">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-navy-900 [&::-webkit-details-marker]:hidden"><SlidersHorizontal className="size-4 text-azure-600" aria-hidden="true" />Filtros de búsqueda
      {parsed.active && <span className="ml-auto text-xs font-medium text-azure-600">Filtros activos</span>}</summary>
    <form onSubmit={submit} className="space-y-4 border-t border-ink-100 p-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Field id="ubicacion-vacantes" label="Ubicación"><Input id="ubicacion-vacantes" name="ubicacion" type="search" maxLength={100} defaultValue={f.ubicacion ?? ''} placeholder="Ciudad o país" /></Field>
        <Field id="modalidad-vacantes" label="Modalidad"><select className={selectClass} id="modalidad-vacantes" name="modalidad" defaultValue={f.modalidad ?? ''}>
          <option value="">Todas</option>{modalities.map((value) => <option key={value} value={value}>{modalityLabel[value]}</option>)}</select></Field>
        <Field id="contrato-vacantes" label="Tipo de contrato"><select className={selectClass} id="contrato-vacantes" name="contrato" defaultValue={f.contrato ?? ''}>
          <option value="">Todos</option>{contracts.map((value) => <option key={value} value={value}>{contractLabels[value]}</option>)}</select></Field>
        <Field id="experiencia-vacantes" label="Experiencia publicada"><Input id="experiencia-vacantes" name="experiencia" maxLength={120} defaultValue={f.experiencia ?? ''} placeholder="Ej.: senior" /></Field>
        <Field id="fecha-vacantes" label="Publicadas desde"><Input id="fecha-vacantes" name="fecha" type="date" defaultValue={parsed.date} /></Field>
      </div>
      <fieldset className="space-y-3 border-t border-ink-100 pt-4"><legend className="text-sm font-semibold text-ink-900">Salario publicado <span className="font-normal text-ink-500">(opcional)</span></legend>
        <p className="text-xs leading-relaxed text-ink-500">Indica moneda, período y al menos un importe. Solo se comparan ofertas con esas mismas condiciones.</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field id="salario-min" label="Mínimo"><Input id="salario-min" name="salarioMin" type="number" min="0" max="999999999999.99" step="0.01" defaultValue={f.salarioMin ?? ''} /></Field>
          <Field id="salario-max" label="Máximo"><Input id="salario-max" name="salarioMax" type="number" min="0" max="999999999999.99" step="0.01" defaultValue={f.salarioMax ?? ''} /></Field>
          <Field id="salario-moneda" label="Moneda"><Input id="salario-moneda" name="moneda" maxLength={3} defaultValue={f.moneda ?? ''} placeholder="Ej.: USD" /></Field>
          <Field id="salario-periodo" label="Período"><select id="salario-periodo" name="periodo" className={selectClass} defaultValue={f.periodo ?? ''}>
            <option value="">Seleccionar</option>{periods.map((value) => <option key={value} value={value}>{periodLabels[value]}</option>)}</select></Field>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-low-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2"><Button type="submit" size="sm">Aplicar filtros</Button>
        {parsed.active && <Button variant="ghost" size="sm" onClick={() => navigate('/vacantes', { replace: true })}>Limpiar filtros</Button>}</div>
    </form>
  </details>
}

function ActiveFilters({ params, parsed }: { params: URLSearchParams; parsed: ReturnType<typeof parseFilters> }) {
  const f = parsed.filter
  const chips: { label: string; keys: string[] }[] = []
  if (f.q) chips.push({ label: `Búsqueda: ${f.q}`, keys: ['q'] })
  if (f.ubicacion) chips.push({ label: `Ubicación: ${f.ubicacion}`, keys: ['ubicacion'] })
  if (f.modalidad) chips.push({ label: modalityLabel[f.modalidad], keys: ['modalidad'] })
  if (f.contrato) chips.push({ label: contractLabels[f.contrato], keys: ['contrato'] })
  if (f.experiencia) chips.push({ label: `Experiencia: ${f.experiencia}`, keys: ['experiencia'] })
  if (f.desde) chips.push({ label: `Desde: ${parsed.date}`, keys: ['fecha'] })
  if (parsed.hasSalary) chips.push({ label: 'Salario', keys: ['moneda', 'periodo', 'salarioMin', 'salarioMax'] })
  return <div className="flex flex-wrap items-center gap-2" aria-label="Filtros activos">
    {chips.map((chip) => <button key={chip.keys[0]} type="button" onClick={() => applyParams(params, Object.fromEntries(chip.keys.map((key) => [key, ''])))}
      aria-label={`Quitar filtro: ${chip.label}`} className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full bg-azure-100 px-3 py-1.5 text-xs font-medium text-navy-900"><span className="break-all">{chip.label}</span><X className="size-3 shrink-0" aria-hidden="true" /></button>)}
    <button type="button" onClick={() => navigate('/vacantes', { replace: true })} className="cursor-pointer text-xs font-semibold text-azure-600 underline">Limpiar filtros</button>
  </div>
}

function VacancyRow({ vacancy, selected, applied, href, onClick }: { vacancy: PublicVacancySummary; selected: boolean; applied: boolean; href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const name = vacancy.companyName.trim()
  const salary = vacancy.salaryMin != null && vacancy.salaryMax != null && vacancy.currency && vacancy.salaryPeriod
    ? `${vacancy.salaryMin.toLocaleString('es')}–${vacancy.salaryMax.toLocaleString('es')} ${vacancy.currency} · ${periodLabels[vacancy.salaryPeriod]}` : null
  return <a href={href} onClick={onClick} aria-current={selected ? 'true' : undefined} aria-label={`Ver vacante: ${vacancy.title} en ${vacancy.companyName}`}
    className={cn('block rounded-card border bg-white p-4 shadow-soft transition-colors hover:border-azure-400 hover:bg-azure-50', selected ? 'border-azure-500 ring-1 ring-azure-500' : 'border-ink-100')}>
    <div className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-azure-100 text-sm font-bold text-navy-700">{name ? name.charAt(0).toLocaleUpperCase('es') : <Building2 className="size-4" />}</span>
      <div className="min-w-0 flex-1"><h2 className="break-words text-sm font-semibold leading-5 text-navy-900">{vacancy.title}</h2>
        <p className="mt-1 break-words text-sm text-ink-700">{vacancy.companyName}</p></div>
      {applied && <Badge tone="high">Postulada</Badge>}
    </div>
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-700">
      <span className="inline-flex items-center gap-1"><MapPin className="size-3.5 shrink-0" aria-hidden="true" />{vacancy.location || 'Ubicación no indicada'}</span>
      <span className="inline-flex items-center gap-1"><BriefcaseBusiness className="size-3.5 shrink-0" aria-hidden="true" />{modalityLabel[vacancy.modality]}</span>
      {vacancy.contractType && <span>{contractLabels[vacancy.contractType]}</span>}
    </div>
    {salary && <p className="mt-2 text-xs font-semibold text-ink-700">{salary}</p>}
    <p className="mt-3 inline-flex items-center gap-1 text-xs text-ink-500"><CalendarDays className="size-3.5" aria-hidden="true" />Publicada el {formatDate(vacancy.publishedAt)}</p>
  </a>
}

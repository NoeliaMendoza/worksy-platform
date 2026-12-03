import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@/features/auth/api'
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context'
import { CandidateHome } from '@/features/home/candidate-home'
import { ApplyPanel } from './apply-panel'
import { ReceivedApplications } from './received-applications'

// Datos sintéticos: ninguna persona ni empresa es real.
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null,'','/') })

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function routes(handlers: Record<string, (init?: RequestInit) => Response>) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const handler = Object.entries(handlers).find(([k]) => key.endsWith(k))?.[1]
    return Promise.resolve(handler ? handler(init) : new Response(null, { status: 404 }))
  })
}

const calls = (suffix: string) =>
  fetchMock.mock.calls.filter(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}`.endsWith(suffix)) as [
    string,
    RequestInit,
  ][]

function as(role: Role, children: ReactNode) {
  const value: AuthContextValue = {
    state: {
      status: 'authenticated',
      accessToken: 'jwt-sintetico',
      expiresAt: Date.now() + 900_000,
      user: { id: 'u-1', email: 'persona@ejemplo.test', role, companyId: role === 'CANDIDATE' ? null : 'c-1', createdAt: '' },
    },
    login: vi.fn(),
    logout: vi.fn(),
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

const consents = (share: boolean) => ({ shareWithRecruiters: share, githubLink: false, updatedAt: null })
const cv = (id: string, uploadedAt = '2026-11-11T15:20:00Z') => ({ id, sizeBytes: 245_760, status: 'UPLOADED', uploadedAt })
const mine = (vacancyId = 'v-1') => ({
  id: 'a-1',
  vacancyId,
  vacancyTitle: 'Desarrollador/a backend Java',
  companyName: 'Andina Cargo',
  vacancyStatus: 'PUBLISHED',
  cvId: 'cv-1',
  appliedAt: '2026-11-11T16:00:00Z',
})

it('abre únicamente el seguimiento indicado por el aviso', async () => {
  window.history.replaceState(null,'','/postulaciones?postulacion=a-2')
  routes({
    'GET /api/v1/candidates/me/applications':()=>json(200,[mine(),{...mine('v-2'),id:'a-2',vacancyTitle:'Analista'}]),
    'GET /api/v1/candidates/me/applications/a-2/progress':()=>json(200,{stage:'REVIEW',history:[{id:2,fromStage:'RECEIVED',stage:'REVIEW',message:'Tu CV está en revisión.',changedAt:'2026-11-20T12:00:00Z'}]}),
    'POST /api/v1/candidates/me/applications/a-2/progress/read':()=>new Response(null,{status:204}),
  })
  render(as('CANDIDATE',<CandidateHome/>))
  expect(await screen.findByText('Tu CV está en revisión.')).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'Seguimiento de Analista'})).toHaveAttribute('aria-expanded','true')
  expect(screen.getByRole('button',{name:'Seguimiento de Desarrollador/a backend Java'})).toHaveAttribute('aria-expanded','false')
  expect(calls('GET /api/v1/candidates/me/applications/a-1/progress')).toHaveLength(0)
})

it('explica un aviso cuya postulación ya no está disponible sin abrir otro seguimiento', async () => {
  window.history.replaceState(null,'','/postulaciones?postulacion=retirada')
  routes({'GET /api/v1/candidates/me/applications':()=>json(200,[mine()])})
  render(as('CANDIDATE',<CandidateHome/>))
  expect(await screen.findByText(/La postulación del aviso ya no está disponible/)).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'Seguimiento de Desarrollador/a backend Java'})).toHaveAttribute('aria-expanded','false')
})

describe('ApplyPanel', () => {
  it('sin CV invita a subirlo antes de postular', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(false)),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
    })
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))

    expect(await screen.findByRole('button', { name: 'Subir mi CV' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Postularme' })).not.toBeInTheDocument()
  })

  it('pide el permiso en el mismo lugar y luego postula con el CV elegido', async () => {
    let applied = false
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('cv-2', '2026-11-11T16:00:00Z'), displayName: 'Perfil de datos' }, { ...cv('cv-1'), displayName: 'Perfil backend' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(false)),
      'GET /api/v1/candidates/me/applications': () => json(200, applied ? [{ ...mine(), cvId: 'cv-1' }] : []),
      'PUT /api/v1/candidates/me/consents': () => json(200, { ...consents(true), updatedAt: '2026-11-11T16:00:00Z' }),
      'POST /api/v1/vacancies/v-1/applications': () => {
        applied = true
        return json(201, { id: 'a-1', vacancyId: 'v-1', cvId: 'cv-1', appliedAt: '2026-11-11T16:00:00Z' })
      },
    })
    const user = userEvent.setup()
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))

    // Sin marcar el permiso no se envía nada.
    await user.click(await screen.findByRole('button', { name: 'Postularme' }))
    await user.click(screen.getByRole('button', { name: 'Revisar postulación' }))
    expect(screen.getByRole('alert')).toHaveTextContent('permite que Andina Cargo vea tu CV')
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false)

    const radios = screen.getAllByRole('radio')
    expect(radios[0]).toBeChecked()
    await user.click(radios[1]!)
    await user.click(screen.getByRole('checkbox', { name: /Permito que las empresas/ }))
    await user.click(screen.getByRole('button', { name: 'Revisar postulación' }))
    expect(screen.getByLabelText('Confirmar postulación')).toHaveTextContent('Perfil backend')
    expect(screen.getByLabelText('Confirmar postulación')).toHaveTextContent('Andina Cargo')
    expect(calls('POST /api/v1/vacancies/v-1/applications')).toHaveLength(0)
    expect(calls('PUT /api/v1/candidates/me/consents')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Confirmar postulación' }))

    expect(await screen.findByText(/Te postulaste el/)).toBeInTheDocument()
    expect(JSON.parse(calls('PUT /api/v1/candidates/me/consents')[0]![1].body as string)).toEqual({
      shareWithRecruiters: true,
      githubLink: false,
    })
    expect(JSON.parse(calls('POST /api/v1/vacancies/v-1/applications')[0]![1].body as string)).toEqual({ cvId: 'cv-1' })
    expect(calls('GET /api/v1/candidates/me/applications')).toHaveLength(1)
  })

  it('con el permiso ya dado no lo vuelve a pedir', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
    })
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))

    await userEvent.click(await screen.findByRole('button', { name: 'Postularme' }))
    expect(screen.getByText(/CV seleccionado:/)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('si ya se postuló permite retirarlo tras confirmar', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
      'GET /api/v1/candidates/me/applications': () => json(200, [mine()]),
      'DELETE /api/v1/candidates/me/applications/a-1': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))

    await user.click(await screen.findByRole('button', { name: 'Retirar postulación' }))
    expect(screen.getByText('La empresa dejará de ver tu postulación.')).toBeInTheDocument()
    expect(calls('DELETE /api/v1/candidates/me/applications/a-1')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Retirar postulación' }))
    expect(await screen.findByRole('button', { name: 'Postularme' })).toBeInTheDocument()
    expect(calls('DELETE /api/v1/candidates/me/applications/a-1')).toHaveLength(1)
  })

  it('muestra el seguimiento de una postulación existente sin depender de la consulta del CV', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, [mine()]) })
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))
    expect(await screen.findByRole('link', { name: 'Ver mi postulación' })).toHaveAttribute('href', '/postulaciones?postulacion=a-1')
    expect(calls('GET /api/v1/candidates/me/cv')).toHaveLength(0)
    expect(calls('GET /api/v1/candidates/me/consents')).toHaveLength(0)
  })

  it('si otra sesión ya postuló, recupera la postulación sin volver a enviarla', async () => {
    let applied = false
    routes({
      'GET /api/v1/candidates/me/applications': () => json(200, applied ? [mine()] : []),
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
      'POST /api/v1/vacancies/v-1/applications': () => { applied = true; return json(409, { code: 'application.duplicate', detail: 'Ya te postulaste' }) },
    })
    const user = userEvent.setup()
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))
    await user.click(await screen.findByRole('button', { name: 'Postularme' }))
    await user.click(screen.getByRole('button', { name: 'Revisar postulación' }))
    await user.click(screen.getByRole('button', { name: 'Confirmar postulación' }))
    expect(await screen.findByRole('link', { name: 'Ver mi postulación' })).toHaveAttribute('href', '/postulaciones?postulacion=a-1')
    expect(calls('POST /api/v1/vacancies/v-1/applications')).toHaveLength(1)
  })

  it('explica si la vacante deja de estar disponible al confirmar', async () => {
    routes({
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
      'POST /api/v1/vacancies/v-1/applications': () => json(404, { code: 'vacancy.not-found', detail: 'No existe' }),
    })
    const user = userEvent.setup()
    render(as('CANDIDATE', <ApplyPanel vacancyId="v-1" vacancyTitle="Backend" companyName="Andina Cargo" />))
    await user.click(await screen.findByRole('button', { name: 'Postularme' }))
    await user.click(screen.getByRole('button', { name: 'Revisar postulación' }))
    await user.click(screen.getByRole('button', { name: 'Confirmar postulación' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ya no está disponible')
    expect(screen.queryByText(/Te postulaste el/)).not.toBeInTheDocument()
  })
})

describe('Inicio del candidato', () => {
  it('muestra el resumen sin pedir historiales por fila y permite abrir los mensajes', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, [{ ...mine(), stage: 'INTERVIEW', milestones: [
      { stage: 'RECEIVED', changedAt: '2026-11-11T16:00:00Z' },
      { stage: 'REVIEW', changedAt: '2026-11-12T16:00:00Z' },
      { stage: 'INTERVIEW', changedAt: '2026-11-13T16:00:00Z' },
    ] }]) })
    render(as('CANDIDATE', <CandidateHome />))
    expect(await screen.findByRole('list', { name: 'Avance de Desarrollador/a backend Java' })).toBeInTheDocument()
    expect(screen.getByText(/Esta etapa no confirma una cita/)).toBeInTheDocument()
    expect(calls('GET /api/v1/candidates/me/applications/a-1/progress')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Mensajes de Desarrollador/a backend Java' }))
    expect(window.location.pathname).toBe('/mensajes/a-1')
  })

  it('lista las postulaciones; una vacante cerrada queda sin enlace', async () => {
    routes({
      'GET /api/v1/candidates/me/applications': () =>
        json(200, [mine('v-1'), { ...mine('v-2'), id: 'a-2', vacancyTitle: 'Analista de datos', vacancyStatus: 'CLOSED' }]),
    })
    render(as('CANDIDATE', <CandidateHome />))

    const list = await screen.findByRole('list', { name: 'Tus postulaciones' })
    const [open, closed] = within(list).getAllByRole('listitem').filter((item) => item.parentElement === list)
    expect(within(open!).getByRole('link')).toHaveAttribute('href', '/vacantes/v-1')
    expect(open).toHaveTextContent('Recibida')
    expect(within(closed!).queryByRole('link')).not.toBeInTheDocument()
    expect(closed).toHaveTextContent('Vacante cerrada')
  })

  it('sin postulaciones invita a ver vacantes y subir el CV', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, []),
      'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(false)),
    })
    render(as('CANDIDATE', <CandidateHome />))

    expect(await screen.findByText('Aún no te has postulado')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Explorar vacantes' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Subir mi CV' })).toBeInTheDocument()
  })

  it('con CV y permiso listos no pide volver a subirlo', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, []),
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
    })
    render(as('CANDIDATE', <CandidateHome />))
    expect(await screen.findByText(/Tu CV y el permiso para compartirlo están listos/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subir mi CV' })).not.toBeInTheDocument()
  })

  it('con CV pero sin consentimiento dirige a los permisos', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, []),
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(false)),
    })
    render(as('CANDIDATE', <CandidateHome />))
    expect(await screen.findByRole('button', { name: 'Revisar permisos del CV' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subir mi CV' })).not.toBeInTheDocument()
  })

  it('si falla la comprobación del CV conserva las vacantes sin inventar que falta un archivo', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, []),
      'GET /api/v1/candidates/me/cv': () => json(503, {}),
      'GET /api/v1/candidates/me/consents': () => json(200, consents(true)),
    })
    render(as('CANDIDATE', <CandidateHome />))
    expect(await screen.findByRole('button', { name: 'Reintentar comprobación' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Explorar vacantes' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Subir mi CV' })).not.toBeInTheDocument()
  })

  it('filtra por etapa y mantiene las vacantes cerradas en curso hasta una decisión explícita', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, [
      { ...mine(), stage: 'REVIEW', vacancyStatus: 'CLOSED' },
      { ...mine('v-2'), id: 'a-2', vacancyTitle: 'Analista finalizado', stage: 'REJECTED' },
    ]) })
    render(as('CANDIDATE', <CandidateHome />))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'En curso 1' }))
    expect(screen.getByText('Desarrollador/a backend Java')).toBeInTheDocument()
    expect(screen.queryByText('Analista finalizado')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Finalizadas 1' }))
    expect(screen.getByText('Analista finalizado')).toBeInTheDocument()
    expect(screen.queryByText('Desarrollador/a backend Java')).not.toBeInTheDocument()
  })

  it('distingue un filtro vacío de no tener postulaciones', async () => {
    routes({ 'GET /api/v1/candidates/me/applications': () => json(200, [mine()]) })
    render(as('CANDIDATE', <CandidateHome />))
    await userEvent.click(await screen.findByRole('button', { name: 'Finalizadas 0' }))
    expect(screen.getByText('No tienes procesos finalizados')).toBeInTheDocument()
    expect(screen.queryByText('Aún no te has postulado')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ver todas' }))
    expect(screen.getByText('Desarrollador/a backend Java')).toBeInTheDocument()
  })
})

describe('Postulaciones recibidas (empresa)', () => {
  it('muestra el correo solo de quien mantiene el permiso', async () => {
    routes({
      'GET /api/v1/companies/me/vacancies/v-1/screenings': () => json(200, []),
      'GET /api/v1/companies/me/vacancies/v-1/applications': () =>
        json(200, [
          { id: 'a-1', appliedAt: '2026-11-11T10:00:00Z', shared: true, candidateEmail: 'ana@ejemplo.test', cvId: 'cv-1' },
          { id: 'a-2', appliedAt: '2026-11-11T11:00:00Z', shared: false, candidateEmail: null, cvId: null },
        ]),
    })
    render(as('RECRUITER', <ReceivedApplications token="jwt-sintetico" vacancyId="v-1" />))

    await waitFor(() => expect(screen.getByText('2 personas')).toBeInTheDocument())
    expect(screen.getByText('ana@ejemplo.test')).toBeInTheDocument()
    expect(screen.getByText('Datos no compartidos')).toBeInTheDocument()
    expect(screen.getByText('La persona retiró el permiso de compartir su CV.')).toBeInTheDocument()
    // Solo quien comparte su CV tiene el botón para verlo.
    expect(screen.getAllByRole('button', { name: /^Ver el CV de/ })).toHaveLength(1)
  })

  it('abre el CV en otra pestaña con el enlace temporal', async () => {
    routes({
      'GET /api/v1/companies/me/vacancies/v-1/screenings': () => json(200, []),
      'GET /api/v1/companies/me/vacancies/v-1/applications': () =>
        json(200, [{ id: 'a-1', appliedAt: '2026-11-11T10:00:00Z', shared: true, candidateEmail: 'ana@ejemplo.test', cvId: 'cv-1' }]),
      'GET /api/v1/companies/me/vacancies/v-1/applications/a-1/cv': () =>
        json(200, { url: 'http://almacenamiento.test/cv/x.pdf?firma=1', expiresAt: '2026-11-11T10:05:00Z' }),
    })
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    render(as('RECRUITER', <ReceivedApplications token="jwt-sintetico" vacancyId="v-1" />))

    await user.click(await screen.findByRole('button', { name: /^Ver el CV de ana@ejemplo.test/ }))

    expect(open).toHaveBeenCalledWith('', '_blank')
    await waitFor(() => expect(tab.location.href).toBe('http://almacenamiento.test/cv/x.pdf?firma=1'))
    expect(tab.opener).toBeNull()
    open.mockRestore()
  })

  it('si el permiso se retiró mientras tanto, cierra la pestaña y lo explica', async () => {
    routes({
      'GET /api/v1/companies/me/vacancies/v-1/screenings': () => json(200, []),
      'GET /api/v1/companies/me/vacancies/v-1/applications': () =>
        json(200, [{ id: 'a-1', appliedAt: '2026-11-11T10:00:00Z', shared: true, candidateEmail: 'ana@ejemplo.test', cvId: 'cv-1' }]),
      'GET /api/v1/companies/me/vacancies/v-1/applications/a-1/cv': () =>
        new Response(JSON.stringify({ status: 403, code: 'access.cv-not-shared', detail: 'La persona retiró el permiso de compartir su CV' }), {
          status: 403,
          headers: { 'Content-Type': 'application/problem+json' },
        }),
    })
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    render(as('RECRUITER', <ReceivedApplications token="jwt-sintetico" vacancyId="v-1" />))

    await user.click(await screen.findByRole('button', { name: /^Ver el CV de/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('La persona retiró el permiso de compartir su CV.')
    expect(tab.close).toHaveBeenCalled()
    open.mockRestore()
  })

  it('pide la preselección con Idempotency-Key y reutiliza la clave al reintentar', async () => {
    let attempt = 0
    routes({
      'GET /api/v1/companies/me/vacancies/v-1/screenings': () => json(200, []),
      'GET /api/v1/companies/me/vacancies/v-1/applications': () =>
        json(200, [{ id: 'a-1', appliedAt: '2026-11-11T10:00:00Z', shared: true, candidateEmail: 'ana@ejemplo.test', cvId: 'cv-1' }]),
      'POST /api/v1/companies/me/vacancies/v-1/screenings': () => {
        attempt += 1
        if (attempt === 1) return new Response(null, { status: 503 })
        return json(202, {
          requests: [
            {
              id: 's-1',
              applicationId: 'a-1',
              provider: 'baseline',
              status: 'PENDING',
              modelVersion: null,
              overallScore: null,
              confidence: null,
              requestedAt: '2026-11-11T10:01:00Z',
              updatedAt: '2026-11-11T10:01:00Z',
            },
          ],
          skipped: 1,
          // La petición original pudo completarse aunque se perdiera su respuesta.
          replayed: true,
        })
      },
    })
    const user = userEvent.setup()
    render(as('RECRUITER', <ReceivedApplications token="jwt-sintetico" vacancyId="v-1" />))

    await user.click(await screen.findByRole('button', { name: 'Preseleccionar CV' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no está disponible')
    await user.click(screen.getByRole('button', { name: 'Preseleccionar CV' }))

    expect(await screen.findByText(/Se pidió el análisis de 1 CV/)).toHaveTextContent('1 postulación no se incluyó')
    expect(screen.getByText('En cola de análisis')).toBeInTheDocument()
    const keys = calls('POST /api/v1/companies/me/vacancies/v-1/screenings').map(
      ([, init]) => (init.headers as Record<string, string>)['Idempotency-Key'],
    )
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(keys[1]).toBe(keys[0])
  })

  it.each([
    ['CV_TEXT_TOO_LONG', /El CV supera el límite de texto/],
    ['INFERENCE_UNAVAILABLE', /El servicio de análisis no está disponible temporalmente/],
    [null, /no hay un motivo específico disponible/],
    ['detalle-interno-no-publicable', /no hay un motivo específico disponible/],
  ])('muestra el motivo seguro %s sin decidir por la persona', async (failureCode, message) => {
    const s = (applicationId: string, status: string) => ({
      id: 's-' + applicationId,
      applicationId,
      provider: 'baseline',
      status,
      failureCode,
      modelVersion: null,
      overallScore: null,
      confidence: null,
      requestedAt: '',
      updatedAt: '',
    })
    routes({
      'GET /api/v1/companies/me/vacancies/v-1/screenings': () => json(200, [s('a-1', 'NEEDS_REVIEW'), s('a-2', 'FAILED')]),
      'GET /api/v1/companies/me/vacancies/v-1/applications': () =>
        json(200, [
          { id: 'a-1', appliedAt: '2026-11-11T10:00:00Z', shared: true, candidateEmail: 'ana@ejemplo.test', cvId: 'cv-1' },
          { id: 'a-2', appliedAt: '2026-11-11T11:00:00Z', shared: true, candidateEmail: 'luis@ejemplo.test', cvId: 'cv-2' },
        ]),
    })
    render(as('RECRUITER', <ReceivedApplications token="jwt-sintetico" vacancyId="v-1" />))

    expect(await screen.findByText('Análisis con dudas')).toBeInTheDocument()
    expect(screen.getByText('No se pudo analizar')).toBeInTheDocument()
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByText('detalle-interno-no-publicable')).not.toBeInTheDocument()
    expect(screen.queryByText(/preseleccionad/i)).not.toBeInTheDocument()
  })
})

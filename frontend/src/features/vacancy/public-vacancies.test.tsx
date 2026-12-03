import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context'
import { ApiError } from '@/features/auth/api'
import { applicationsApi } from '@/features/application/api'
import { cvApi } from '@/features/cv/api'
import { publicVacancies, type PublicVacancySummary } from './api'
import { PublicVacanciesPage, PublicVacancyPage } from './public-vacancy-pages'

// Ofertas, cuentas y empresas sintéticas.
const first: PublicVacancySummary = { id: 'v-1', title: 'Desarrollador backend', companyName: 'Equipo sintético', location: 'Quito', modality: 'REMOTO', publishedAt: '2026-11-18T15:00:00Z', contractType: 'INDEFINITE', salaryMin: 1200, salaryMax: 2000, currency: 'USD', salaryPeriod: 'MONTH' }
const second: PublicVacancySummary = { ...first, id: 'v-2', title: 'Analista de datos', companyName: 'Empresa de ejemplo', location: 'Bogotá', modality: 'HIBRIDO', publishedAt: '2026-11-17T15:00:00Z' }
const detail = (vacancy: PublicVacancySummary) => ({ ...vacancy, description: `Descripción de ${vacancy.title}`, criteria: [] })
function asCandidate(children: ReactNode) {
  const value: AuthContextValue = { state: { status: 'authenticated', accessToken: 'jwt-sintetico', expiresAt: Date.now() + 900000,
    user: { id: 'u-1', email: 'persona@ejemplo.test', role: 'CANDIDATE', companyId: null, createdAt: '' } }, login: vi.fn(), logout: vi.fn() }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
beforeEach(() => {
  window.history.replaceState(null, '', '/vacantes')
  vi.spyOn(publicVacancies, 'search').mockResolvedValue({ items: [first, second], total: 2 })
  vi.spyOn(publicVacancies, 'get').mockImplementation(async (id) => detail(id === first.id ? first : second))
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

describe('explorador de vacantes', () => {
  it('selecciona la primera oferta y muestra sus datos reales sin paginación innecesaria', async () => {
    vi.mocked(publicVacancies.search).mockResolvedValue({ items: [first], total: 1 })
    render(<PublicVacanciesPage />)
    expect(await screen.findByRole('heading', { name: 'Encuentra tu próxima oportunidad' })).toBeInTheDocument()
    expect(await screen.findByLabelText(`Detalle de ${first.title}`)).toHaveTextContent(`Descripción de ${first.title}`)
    expect(screen.getByText('1 vacante encontrada')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Páginas de vacantes' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: `Ver vacante: ${first.title} en ${first.companyName}` })).toHaveAttribute('aria-current', 'true')
  })

  it('busca en el servidor y selecciona otro detalle sin perder los filtros', async () => {
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await screen.findByLabelText(`Detalle de ${first.title}`)
    const input = screen.getByRole('searchbox', { name: 'Puesto, empresa o palabras clave' })
    await user.type(input, 'datos')
    await user.click(screen.getByRole('button', { name: 'Buscar' }))
    await waitFor(() => expect(publicVacancies.search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'datos', pagina: 1 })))
    await user.click(await screen.findByRole('link', { name: `Ver vacante: ${second.title} en ${second.companyName}` }))
    expect(await screen.findByLabelText(`Detalle de ${second.title}`)).toHaveTextContent(`Descripción de ${second.title}`)
    expect(new URLSearchParams(window.location.search).get('q')).toBe('datos')
    expect(new URLSearchParams(window.location.search).get('vacante')).toBe('v-2')
    expect(screen.getByRole('link', { name: `Ver vacante: ${second.title} en ${second.companyName}` })).toHaveAttribute('aria-current', 'true')
  })

  it('envía filtros reales, incluyendo salario con moneda y período', async () => {
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await screen.findByText('2 vacantes encontradas')
    await user.click(screen.getByText('Filtros de búsqueda'))
    await user.type(screen.getByLabelText('Ubicación'), 'Quito')
    await user.selectOptions(screen.getByLabelText('Modalidad'), 'REMOTO')
    await user.selectOptions(screen.getByLabelText('Tipo de contrato'), 'INDEFINITE')
    await user.type(screen.getByLabelText('Experiencia publicada'), 'Senior')
    await user.type(screen.getByLabelText('Mínimo'), '1500')
    await user.type(screen.getByLabelText('Moneda'), 'usd')
    await user.selectOptions(screen.getByLabelText('Período'), 'MONTH')
    await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    await waitFor(() => expect(publicVacancies.search).toHaveBeenLastCalledWith(expect.objectContaining({ ubicacion: 'Quito', modalidad: 'REMOTO', contrato: 'INDEFINITE', experiencia: 'Senior', salarioMin: '1500', moneda: 'USD', periodo: 'MONTH' })))
    expect(screen.getByLabelText('Filtros activos')).toHaveTextContent('Salario')
    expect(new URLSearchParams(window.location.search).get('moneda')).toBe('USD')
  })

  it('no envía un filtro salarial incompleto', async () => {
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await screen.findByText('2 vacantes encontradas')
    await user.click(screen.getByText('Filtros de búsqueda'))
    await user.type(screen.getByLabelText('Mínimo'), '1000')
    await user.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    expect(screen.getByRole('alert')).toHaveTextContent('indica moneda, período')
    expect(publicVacancies.search).toHaveBeenCalledOnce()
  })

  it('distingue una búsqueda sin coincidencias y permite limpiar filtros', async () => {
    vi.mocked(publicVacancies.search).mockResolvedValueOnce({ items: [first], total: 1 }).mockResolvedValueOnce({ items: [], total: 0 }).mockResolvedValue({ items: [first], total: 1 })
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await screen.findByText('1 vacante encontrada')
    await user.type(screen.getByRole('searchbox', { name: 'Puesto, empresa o palabras clave' }), 'no-existe')
    await user.click(screen.getByRole('button', { name: 'Buscar' }))
    expect(await screen.findByText('No encontramos vacantes con esos filtros')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Limpiar filtros' }).at(-1)!)
    expect(await screen.findByText('1 vacante encontrada')).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('pagina en el servidor y conserva el orden seleccionado', async () => {
    vi.mocked(publicVacancies.search).mockResolvedValue({ items: [first, second], total: 104 })
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await screen.findByText('104 vacantes encontradas')
    await user.selectOptions(screen.getByLabelText('Ordenar por'), 'ANTIGUAS')
    await waitFor(() => expect(publicVacancies.search).toHaveBeenLastCalledWith(expect.objectContaining({ orden: 'ANTIGUAS', pagina: 1 })))
    await user.click(await screen.findByRole('button', { name: 'Siguiente' }))
    await waitFor(() => expect(publicVacancies.search).toHaveBeenLastCalledWith(expect.objectContaining({ orden: 'ANTIGUAS', pagina: 2 })))
    expect(new URLSearchParams(window.location.search).get('pagina')).toBe('2')
  })

  it('en móvil abre el detalle y conserva el regreso a la búsqueda', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    window.history.replaceState(null, '', '/vacantes?q=backend')
    const user = userEvent.setup()
    render(<PublicVacanciesPage />)
    await user.click(await screen.findByRole('link', { name: `Ver vacante: ${first.title} en ${first.companyName}` }))
    expect(window.location.pathname).toBe('/vacantes/v-1')
    expect(new URLSearchParams(window.location.search).get('volver')).toBe('/vacantes?q=backend')
  })

  it('marca las postulaciones propias y conserva la privacidad', async () => {
    vi.spyOn(applicationsApi, 'mine').mockResolvedValue([{ id: 'a-1', vacancyId: 'v-1', vacancyTitle: first.title, companyName: first.companyName, vacancyStatus: 'PUBLISHED', cvId: 'cv-1', appliedAt: '2026-11-18T15:00:00Z' }])
    vi.spyOn(cvApi, 'list').mockResolvedValue([])
    vi.spyOn(cvApi, 'consents').mockResolvedValue({ shareWithRecruiters: false, githubLink: false, updatedAt: null })
    render(asCandidate(<PublicVacanciesPage />))
    const row = await screen.findByRole('link', { name: `Ver vacante: ${first.title} en ${first.companyName}` })
    expect(await within(row).findByText('Postulada')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Ver mi postulación' })).toHaveAttribute('href', '/postulaciones?postulacion=a-1')
  })

  it('muestra el estado vacío real y permite recuperar un error de carga', async () => {
    vi.mocked(publicVacancies.search).mockRejectedValueOnce(new Error('fallo sintético')).mockResolvedValue({ items: [], total: 0 })
    render(<PublicVacanciesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('No hay vacantes abiertas ahora')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Vacantes abiertas' })).not.toBeInTheDocument()
  })
})

describe('detalle directo', () => {
  it('conserva una vuelta segura a los resultados y rechaza destinos externos', async () => {
    window.history.replaceState(null, '', '/vacantes/v-1?volver=https://externo.test')
    const view = render(<PublicVacancyPage id="v-1" signedIn={false} />)
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(first.title)
    expect(screen.getByRole('link', { name: 'Volver a vacantes' })).toHaveAttribute('href', '/vacantes')
    view.unmount()
    window.history.replaceState(null, '', '/vacantes/v-1?volver=%2Fvacantes%3Fq%3Dbackend')
    render(<PublicVacancyPage id="v-1" signedIn={false} />)
    expect(await screen.findByRole('link', { name: 'Volver a vacantes' })).toHaveAttribute('href', '/vacantes?q=backend')
  })
  it('distingue una vacante cerrada de una no disponible', async () => {
    vi.mocked(publicVacancies.get).mockRejectedValueOnce(new ApiError(410, 'vacancy.closed', 'cerrada'))
    const view = render(<PublicVacancyPage id="v-1" signedIn={false} />)
    expect(await screen.findByText('Esta vacante está cerrada')).toBeInTheDocument()
    view.unmount()
    vi.mocked(publicVacancies.get).mockRejectedValueOnce(new ApiError(404, 'vacancy.not-found', 'no existe'))
    render(<PublicVacancyPage id="v-2" signedIn={false} />)
    expect(await screen.findByText('Esta vacante ya no está disponible')).toBeInTheDocument()
  })
  it('permite reintentar si falla la consulta del detalle', async () => {
    vi.mocked(publicVacancies.get).mockRejectedValueOnce(new Error('sin conexión')).mockResolvedValue(detail(first))
    render(<PublicVacancyPage id="v-1" signedIn={false} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar detalle' }))
    expect(await screen.findByRole('heading', { name: first.title })).toBeInTheDocument()
  })
  it('descarta la respuesta antigua cuando cambia rápidamente la selección', async () => {
    let finish!: (value: ReturnType<typeof detail>) => void
    vi.mocked(publicVacancies.get).mockImplementation((id) => id === first.id ? new Promise((resolve) => { finish = resolve }) : Promise.resolve(detail(second)))
    const view = render(<PublicVacancyPage id="v-1" signedIn={false} />)
    view.rerender(<PublicVacancyPage id="v-2" signedIn={false} />)
    expect(await screen.findByRole('heading', { name: second.title })).toBeInTheDocument()
    await act(async () => finish(detail(first)))
    expect(screen.queryByRole('heading', { name: first.title })).not.toBeInTheDocument()
  })
})

import { createRoot } from 'react-dom/client'
import { BriefcaseBusiness, CalendarDays, FileText, Home, MessageSquare } from 'lucide-react'
import { AppShell } from './src/components/app-shell'
import { AuthContext } from './src/features/auth/auth-context'
import { applicationsApi } from './src/features/application/api'
import { cvApi } from './src/features/cv/api'
import { publicVacancies } from './src/features/vacancy/api'
import { PublicVacanciesPage, PublicVacancyPage } from './src/features/vacancy/public-vacancy-pages'
import { useLocation } from './src/lib/router'
import './src/styles/globals.css'

const mode = new URLSearchParams(location.search).get('mode')
const offers = [
  { id: 'synthetic-1', title: 'Desarrollador backend Java', companyName: 'Empresa Andina', location: 'Quito, Ecuador', modality: 'HIBRIDO', publishedAt: '2026-11-23T14:00:00Z', contractType: 'INDEFINITE', salaryMin: 1200, salaryMax: 1900, currency: 'USD', salaryPeriod: 'MONTH' },
  { id: 'synthetic-2', title: 'Analista de datos', companyName: 'Equipo Ejemplo', location: 'Guayaquil, Ecuador', modality: 'REMOTO', publishedAt: '2026-11-21T14:00:00Z', contractType: 'FIXED_TERM' },
  { id: 'synthetic-3', title: 'Diseñador de producto', companyName: 'Estudio Sintetico', location: 'Cuenca, Ecuador', modality: 'PRESENCIAL', publishedAt: '2026-11-20T14:00:00Z' },
]
const offer = { contractType: 'INDEFINITE', workSchedule: 'FULL_TIME', area: 'Tecnologia', experienceLevel: '2 anos', responsibilities: 'Desarrollar y mantener servicios para los usuarios.\nColaborar con el equipo de producto.', requirements: 'Experiencia con Java y bases de datos.', desirable: null, benefits: 'Horario flexible', schedule: null, remoteConditions: null, salaryMin: 1200, salaryMax: 1900, currency: 'USD', salaryPeriod: 'MONTH' }
let sent = false
const ownApplication = () => ({ id: 'synthetic-app', vacancyId: 'synthetic-1', vacancyTitle: offers[0].title, companyName: offers[0].companyName, vacancyStatus: 'PUBLISHED', cvId: 'synthetic-cv', appliedAt: '2026-11-24T15:00:00Z' })
publicVacancies.search = async (filters) => {
  const available = mode === 'empty' ? [] : mode === 'one' ? offers.slice(0, 1) : offers
  const results = available.filter((item) => !filters.q || `${item.title} ${item.companyName}`.toLowerCase().includes(filters.q.toLowerCase()))
  return { items: results.slice((filters.pagina - 1) * filters.tamano, filters.pagina * filters.tamano), total: results.length }
}
publicVacancies.get = async (id) => {
  const vacancy = offers.find((item) => item.id === id) ?? offers[0]
  return { ...vacancy, description: 'Buscamos una persona para desarrollar soluciones digitales junto a un equipo multidisciplinario.', criteria: [], offer }
}
applicationsApi.mine = async () => sent ? [ownApplication()] : []
applicationsApi.apply = async () => { sent = true; return { id: 'synthetic-app', vacancyId: 'synthetic-1', cvId: 'synthetic-cv', appliedAt: '2026-11-24T15:00:00Z' } }
cvApi.list = async () => [{ id: 'synthetic-cv', displayName: 'Perfil backend', originalName: 'perfil-ejemplo.pdf', sizeBytes: 120000, status: 'UPLOADED', uploadedAt: '2026-11-24T15:00:00Z' }]
cvApi.consents = async () => ({ shareWithRecruiters: true, githubLink: false, updatedAt: null })

const auth = { state: { status: 'authenticated', accessToken: 'synthetic', expiresAt: Date.now() + 900000, user: { id: 'synthetic', email: 'persona@example.test', role: 'CANDIDATE', companyId: null, createdAt: '' } }, login: async () => {}, logout: async () => {} }
const nav = [{ id: 'inicio', label: 'Inicio', icon: Home }, { id: 'postulaciones', label: 'Mis postulaciones', icon: FileText }, { id: 'mi-cv', label: 'Mi CV', icon: FileText }, { id: 'vacantes', label: 'Vacantes', icon: BriefcaseBusiness }, { id: 'entrevistas', label: 'Entrevistas', icon: CalendarDays }, { id: 'mensajes', label: 'Mensajes', icon: MessageSquare }]
function ReviewApp() {
  const { pathname } = useLocation()
  const match = pathname.match(/^\/vacantes\/([^/]+)$/)
  return <AuthContext.Provider value={auth}><AppShell nav={nav} current="vacantes" account={{ name: 'persona@example.test', detail: 'Candidato/a' }}>
    {match ? <PublicVacancyPage id={match[1]} signedIn /> : <PublicVacanciesPage />}
  </AppShell></AuthContext.Provider>
}
createRoot(document.getElementById('root')!).render(<ReviewApp />)

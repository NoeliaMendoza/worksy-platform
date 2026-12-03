import { ArrowLeft } from 'lucide-react'
import { useContext, type ReactNode } from 'react'
import { AppLink } from '@/components/app-link'
import { Logo } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { applicationsApi } from '@/features/application/api'
import { AuthContext } from '@/features/auth/auth-context'
import { navigate, useLocation } from '@/lib/router'
import { useResource } from '@/lib/use-resource'
import { VacancyExplorer } from './vacancy-explorer'
import { VacancyDetail } from './vacancy-detail'

/** Marco para visitantes sin sesión. */
export function PublicLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">
    <header className="bg-navy-900"><div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-8">
      <AppLink href="/vacantes" className="rounded-full focus-visible:outline-azure-300"><Logo /></AppLink>
      <Button variant="inverse" size="sm" onClick={() => navigate('/')}>Iniciar sesión</Button>
    </div></header>
    <main id="contenido" className="mx-auto max-w-6xl">{children}</main>
  </div>
}

export function PublicVacanciesPage() { return <VacancyExplorer /> }

/** La ruta directa se conserva para compartir y como detalle dedicado en pantallas pequeñas. */
export function PublicVacancyPage({ id, signedIn }: { id: string; signedIn: boolean }) {
  const { params } = useLocation()
  const auth = useContext(AuthContext)?.state
  const token = auth?.status === 'authenticated' && auth.user.role === 'CANDIDATE' ? auth.accessToken : ''
  const applications = useResource(() => token ? applicationsApi.mine(token) : Promise.resolve([]), `vacante-postulaciones:${token}`, 'No se pudieron consultar tus postulaciones.')
  const applicationId = applications.state.status === 'ready' ? applications.state.data.find((item) => item.vacancyId === id)?.id : undefined
  const requestedBack = params.get('volver') ?? ''
  const returnTo = requestedBack.length <= 1000 && (requestedBack === '/vacantes' || requestedBack.startsWith('/vacantes?')) ? requestedBack : '/vacantes'
  return <div className="app-page">
    <AppLink href={returnTo} className="inline-flex w-fit items-center gap-1.5 text-sm"><ArrowLeft className="size-4" aria-hidden="true" />Volver a vacantes</AppLink>
    <VacancyDetail id={id} signedIn={signedIn} standalone applicationId={applicationId} onApplicationChange={applications.refresh} />
  </div>
}

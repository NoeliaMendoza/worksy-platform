import { CheckCircle2, LoaderCircle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { AppLink } from '@/components/app-link'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/features/auth/auth-context'
import { ApiError } from '@/features/auth/api'
import { cvApi, formatSize, type Consents, type CvDocument } from '@/features/cv/api'
import { CvSheet } from '@/features/cv/cv-sheet'
import { formatDate } from '@/features/vacancy/labels'
import { errorMessage } from '@/lib/http'
import { navigate } from '@/lib/router'
import { useResource } from '@/lib/use-resource'
import { cn } from '@/lib/cn'
import { applicationsApi, type MyApplication } from './api'

type Preparation = { cvs: CvDocument[]; consents: Consents }

const uploadedFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * Postular a una vacante publicada. Muestra lo que falta (un CV, el permiso de compartirlo)
 * en el mismo lugar donde se postula, sin mandar a la persona a buscarlo.
 */
export function ApplyPanel({ vacancyId, vacancyTitle, companyName, onApplicationChange }: { vacancyId: string; vacancyTitle: string; companyName: string; onApplicationChange?: () => void }) {
  const { state: auth } = useAuth()
  const token = auth.status === 'authenticated' ? auth.accessToken : ''
  const applications = useResource(() => applicationsApi.mine(token), `postulaciones:${vacancyId}:${token}`, 'No se pudo comprobar tu postulación.')
  const application = applications.state.status === 'ready' ? applications.state.data.find((item) => item.vacancyId === vacancyId) : undefined
  const needsPreparation = applications.state.status === 'ready' && !application
  const preparation = useResource<Preparation | null>(async () => {
    if (!needsPreparation) return null
    const [cvs, consents] = await Promise.all([cvApi.list(token), cvApi.consents(token)])
    return { cvs, consents }
  }, `preparar:${vacancyId}:${token}:${needsPreparation}`, 'No se pudieron consultar tus documentos y permisos.')

  return (
    <section aria-labelledby="postular" className="rounded-panel bg-navy-900 p-6 text-white sm:p-8">
      <h2 id="postular" className="text-xl font-semibold">
        {application ? 'Tu postulación' : 'Postular a esta vacante'}
      </h2>
      {(applications.state.status === 'loading' || (needsPreparation && preparation.state.status === 'loading')) && (
        <div className="mt-5 flex flex-col gap-3" aria-busy="true">
          <p role="status" className="sr-only">Comprobando tu postulación…</p>
          <Skeleton className="h-5 w-2/3 bg-white/10" />
          <Skeleton className="h-10 w-40 bg-white/10" />
        </div>
      )}
      {applications.state.status === 'error' && (
        <div className="mt-4 flex flex-col items-start gap-3">
          <p className="text-sm text-azure-200">{applications.state.message}</p>
          <Button variant="inverse" size="sm" onClick={applications.retry}>
            Reintentar
          </Button>
        </div>
      )}
      {applications.state.status === 'ready' &&
        (application ? (
          <Applied
            token={token}
            application={application}
            onWithdrawn={() => { applications.update((items) => items.filter((item) => item.id !== application.id)); onApplicationChange?.() }}
          />
        ) : preparation.state.status === 'error' ? <div className="mt-4 flex flex-col items-start gap-3">
          <p className="text-sm text-azure-200">{preparation.state.message}</p><Button variant="inverse" size="sm" onClick={preparation.retry}>Reintentar</Button>
        </div> : preparation.state.status !== 'ready' || !preparation.state.data ? null
          : preparation.state.data.cvs.length === 0 ? (
          <div className="mt-4 flex flex-col items-start gap-4">
            <p className="max-w-md text-sm leading-relaxed text-azure-200">
              Necesitas un CV en PDF para postularte. Súbelo una vez y úsalo en todas tus postulaciones.
            </p>
            <Button variant="inverse" onClick={() => navigate('/mi-cv')}>
              Subir mi CV
            </Button>
          </div>
        ) : (
          <ApplyForm
            token={token}
            vacancyId={vacancyId}
            vacancyTitle={vacancyTitle}
            companyName={companyName}
            data={preparation.state.data}
            onConsentSaved={(consents) => preparation.update((current) => current && { ...current, consents })}
            onApplied={(created) => { applications.update((items) => [created, ...items]); onApplicationChange?.() }}
            onDuplicate={() => { applications.retry(); onApplicationChange?.() }}
          />
        ))}
    </section>
  )
}

function ApplyForm({
  token,
  vacancyId,
  vacancyTitle,
  companyName,
  data,
  onApplied,
  onConsentSaved,
  onDuplicate,
}: {
  token: string
  vacancyId: string
  vacancyTitle: string
  companyName: string
  data: Preparation
  onApplied: (application: MyApplication) => void
  onConsentSaved: (consents: Consents) => void
  onDuplicate: () => void
}) {
  const groupId = useId()
  const [cvId, setCvId] = useState(data.cvs[0]!.id)
  const alreadyShared = data.consents.shareWithRecruiters
  const [share, setShare] = useState(alreadyShared)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const stepHeadingRef = useRef<HTMLHeadingElement>(null)
  const [step, setStep] = useState<'intro' | 'select' | 'confirm'>('intro')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (step !== 'intro') stepHeadingRef.current?.focus() }, [step])

  function review() {
    if (!share) {
      setError(`Para postular, permite que ${companyName} vea tu CV.`)
      return
    }
    setError(null)
    setStep('confirm')
  }

  async function submit() {
    if (sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError(null)
    try {
      let consents = data.consents
      if (!alreadyShared) {
        consents = await cvApi.updateConsents(token, { shareWithRecruiters: true, githubLink: data.consents.githubLink })
        onConsentSaved(consents)
      }
      const created = await applicationsApi.apply(token, vacancyId, cvId)
      onApplied({ ...created, vacancyTitle, companyName, vacancyStatus: 'PUBLISHED' })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'application.duplicate') {
        onDuplicate()
      } else if (err instanceof ApiError && err.code === 'vacancy.not-found') {
        setError('Esta vacante ya no está disponible para recibir postulaciones.')
      } else if (err instanceof ApiError && err.code === 'cv.not-found') {
        setError('El CV seleccionado ya no está disponible. Revisa tus documentos y vuelve a intentarlo.')
      } else setError(errorMessage(err, 'No se pudo enviar tu postulación. Vuelve a intentarlo.'))
      setSending(false)
    } finally {
      sendingRef.current = false
    }
  }

  const selectedCv = data.cvs.find((cv) => cv.id === cvId) ?? data.cvs[0]!
  const cvName = (cv: CvDocument) => cv.displayName || cv.originalName || `CV subido el ${uploadedFormat.format(new Date(cv.uploadedAt))}`

  if (step === 'intro') return <div className="mt-4 space-y-3">
    <p className="text-sm leading-relaxed text-azure-200">Revisa tu CV y confirma qué compartirás con {companyName}.</p>
    <Button variant="inverse" onClick={() => setStep('select')}>Postularme</Button>
  </div>

  if (step === 'confirm') return <div className="mt-4 flex flex-col items-start gap-4" aria-label="Confirmar postulación">
    <h3 ref={stepHeadingRef} tabIndex={-1} className="text-base font-semibold focus:outline-none">Confirma tu postulación</h3>
    <p className="text-sm leading-relaxed">Enviarás <strong className="break-words">{cvName(selectedCv)}</strong> a <strong>{companyName}</strong> para la vacante <strong>{vacancyTitle}</strong>.</p>
    <p className="text-sm leading-relaxed text-azure-200">Las empresas a las que te postules podrán ver el CV de cada postulación mientras mantengas el permiso activo.</p>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="flex flex-wrap gap-2">
      <Button variant="inverse" onClick={() => void submit()} disabled={sending}>{sending && <LoaderCircle className="animate-spin" aria-hidden="true" />}<span role={sending ? 'status' : undefined}>{sending ? 'Enviando postulación…' : 'Confirmar postulación'}</span></Button>
      <Button size="sm" className="bg-transparent ring-1 ring-white/30 hover:bg-white/10" disabled={sending} onClick={() => { setError(null); setStep('select') }}>Volver a editar</Button>
    </div>
  </div>

  return (
    <div className="mt-5 flex flex-col gap-5">
      <h3 ref={stepHeadingRef} tabIndex={-1} className="text-base font-semibold focus:outline-none">Datos de tu postulación</h3>
      {data.cvs.length > 1 ? (
        <fieldset>
          <legend id={groupId} className="text-sm font-medium">
            Elige el CV con el que te postulas
          </legend>
          <div className="mt-3 flex flex-col gap-2">
            {data.cvs.map((cv) => (
              <label
                key={cv.id}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 ring-1 transition-colors ring-inset',
                  cvId === cv.id ? 'bg-white/10 ring-azure-300' : 'ring-white/15 hover:bg-white/5',
                )}
              >
                <input
                  type="radio"
                  name={groupId}
                  value={cv.id}
                  checked={cvId === cv.id}
                  onChange={() => setCvId(cv.id)}
                  className="size-4 accent-azure-400"
                />
                <span className="min-w-0 text-sm">
                  <span className="block break-words font-semibold">{cvName(cv)}</span>
                  <span className="block text-azure-200">Subido el {uploadedFormat.format(new Date(cv.uploadedAt))} · {formatSize(cv.sizeBytes)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="flex items-center gap-3">
          <CvSheet filled className="w-7 drop-shadow-none" />
          <p className="min-w-0 break-words text-sm">CV seleccionado: <strong>{cvName(data.cvs[0]!)}</strong>.</p>
        </div>
      )}

      {!alreadyShared && (
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
          <input
            type="checkbox"
            checked={share}
            onChange={(e) => {
              setShare(e.target.checked)
              setError(null)
            }}
            className="mt-1 size-4 shrink-0 accent-azure-400"
          />
          <span>
            Permito que las empresas a las que me postule, empezando por {companyName}, vean mi CV.
            <span className="block text-azure-200">Puedes cambiarlo cuando quieras en Mi CV.</span>
          </span>
        </label>
      )}

      {error && <Notice tone="error">{error}</Notice>}

      <div>
        <Button variant="inverse" onClick={review}>Revisar postulación</Button>
      </div>
    </div>
  )
}

function Applied({
  token,
  application,
  onWithdrawn,
}: {
  token: string
  application: MyApplication
  onWithdrawn: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function cancel() {
    setConfirming(false)
    setError(null)
  }

  async function withdraw() {
    setBusy(true)
    setError(null)
    try {
      await applicationsApi.withdraw(token, application.id)
      onWithdrawn()
    } catch (err) {
      setError(errorMessage(err, 'No se pudo retirar la postulación. Vuelve a intentarlo.'))
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <p role="status" className="flex items-start gap-3 text-base">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-azure-300" aria-hidden="true" />
        <span>
          Te postulaste el {formatDate(application.appliedAt)}.
          <span className="mt-1 block text-sm text-azure-200">
            El equipo de selección podrá revisar tu CV mientras mantengas el permiso activo.
          </span>
        </span>
      </p>
      <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(application.id)}`} className="text-sm font-semibold text-white underline">Ver mi postulación</AppLink>
      {confirming ? (
        <div className="flex flex-col gap-3 rounded-2xl bg-white/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">La empresa dejará de ver tu postulación.</p>
          <div className="flex gap-2">
            <Button variant="inverse" size="sm" onClick={() => void withdraw()} disabled={busy}>
              {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Retirar postulación
            </Button>
            <Button size="sm" className="bg-transparent ring-1 ring-white/30 hover:bg-white/10" onClick={cancel} disabled={busy}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button size="sm" className="bg-transparent ring-1 ring-white/30 hover:bg-white/10" onClick={() => setConfirming(true)}>
            Retirar postulación
          </Button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  )
}

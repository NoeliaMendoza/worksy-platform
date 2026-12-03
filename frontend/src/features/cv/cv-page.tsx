import { PageHeader } from '@/components/page-header'
import { Eye, LoaderCircle, ShieldCheck, Upload } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/features/auth/auth-context'
import { applicationsApi, type MyApplication } from '@/features/application/api'
import { stageLabel } from '@/features/application/stage-labels'
import { formatDate } from '@/features/vacancy/labels'
import { AppLink } from '@/components/app-link'
import { LoadError } from '@/features/vacancy/resource-states'
import { errorMessage } from '@/lib/http'
import { cn } from '@/lib/cn'
import { useResource } from '@/lib/use-resource'
import { useRealtimeNotices } from '@/lib/realtime-context'
import { cvApi, formatSize, MAX_CVS, precheck, type Consents, type CvDocument, type UploadProgress } from './api'
import { CvSheet } from './cv-sheet'
import { CvPreview } from './cv-preview'
import { Badge } from '@/components/ui/badge'

const uploadedFormat = new Intl.DateTimeFormat('es', { dateStyle: 'long', timeStyle: 'short' })

/** Documentos y privacidad se consultan por separado para que un fallo no bloquee la otra sección. */
export function CvPage() {
  const { state: auth } = useAuth()
  const token = auth.status === 'authenticated' ? auth.accessToken : ''
  const documents = useResource(() => cvApi.list(token), `cv-documents:${token}`, 'No se pudieron cargar tus archivos.')
  const privacy = useResource(() => cvApi.consents(token), `cv-consents:${token}`, 'No se pudo cargar tu privacidad.')
  const usage = useResource(() => applicationsApi.mine(token), `cv-applications:${token}`, 'No se pudo consultar el uso de tus CV.')
  const refreshUsage = usage.refresh
  useRealtimeNotices((notice) => {
    if (notice.type === 'reconnected' || notice.type === 'application.stage.changed') refreshUsage()
  })
  useEffect(() => {
    window.addEventListener('focus', refreshUsage)
    return () => window.removeEventListener('focus', refreshUsage)
  }, [refreshUsage])
  const [announcement, setAnnouncement] = useState('')
  const [uploaded, setUploaded] = useState<CvDocument | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectionTouched, setSelectionTouched] = useState(false)
  const [uploadLocked, setUploadLocked] = useState(false)
  const files = documents.state.status === 'ready' ? documents.state.data : []
  const currentSelection = selectionTouched ? selectedId : files[0]?.id ?? null
  const previewRef = useRef<HTMLDivElement>(null)
  const documentsRef = useRef<HTMLDivElement>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadButtonRef = useRef<HTMLButtonElement>(null)
  const settlePreview = useCallback(() => {
    if (document.activeElement === previewRef.current && window.matchMedia?.('(min-width: 1280px)').matches !== true) {
      previewRef.current?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
  }, [])
  function openPreview(id: string) {
    setSelectionTouched(true)
    setSelectedId(id)
    requestAnimationFrame(() => {
      previewRef.current?.focus({ preventScroll: true })
      settlePreview()
    })
  }

  return <div className="app-page">
    <PageHeader title="Mis currículums" description="Gestiona tus documentos y decide quién puede verlos." actions={documents.state.status === 'ready' && <><span className="text-sm text-ink-500">{files.length} de {MAX_CVS} documentos</span><Button ref={uploadButtonRef} disabled={files.length >= MAX_CVS || uploadLocked} onClick={() => uploadInputRef.current?.click()}><Upload aria-hidden="true" />Subir CV</Button></>} />
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div ref={documentsRef} tabIndex={-1} className="flex min-w-0 flex-col gap-4 rounded-card focus:outline-none">
          {documents.state.status === 'loading' && <div aria-busy="true" aria-label="Cargando documentos"><Skeleton className="h-36 rounded-panel" /></div>}
          {documents.state.status === 'error' && <LoadError title="No se pudo cargar tu CV" message={documents.state.message} onRetry={documents.retry} />}
          {documents.state.status === 'ready' && <>
            <UploadZone token={token} inputRef={uploadInputRef} uploadButtonRef={uploadButtonRef} onLockChange={setUploadLocked} full={documents.state.data.length >= MAX_CVS} hasCv={documents.state.data.length > 0}
              count={documents.state.data.length} onUploaded={(cv) => {
                documents.update((cvs) => [cv, ...cvs])
                setUploaded(cv)
                setAnnouncement('CV subido.')
              }} />
            {uploaded && <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-high-700/20 bg-high-100 px-4 py-3 text-sm text-high-700">
              <p className="min-w-0 break-words"><strong>CV subido:</strong> {uploaded.originalName || 'archivo PDF'}</p>
              {uploaded.id !== currentSelection && <Button variant="secondary" size="sm" onClick={() => openPreview(uploaded.id)}>Ver archivo</Button>}
            </div>}
            {documents.state.data.length > 0 && <>
            {usage.state.status === 'loading' && <p role="status" className="text-xs text-ink-500">Consultando en qué postulaciones usaste tus CV…</p>}
            {usage.state.status === 'error' && <div className="rounded-card border border-ink-100 bg-white p-4 text-sm text-ink-700"><p>No pudimos consultar en qué postulaciones usaste tus CV. La eliminación sigue sujeta a comprobación.</p><button type="button" onClick={usage.retry} className="mt-2 cursor-pointer font-semibold text-azure-600 underline">Reintentar consulta</button></div>}
            <CvList token={token} cvs={documents.state.data} applications={usage.state.status === 'ready' ? usage.state.data : null} selectedId={currentSelection} onPreview={openPreview} onRenamed={(id, displayName) => {
              documents.update((cvs) => cvs.map((cv) => cv.id === id ? { ...cv, displayName } : cv))
              setAnnouncement('Nombre del CV actualizado.')
            }} onRemoved={(id) => {
              documents.update((cvs) => cvs.filter((cv) => cv.id !== id))
              if (currentSelection === id) { setSelectionTouched(true); setSelectedId(null) }
              setUploaded((current) => current?.id === id ? null : current)
              setAnnouncement('CV eliminado.')
              requestAnimationFrame(() => documentsRef.current?.focus())
            }} />
            </>}
            <p className="text-xs leading-5 text-ink-500">Eliges un CV al postular. Subir otro archivo no sustituye el CV de las postulaciones que ya enviaste.</p>
          </>}
        </div>
        {privacy.state.status === 'loading' && <div aria-busy="true" aria-label="Cargando privacidad"><Skeleton className="h-24 rounded-card" /></div>}
        {privacy.state.status === 'error' && <LoadError title="No se pudo cargar la privacidad" message={privacy.state.message} onRetry={privacy.retry} />}
        {privacy.state.status === 'ready' && <PrivacySection token={token} consents={privacy.state.data} onSaved={(consents) => {
          privacy.replace(consents)
          setAnnouncement(consents.shareWithRecruiters ? 'Las empresas a las que te postules podrán ver tu CV.' : 'Tu CV ya no se comparte.')
        }} />}
      </div>
      {documents.state.status === 'ready' && <div ref={previewRef} tabIndex={-1} className="min-w-0 scroll-mt-4 rounded-card xl:sticky xl:top-6">
        <CvPreview token={token} hasFiles={files.length > 0} cv={files.find((cv) => cv.id === currentSelection) ?? null} onReady={settlePreview} onClose={() => {
          const previous = currentSelection
          setSelectionTouched(true)
          setSelectedId(null)
          requestAnimationFrame(() => document.getElementById(`preview-${previous}`)?.focus())
        }} />
      </div>}
    </div>
  </div>
}

// ---------------- Subida ----------------

function UploadZone({
  token,
  inputRef,
  uploadButtonRef,
  onLockChange,
  full,
  hasCv,
  count,
  onUploaded,
}: {
  token: string
  inputRef: RefObject<HTMLInputElement | null>
  uploadButtonRef: RefObject<HTMLButtonElement | null>
  onLockChange: (locked: boolean) => void
  full: boolean
  hasCv: boolean
  count: number
  onUploaded: (cv: CvDocument) => void
}) {
  const inputId = useId()
  const hintId = useId()
  const [uploading, setUploading] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [pendingFile, setPendingFile] = useState<{ file: File; reason: 'FEW_INDICATORS' | 'NO_TEXT' } | null>(null)
  const [progress, setProgress] = useState<UploadProgress>({ phase: 'sending', percent: null })
  const [error, setError] = useState<{ message: string; count: number } | null>(null)
  const sendingRef = useRef(false)
  const latestCountRef = useRef(count)
  const [dragging, setDragging] = useState(false)

  useEffect(() => { latestCountRef.current = count }, [count])

  async function send(file: File | undefined) {
    if (!file || full || sendingRef.current || pendingFile) return
    setError(null)
    const problem = precheck(file)
    if (problem) {
      setError({ message: problem, count })
      if (inputRef.current) inputRef.current.value = ''
      return
    }
    sendingRef.current = true
    onLockChange(true)
    setInspecting(true)
    let needsDecision = false
    try {
      const result = await cvApi.inspect(token, file)
      if (result === 'FEW_INDICATORS' || result === 'NO_TEXT') {
        needsDecision = true
        setPendingFile({ file, reason: result })
        return
      }
      if (result !== 'CV_INDICATORS') throw new Error('Respuesta de revisión inválida')
      setInspecting(false)
      await upload(file)
    } catch (err) {
      setError({ message: errorMessage(err, 'No se pudo revisar el PDF. Vuelve a intentarlo.'), count: latestCountRef.current })
    } finally {
      sendingRef.current = false
      setInspecting(false)
      if (!needsDecision) onLockChange(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function upload(file: File) {
    setUploading(file.name)
    setProgress({ phase: 'sending', percent: null })
    try {
      onUploaded(await cvApi.upload(token, file, setProgress))
    } catch (err) {
      setError({ message: errorMessage(err, 'No se pudo subir el CV. Vuelve a intentarlo.'), count: latestCountRef.current })
    } finally {
      setUploading(null)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function keepPending() {
    if (!pendingFile || sendingRef.current || full) return
    sendingRef.current = true
    const file = pendingFile.file
    setPendingFile(null)
    try { await upload(file) } finally { sendingRef.current = false; onLockChange(false) }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    if (!full) void send(e.dataTransfer.files[0])
  }

  if (full) {
    return (
      <section aria-labelledby={`${inputId}-full`} className="flex items-center gap-4 rounded-card border border-ink-100 bg-white p-4">
        <CvSheet filled className="w-9" />
        <div>
          <h2 id={`${inputId}-full`} className="text-base font-semibold text-ink-900">
            Tienes {MAX_CVS} CV, el máximo
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-700">Elimina uno de la lista para subir otro.</p>
        </div>
      </section>
    )
  }

  return (
    <section aria-label="Subir CV" className="flex flex-col gap-3">
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'relative flex flex-wrap items-center gap-4 rounded-card border border-dashed border-azure-300 bg-white p-4 shadow-soft ring-2 ring-transparent transition-[box-shadow,background-color]',
          dragging && 'bg-azure-50 ring-azure-500',
        )}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-azure-100 text-azure-600"><Upload className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          {inspecting ? <p role="status" className="text-sm text-ink-700">Revisando el PDF…</p> : uploading ? (
            <div>
              <p className="flex items-center gap-2 text-base font-semibold text-ink-900"><LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden="true" />{progress.phase === 'processing' || progress.percent === 100 ? 'Archivo enviado. Esperando confirmación…' : 'Subiendo tu CV…'}</p>
              <p className="mt-1 truncate text-sm text-ink-500" title={uploading}>
                {uploading}
              </p>
              {progress.phase === 'sending' && progress.percent !== null && progress.percent < 100 && <div className="mt-2">
                <label htmlFor={`${inputId}-progress`} className="text-xs text-ink-700">Enviado: {progress.percent}%</label>
                <progress id={`${inputId}-progress`} value={progress.percent} max={100} className="mt-1 block h-2 w-48 max-w-full overflow-hidden rounded-full bg-azure-100 accent-azure-600 [&::-moz-progress-bar]:bg-azure-600 [&::-webkit-progress-bar]:bg-azure-100 [&::-webkit-progress-value]:bg-azure-600" />
              </div>}
            </div>
          ) : pendingFile ? (
            <p className="text-sm font-medium text-ink-700">Revisa el archivo seleccionado.</p>
          ) : (
            <div>
              <p className="text-base font-semibold text-ink-900">{hasCv ? 'Añade otra versión' : 'Añade tu primer CV'}</p>
              <p id={hintId} className="mt-1 text-sm text-ink-500">
                Arrastra un PDF aquí o usa «Subir CV». Máximo 5 MB.
              </p>
            </div>
          )}
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            aria-label="Seleccionar archivo PDF"
            aria-describedby={!inspecting && !uploading && !pendingFile ? hintId : undefined}
            tabIndex={-1}
            disabled={uploading !== null || inspecting || pendingFile !== null}
            onChange={(e) => void send(e.target.files?.[0])}
          />
        </div>
      </div>
      {pendingFile && <div role="alert" className="rounded-card border border-mid-700/20 bg-mid-100 p-4 text-sm text-mid-700">
        <p>{pendingFile.reason === 'NO_TEXT'
          ? 'No pudimos extraer texto de este PDF, por lo que el análisis automático podría no leerlo. Intenta subir un PDF con texto seleccionable.'
          : 'Este documento no parece contener la información habitual de un currículum. Puedes conservarlo aunque tenga un formato diferente.'}</p>
        <p className="mt-1 break-words font-semibold">{pendingFile.file.name}</p>
        <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => void keepPending()}>Conservar y subir</Button><Button size="sm" variant="secondary" onClick={() => { setPendingFile(null); onLockChange(false); requestAnimationFrame(() => uploadButtonRef.current?.focus()) }}>Cancelar</Button></div>
      </div>}
      {error && error.count === count && (
        <Notice tone="error" autoFocus>
          {error.message}
        </Notice>
      )}
    </section>
  )
}

// ---------------- Lista ----------------

function CvList({ token, cvs, applications, selectedId, onPreview, onRenamed, onRemoved }: { token: string; cvs: CvDocument[]; applications: MyApplication[] | null; selectedId: string | null; onPreview: (id: string) => void; onRenamed: (id: string, name: string) => void; onRemoved: (id: string) => void }) {
  return (
    <section aria-labelledby="tus-archivos">
      <div className="flex items-baseline gap-4">
        <h2 id="tus-archivos" className="text-base font-semibold text-ink-900">
          Tus archivos
        </h2>
      </div>
      <ul className="mt-3 divide-y divide-ink-100 overflow-hidden rounded-card border border-ink-100 bg-white shadow-soft">
        {cvs.map((cv) => (
          <CvRow key={cv.id} token={token} cv={cv} applications={applications?.filter((a) => a.cvId === cv.id) ?? null} selected={selectedId === cv.id} onPreview={onPreview} onRenamed={onRenamed} onRemoved={onRemoved} />
        ))}
      </ul>
    </section>
  )
}

function CvRow({ token, cv, applications, selected, onPreview, onRenamed, onRemoved }: { token: string; cv: CvDocument; applications: MyApplication[] | null; selected: boolean; onPreview: (id: string) => void; onRenamed: (id: string, name: string) => void; onRemoved: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(cv.displayName || cv.originalName || '')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const removeRef = useRef<HTMLButtonElement>(null)
  const renameButtonRef = useRef<HTMLButtonElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const uploadedLabel = `CV subido el ${uploadedFormat.format(new Date(cv.uploadedAt))}`
  const label = cv.displayName ? `${cv.displayName}, ${uploadedLabel}` : cv.originalName ? `${cv.originalName}, subido el ${uploadedFormat.format(new Date(cv.uploadedAt))}` : uploadedLabel

  useEffect(() => {
    if (confirming) confirmRef.current?.focus()
  }, [confirming])

  useEffect(() => {
    if (editing) renameInputRef.current?.focus()
  }, [editing])

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await cvApi.remove(token, cv.id)
      onRemoved(cv.id)
    } catch (err) {
      setError(errorMessage(err, 'No se pudo eliminar el CV. Vuelve a intentarlo.'))
      setBusy(false)
    }
  }

  function cancel() {
    setConfirming(false)
    setError(null)
    requestAnimationFrame(() => removeRef.current?.focus())
  }

  function closeRename() {
    setEditing(false)
    setRenameError(null)
    requestAnimationFrame(() => renameButtonRef.current?.focus())
  }

  async function rename() {
    const clean = name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
    if (!clean || [...clean].length > 120) { setRenameError('Escribe un nombre de entre 1 y 120 caracteres.'); return }
    setBusy(true); setRenameError(null)
    try { await cvApi.rename(token, cv.id, clean); onRenamed(cv.id, clean); closeRename() }
    catch (err) { setRenameError(errorMessage(err, 'No se pudo cambiar el nombre. Vuelve a intentarlo.')) }
    finally { setBusy(false) }
  }

  return (
    <li className={cn('flex flex-col gap-3 px-4 py-4', selected && 'bg-azure-50')} aria-label={label}>
      <div className="flex items-start gap-3">
        <CvSheet filled className="w-7 drop-shadow-none" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-ink-900">{cv.displayName || cv.originalName || uploadedLabel}</p>
          {cv.displayName && <p className="break-words text-xs text-ink-500">{cv.originalName ? `Archivo original: ${cv.originalName}` : 'Nombre original no disponible'}</p>}
          <p className="text-sm text-ink-500">PDF, {formatSize(cv.sizeBytes)}</p>
          {cv.originalName && <p className="mt-1 text-xs leading-5 text-ink-500">Subido el {uploadedFormat.format(new Date(cv.uploadedAt))}</p>}
        </div>
      </div>
      {applications && applications.length > 0 && <details className="rounded-md border border-azure-100 bg-azure-50 px-3 py-2 text-sm text-ink-700">
        <summary className="cursor-pointer font-medium text-navy-900">Usado en {applications.length} {applications.length === 1 ? 'postulación' : 'postulaciones'}</summary>
        <ul className="mt-2 space-y-1">{applications.map((a) => <li key={a.id} className="break-words">
          <AppLink href={`/postulaciones?postulacion=${encodeURIComponent(a.id)}`}>{a.vacancyTitle}</AppLink> · {a.companyName}
          <span className="block text-xs text-ink-500">{a.appliedAt && `Postulación: ${formatDate(a.appliedAt)}`}{a.stage && ` · ${stageLabel[a.stage]}`}</span>
        </li>)}</ul>
        <p className="mt-2 text-xs leading-5 text-ink-700">Worksy impide eliminar un CV mientras esté asociado a una postulación.</p>
      </details>}
      <div className="flex flex-wrap items-center gap-2">
        <Button id={`preview-${cv.id}`} variant="secondary" size="sm" aria-label={`Vista previa de ${label}`} aria-pressed={selected} onClick={() => onPreview(cv.id)}><Eye aria-hidden="true" />Vista previa</Button>
        {!editing && <Button ref={renameButtonRef} variant="ghost" size="sm" disabled={busy || confirming} onClick={() => { setName(cv.displayName || cv.originalName || ''); setEditing(true) }} aria-label={`Renombrar ${label}`}>Renombrar</Button>}
        {!confirming && !editing && (
          <Button ref={removeRef} variant="ghost" size="sm" onClick={() => setConfirming(true)} aria-label={`Eliminar ${label}`}>
            Eliminar
          </Button>
        )}
      </div>
      {editing && <form onSubmit={(event) => { event.preventDefault(); void rename() }} className="flex flex-col items-start gap-2 rounded-md bg-azure-50 p-3">
        <label htmlFor={`rename-${cv.id}`} className="text-sm font-medium">Nombre descriptivo</label>
        <input ref={renameInputRef} id={`rename-${cv.id}`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} disabled={busy} className="w-full rounded-md border border-ink-300 bg-white px-3 py-2 text-sm" />
        {renameError && <p role="alert" className="text-sm text-low-700">{renameError}</p>}
        <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy}>{busy ? 'Guardando…' : 'Guardar nombre'}</Button><Button type="button" size="sm" variant="secondary" disabled={busy} onClick={closeRename}>Cancelar</Button></div>
      </form>}
      {confirming && (
        <div className="flex flex-col gap-3 rounded-card bg-low-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-low-700">Se borrará de Worksy de forma definitiva.</p>
          <div className="flex gap-2">
            <Button ref={confirmRef} size="sm" className="bg-low-700 hover:bg-low-700/90" onClick={() => void remove()} disabled={busy}>
              {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Eliminar CV
            </Button>
            <Button variant="secondary" size="sm" onClick={cancel} disabled={busy}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
      {confirming && <p className="text-xs leading-5 text-ink-700">Si este archivo se usa en una postulación, Worksy impedirá eliminarlo. No necesitas retirarte de un proceso para subir otro CV.</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  )
}

// ---------------- Privacidad ----------------

function PrivacySection({
  token,
  consents,
  onSaved,
}: {
  token: string
  consents: Consents
  onSaved: (consents: Consents) => void
}) {
  const labelId = useId()
  const descId = useId()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const on = consents.shareWithRecruiters

  async function toggle() {
    setSaving(true)
    setError(null)
    try {
      onSaved(await cvApi.updateConsents(token, { shareWithRecruiters: !on, githubLink: consents.githubLink }))
    } catch (err) {
      setError(errorMessage(err, 'No se pudo guardar tu preferencia. Vuelve a intentarlo.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="quien-ve-tu-cv" className="rounded-card border border-ink-100 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="quien-ve-tu-cv" className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="size-4 text-navy-700" aria-hidden="true" />Privacidad del CV</h2>
        <Badge tone={on ? 'high' : 'neutral'}>{on ? 'Compartido al postular' : 'Sin compartir'}</Badge>
      </div>
      <div className="mt-4 flex items-start justify-between gap-4">
        <div>
          <p id={labelId} className="text-sm font-medium text-ink-900">
            Compartirlo con las empresas a las que me postule
          </p>
          <p id={descId} className="mt-1 max-w-md text-sm leading-relaxed text-ink-700">
            {on
              ? 'Quien recluta en esas vacantes podrá ver tu CV. Puedes desactivarlo cuando quieras.'
              : 'Las empresas no pueden solicitar nuevos accesos. Tú puedes seguir revisando tus archivos.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={labelId}
          aria-describedby={descId}
          disabled={saving}
          onClick={() => void toggle()}
          className={cn(
            'relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-wait disabled:opacity-50',
            on ? 'bg-azure-600' : 'bg-ink-500',
          )}
        >
          <span
            aria-hidden="true"
            className={cn('size-5 rounded-full bg-white shadow transition-transform', on ? 'translate-x-6' : 'translate-x-1')}
          />
        </button>
      </div>
      <details className="mt-4 border-t border-ink-100 pt-3 text-xs leading-5 text-ink-500">
        <summary className="cursor-pointer font-medium text-ink-700">¿Qué ocurre si dejo de compartirlo?</summary>
        <p className="mt-2">La preferencia también se aplica a postulaciones anteriores: las empresas no podrán solicitar nuevos accesos a tu CV. Los enlaces temporales ya emitidos pueden funcionar hasta su vencimiento, y esto no elimina copias que alguien haya descargado.</p>
      </details>
      {error && (
        <Notice tone="error" className="mt-5">
          {error}
        </Notice>
      )}
    </section>
  )
}

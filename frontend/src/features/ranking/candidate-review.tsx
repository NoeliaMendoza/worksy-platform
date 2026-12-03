import { useId, useState, type FormEvent } from 'react'
import { AppLink } from '@/components/app-link'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { useResource } from '@/lib/use-resource'
import { errorMessage } from '@/lib/http'
import { rankingApi } from './api'
import { assessmentOutcome, decisionState, outcomeLabel } from './labels'
import type { Assessment, Criterion, RankedCandidate } from './types'

export function CandidateReview({ token, vacancyId, candidate, criteria }: {
  token: string; vacancyId: string; candidate: RankedCandidate; criteria: Criterion[]
}) {
  const id = useId()
  const eligible = criteria.filter((c) => candidate.answers.some((a) => a.criterionId === c.id))
  const [criterion, setCriterion] = useState(eligible[0]?.id ?? '')
  const [assessment, setAssessment] = useState<Assessment | ''>('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const history = useResource(() => rankingApi.history(token, vacancyId, candidate.id),
    `${token}:${vacancyId}:${candidate.id}:${candidate.decision}`, 'No se pudo cargar el historial de revisión.')

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!assessment || !criterion || !note.trim() || busy) return
    setBusy(true)
    setMessage('')
    try {
      await rankingApi.review(token, vacancyId, candidate.id, criterion, assessment, note.trim())
      setNote('')
      setAssessment('')
      setMessage('Valoración guardada.')
      history.retry()
    } catch (err) {
      setMessage(errorMessage(err, 'No se pudo guardar la valoración.'))
    } finally {
      setBusy(false)
    }
  }

  return <section className="mt-4 space-y-3 border-t border-ink-100 pt-3" aria-labelledby={id}>
    <h4 id={id} className="text-sm font-semibold">Evaluación humana</h4>
    <form className="grid gap-3" onSubmit={save}>
      <Field id={id + '-criterion'} label="Criterio por revisar"><select id={id + '-criterion'} value={criterion}
        onChange={(e) => setCriterion(e.target.value)}>{eligible.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
      <Field id={id + '-assessment'} label="Tu valoración"><select id={id + '-assessment'} value={assessment} required
        onChange={(e) => setAssessment(e.target.value as Assessment | '')}><option value="">Selecciona una valoración</option>
        {Object.entries(assessmentOutcome).map(([value, outcome]) => <option value={value} key={value}>{outcomeLabel[outcome]}</option>)}</select></Field>
      <Field id={id + '-note'} label="Justificación"><Textarea id={id + '-note'} required maxLength={1500} value={note}
        onChange={(e) => setNote(e.target.value)} /></Field>
      <Button type="submit" variant="secondary" disabled={busy || !assessment || !note.trim() || !criterion}>Guardar valoración</Button>
    </form>
    {message && <p role="status" className="text-sm">{message}</p>}
    <h5 className="text-sm font-semibold">Historial del equipo</h5>
    {history.state.status === 'loading' && <p role="status">Cargando historial…</p>}
    {history.state.status === 'error' && <p role="alert">{history.state.message} <Button variant="ghost" onClick={history.retry}>Reintentar</Button></p>}
    {history.state.status === 'ready' && (history.state.data.length ? <ol className="space-y-2 text-sm">
      {history.state.data.map((r, i) => <li key={`${r.at}-${r.reviewerId}-${i}`} className="rounded-md bg-azure-50 p-2">
        <strong>{r.kind === 'CRITERION' ? `${criteria.find((c) => c.id === r.criterionId)?.label ?? r.criterionId} · ${outcomeLabel[assessmentOutcome[r.value]]}`
          : r.value ? decisionState[r.value] : 'Decisión retirada'}</strong>
        {r.note && <p className="whitespace-pre-line break-words">{r.note}</p>}
        <p>{r.reviewerEmail} · <time dateTime={r.at}>{new Date(r.at).toLocaleString('es')}</time></p>
      </li>)}</ol> : <p className="text-sm">Aún no hay valoraciones ni decisiones.</p>)}
    <AppLink href={`/candidatos/${candidate.id}`}>Abrir ficha, entrevistas y mensajes</AppLink>
  </section>
}

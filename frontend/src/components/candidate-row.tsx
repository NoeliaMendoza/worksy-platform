import { ChevronDown } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { ConfidenceBadge } from '@/components/confidence-badge'
import { CriteriaSummary } from '@/components/criteria-summary'
import { DecisionControl } from '@/components/decision-control'
import { EvidenceStrip } from '@/components/evidence-strip'
import { ScoreMeter } from '@/components/score-meter'
import type { Criterion, Decision, RankedCandidate } from '@/features/ranking/types'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'

/** Nombre + primer apellido. Sin foto: se evita mostrar rasgos que sesguen la revisión. */
function initials(name: string) {
  const [first = '', surname = ''] = name.split(' ')
  return `${first.charAt(0)}${surname.charAt(0)}`
}

type CandidateRowProps = {
  review?: ReactNode
  candidate: RankedCandidate
  criteria: Criterion[]
  onDecide: (id: string, decision: Decision | null) => void
  decisionsDisabled?: boolean
  onOpenCv?: (id: string) => void
  openingCvId?: string | null
}

/**
 * Una tarjeta del ranking, en tres niveles de lectura:
 * quién es y cuánto encaja; un resumen de criterios; la decisión humana.
 * El detalle (la evidencia del CV) queda a un clic.
 */
export function CandidateRow({ candidate: c, criteria, onDecide, decisionsDisabled, onOpenCv, openingCvId, review }: CandidateRowProps) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const nameId = useId()

  return (
    <article
      aria-labelledby={nameId}
      className={cn('rounded-card border border-ink-100 bg-white p-4 shadow-soft', c.decision === 'descartado' && 'bg-white/60')}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <div className="relative">
          <span
            aria-hidden="true"
            className="grid size-10 place-items-center rounded-lg bg-azure-100 text-sm font-semibold text-navy-700"
          >
            {initials(c.fullName)}
          </span>
          <span className="absolute -top-1.5 -left-1.5 grid size-5 place-items-center rounded-full bg-navy-900 text-[11px] font-semibold text-white tabular-nums ring-2 ring-white">
            <span className="sr-only">Puesto </span>
            {c.rank}
          </span>
        </div>

        <div className="min-w-0">
          <h3 id={nameId} className="break-words text-base font-semibold text-ink-900">
            {c.fullName}
          </h3>
          <p className="mt-0.5 text-sm text-ink-500">
            {[c.headline, c.location].filter(Boolean).join(', ')}
          </p>
        </div>

        <div className="col-span-2 mt-4 flex items-center justify-between gap-3 sm:col-span-1 sm:mt-0 sm:flex-col sm:items-end sm:gap-1.5">
          {c.score === null ? <strong className="text-sm">Sin puntuación</strong> : <ScoreMeter value={c.score} label={`Compatibilidad de ${c.fullName}`} />}
          <ConfidenceBadge level={c.confidence} />
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {c.coverage != null && <p className="text-sm text-ink-700">Cobertura de evidencia {Math.round(c.coverage * 100)} % · Obligatorios pendientes {c.requiredPending}</p>}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <CriteriaSummary answers={c.answers} />
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md py-1 text-sm font-semibold text-azure-600 hover:text-navy-900"
          >
            {open ? 'Ocultar evidencia' : 'Ver evidencia'}
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </button>
        </div>

        <div id={detailId} hidden={!open}>
          {open && c.formulaVersion && <p className="mb-2 text-xs text-ink-700">{c.receivedLabel} · {c.model} · {c.formulaVersion}
            {c.evaluatedAt && ` · Evaluado el ${new Date(c.evaluatedAt).toLocaleString('es')}`}</p>}
          {open && <EvidenceStrip criteria={criteria} answers={c.answers} expanded />}
          {open && onOpenCv && <Button className="mt-3" variant="secondary" size="sm" disabled={Boolean(openingCvId)}
            aria-label={`Abrir el CV original de ${c.fullName} (se abre en otra pestaña)`} onClick={() => onOpenCv(c.id)}>
            {openingCvId === c.id ? 'Abriendo CV…' : 'Abrir CV original'}
          </Button>}
          {open && review}
        </div>

        <DecisionControl disabled={decisionsDisabled} value={c.decision} candidateName={c.fullName} onChange={(d) => onDecide(c.id, d)} />
      </div>
    </article>
  )
}

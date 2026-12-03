import type { ScreeningStatus } from '@/features/application/api'
import { apiRequest } from '@/lib/http'
import type { Assessment, Decision, TextEvidence } from './types'

export interface RankingResult {
  applicationId: string
  fullName: string | null
  email: string
  headline: string | null
  location: string | null
  appliedAt: string
  status: ScreeningStatus
  modelVersion: string | null
  overallScore: number | null
  formulaVersion?: string
  evidenceCoverage?: number | null
  requiredPending?: number | null
  provider?: string
  evaluatedAt?: string | null
  confidence: number
  answers: { criterionId: string; answer: string | null; score: number | null; probability: number | null; evidence?: TextEvidence | null; assessment?: Assessment | null }[]
  decision: Decision | null
}

export interface RankingResponse {
  candidates: RankingResult[]
  received: number
  pending: number
  failed: number
  notRequested: number
}

type ReviewBase = { note: string | null; reviewerId: string; reviewerEmail: string; at: string }
export type Review = ReviewBase & ({ kind: 'CRITERION'; criterionId: string; value: Assessment }
  | { kind: 'DECISION'; criterionId: null; value: Decision | null })

export const rankingApi = {
  history: (token: string, vacancyId: string, applicationId: string) =>
    apiRequest<Review[]>(`/companies/me/vacancies/${vacancyId}/ranking/${applicationId}/reviews`, { token }),
  review: (token: string, vacancyId: string, applicationId: string, criterionId: string, assessment: Assessment, note: string) =>
    apiRequest<void>(`/companies/me/vacancies/${vacancyId}/ranking/${applicationId}/criteria/${criterionId}/reviews`,
      { method: 'POST', token, body: { assessment, note } }),
  get: (token: string, vacancyId: string) =>
    apiRequest<RankingResponse>(`/companies/me/vacancies/${vacancyId}/ranking`, { token }),
  decide: (token: string, vacancyId: string, applicationId: string, decision: Decision | null) =>
    apiRequest<void>(`/companies/me/vacancies/${vacancyId}/ranking/${applicationId}/decision`, {
      method: 'PUT', token, body: { decision },
    }),
}

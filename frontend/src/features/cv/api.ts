import { apiRequest } from '@/lib/http'
import { ApiError } from '@/features/auth/api'

/** Debe coincidir con la API (PdfFile.MAX_BYTES y CvService.MAX_PER_CANDIDATE). */
export const MAX_CV_BYTES = 5 * 1024 * 1024
export const MAX_CVS = 5

export interface CvDocument {
  id: string
  sizeBytes: number
  status: 'UPLOADED'
  uploadedAt: string
  originalName?: string | null
  displayName?: string | null
}

export interface Consents {
  shareWithRecruiters: boolean
  githubLink: boolean
  /** null si la persona nunca decidió. */
  updatedAt: string | null
}

const base = '/candidates/me'

export type UploadProgress = { phase: 'sending'; percent: number | null } | { phase: 'processing' }

/** El progreso mide únicamente la transmisión; el guardado se confirma con la respuesta HTTP. */
function uploadCv(token: string, file: File, onProgress?: (progress: UploadProgress) => void): Promise<CvDocument> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/v1${base}/cv`)
    xhr.setRequestHeader('Accept', 'application/json, application/problem+json')
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(100, Math.max(0, Math.floor((event.loaded / event.total) * 100)))
        onProgress?.({ phase: 'sending', percent })
      }
    }
    xhr.upload.onload = () => onProgress?.({ phase: 'processing' })
    xhr.onerror = () => reject(new ApiError(0, 'network', 'No se pudo conectar con el servidor.'))
    xhr.onabort = () => reject(new ApiError(0, 'network', 'No se pudo conectar con el servidor.'))
    xhr.onload = () => {
      let data: unknown
      try { data = JSON.parse(xhr.responseText) } catch { data = null }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (data && typeof data === 'object' && 'id' in data && typeof data.id === 'string') resolve(data as CvDocument)
        else reject(new Error('Respuesta de subida inválida'))
        return
      }
      const problem = data && typeof data === 'object' ? data as { code?: unknown; detail?: unknown } : {}
      reject(new ApiError(xhr.status, typeof problem.code === 'string' ? problem.code : `http.${xhr.status}`,
        typeof problem.detail === 'string' ? problem.detail : xhr.statusText))
    }
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

export const cvApi = {
  list: (token: string) => apiRequest<CvDocument[]>(`${base}/cv`, { token }),
  upload: uploadCv,
  inspect: (token: string, file: File) => {
    const body = new FormData()
    body.append('file', file)
    return apiRequest<'CV_INDICATORS' | 'FEW_INDICATORS' | 'NO_TEXT'>(`${base}/cv/inspection`, { method: 'POST', body, token })
  },
  rename: (token: string, id: string, displayName: string) => apiRequest<void>(`${base}/cv/${encodeURIComponent(id)}`, { method: 'PATCH', body: { displayName }, token }),
  remove: (token: string, id: string) => apiRequest<void>(`${base}/cv/${id}`, { method: 'DELETE', token }),
  link: (token: string, id: string) => apiRequest<{ url: string; expiresAt: string }>(`${base}/cv/${id}/link`, { token }),
  consents: (token: string) => apiRequest<Consents>(`${base}/consents`, { token }),
  updateConsents: (token: string, body: Pick<Consents, 'shareWithRecruiters' | 'githubLink'>) =>
    apiRequest<Consents>(`${base}/consents`, { method: 'PUT', body, token }),
}

/**
 * Revisión previa en el navegador para avisar antes de subir. La API vuelve a validar el contenido real.
 * Devuelve el mensaje a mostrar, o null si el archivo parece válido.
 */
export function precheck(file: File): string | null {
  const looksPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  if (!looksPdf) return 'Ese archivo no es un PDF. Exporta tu CV como PDF y súbelo de nuevo.'
  if (file.size === 0) return 'El archivo está vacío. Elige otro.'
  if (file.size > MAX_CV_BYTES) return `El archivo pesa ${formatSize(file.size)} y el máximo es 5 MB. Reduce su tamaño y vuelve a intentarlo.`
  return null
}

const kb = new Intl.NumberFormat('es', { maximumFractionDigits: 0 })
const mb = new Intl.NumberFormat('es', { maximumFractionDigits: 1 })

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${kb.format(Math.max(1, bytes / 1024))} KB`
  return `${mb.format(bytes / (1024 * 1024))} MB`
}

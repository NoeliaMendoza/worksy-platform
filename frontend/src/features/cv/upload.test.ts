import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/features/auth/api'
import { cvApi } from './api'

class FakeXhr {
  static current: FakeXhr
  upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void; onload?: () => void } = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  status = 0
  statusText = ''
  responseText = ''
  open = vi.fn()
  setRequestHeader = vi.fn()
  send = vi.fn()
  constructor() { FakeXhr.current = this }
}

afterEach(() => vi.unstubAllGlobals())

describe('Envío de CV', () => {
  it('envía multipart autenticado y distingue transmisión de confirmación', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const onProgress = vi.fn()
    const file = new File(['%PDF-sintetico'], 'cv.pdf', { type: 'application/pdf' })
    const result = cvApi.upload('token-sintetico', file, onProgress)
    const xhr = FakeXhr.current
    expect(xhr.open).toHaveBeenCalledWith('POST', '/api/v1/candidates/me/cv')
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('Authorization', 'Bearer token-sintetico')
    expect(xhr.setRequestHeader).not.toHaveBeenCalledWith('Content-Type', expect.anything())
    expect((xhr.send.mock.calls[0]![0] as FormData).get('file')).toBe(file)
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 10, total: 0 })
    expect(onProgress).not.toHaveBeenCalled()
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 45, total: 100 })
    expect(onProgress).toHaveBeenLastCalledWith({ phase: 'sending', percent: 45 })
    xhr.upload.onload?.()
    expect(onProgress).toHaveBeenLastCalledWith({ phase: 'processing' })
    xhr.status = 201
    xhr.responseText = JSON.stringify({ id: 'nuevo', sizeBytes: 14, status: 'UPLOADED', uploadedAt: '2026-11-11T15:20:00Z' })
    xhr.onload?.()
    expect(await result).toMatchObject({ id: 'nuevo' })
  })

  it('conserva el error de duplicado y comunica un fallo de red', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const file = new File(['%PDF-sintetico'], 'cv.pdf', { type: 'application/pdf' })
    const duplicate = cvApi.upload('token-sintetico', file)
    FakeXhr.current.status = 409
    FakeXhr.current.responseText = JSON.stringify({ code: 'cv.duplicate', detail: 'Ya subiste este mismo archivo' })
    FakeXhr.current.onload?.()
    await expect(duplicate).rejects.toMatchObject({ status: 409, code: 'cv.duplicate', message: 'Ya subiste este mismo archivo' })
    const network = cvApi.upload('token-sintetico', file)
    FakeXhr.current.onerror?.()
    await expect(network).rejects.toBeInstanceOf(ApiError)
    await expect(network).rejects.toMatchObject({ status: 0, code: 'network' })
  })

  it('rechaza una respuesta exitosa que no identifica el documento', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const result = cvApi.upload('token-sintetico', new File(['%PDF-'], 'cv.pdf', { type: 'application/pdf' }))
    FakeXhr.current.status = 201
    FakeXhr.current.responseText = '{}'
    FakeXhr.current.onload?.()
    await expect(result).rejects.toThrow('Respuesta de subida inválida')
  })
})

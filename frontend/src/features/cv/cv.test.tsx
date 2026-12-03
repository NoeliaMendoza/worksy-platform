import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context'
import { cvApi, formatSize, precheck } from './api'
import { apiRequest } from '@/lib/http'
import { CvPage } from './cv-page'

// Datos sintéticos: ningún archivo ni persona es real.
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(cvApi, 'inspect').mockResolvedValue('CV_INDICATORS')
  vi.spyOn(cvApi, 'upload').mockImplementation((token, file) => {
    const body = new FormData()
    body.append('file', file)
    return apiRequest('/candidates/me/cv', { method: 'POST', body, token })
  })
})

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const problem = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ status, code, detail }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })

function routes(handlers: Record<string, (init?: RequestInit) => Response>) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const handler = Object.entries(handlers).find(([k]) => key.endsWith(k))?.[1]
    if (handler) return Promise.resolve(handler(init))
    if (key.startsWith('GET ') && key.endsWith('/link')) return Promise.resolve(json(200, { url: 'https://almacenamiento.test/cv.pdf', expiresAt: '2099-11-18T20:00:00Z' }))
    return Promise.resolve(new Response(null, { status: 404 }))
  })
}

const calls = (suffix: string) =>
  fetchMock.mock.calls.filter(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}`.endsWith(suffix)) as [
    string,
    RequestInit,
  ][]

function asCandidate(children: ReactNode) {
  const value: AuthContextValue = {
    state: {
      status: 'authenticated',
      accessToken: 'jwt-sintetico',
      expiresAt: Date.now() + 900_000,
      user: { id: 'u-1', email: 'cand@ejemplo.test', role: 'CANDIDATE', companyId: null, createdAt: '' },
    },
    login: vi.fn(),
    logout: vi.fn(),
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

const noConsents = { shareWithRecruiters: false, githubLink: false, updatedAt: null }
const cv = (id: string, uploadedAt = '2026-11-11T15:20:00Z') => ({ id, sizeBytes: 245_760, status: 'UPLOADED', uploadedAt })
const pdf = (name = 'cv-sintetico.pdf', size = 2048) =>
  new File([new Uint8Array(size)], name, { type: 'application/pdf' })

describe('Revisión previa del archivo', () => {
  it('avisa antes de subir lo que no es un PDF o pesa demasiado', () => {
    expect(precheck(new File(['x'], 'cv.docx', { type: 'application/msword' }))).toMatch(/no es un PDF/)
    expect(precheck(new File([], 'cv.pdf', { type: 'application/pdf' }))).toMatch(/vacío/)
    expect(precheck(pdf('cv.pdf', 5 * 1024 * 1024 + 1))).toMatch(/máximo es 5 MB/)
    expect(precheck(pdf())).toBeNull()
    expect(formatSize(245_760)).toBe('240 KB')
  })
})

describe('CvPage', () => {
  it('abre el selector desde la acción principal y permite subir arrastrando', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'POST /api/v1/candidates/me/cv': () => json(201, cv('nuevo')) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    const input = await screen.findByLabelText('Seleccionar archivo PDF')
    const click = vi.spyOn(input, 'click')
    await user.click(screen.getByRole('button', { name: 'Subir CV' }))
    expect(click).toHaveBeenCalledOnce()
    fireEvent.drop(screen.getByText('Añade tu primer CV'), { dataTransfer: { files: [pdf()] } })
    expect(await screen.findByText('1 de 5 documentos')).toBeInTheDocument()
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(1)
  })

  it('bloquea la acción superior mientras revisa y espera la decisión; al cancelar devuelve el foco', async () => {
    let finishInspection!: (result: Awaited<ReturnType<typeof cvApi.inspect>>) => void
    vi.mocked(cvApi.inspect).mockImplementation(() => new Promise((resolve) => { finishInspection = resolve }))
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    const input = await screen.findByLabelText('Seleccionar archivo PDF')
    const mainUpload = screen.getByRole('button', { name: 'Subir CV' })
    expect(mainUpload).toBeEnabled()
    await user.upload(input, pdf())
    expect(mainUpload).toBeDisabled()
    expect(screen.getByText('Revisando el PDF…')).toBeInTheDocument()
    await act(async () => finishInspection('NO_TEXT'))
    expect(await screen.findByText(/No pudimos extraer texto/)).toBeInTheDocument()
    expect(screen.getByText(/análisis automático podría no leerlo/)).toBeInTheDocument()
    expect(mainUpload).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(mainUpload).toBeEnabled()
    await waitFor(() => expect(mainUpload).toHaveFocus())
    expect(cvApi.upload).not.toHaveBeenCalled()
  })

  it('conserva el error de subida si se elimina otro CV mientras se envía', async () => {
    let rejectUpload!: (error: Error) => void
    vi.mocked(cvApi.upload).mockImplementation(() => new Promise((_resolve, reject) => { rejectUpload = reject }))
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('old')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'DELETE /api/v1/candidates/me/cv/old': () => new Response(null, { status: 204 }) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    await screen.findByText('Subiendo tu CV…')
    const mainUpload = screen.getByRole('button', { name: 'Subir CV' })
    expect(mainUpload).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await user.click(screen.getByRole('button', { name: 'Eliminar CV' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Tus archivos' })).not.toBeInTheDocument())
    await act(async () => rejectUpload(new Error('sin conexión')))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo subir el CV')
    expect(mainUpload).toBeEnabled()
    expect(screen.queryByText('CV subido:')).not.toBeInTheDocument()
  })

  it('conserva el error de revisión si la lista cambia durante la consulta', async () => {
    let rejectInspection!: (error: Error) => void
    vi.mocked(cvApi.inspect).mockImplementation(() => new Promise((_resolve, reject) => { rejectInspection = reject }))
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('old')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'DELETE /api/v1/candidates/me/cv/old': () => new Response(null, { status: 204 }) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    expect(screen.getByText('Revisando el PDF…')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await user.click(screen.getByRole('button', { name: 'Eliminar CV' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Tus archivos' })).not.toBeInTheDocument())
    await act(async () => rejectInspection(new Error('sin conexión')))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo revisar el PDF')
    expect(screen.getByRole('button', { name: 'Subir CV' })).toBeEnabled()
    expect(cvApi.upload).not.toHaveBeenCalled()
  })

  it('lleva el foco al renombrar y lo devuelve al cancelar', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('a'), originalName: 'original.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    await user.click(await screen.findByRole('button', { name: /^Renombrar original.pdf/ }))
    expect(screen.getByRole('textbox', { name: 'Nombre descriptivo' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: /^Eliminar original.pdf/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Renombrar original.pdf/ })).toHaveFocus())
  })

  it('advierte antes de subir un documento con pocos indicios y permite cancelarlo o conservarlo', async () => {
    vi.mocked(cvApi.inspect).mockResolvedValue('FEW_INDICATORS')
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'POST /api/v1/candidates/me/cv': () => json(201, cv('new')) })
    render(asCandidate(<CvPage />))
    const user = userEvent.setup()
    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    expect(await screen.findByText(/no parece contener la información habitual/)).toBeInTheDocument()
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(0)
    await user.upload(screen.getByLabelText('Seleccionar archivo PDF'), pdf())
    await user.click(await screen.findByRole('button', { name: 'Conservar y subir' }))
    expect(await screen.findByText('1 de 5 documentos')).toBeInTheDocument()
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(1)
  })

  it('renombra sin perder el nombre original y conserva el nombre anterior si falla', async () => {
    let fail = true
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('a'), originalName: 'original.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'PATCH /api/v1/candidates/me/cv/a': () => fail ? problem(503, 'unavailable', 'x') : new Response(null, { status: 204 }) })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Renombrar/ }))
    const input = screen.getByRole('textbox', { name: 'Nombre descriptivo' })
    await userEvent.clear(input); await userEvent.type(input, 'Backend\u200b Java')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar nombre' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('servicio no está disponible')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Guardar nombre' }))
    expect(await screen.findByText('Archivo original: original.pdf')).toBeInTheDocument()
    expect(screen.getAllByText('Backend Java').length).toBeGreaterThan(0)
    expect(screen.getByRole('status')).toHaveTextContent('Nombre del CV actualizado.')
    await waitFor(() => expect(screen.getByRole('button', { name: /^Renombrar Backend Java/ })).toHaveFocus())
    expect(JSON.parse(calls('PATCH /api/v1/candidates/me/cv/a')[0]![1].body as string)).toEqual({ displayName: 'Backend Java' })
  })
  it('muestra progreso medible y espera la confirmación antes de añadir el archivo', async () => {
    let report!: NonNullable<Parameters<typeof cvApi.upload>[2]>
    let finish!: (value: Awaited<ReturnType<typeof cvApi.upload>>) => void
    vi.mocked(cvApi.upload).mockImplementation((_token, _file, onProgress) => {
      report = onProgress!
      return new Promise((resolve) => { finish = resolve })
    })
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []) })
    render(asCandidate(<CvPage />))
    await userEvent.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    act(() => report({ phase: 'sending', percent: 45 }))
    expect(screen.getByRole('progressbar', { name: 'Enviado: 45%' })).toHaveValue(45)
    act(() => report({ phase: 'processing' }))
    expect(screen.getByText('Archivo enviado. Esperando confirmación…')).toBeInTheDocument()
    expect(screen.queryByText('CV subido:')).not.toBeInTheDocument()
    await act(async () => finish({ ...cv('nuevo'), status: 'UPLOADED' }))
    expect(await screen.findByText('CV subido:')).toBeInTheDocument()
  })

  it('si la API rechaza el archivo después de enviarlo conserva la lista y muestra el error', async () => {
    let report!: NonNullable<Parameters<typeof cvApi.upload>[2]>
    let fail!: (reason: unknown) => void
    vi.mocked(cvApi.upload).mockImplementation((_token, _file, onProgress) => {
      report = onProgress!
      return new Promise((_resolve, reject) => { fail = reject })
    })
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('anterior')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []) })
    render(asCandidate(<CvPage />))
    await userEvent.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    act(() => report({ phase: 'sending', percent: 100 }))
    expect(screen.getByText('Archivo enviado. Esperando confirmación…')).toBeInTheDocument()
    await act(async () => fail(new Error('rechazo')))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo subir el CV')
    expect(screen.getByText('1 de 5 documentos')).toBeInTheDocument()
    expect(screen.queryByText('CV subido:')).not.toBeInTheDocument()
  })

  it('relaciona cada CV con sus postulaciones y enlaza al seguimiento correcto', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('a'), originalName: 'backend.pdf' }, { ...cv('b'), originalName: 'datos.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, [
        { id: 'post-1', cvId: 'a', vacancyTitle: 'Backend', companyName: 'Empresa sintética' },
        { id: 'post-2', cvId: 'a', vacancyTitle: 'Java', companyName: 'Otra empresa' },
        { id: 'post-3', cvId: 'b', vacancyTitle: 'Analista', companyName: 'Empresa sintética' },
      ]) })
    render(asCandidate(<CvPage />))
    const first = (await screen.findAllByText('backend.pdf')).find((el) => el.closest('li'))!.closest('li')!
    const second = screen.getByText('datos.pdf').closest('li')!
    expect(await within(first).findByText('Usado en 2 postulaciones')).toBeInTheDocument()
    expect(within(second).getByText('Usado en 1 postulación')).toBeInTheDocument()
    await userEvent.click(within(first).getByText('Usado en 2 postulaciones'))
    expect(within(first).getByRole('link', { name: 'Backend' })).toHaveAttribute('href', '/postulaciones?postulacion=post-1')
    expect(within(first).getByRole('link', { name: 'Java' })).toHaveAttribute('href', '/postulaciones?postulacion=post-2')
    expect(within(first).queryByText('Analista')).not.toBeInTheDocument()
  })

  it('permite reintentar la consulta de uso sin ocultar los documentos o inventar usos', async () => {
    let fail = true
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('a'), originalName: 'backend.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => fail ? problem(503, 'unavailable', 'x') : json(200, []) })
    render(asCandidate(<CvPage />))
    expect(await screen.findByText(/No pudimos consultar en qué postulaciones/)).toBeInTheDocument()
    expect(screen.getAllByText('backend.pdf').length).toBeGreaterThan(0)
    expect(screen.queryByText(/Usado en/)).not.toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar consulta' }))
    await waitFor(() => expect(screen.queryByText(/No pudimos consultar/)).not.toBeInTheDocument())
    expect(calls('GET /api/v1/candidates/me/cv')).toHaveLength(1)
    expect(calls('GET /api/v1/candidates/me/applications')).toHaveLength(2)
  })

  it('conserva los documentos si falla privacidad y permite reintentar solo esa consulta', async () => {
    let fail = true
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('cv-1'), originalName: 'backend.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => fail ? problem(503, 'unavailable', 'x') : json(200, noConsents) })
    render(asCandidate(<CvPage />))
    expect((await screen.findAllByText('backend.pdf')).length).toBeGreaterThan(0)
    expect(await screen.findByText('No se pudo cargar la privacidad')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('switch')).toHaveAttribute('aria-checked', 'false')
    expect(calls('GET /api/v1/candidates/me/cv')).toHaveLength(1)
    expect(calls('GET /api/v1/candidates/me/consents')).toHaveLength(2)
  })

  it('mantiene el permiso visible si fallan los documentos', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => problem(503, 'unavailable', 'x'),
      'GET /api/v1/candidates/me/consents': () => json(200, { ...noConsents, shareWithRecruiters: true }) })
    render(asCandidate(<CvPage />))
    expect(await screen.findByRole('switch')).toHaveAttribute('aria-checked', 'true')
    expect(await screen.findByText('No se pudo cargar tu CV')).toBeInTheDocument()
    expect(screen.queryByLabelText('Seleccionar archivo PDF')).not.toBeInTheDocument()
  })

  it('abre el archivo recién subido automáticamente sin repetir la acción de vista previa', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'POST /api/v1/candidates/me/cv': () => json(201, { ...cv('nuevo'), originalName: 'nuevo.pdf' }),
      'GET /api/v1/candidates/me/cv/nuevo/link': () => json(200, { url: 'https://almacenamiento.test/nuevo.pdf', expiresAt: '2099-11-18T20:00:00Z' }) })
    render(asCandidate(<CvPage />))
    await userEvent.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf('nuevo.pdf'))
    expect(await screen.findByText('CV subido:')).toBeInTheDocument()
    await screen.findByTitle('Vista previa de nuevo.pdf')
    expect(calls('GET /api/v1/candidates/me/cv/nuevo/link')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Ver archivo' })).not.toBeInTheDocument()
  })

  it('permite abrir el archivo recién subido si se está revisando otro CV', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('anterior'), originalName: 'anterior.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/applications': () => json(200, []),
      'POST /api/v1/candidates/me/cv': () => json(201, { ...cv('nuevo'), originalName: 'nuevo.pdf' }) })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))
    await user.click(await screen.findByRole('button', { name: /^Vista previa de anterior.pdf/ }))
    expect(await screen.findByTitle('Vista previa de anterior.pdf')).toBeInTheDocument()
    await user.upload(screen.getByLabelText('Seleccionar archivo PDF'), pdf('nuevo.pdf'))
    await user.click(await screen.findByRole('button', { name: 'Ver archivo' }))
    expect(await screen.findByTitle('Vista previa de nuevo.pdf')).toBeInTheDocument()
  })

  it('mantiene la carga en curso si se elimina otro archivo y bloquea envíos simultáneos', async () => {
    let finishUpload!: (response: Response) => void
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('old')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'DELETE /api/v1/candidates/me/cv/old': () => new Response(null, { status: 204 }) })
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Promise<Response>((resolve) => { finishUpload = resolve })
      if (init?.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }))
      return Promise.resolve(url.endsWith('/consents') ? json(200, noConsents) : json(200, [cv('old')]))
    })
    render(asCandidate(<CvPage />))
    await userEvent.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    expect(screen.getByText('Subiendo tu CV…')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar CV' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Tus archivos' })).not.toBeInTheDocument())
    expect(screen.getByText('Subiendo tu CV…')).toBeInTheDocument()
    expect(screen.getByLabelText('Seleccionar archivo PDF')).toBeDisabled()
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(1)
    await act(async () => finishUpload(json(201, cv('new'))))
    expect(await screen.findByText('1 de 5 documentos')).toBeInTheDocument()
  })

  it('al borrar el CV seleccionado cierra el visor y permite volver a seleccionarlo si reaparece', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('a')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/a/link': () => json(200, { url: 'https://almacenamiento.test/a.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
      'DELETE /api/v1/candidates/me/cv/a': () => new Response(null, { status: 204 }) })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Vista previa de/ }))
    await screen.findByTitle('Vista previa de CV en PDF')
    await userEvent.click(screen.getByRole('button', { name: /^Eliminar CV subido/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar CV' }))
    await waitFor(() => expect(screen.queryByTitle('Vista previa de CV en PDF')).not.toBeInTheDocument())
    expect(screen.getByText('Aún no tienes archivos para revisar')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Seleccionar archivo PDF').closest('div[tabindex="-1"]')).toHaveFocus())
  })

  it('selecciona el primer archivo y carga su vista previa automáticamente', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('cv-1'), originalName: 'mi-cv-backend.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/cv-1/link': () => json(200, { url: 'https://almacenamiento.test/privado.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
    })
    render(asCandidate(<CvPage />))
    expect((await screen.findAllByText('mi-cv-backend.pdf')).length).toBeGreaterThan(0)
    expect(await screen.findByTitle('Vista previa de mi-cv-backend.pdf')).toHaveAttribute('src', 'https://almacenamiento.test/privado.pdf#view=FitH&navpanes=0')
    expect(calls('GET /api/v1/candidates/me/cv/cv-1/link')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Abrir PDF' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: 'Abrir PDF' })).toHaveAttribute('referrerpolicy', 'no-referrer')
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar vista previa' }))
    expect(screen.queryByTitle('Vista previa de mi-cv-backend.pdf')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /^Vista previa de mi-cv-backend.pdf/ })).toHaveFocus())
  })

  it('permite recuperar un error del visor sin perder archivos ni permisos', async () => {
    let fail = true
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/cv-1/link': () => fail ? problem(503, 'storage.unavailable', 'x')
        : json(200, { url: 'https://almacenamiento.test/cv.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
    })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Vista previa de CV subido el/ }))
    expect(await screen.findByRole('button', { name: 'Reintentar vista previa' })).toBeInTheDocument()
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('heading', { name: 'Tus archivos' })).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar vista previa' }))
    expect(await screen.findByTitle('Vista previa de CV en PDF')).toBeInTheDocument()
  })

  it('al volver de una pestaña oculta retira el enlace vencido y permite renovarlo', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2099-11-18T19:59:00Z'))
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/cv-1/link': () => json(200, { url: 'https://almacenamiento.test/cv.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
    })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Vista previa de CV subido el/ }))
    await screen.findByTitle('Vista previa de CV en PDF')
    clock.mockReturnValue(Date.parse('2099-11-18T20:01:00Z'))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(screen.queryByTitle('Vista previa de CV en PDF')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Abrir PDF' })).not.toBeInTheDocument()
    expect(screen.getByText(/El enlace temporal venció/)).toBeInTheDocument()
    clock.mockReturnValue(Date.parse('2099-11-18T19:59:00Z'))
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar vista previa' }))
    expect(await screen.findByTitle('Vista previa de CV en PDF')).toBeInTheDocument()
    expect(calls('GET /api/v1/candidates/me/cv/cv-1/link')).toHaveLength(2)
  })

  it('al cambiar de archivo quita el PDF anterior y pide el enlace correspondiente', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [{ ...cv('a'), originalName: 'backend.pdf' }, { ...cv('b'), originalName: 'frontend.pdf' }]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/a/link': () => json(200, { url: 'https://almacenamiento.test/a.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
      'GET /api/v1/candidates/me/cv/b/link': () => json(200, { url: 'https://almacenamiento.test/b.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
    })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Vista previa de backend.pdf/ }))
    await screen.findByTitle('Vista previa de backend.pdf')
    await userEvent.click(screen.getByRole('button', { name: /^Vista previa de frontend.pdf/ }))
    expect(await screen.findByTitle('Vista previa de frontend.pdf')).toHaveAttribute('src', 'https://almacenamiento.test/b.pdf#view=FitH&navpanes=0')
    expect(screen.queryByTitle('Vista previa de backend.pdf')).not.toBeInTheDocument()
  })

  it('un CV en uso permanece en la lista y conserva su vista previa al rechazar el borrado', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'GET /api/v1/candidates/me/cv/cv-1/link': () => json(200, { url: 'https://almacenamiento.test/cv.pdf', expiresAt: '2099-11-18T20:00:00Z' }),
      'DELETE /api/v1/candidates/me/cv/cv-1': () => problem(409, 'cv.in-use', 'Este CV está en una postulación'),
    })
    render(asCandidate(<CvPage />))
    await userEvent.click(await screen.findByRole('button', { name: /^Vista previa de CV subido el/ }))
    await screen.findByTitle('Vista previa de CV en PDF')
    await userEvent.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar CV' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Este CV está en una postulación')
    expect(screen.getByTitle('Vista previa de CV en PDF')).toBeInTheDocument()
    expect(screen.getByText('1 de 5 documentos')).toBeInTheDocument()
  })

  it('sin CV invita a subirlo y la privacidad empieza desactivada', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []), 'GET /api/v1/candidates/me/consents': () => json(200, noConsents) })
    render(asCandidate(<CvPage />))

    expect(await screen.findByText('Añade tu primer CV')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tus archivos' })).not.toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: 'Compartirlo con las empresas a las que me postule' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(toggle).toHaveAccessibleDescription(/Las empresas no pueden solicitar nuevos accesos/)
  })

  it('sube el PDF como multipart y lo agrega a la lista', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'POST /api/v1/candidates/me/cv': () => json(201, cv('cv-1')),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())

    const list = await screen.findByRole('list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('1 de 5 documentos')).toBeInTheDocument()
    expect(screen.getByText('PDF, 240 KB')).toBeInTheDocument()
    const [, init] = calls('POST /api/v1/candidates/me/cv')[0]!
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('file')).toBeInstanceOf(File)
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    expect(screen.getByRole('status')).toHaveTextContent('CV subido.')
  })

  it('no envía un archivo que no es PDF y explica qué hacer', async () => {
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []), 'GET /api/v1/candidates/me/consents': () => json(200, noConsents) })
    const user = userEvent.setup({ applyAccept: false })
    render(asCandidate(<CvPage />))

    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), new File(['x'], 'cv.docx', { type: 'application/msword' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Exporta tu CV como PDF')
    expect(calls('POST /api/v1/candidates/me/cv')).toHaveLength(0)
  })

  it('muestra el mensaje de la API cuando rechaza el archivo', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'POST /api/v1/candidates/me/cv': () => problem(409, 'cv.duplicate', 'Ya subiste este mismo archivo'),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())

    expect(await screen.findByRole('alert')).toHaveTextContent('Ya subiste este mismo archivo.')
  })

  it('pide confirmación antes de eliminar y permite cancelar', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'DELETE /api/v1/candidates/me/cv/cv-1': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    await user.click(await screen.findByRole('button', { name: /^Eliminar CV subido el/ }))
    expect(screen.getByText('Se borrará de Worksy de forma definitiva.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eliminar CV' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(calls('DELETE /api/v1/candidates/me/cv/cv-1')).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await user.click(screen.getByRole('button', { name: 'Eliminar CV' }))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Tus archivos' })).not.toBeInTheDocument())
    expect(calls('DELETE /api/v1/candidates/me/cv/cv-1')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('CV eliminado.')
  })

  it('un aviso de subida desaparece cuando cambia la lista', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, [cv('cv-1')]),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
      'POST /api/v1/candidates/me/cv': () => problem(409, 'cv.duplicate', 'Ya subiste este mismo archivo'),
      'DELETE /api/v1/candidates/me/cv/cv-1': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    await user.upload(await screen.findByLabelText('Seleccionar archivo PDF'), pdf())
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya subiste este mismo archivo.')

    await user.click(screen.getByRole('button', { name: /^Eliminar CV subido el/ }))
    await user.click(screen.getByRole('button', { name: 'Eliminar CV' }))

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('con 5 CV ya no ofrece subir otro', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, ['a', 'b', 'c', 'd', 'e'].map((id) => cv(id))),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
    })
    render(asCandidate(<CvPage />))

    expect(await screen.findByRole('heading', { name: 'Tienes 5 CV, el máximo' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Seleccionar archivo PDF')).not.toBeInTheDocument()
  })

  it('guarda el consentimiento y conserva el de GitHub', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => json(200, []),
      'GET /api/v1/candidates/me/consents': () => json(200, { ...noConsents, githubLink: true }),
      'PUT /api/v1/candidates/me/consents': (init) =>
        json(200, { ...JSON.parse(init!.body as string), updatedAt: '2026-11-11T15:30:00Z' }),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    const toggle = await screen.findByRole('switch')
    await user.click(toggle)

    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    expect(JSON.parse(calls('PUT /api/v1/candidates/me/consents')[0]![1].body as string)).toEqual({
      shareWithRecruiters: true,
      githubLink: true,
    })
    expect(toggle).toHaveAccessibleDescription(/podrá ver tu CV/)
  })

  it('si falla la carga ofrece reintentar', async () => {
    routes({
      'GET /api/v1/candidates/me/cv': () => problem(503, 'storage.unavailable', 'x'),
      'GET /api/v1/candidates/me/consents': () => json(200, noConsents),
    })
    const user = userEvent.setup()
    render(asCandidate(<CvPage />))

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar tu CV')
    routes({ 'GET /api/v1/candidates/me/cv': () => json(200, []), 'GET /api/v1/candidates/me/consents': () => json(200, noConsents) })
    await user.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('Añade tu primer CV')).toBeInTheDocument()
  })
})

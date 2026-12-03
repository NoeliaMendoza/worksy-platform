import { afterEach, describe, expect, it, vi } from 'vitest'
import { publicVacancies } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('búsqueda pública de vacantes', () => {
  it('envía los filtros codificados y obtiene el total real de la cabecera', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json', 'X-Total-Count': '125' } }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await publicVacancies.search({ q: 'diseño & datos', modalidad: 'REMOTO', orden: 'RECIENTES', pagina: 3, tamano: 12 })
    expect(result).toEqual({ items: [], total: 125 })
    const url = new URL(fetchMock.mock.calls[0]![0], 'http://localhost')
    expect(url.pathname).toBe('/api/v1/vacancies')
    expect(url.searchParams.get('q')).toBe('diseño & datos')
    expect(url.searchParams.get('modalidad')).toBe('REMOTO')
    expect(url.searchParams.get('pagina')).toBe('3')
  })

  it('no inventa el total cuando el servidor no devuelve el contrato de búsqueda', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })))
    await expect(publicVacancies.search({ orden: 'RECIENTES', pagina: 1, tamano: 12 })).rejects.toThrow('no devolvió el total')
  })
})

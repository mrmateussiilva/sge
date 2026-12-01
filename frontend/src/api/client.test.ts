import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, getCsrfToken, getErrorMessage } from './client'

function resposta(body: unknown, init: { status?: number; json?: boolean } = {}) {
  const json = init.json ?? true
  return new Response(json ? JSON.stringify(body) : String(body), {
    status: init.status ?? 200,
    headers: { 'content-type': json ? 'application/json' : 'text/plain' },
  })
}

describe('api/client', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    document.cookie = 'csrftoken=tok%20en123'
  })
  afterEach(() => {
    fetchMock.mockReset()
    vi.unstubAllGlobals()
    document.cookie = 'csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
  })

  it('getCsrfToken lê e decodifica o cookie', () => {
    expect(getCsrfToken()).toBe('tok en123')
  })

  it('GET não envia CSRF e envia cookies de sessão', async () => {
    fetchMock.mockResolvedValue(resposta({ ok: true, itens: [] }))
    await api.get('/api/v1/produtos/')
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/produtos/')
    expect(opts.credentials).toBe('include')
    expect((opts.headers as Headers).has('X-CSRFToken')).toBe(false)
  })

  it('POST envia CSRF, JSON e corpo serializado', async () => {
    fetchMock.mockResolvedValue(resposta({ ok: true }))
    await api.post('/api/v1/x/', { a: 1 })
    const [, opts] = fetchMock.mock.calls[0]
    const headers = opts.headers as Headers
    expect(headers.get('X-CSRFToken')).toBe('tok en123')
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(opts.body).toBe('{"a":1}')
  })

  it('POST com FormData não força Content-Type', async () => {
    fetchMock.mockResolvedValue(resposta({ ok: true }))
    const form = new FormData()
    form.append('arquivo', 'x')
    await api.post('/api/v1/x/', form)
    const [, opts] = fetchMock.mock.calls[0]
    expect((opts.headers as Headers).has('Content-Type')).toBe(false)
    expect(opts.body).toBe(form)
  })

  it('lança ApiError com mensagem, status e código do servidor', async () => {
    fetchMock.mockResolvedValue(
      resposta({ ok: false, erro: 'Saldo insuficiente', codigo: 'SALDO_INSUFICIENTE' }, { status: 400 })
    )
    const erro = await api.post('/api/v1/x/', {}).catch((e) => e)
    expect(erro).toBeInstanceOf(ApiError)
    expect(erro.message).toBe('Saldo insuficiente')
    expect(erro.status).toBe(400)
    expect(erro.codigo).toBe('SALDO_INSUFICIENTE')
  })

  it('trata ok:false em resposta 200 como erro', async () => {
    fetchMock.mockResolvedValue(resposta({ ok: false, erro: 'Falhou', codigo: 'X' }))
    await expect(api.get('/api/v1/x/')).rejects.toMatchObject({ message: 'Falhou', codigo: 'X' })
  })

  it('erro não-JSON usa o texto da resposta', async () => {
    fetchMock.mockResolvedValue(resposta('Bad gateway', { status: 502, json: false }))
    await expect(api.get('/api/v1/x/')).rejects.toMatchObject({ message: 'Bad gateway', status: 502 })
  })

  it('devolve o JSON em caso de sucesso', async () => {
    fetchMock.mockResolvedValue(resposta({ ok: true, valor: 42 }))
    await expect(api.get<{ valor: number }>('/api/v1/x/')).resolves.toMatchObject({ valor: 42 })
  })
})

describe('getErrorMessage', () => {
  it('extrai a mensagem de Error/ApiError', () => {
    expect(getErrorMessage(new ApiError('Ops', 400))).toBe('Ops')
    expect(getErrorMessage(new Error('Falha'))).toBe('Falha')
  })
  it('aceita string', () => {
    expect(getErrorMessage('texto')).toBe('texto')
  })
  it('usa o fallback para valores desconhecidos ou mensagem vazia', () => {
    expect(getErrorMessage(null, 'padrão')).toBe('padrão')
    expect(getErrorMessage({}, 'padrão')).toBe('padrão')
    expect(getErrorMessage(new Error(''), 'padrão')).toBe('padrão')
    expect(getErrorMessage(undefined)).toBe('Ocorreu um erro inesperado.')
  })
})

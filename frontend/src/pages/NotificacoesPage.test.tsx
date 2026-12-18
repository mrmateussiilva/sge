import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificacoesPage } from './NotificacoesPage'

const get = vi.fn()
const post = vi.fn()

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { nome_completo: 'Admin', permissoes: { admin: true } } }),
}))

const CONFIG = {
  eventos: [
    { event: 'stock.low', description: 'Estoque baixo', enabled: true, audience: 'purchasing', audiences: ['purchasing', 'diretoria'] },
    { event: 'stock.zero', description: 'Estoque zerado', enabled: true, audience: 'admin', audiences: ['admin'] },
  ],
  destinatarios: [
    { id: 1, nome: 'Diretoria', telefone: '+5511999990000', audience_key: 'diretoria', ativo: true },
    { id: 2, nome: 'Almoxarifado', telefone: '+5511999990001', audience_key: 'almox', ativo: true },
  ],
}

function renderizar() {
  get.mockImplementation((url: string) =>
    Promise.resolve(url.includes('/logs/') ? { itens: [], paginacao: { pagina: 1, total_paginas: 1, total: 0, por_pagina: 20 } } : CONFIG),
  )
  post.mockResolvedValue({ ok: true })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NotificacoesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function abrirEventos() {
  const user = userEvent.setup()
  renderizar()
  await user.click(await screen.findByRole('button', { name: /Eventos do Sistema/ }))
  return user
}

describe('NotificacoesPage: destinatários por evento', () => {
  beforeEach(() => {
    get.mockReset()
    post.mockReset()
  })

  it('mostra marcados todos os destinatários do evento', async () => {
    await abrirEventos()
    expect(await screen.findByRole('checkbox', { name: 'Compras (purchasing) recebe stock.low' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Diretoria (diretoria) recebe stock.low' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Almoxarifado (almox) recebe stock.low' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Compras (purchasing) recebe stock.zero' })).not.toBeChecked()
  })

  it('marcar mais um destinatário envia a lista completa', async () => {
    const user = await abrirEventos()
    await user.click(await screen.findByRole('checkbox', { name: 'Almoxarifado (almox) recebe stock.low' }))
    expect(post).toHaveBeenCalledWith('/api/v1/notificacoes/eventos/stock.low/toggle/', {
      enabled: undefined,
      audiences: ['purchasing', 'diretoria', 'almox'],
    })
  })

  it('não deixa desmarcar o último destinatário do evento', async () => {
    const user = await abrirEventos()
    await user.click(await screen.findByRole('checkbox', { name: 'Administradores (admin) recebe stock.zero' }))
    expect(post).not.toHaveBeenCalled()
  })

  it('mostra a matriz com o que cada evento faz e o telefone de quem recebe', async () => {
    await abrirEventos()
    expect(await screen.findByText(/No momento em que uma movimentação leva o saldo/)).toBeInTheDocument()
    expect(screen.getByText('+5511999990000')).toBeInTheDocument()
  })

  it('avisa quando um evento ligado só tem destinatários inativos', async () => {
    const original = CONFIG.destinatarios[0].ativo
    CONFIG.destinatarios[0].ativo = false
    CONFIG.eventos.push({ event: 'nfe.received', description: 'NF-e', enabled: true, audience: 'diretoria', audiences: ['diretoria'] })
    try {
      await abrirEventos()
      expect(await screen.findByRole('alert')).toHaveTextContent('NF-e de fornecedor')
    } finally {
      CONFIG.destinatarios[0].ativo = original
      CONFIG.eventos.pop()
    }
  })
})

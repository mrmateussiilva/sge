import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReposicaoPage } from './ReposicaoPage'

const get = vi.fn()
const post = vi.fn()
let operacional = true

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}))
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { permissoes: { operacional } } }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const SUGESTOES = {
  ok: true,
  sugestoes: [
    {
      fornecedor_id: 7,
      fornecedor: 'Fornecedor Alfa',
      total: 1080,
      total_formatado: 'R$ 1.080,00',
      itens: [
        {
          produto_id: 1, descricao: 'Tinta Cyan', unidade: 'L', saldo: 8, minimo: 10,
          quantidade_sugerida: 12, embalagens: '12 vidro(s)', preco_unitario: 90, total: 1080,
        },
      ],
    },
    {
      fornecedor_id: null,
      fornecedor: 'Sem fornecedor',
      total: 0,
      total_formatado: 'R$ 0,00',
      itens: [
        {
          produto_id: 2, descricao: 'Agulha', unidade: 'UN', saldo: 3, minimo: 10,
          quantidade_sugerida: 17, embalagens: '', preco_unitario: 0, total: 0,
        },
      ],
    },
  ],
}
const CONSUMOS = {
  ok: true,
  consumos: [
    {
      id: 1, referencia: 'OP-123', criado_em: '2026-12-06T10:00:00Z', criado_em_formatado: '06/12/2026 10:00',
      itens: [{ produto_id: 1, produto: 'Tinta Cyan', quantidade: 2, quantidade_formatada: '2,00 L' }],
    },
  ],
}

function renderizar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReposicaoPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  operacional = true
  get.mockImplementation((url: string) =>
    Promise.resolve(url.includes('sugestoes') ? SUGESTOES : CONSUMOS)
  )
})

describe('ReposicaoPage', () => {
  it('lista sugestões por fornecedor e as baixas automáticas recebidas', async () => {
    renderizar()
    expect(await screen.findByText('Fornecedor Alfa')).toBeInTheDocument()
    expect(screen.getAllByText('Tinta Cyan').length).toBeGreaterThan(0)
    expect(await screen.findByText('OP-123')).toBeInTheDocument()
  })

  it('só oferece gerar ordem para grupos com fornecedor', async () => {
    renderizar()
    await screen.findByText('Fornecedor Alfa')
    expect(screen.getAllByRole('button', { name: /Gerar ordem de compra/ })).toHaveLength(1)
    expect(screen.getByText(/Cadastre um fornecedor/)).toBeInTheDocument()
  })

  it('gera a ordem enviando o fornecedor escolhido', async () => {
    post.mockResolvedValue({ ok: true, id: 42, itens: 1 })
    renderizar()
    await userEvent.click(await screen.findByRole('button', { name: /Gerar ordem de compra/ }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/v1/ordens/sugestoes/criar/', { fornecedor_id: 7 })
    )
  })

  it('esconde o botão para quem não tem perfil operacional', async () => {
    operacional = false
    renderizar()
    await screen.findByText('Fornecedor Alfa')
    expect(screen.queryByRole('button', { name: /Gerar ordem de compra/ })).not.toBeInTheDocument()
  })

  it('mostra estado vazio quando não há o que repor', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve(url.includes('sugestoes') ? { ok: true, sugestoes: [] } : { ok: true, consumos: [] })
    )
    renderizar()
    expect(await screen.findByText('Nada a repor agora')).toBeInTheDocument()
    expect(await screen.findByText('Nenhuma baixa automática recebida')).toBeInTheDocument()
  })
})

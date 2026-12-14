import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { InteligenciaComprasPage } from './InteligenciaComprasPage'

const post = vi.fn().mockResolvedValue({ ok: true })
let operacional = false
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { permissoes: { operacional } } }) }))
vi.mock('@/api/client', () => ({
  api: {
    get: async () => ({ itens: [base, { ...base, id: 2, descricao: 'Tinta', acao: 'Manter', comprar: 0 }] }),
    post: (...args: unknown[]) => post(...args),
  },
  getErrorMessage: () => '',
}))
const base = {
  id: 1,
  descricao: 'Papel',
  classe: 'AX',
  unidade: 'm',
  fornecedor: 'Alfa',
  acao: 'Urgente',
  comprar: 25,
  embalagens: '',
  fisico: 5,
  livre: 5,
  ponto: 10,
  prazo: 7,
  modelo: 'Exponencial',
  lote: 10,
  reservado: 0,
  historico: [7, 7, 7, 7],
  projecoes: { 7: 7, 30: 30 },
  erros: { Exponencial: 0 },
  resultados: [],
  ordens: [{ id: 7, status: 'APROVADA', quantidade: 1, entrega: null }],
  wape: 0,
  amostras: 2,
  cv: 0,
  media: 1,
  confianca: 'alta',
  frequencia: 90,
  dias: 90,
  confirmado: 0,
  em_prazo: 0,
  incerto: 1,
  pendente: 0,
  projetado: 5,
  alvo: 30,
  minimo: 1,
  seguranca: 3,
}
function abrir(edicao = false) {
  operacional = edicao
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <InteligenciaComprasPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}
describe('Inteligência de compras', () => {
  it('filtra ações e mostra a justificativa em leitura', async () => {
    const user = abrir()
    await screen.findByText('Tinta')
    await user.click(screen.getByRole('button', { name: /Urgente/ }))
    expect(screen.queryByText('Tinta')).not.toBeInTheDocument()
    await user.click(screen.getByText('Papel'))
    const modal = within(screen.getByRole('dialog'))
    expect(modal.getByText(/Erro de 0%/)).toBeInTheDocument()
    expect(modal.queryByText('Salvar planejamento')).not.toBeInTheDocument()
    expect(modal.getByLabelText(/Reserva \(m\)/)).toBeDisabled()
  })
  it('salva a reserva decimal e não altera datas não editadas', async () => {
    const user = abrir(true)
    await user.click(await screen.findByText('Papel'))
    const campo = screen.getByLabelText(/Reserva \(m\)/)
    await user.clear(campo)
    await user.type(campo, '2,5')
    await user.click(screen.getByText('Salvar planejamento'))
    expect(post).toHaveBeenCalledWith('/api/v1/inteligencia-compras/1/', {
      reservado: '2.5',
      lote_minimo: '10',
      entregas: {},
    })
  })
})

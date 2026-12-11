import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConsumoMaterialPage } from './ConsumoMaterialPage'

const get = vi.fn()
const post = vi.fn()

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}))

const item = (over: Record<string, unknown>) => ({
  produto_id: 1,
  descricao: 'Papel Sublimático',
  categoria: 'Papéis',
  unidade: 'm',
  saldo: 100,
  consumo: { '1': 90, '6': 300, '12': 500 },
  media_diaria: 3,
  cobertura_dias: 33.3,
  em_ordem: 0,
  comprar: 0,
  embalagens: '',
  status: 'ok',
  confianca: 'alta',
  divergencia: '',
  prazo_dias: 7,
  ruptura: null,
  minimo: 10,
  minimo_sugerido: 10,
  ...over,
})

const RESPOSTA = {
  ok: true,
  gerado_em: '2026-12-08T12:00:00Z',
  dados_desde: '2026-07-02',
  janela_dias: 90,
  historico_curto: false,
  dias_cobertura: 30,
  periodos: [
    { meses: 1, completo: true },
    { meses: 6, completo: false },
    { meses: 12, completo: false },
  ],
  totais: [
    { unidade: 'm', consumo: { '1': 90, '6': 300, '12': 500 } },
    { unidade: 'L', consumo: { '1': 0, '6': 12, '12': 12 } },
  ],
  resumo: { urgentes: 1, a_comprar: 2, pedido_atrasado: 1, consumo_anormal: 1 },
  produtos: [
    item({ produto_id: 2, descricao: 'Tinta Cyan', categoria: '', unidade: 'L', saldo: 2, status: 'urgente',
      confianca: 'baixa', divergencia: 'alta', minimo: 5, minimo_sugerido: 20,
      ruptura: { dias: 4, dias_cedo: 3, dias_tarde: 6, data: '2026-12-14', data_cedo: '2026-12-13', data_tarde: '2026-12-16',
        limite_pedido: '2026-12-07', atraso_dias: 3, tendencia_pct_semana: 12.5, semanas: [2, 3, 3, 4, 5, 6, 8, 10] },
      cobertura_dias: 4, comprar: 10, embalagens: '10 vidro(s)', consumo: { '1': 0, '6': 12, '12': 12 } }),
    item({ produto_id: 3, descricao: 'Tecido Oxford', status: 'comprar', cobertura_dias: 20, comprar: 50,
      embalagens: '1 rolo(s)' }),
    item({}),
  ],
}

function renderizar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConsumoMaterialPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  get.mockResolvedValue(RESPOSTA)
})

describe('ConsumoMaterialPage', () => {
  it('mostra o consumo total por unidade nos três períodos', async () => {
    renderizar()
    expect((await screen.findAllByText('90 m')).length).toBeGreaterThan(0)
    expect(screen.getByText('Último mês')).toBeInTheDocument()
    expect(screen.getByText('Últimos 6 meses')).toBeInTheDocument()
    expect(screen.getByText('Últimos 12 meses')).toBeInTheDocument()
    expect(screen.getAllByText('300 m').length).toBeGreaterThan(0)
    expect(screen.getAllByText('500 m').length).toBeGreaterThan(0)
    expect(screen.getAllByText('12 L').length).toBeGreaterThan(0)
  })

  it('avisa quando o histórico não cobre os 6 e 12 meses', async () => {
    renderizar()
    const aviso = await screen.findByRole('note')
    expect(aviso).toHaveTextContent('02/07/2026')
    expect(aviso).toHaveTextContent('6 meses e 12 meses')
  })

  it('lista os materiais com a quantidade a comprar e embalagens', async () => {
    renderizar()
    expect((await screen.findAllByText('Tinta Cyan')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('10 L').length).toBeGreaterThan(0)
    expect(screen.getAllByText('10 vidro(s)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('50 m').length).toBeGreaterThan(0)
  })

  const tabela = () => within(screen.getByRole('region', { name: 'Todos os materiais' }))

  it('destaca em cartões o que comprar agora, urgentes primeiro', async () => {
    renderizar()
    const lista = await screen.findByRole('list', { name: 'Materiais para comprar' })
    const cartoes = within(lista).getAllByRole('listitem')
    expect(cartoes).toHaveLength(2)
    expect(cartoes[0]).toHaveTextContent('Tinta Cyan')
    expect(cartoes[0]).toHaveTextContent('Urgente')
    expect(cartoes[0]).toHaveTextContent('10 vidro(s)')
    expect(within(lista).queryByText('Papel Sublimático')).not.toBeInTheDocument()
  })

  it('copia a lista de compras', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderizar()
    await userEvent.click(await screen.findByRole('button', { name: /copiar lista/i }))
    expect(writeText).toHaveBeenCalledTimes(1)
    const texto = writeText.mock.calls[0][0] as string
    expect(texto).toContain('- Tinta Cyan: 10 L (10 vidro(s))')
    expect(texto).toContain('- Tecido Oxford: 50 m (1 rolo(s))')
    expect(texto).not.toContain('Papel Sublimático')
  })

  it('filtra por situação', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    expect(tabela().getAllByText('Papel Sublimático').length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: /Comprar\s*1/ }))
    expect(tabela().queryByText('Papel Sublimático')).not.toBeInTheDocument()
    expect(tabela().queryByText('Tinta Cyan')).not.toBeInTheDocument()
    expect(tabela().getAllByText('Tecido Oxford').length).toBeGreaterThan(0)
  })

  it('busca por nome', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    await userEvent.type(screen.getByLabelText('Buscar material'), 'oxford')
    expect(tabela().queryByText('Tinta Cyan')).not.toBeInTheDocument()
    expect(tabela().getAllByText('Tecido Oxford').length).toBeGreaterThan(0)
  })

  it('pagina a tabela quando há muitos materiais', async () => {
    const muitos = Array.from({ length: 20 }, (_, n) =>
      item({ produto_id: 100 + n, descricao: `Material ${String(n).padStart(2, '0')}` }),
    )
    get.mockResolvedValue({ ...RESPOSTA, produtos: muitos, resumo: { urgentes: 0, a_comprar: 0 } })
    renderizar()
    await screen.findAllByText('Material 00')
    expect(tabela().queryByText('Material 19')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    expect(tabela().getAllByText('Material 19').length).toBeGreaterThan(0)
  })

  it('mostra estado vazio sem saídas', async () => {
    get.mockResolvedValue({ ...RESPOSTA, produtos: [], totais: [], resumo: { urgentes: 0, a_comprar: 0 } })
    renderizar()
    expect(await screen.findByText('Nenhuma saída registrada nos últimos 12 meses')).toBeInTheDocument()
  })

  it('mostra erro com opção de tentar de novo', async () => {
    get.mockRejectedValue(new Error('falhou'))
    renderizar()
    expect(await screen.findByRole('button', { name: /tentar/i })).toBeInTheDocument()
  })

  it('sinaliza pouco histórico e consumo em alta', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    expect(screen.getAllByText('Poucos dados').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Consumo em alta').length).toBeGreaterThan(0)
  })

  it('aplica o mínimo sugerido depois de confirmar', async () => {
    post.mockResolvedValue({ ok: true, minimo: 20 })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar mínimo sugerido de Tinta Cyan' }))
    expect(post).toHaveBeenCalledWith('/api/v1/produtos/2/aplicar-minimo-sugerido/')
  })

  it('não aplica o mínimo se o usuário cancelar', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar mínimo sugerido de Tinta Cyan' }))
    expect(post).not.toHaveBeenCalled()
  })

  it('mostra a data prevista de ruptura, o intervalo e o pedido atrasado', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    expect(screen.getAllByText(/Acaba 14\/12/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('entre 13/12 e 16/12').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Pedido atrasado há 3 dias/).length).toBeGreaterThan(0)
    expect(screen.getByText('1 com pedido atrasado')).toBeInTheDocument()
  })

  it('mostra a tendência de consumo', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    expect(screen.getAllByLabelText(/subindo 12,5% por semana/).length).toBeGreaterThan(0)
  })

  it('filtra por pedido atrasado', async () => {
    renderizar()
    await screen.findAllByText('Tinta Cyan')
    await userEvent.click(screen.getByRole('button', { name: /Pedido atrasado\s*1/ }))
    expect(tabela().queryByText('Tecido Oxford')).not.toBeInTheDocument()
    expect(tabela().getAllByText('Tinta Cyan').length).toBeGreaterThan(0)
  })
})

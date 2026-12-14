import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, it, expect, vi } from 'vitest'
import { NotasFiscaisPage } from './NotasFiscaisPage'
import * as notas from '@/components/omie/notas'

const get = vi.fn()
const post = vi.fn()
let operacional = true
vi.mock('@/api/client', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  getErrorMessage: () => '',
}))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { permissoes: { operacional } } }) }))
vi.mock('@/components/omie/OmieImportarModal', () => ({
  OmieImportarModal: ({ nota }: { nota: { numero_nfe: string } }) => <div>Conferir {nota.numero_nfe}</div>,
}))
const base = {
  id_receb: 1,
  numero_nfe: '100',
  serie: '1',
  fornecedor_nome: 'Papéis Alfa',
  data_emissao: '31/10/2026',
  valor_total: 160,
  parcelas: [{ sequencia: 1, vencimento: '23/12/2026', valor: 160 }],
  itens: [{ descricao: 'Papel azul', quantidade: 2, unidade: 'RL', preco_unitario: 80, valor_total: 160 }],
}
const dados = [
  base,
  {
    ...base,
    id_receb: 2,
    numero_nfe: '101',
    fornecedor_nome: 'Beta',
    valor_total: 75,
    data_emissao: '01/11/2026',
    ja_importada: true,
  },
  { ...base, id_receb: 3, numero_nfe: '102', fornecedor_nome: 'Gama', itens: [] },
]
function abrir(url = '/notas-fiscais', lista = dados) {
  get.mockImplementation(async (path: string) =>
    path.includes('configuracao')
      ? { configurado: true, ultimo_sync_em: '14/12/2026 10:35', is_admin: operacional }
      : { notas: lista },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <NotasFiscaisPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}
beforeEach(() => {
  vi.clearAllMocks()
  operacional = true
})
it('filtra a lista, os totais, o CSV e a análise', async () => {
  const csv = vi.spyOn(notas, 'exportarCSV').mockImplementation(() => {})
  const u = abrir()
  await u.click(await screen.findByRole('button', { name: 'Pendentes 1' }))
  expect(screen.queryByText('Beta')).not.toBeInTheDocument()
  expect(screen.getAllByText(/160,00/)).toHaveLength(3)
  await u.click(screen.getByRole('button', { name: 'Exportar CSV' }))
  expect(csv).toHaveBeenCalledWith([base])
  await u.click(screen.getByRole('button', { name: 'Análise' }))
  expect(screen.getByText('Papéis Alfa')).toBeInTheDocument()
  expect(screen.queryByText('Gama')).not.toBeInTheDocument()
})
it('abre os itens e parcelas e segue para a conciliação', async () => {
  const u = abrir()
  await u.click(await screen.findByText('Papéis Alfa'))
  const modal = within(screen.getByRole('dialog'))
  expect(modal.getByText('Papel azul')).toBeInTheDocument()
  expect(modal.getByText(/23\/12\/2026/)).toBeInTheDocument()
  await u.click(modal.getByText('Importar no estoque'))
  expect(screen.getByText('Conferir 100')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(post).not.toHaveBeenCalled()
})
it('respeita perfil de leitura e situação na URL', async () => {
  operacional = false
  abrir('/notas-fiscais?situacao=Pendentes')
  expect(await screen.findByText('Papéis Alfa')).toBeInTheDocument()
  expect(screen.queryByText('Beta')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Importar|Sincronizar|Configurar/ })).not.toBeInTheDocument()
})
it('bloqueia consulta e sincronização de datas invertidas', () => {
  abrir('/notas-fiscais?dias=0&data_inicio=2026-12-14&data_fim=2026-12-01')
  expect(screen.getByRole('alert')).toHaveTextContent('data final')
  expect(screen.getByText('Sincronizar')).toBeDisabled()
  expect(get).not.toHaveBeenCalledWith(expect.stringContaining('/omie/notas/'))
})
it('ordena pela data brasileira e impede reimportação', async () => {
  abrir()
  await screen.findByText('Beta')
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('Beta')
  expect(screen.getAllByRole('button', { name: /Importar NF-e/ })).toHaveLength(1)
  expect(screen.getByText(/14\/12\/2026 10:35/)).toBeInTheDocument()
})
it('volta à primeira página ao filtrar e consulta a busca', async () => {
  const u = abrir(
    '/notas-fiscais?page=2',
    Array.from({ length: 16 }, (_, i) => ({ ...base, id_receb: i + 1, numero_nfe: String(i + 200) })),
  )
  await screen.findByText('215')
  await u.click(screen.getByRole('button', { name: 'Pendentes 16' }))
  expect(screen.getByText('200')).toBeInTheDocument()
  await u.type(screen.getByRole('searchbox'), 'Papel')
  await waitFor(() => expect(get).toHaveBeenCalledWith('/api/v1/omie/notas/?dias=30&q=Papel'))
})

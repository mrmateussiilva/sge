import { screen, render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi, beforeEach } from 'vitest'
import { OmieImportarModal } from './OmieImportarModal'
import type { NotaOmie } from '@/types'

const post = vi.fn()
vi.mock('@/api/client', () => ({
  api: {
    post: (...args: unknown[]) => post(...args),
    get: async (path: string) =>
      path.includes('opcoes')
        ? {
            produtos: [
              {
                id: 8,
                descricao: 'Papel azul',
                unidade_medida: 'M',
                quantidade_formatada: '10 m',
                preco_custo: 1,
              },
            ],
            tipos_produto: [{ value: 'OUTRO', label: 'Outro' }],
            categorias: [],
            unidades_medida: [{ value: 'UN', label: 'Unidade' }],
          }
        : path.includes('depara')
          ? {
              mapa: {
                'cod:abc': { produto_id: 8, produto_descricao: 'Papel azul', fator_conversao: 10 },
              },
            }
          : { ordens: [{ id: 15, valor_total: 200, total_itens: 2 }] },
  },
}))
beforeEach(() => post.mockReset().mockResolvedValue({ ok: true }))
function abrir(...nomes: string[]) {
  const nota = {
    id_receb: 3,
    numero_nfe: '123',
    fornecedor_cnpj: '123',
    itens: nomes.map((descricao) => ({
      descricao,
      codigo_produto: descricao === 'Bobina' ? 'ABC' : '',
      quantidade: 2,
      unidade: 'UN',
      preco_unitario: 100,
    })),
  } as NotaOmie
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <OmieImportarModal nota={nota} isOpen onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}
const revisar = () => screen.findByRole('button', { name: 'Revisar entrada' })
const confirmar = () => screen.getByRole('button', { name: 'Confirmar entrada' })
it('exige aceitar sugestão e revisar antes de enviar', async () => {
  const user = abrir('Papel azul')
  expect(await revisar()).toBeDisabled()
  await user.click(screen.getByText('Aceitar sugestão'))
  await user.click(await revisar())
  expect(post).not.toHaveBeenCalled()
  await user.click(confirmar())
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/v1/omie/notas/3/importar/',
      expect.objectContaining({ itens: [expect.objectContaining({ produto_id: 8, acao: 'vincular' })] }),
    ),
  )
})
it('preserva o fator salvo e pede ciência dos itens excluídos', async () => {
  const user = abrir('Bobina', 'Fita')
  await user.click(await screen.findByLabelText('Incluir Fita'))
  await user.selectOptions(screen.getByLabelText(/Ordem de compra/), '15')
  await user.click(await revisar())
  expect(screen.getByText(/20 M/)).toBeInTheDocument()
  expect(screen.getByText(/recebida por completo/)).toBeInTheDocument()
  expect(confirmar()).toBeDisabled()
  await user.click(screen.getByLabelText(/Entendo/))
  await user.click(confirmar())
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        ordem_compra_id: 15,
        itens: [expect.objectContaining({ produto_id: 8, fator_conversao: 10 })],
      }),
    ),
  )
})
it('bloqueia fator zero e mantém edição ao voltar da revisão', async () => {
  const user = abrir('Fita')
  await user.click(await screen.findByText('Novo produto'))
  const fator = screen.getByLabelText('Fator de conversão')
  await user.clear(fator)
  await user.type(fator, '0')
  expect(await revisar()).toBeDisabled()
  await user.clear(fator)
  await user.type(fator, '2,5')
  await user.click(await revisar())
  await user.click(screen.getByText('Voltar'))
  expect(screen.getByLabelText('Fator de conversão')).toHaveValue('2,5')
})
it('a busca não remove itens da revisão e a criação em lote respeita a seleção', async () => {
  const user = abrir('Fita', 'Caneta', 'Lápis')
  await user.click(await screen.findByLabelText('Incluir Caneta'))
  await user.click(screen.getByText(/Criar como novos os 2/))
  await user.type(screen.getByLabelText('Buscar item da nota'), 'Fita')
  expect(screen.queryByText('Lápis')).toBeNull()
  await user.click(await revisar())
  expect(screen.getAllByText('Lápis').length).toBeGreaterThan(0)
  expect(screen.getByText('Caneta')).toBeInTheDocument()
})

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { toast } from 'sonner'
import {
  Search,
  Plus,
  Boxes,
  Eye,
  ArrowLeftRight,
  Edit,
  Trash2,
  Truck,
  FolderEdit,
  FolderMinus,
  X,
  Loader2,
} from 'lucide-react'
import { api, getErrorMessage } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import { ConfirmDeleteModal } from '@/components/ui/confirm-delete-modal'
import { DataTable, type Column } from '@/components/ui/data-table'
import { Pagination } from '@/components/ui/pagination'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, FetchingBar, TableSkeleton } from '@/components/common/QueryStates'
import { MovimentacaoModal } from '@/components/movimentacoes/MovimentacaoModal'
import { ProdutoFormModal } from '@/components/produtos/ProdutoFormModal'
import { CategoriaFormModal } from '@/components/categorias/CategoriaFormModal'
import type { Paginacao, ProdutosResponse, ProdutoItem } from '@/types'

const PAGINACAO_VAZIA: Paginacao = {
  pagina_atual: 1,
  total_paginas: 1,
  total_itens: 0,
  tem_proxima: false,
  tem_anterior: false,
  itens_por_pagina: 25,
}

function StatusBadge({ status }: { status: ProdutoItem['status_estoque'] }) {
  if (status === 'ZERADO') return <Badge variant="danger">Zerado</Badge>
  if (status === 'BAIXO') return <Badge variant="warning">Baixo</Badge>
  return <Badge variant="success">Normal</Badge>
}

const BORDA_STATUS: Record<string, string> = {
  ZERADO: 'border-l-4 border-l-rose-500',
  BAIXO: 'border-l-4 border-l-amber-500',
}

export function ProdutosPage() {
  const queryClient = useQueryClient()
  const { page, sort, direction, setPage, setSort, update, searchParams } = useTableState({
    defaultSort: 'descricao',
    defaultDirection: 'asc',
  })

  const aba = searchParams.get('aba') || 'TODOS'
  const filtroEstoque = searchParams.get('filtro') || ''
  const busca = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))

  // Estado para highlight de item recém alterado/movimentado
  const [recemAlteradoId, setRecemAlteradoId] = useState<number | null>(null)

  // Estados de Modais
  const [modalFormOpen, setModalFormOpen] = useState(false)
  const [modalCategoriaOpen, setModalCategoriaOpen] = useState(false)
  const [modalMassaCategoriaOpen, setModalMassaCategoriaOpen] = useState(false)
  const [categoriaMassaSelecionada, setCategoriaMassaSelecionada] = useState('')
  const [produtoEditando, setProdutoEditando] = useState<ProdutoItem | null>(null)

  // Seleção em massa de produtos (persiste entre páginas)
  const [selecionados, setSelecionados] = useState<Array<string | number>>([])

  const [modalMovOpen, setModalMovOpen] = useState(false)
  const [produtoMovimentando, setProdutoMovimentando] = useState<ProdutoItem | null>(null)

  const [produtoExcluindo, setProdutoExcluindo] = useState<ProdutoItem | null>(null)
  const [confirmacaoExcluirTexto, setConfirmacaoExcluirTexto] = useState('')
  const [confirmandoRemoverCategoria, setConfirmandoRemoverCategoria] = useState(false)

  // Query de produtos
  const { data, isLoading, isFetching, refetch, isError, error } = useQuery({
    queryKey: ['produtos', { aba, busca: busca.debounced, filtroEstoque, page, sort, direction }],
    queryFn: () => {
      const params = new URLSearchParams()
      if (aba) params.set('aba', aba)
      if (busca.debounced) params.set('busca', busca.debounced)
      if (filtroEstoque) params.set('filtro', filtroEstoque)
      params.set('page', String(page))
      params.set('page_size', '25')
      params.set('sort', sort)
      params.set('direction', direction)
      return api.get<ProdutosResponse>(`/api/v1/produtos/?${params.toString()}`)
    },
    placeholderData: keepPreviousData,
  })

  // Mutation de exclusão
  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.post(`/api/v1/produtos/${id}/excluir/`),
    onSuccess: () => {
      toast.success('Produto excluído com sucesso!')
      queryClient.invalidateQueries({ queryKey: ['produtos'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      setProdutoExcluindo(null)
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, 'Erro ao excluir produto.'))
    },
  })

  // Mutation de ação em massa (alterar ou remover categoria)
  const acaoEmMassaMutation = useMutation({
    mutationFn: (body: { ids: number[]; acao: string; categoria_id?: number | null }) =>
      api.post<{ ok: boolean; mensagem: string; atualizados: number }>(
        '/api/v1/produtos/acao-em-massa/',
        body
      ),
    onSuccess: (res) => {
      toast.success(res.mensagem || 'Ação em massa executada com sucesso!')
      queryClient.invalidateQueries({ queryKey: ['produtos'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      setSelecionados([])
      setModalMassaCategoriaOpen(false)
      setCategoriaMassaSelecionada('')
    },
    onError: (err: unknown) => {
      const msg = getErrorMessage(err, 'Erro ao executar ação em massa.')
      toast.error(msg)
    },
  })

  function handleOpenNovo() {
    setProdutoEditando(null)
    setModalFormOpen(true)
  }

  function handleOpenEditar(p: ProdutoItem) {
    setProdutoEditando(p)
    setModalFormOpen(true)
  }

  function handleOpenMovimentar(p: ProdutoItem) {
    setProdutoMovimentando(p)
    setModalMovOpen(true)
  }

  function triggerItemHighlight(id: number) {
    setRecemAlteradoId(id)
    setTimeout(() => setRecemAlteradoId(null), 3000)
  }

  const itens = data?.itens ?? []

  const colunas: Column<ProdutoItem>[] = [
    {
      key: 'descricao',
      header: 'Descrição',
      sortKey: 'descricao',
      mobile: 'primary',
      cell: (p) => (
        <>
          <Link
            to={`/produtos/${p.id}`}
            className="font-semibold text-foreground hover:text-primary transition-colors block"
          >
            {p.descricao}
          </Link>
          {p.embalagens_estimadas > 0 && (
            <span className="text-xs text-muted-foreground block mt-0.5 font-normal">
              ≈ {p.embalagens_estimadas} {p.tipo_produto === 'TINTA' ? 'garrafas' : 'rolos est.'}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'fornecedor',
      header: 'Fornecedor',
      sortKey: 'fornecedor',
      className: 'text-muted-foreground text-xs',
      cell: (p) => (
        <span className="inline-flex items-center gap-1.5">
          <Truck className="w-3 h-3 md:hidden" aria-hidden="true" />
          {p.fornecedor || '—'}
        </span>
      ),
    },
    {
      key: 'quantidade',
      header: 'Saldo Atual',
      sortKey: 'quantidade',
      numeric: true,
      mobileLabel: 'Saldo Físico',
      className: 'font-bold text-foreground',
      cell: (p) => p.quantidade_formatada,
    },
    {
      key: 'preco_custo',
      header: 'Preço Custo',
      sortKey: 'preco_custo',
      numeric: true,
      className: 'text-muted-foreground text-xs',
      cell: (p) => <span className="valor-sensivel">{p.preco_custo_formatado}</span>,
    },
    {
      key: 'preco_venda',
      header: 'Preço Venda',
      sortKey: 'preco_venda',
      numeric: true,
      className: 'text-muted-foreground text-xs',
      cell: (p) => <span className="valor-sensivel">{p.preco_venda_formatado}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (p) => <StatusBadge status={p.status_estoque} />,
    },
    {
      key: 'acoes',
      header: 'Ações',
      align: 'right',
      mobile: 'actions',
      cell: (p) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs text-primary border-primary/20 hover:bg-primary/10"
            onClick={() => handleOpenMovimentar(p)}
            title="Movimentar estoque deste produto"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Movimentar</span>
          </Button>

          <Button
            asChild
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            title="Ver detalhes"
          >
            <Link to={`/produtos/${p.id}`} aria-label={`Ver detalhes de ${p.descricao}`}>
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={() => handleOpenEditar(p)}
            title="Editar informações"
            aria-label={`Editar ${p.descricao}`}
          >
            <Edit className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
            onClick={() => setProdutoExcluindo(p)}
            title="Excluir produto"
            aria-label={`Excluir ${p.descricao}`}
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Catálogo de Produtos</h1>
          <p className="text-sm text-muted-foreground">
            Gerencie saldos em unidade base, preços e reposição de estoque.
          </p>
        </div>
        <Button onClick={handleOpenNovo} className="gap-1.5 self-start sm:self-auto shadow-sm">
          <Plus className="w-4 h-4" />
          <span>Novo Insumo</span>
        </Button>
      </div>

      {/* Tabs por Categoria */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-border scrollbar-thin">
        {data?.abas?.map((tab) => (
          <button
            key={tab.key}
            onClick={() => update({ aba: tab.key })}
            aria-pressed={aba === tab.key}
            className={`flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${
              aba === tab.key
                ? 'border-primary text-primary font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.cor && (
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: tab.cor }}
                aria-hidden="true"
              />
            )}
            <span>{tab.label}</span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full ${
                aba === tab.key
                  ? 'bg-primary/10 text-primary font-bold'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              {tab.count}
            </span>
            {tab.critical && (
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" title="Itens com estoque crítico" />
            )}
          </button>
        ))}

        <button
          type="button"
          onClick={() => setModalCategoriaOpen(true)}
          className="flex items-center gap-1 px-3 py-1.5 ml-2 text-xs font-medium text-muted-foreground hover:text-primary hover:bg-muted/60 rounded-md transition-colors whitespace-nowrap"
          title="Cadastrar nova categoria de insumo"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nova Categoria</span>
        </button>
      </div>

      {/* Search and Filters Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por descrição ou fornecedor..."
            value={busca.value}
            aria-label="Buscar produtos"
            onChange={(e) => busca.onChange(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>

        {/* Chips de Status */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { key: '', label: 'Todos' },
            { key: 'OK', label: 'Normal' },
            { key: 'BAIXO', label: 'Estoque Baixo' },
            { key: 'ZERADO', label: 'Zerados' },
          ].map((status) => (
            <button
              key={status.key}
              onClick={() => update({ filtro: status.key })}
              aria-pressed={filtroEstoque === status.key}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                filtroEstoque === status.key
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'bg-card border border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              {status.label}
            </button>
          ))}
        </div>
      </div>

      {/* Resumo da Listagem */}
      {data?.resumo && (
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 bg-muted/30 rounded-lg border border-border text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <span>
              Total nesta aba: <strong>{data.resumo.total_itens}</strong> item(ns)
            </span>
            <span className="hidden sm:inline">•</span>
            <span className="hidden sm:inline">
              Valor imobilizado: <strong className="valor-sensivel text-foreground">{data.resumo.valor_custo_formatado}</strong>
            </span>
          </div>

          <div className="flex items-center gap-3">
            {data.resumo.baixos > 0 && (
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {data.resumo.baixos} baixo(s)
              </span>
            )}
            {data.resumo.zerados > 0 && (
              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                {data.resumo.zerados} zerado(s)
              </span>
            )}
          </div>
        </div>
      )}

      {/* Barra Flutuante de Ações em Massa */}
      {selecionados.length > 0 && (
        <div className="sticky top-4 z-20 flex flex-wrap items-center justify-between gap-3 p-3 bg-card border-2 border-primary/40 rounded-xl shadow-lg animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <Badge variant="default" className="bg-primary text-primary-foreground font-bold text-xs px-2.5 py-1">
              {selecionados.length} selecionado(s)
            </Badge>
            <span className="text-xs text-muted-foreground hidden sm:inline">
              de {data?.resumo?.total_itens || 0} produtos no catálogo
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              variant="default"
              onClick={() => setModalMassaCategoriaOpen(true)}
              disabled={acaoEmMassaMutation.isPending}
              className="gap-1.5 text-xs shadow-xs"
            >
              <FolderEdit className="w-3.5 h-3.5" />
              <span>Alterar Categoria</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmandoRemoverCategoria(true)}
              disabled={acaoEmMassaMutation.isPending}
              className="gap-1.5 text-xs text-muted-foreground hover:text-destructive hover:border-destructive/30"
            >
              <FolderMinus className="w-3.5 h-3.5" />
              <span>Remover Categoria</span>
            </Button>

            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelecionados([])}
              disabled={acaoEmMassaMutation.isPending}
              className="gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
              <span>Desmarcar</span>
            </Button>
          </div>
        </div>
      )}

      {/* Lista / Tabela */}
      <Card>
        <FetchingBar active={isFetching && !isLoading} />
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={8} columns={6} />
          ) : itens.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title="Nenhum produto encontrado"
              description="Não encontramos produtos correspondentes aos filtros aplicados nesta aba."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    busca.set('')
                    update({ busca: '', filtro: '' })
                  }}
                >
                  Limpar filtros
                </Button>
              }
            />
          ) : (
            <DataTable
              ariaLabel="Catálogo de produtos"
              columns={colunas}
              rows={itens}
              rowKey={(p) => p.id}
              sort={sort}
              direction={direction}
              onSort={setSort}
              selection={{
                selectedKeys: selecionados,
                onChange: setSelecionados,
                getLabel: (p) => p.descricao,
              }}
              rowClassName={(p) =>
                recemAlteradoId === p.id ? 'bg-emerald-500/10 ring-1 ring-emerald-500/40' : undefined
              }
              mobileRowClassName={(p) => BORDA_STATUS[p.status_estoque] ?? 'border-l-4 border-l-emerald-500'}
            />
          )}
        </CardContent>
      </Card>

      <Pagination
        paginacao={data?.paginacao ?? PAGINACAO_VAZIA}
        onPage={setPage}
        rotulo="itens"
        isLoading={isLoading}
      />

      {/* Modal de Movimentação Rápida */}
      <MovimentacaoModal
        isOpen={modalMovOpen}
        onClose={() => {
          setModalMovOpen(false)
          setProdutoMovimentando(null)
        }}
        produtoPadrao={produtoMovimentando}
        onSuccess={() => {
          if (produtoMovimentando) triggerItemHighlight(produtoMovimentando.id)
          refetch()
        }}
      />

      {/* Modal de Cadastro / Edição */}
      <ProdutoFormModal
        isOpen={modalFormOpen}
        onClose={() => {
          setModalFormOpen(false)
          setProdutoEditando(null)
        }}
        produtoParaEditar={produtoEditando}
        onSuccess={() => {
          if (produtoEditando?.id) triggerItemHighlight(produtoEditando.id)
          refetch()
        }}
      />

      {/* Confirmação da desvinculação de categoria em massa */}
      <ConfirmDeleteModal
        isOpen={confirmandoRemoverCategoria}
        onClose={() => setConfirmandoRemoverCategoria(false)}
        onConfirm={() =>
          acaoEmMassaMutation.mutate(
            { ids: selecionados as number[], acao: 'remover_categoria' },
            { onSettled: () => setConfirmandoRemoverCategoria(false) }
          )
        }
        isPending={acaoEmMassaMutation.isPending}
        title="Remover categoria"
        description="A categoria será desvinculada dos produtos selecionados. Os produtos não serão excluídos."
        confirmLabel="Remover categoria"
      >
        Deseja desvincular a categoria de <strong>{selecionados.length}</strong> produto(s) selecionado(s)?
      </ConfirmDeleteModal>

      {/* Modal de Confirmação de Exclusão Segura */}
      <Modal
        isOpen={Boolean(produtoExcluindo)}
        onClose={() => {
          setProdutoExcluindo(null)
          setConfirmacaoExcluirTexto('')
        }}
        title="Confirmar Exclusão de Produto"
        description="Esta ação removerá o cadastro do produto do sistema."
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            Tem certeza de que deseja excluir o produto{' '}
            <strong className="text-destructive">{produtoExcluindo?.descricao}</strong>?
          </p>
          <p className="text-xs text-muted-foreground">
            Produtos que possuem movimentações ou ordens vinculadas não podem ser excluídos pelo sistema para preservar a integridade contábil.
          </p>

          <div className="space-y-1.5 pt-1">
            <label className="text-xs font-semibold text-foreground">
              Para confirmar, digite <span className="font-mono text-destructive font-bold">EXCLUIR</span> abaixo:
            </label>
            <input
              type="text"
              placeholder="Digite EXCLUIR"
              value={confirmacaoExcluirTexto}
              onChange={(e) => setConfirmacaoExcluirTexto(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-destructive/30"
              autoFocus
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setProdutoExcluindo(null)
                setConfirmacaoExcluirTexto('')
              }}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleteMutation.isPending || confirmacaoExcluirTexto.trim().toUpperCase() !== 'EXCLUIR'}
              onClick={() => {
                if (produtoExcluindo) {
                  deleteMutation.mutate(produtoExcluindo.id)
                }
              }}
              className="gap-1.5"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Excluindo...</span>
                </>
              ) : (
                <span>Confirmar Exclusão</span>
              )}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal de Criação Rápida de Categoria */}
      <CategoriaFormModal
        isOpen={modalCategoriaOpen}
        onClose={() => setModalCategoriaOpen(false)}
      />

      {/* Modal de Alteração de Categoria em Massa */}
      <Modal
        isOpen={modalMassaCategoriaOpen}
        onClose={() => setModalMassaCategoriaOpen(false)}
        title="Alterar Categoria em Massa"
        description={`Selecione a categoria que será aplicada a ${selecionados.length} produto(s) selecionado(s).`}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-muted-foreground block mb-1">
              Nova Categoria *
            </label>
            <select
              value={categoriaMassaSelecionada}
              onChange={(e) => setCategoriaMassaSelecionada(e.target.value)}
              className="w-full h-9 px-3 rounded-md border border-input bg-card text-foreground text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Selecione uma categoria...</option>
              {data?.abas
                ?.filter((tab) => tab.key !== 'TODOS' && tab.key !== 'SEM_CATEGORIA')
                .map((tab) => (
                  <option key={tab.key} value={tab.key}>
                    {tab.label}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setModalMassaCategoriaOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={!categoriaMassaSelecionada || acaoEmMassaMutation.isPending}
              onClick={() => {
                if (!categoriaMassaSelecionada) return
                acaoEmMassaMutation.mutate({
                  ids: selecionados as number[],
                  acao: 'alterar_categoria',
                  categoria_id: Number(categoriaMassaSelecionada),
                })
              }}
              className="gap-1.5"
            >
              {acaoEmMassaMutation.isPending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Aplicando...</span>
                </>
              ) : (
                <span>Aplicar Categoria ({selecionados.length})</span>
              )}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

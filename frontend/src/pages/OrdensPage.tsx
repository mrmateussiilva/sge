import { useState } from 'react'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, FetchingBar, TableSkeleton } from '@/components/common/QueryStates'
import { Link } from 'react-router-dom'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { FileSpreadsheet, Plus, Search, Eye } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/data-table'
import { Pagination } from '@/components/ui/pagination'
import { OrdemFormModal } from '@/components/ordens/OrdemFormModal'
import type { OrdemCompraItem, Paginacao } from '@/types'

const PAGINACAO_VAZIA: Paginacao = {
  pagina_atual: 1,
  total_paginas: 1,
  total_itens: 0,
  tem_proxima: false,
  tem_anterior: false,
  itens_por_pagina: 25,
}

const VARIANTE_STATUS = {
  RECEBIDA: 'success',
  APROVADA: 'default',
  PENDENTE: 'warning',
  CANCELADA: 'destructive',
} as const

const COLUNAS: Column<OrdemCompraItem>[] = [
  {
    key: 'id',
    header: 'Nº Ordem',
    sortKey: 'id',
    mobile: 'primary',
    className: 'font-bold text-foreground',
    cell: (ordem) => (
      <Link to={`/ordens/${ordem.id}`} className="hover:text-primary transition-colors">
        #{ordem.id}
      </Link>
    ),
    mobileCell: (ordem) => (
      <Link to={`/ordens/${ordem.id}`} className="font-bold text-base hover:text-primary transition-colors">
        Ordem #{ordem.id}
      </Link>
    ),
  },
  {
    key: 'fornecedor',
    header: 'Fornecedor',
    sortKey: 'fornecedor',
    className: 'font-medium text-foreground',
    cell: (ordem) => ordem.fornecedor?.nome || 'Sem fornecedor',
  },
  {
    key: 'itens',
    header: 'Itens',
    sortKey: 'itens',
    numeric: true,
    className: 'text-muted-foreground text-xs',
    cell: (ordem) => `${ordem.total_itens} item(ns)`,
  },
  {
    key: 'valor',
    header: 'Valor Total',
    sortKey: 'valor',
    numeric: true,
    className: 'font-bold text-foreground font-mono',
    cell: (ordem) => <span className="valor-sensivel">{ordem.valor_total_formatado}</span>,
  },
  {
    key: 'data',
    header: 'Data Criação',
    sortKey: 'data',
    nowrap: true,
    className: 'text-muted-foreground text-xs',
    cell: (ordem) => ordem.data_criacao_formatada,
  },
  {
    key: 'status',
    header: 'Status',
    sortKey: 'status',
    cell: (ordem) => (
      <Badge variant={VARIANTE_STATUS[ordem.status] ?? 'destructive'}>{ordem.status_display}</Badge>
    ),
  },
  {
    key: 'acoes',
    header: 'Ações',
    align: 'right',
    mobile: 'actions',
    cell: (ordem) => (
      <Button asChild variant="ghost" size="sm" className="h-8 gap-1 text-xs">
        <Link to={`/ordens/${ordem.id}`}>
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Detalhes</span>
        </Link>
      </Button>
    ),
  },
]

export function OrdensPage() {
  const [modalOpen, setModalOpen] = useState(false)
  const { page, sort, direction, setPage, setSort, update, searchParams } = useTableState({
    defaultSort: 'data',
    defaultDirection: 'desc',
  })

  const status = searchParams.get('status') || ''
  const busca = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))

  const { data, isLoading, isFetching, refetch, isError, error } = useQuery({
    queryKey: ['ordens', { busca: busca.debounced, status, page, sort, direction }],
    queryFn: () => {
      const params = new URLSearchParams()
      if (busca.debounced) params.set('busca', busca.debounced)
      if (status) params.set('status', status)
      params.set('page', String(page))
      params.set('page_size', '25')
      params.set('sort', sort)
      params.set('direction', direction)
      return api.get<{ ok: boolean; itens: OrdemCompraItem[]; paginacao: Paginacao }>(
        `/api/v1/ordens/?${params.toString()}`
      )
    },
    placeholderData: keepPreviousData,
  })

  const itens = data?.itens ?? []

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Ordens de Compra</h1>
          <p className="text-sm text-muted-foreground">
            Acompanhe pedidos a fornecedores, aprovações e recebimentos com entrada em estoque.
          </p>
        </div>
        <Button
          onClick={() => setModalOpen(true)}
          className="gap-1.5 self-start sm:self-auto shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>Nova Ordem</span>
        </Button>
      </div>

      {/* Barra de Filtros e Busca */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por fornecedor ou observação..."
            value={busca.value}
            aria-label="Buscar ordens de compra"
            onChange={(e) => busca.onChange(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>

        {/* Chips de Status */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { key: '', label: 'Todas' },
            { key: 'PENDENTE', label: 'Pendentes' },
            { key: 'APROVADA', label: 'Aprovadas' },
            { key: 'RECEBIDA', label: 'Recebidas' },
            { key: 'CANCELADA', label: 'Canceladas' },
          ].map((st) => (
            <button
              key={st.key}
              onClick={() => update({ status: st.key })}
              aria-pressed={status === st.key}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                status === st.key
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'bg-card border border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tabela de Ordens */}
      <Card>
        <FetchingBar active={isFetching && !isLoading} />
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={8} columns={6} />
          ) : itens.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="Nenhuma ordem de compra encontrada"
              description="Não há pedidos registrados com os filtros atuais."
            />
          ) : (
            <DataTable
              ariaLabel="Ordens de compra"
              columns={COLUNAS}
              rows={itens}
              rowKey={(ordem) => ordem.id}
              sort={sort}
              direction={direction}
              onSort={setSort}
            />
          )}
        </CardContent>
      </Card>

      <Pagination
        paginacao={data?.paginacao ?? PAGINACAO_VAZIA}
        onPage={setPage}
        rotulo="ordens"
        isLoading={isLoading}
      />

      {/* Modal de Criação de Ordem */}
      <OrdemFormModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={refetch}
      />
    </div>
  )
}

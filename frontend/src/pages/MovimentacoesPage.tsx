import { useState } from 'react'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, FetchingBar, TableSkeleton } from '@/components/common/QueryStates'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { ArrowLeftRight, Plus, Search, ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/data-table'
import { Pagination } from '@/components/ui/pagination'
import { MovimentacaoModal } from '@/components/movimentacoes/MovimentacaoModal'
import type { MovimentacaoItem, Paginacao } from '@/types'

const PAGINACAO_VAZIA: Paginacao = {
  pagina_atual: 1,
  total_paginas: 1,
  total_itens: 0,
  tem_proxima: false,
  tem_anterior: false,
  itens_por_pagina: 25,
}

const COLUNAS: Column<MovimentacaoItem>[] = [
  {
    key: 'tipo',
    header: 'Tipo',
    sortKey: 'tipo',
    mobile: 'secondary',
    cell: (mov) => {
      const isEntrada = mov.tipo === 'ENTRADA'
      return (
        <Badge variant={isEntrada ? 'success' : 'danger'} className="gap-1">
          {isEntrada ? (
            <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
          ) : (
            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{mov.tipo_display}</span>
        </Badge>
      )
    },
  },
  {
    key: 'produto',
    header: 'Produto',
    sortKey: 'produto',
    mobile: 'primary',
    className: 'font-medium text-foreground',
    cell: (mov) => mov.produto_descricao,
  },
  {
    key: 'quantidade',
    header: 'Quantidade',
    sortKey: 'quantidade',
    numeric: true,
    className: 'font-bold font-mono',
    cell: (mov) => {
      const isEntrada = mov.tipo === 'ENTRADA'
      return (
        <span className={isEntrada ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
          {isEntrada ? '+' : '-'}
          {mov.quantidade_formatada}
        </span>
      )
    },
  },
  {
    key: 'motivo',
    header: 'Motivo',
    sortKey: 'motivo',
    className: 'text-muted-foreground',
    cell: (mov) => mov.motivo_display || '—',
  },
  {
    key: 'usuario',
    header: 'Usuário',
    sortKey: 'usuario',
    className: 'text-muted-foreground',
    cell: (mov) => mov.usuario,
  },
  {
    key: 'data',
    header: 'Data / Hora',
    sortKey: 'data',
    nowrap: true,
    className: 'text-muted-foreground text-xs',
    cell: (mov) => mov.data_formatada,
  },
  {
    key: 'observacao',
    header: 'Observação',
    mobile: 'hidden',
    className: 'text-muted-foreground text-xs truncate max-w-xs',
    cell: (mov) => mov.observacao || '—',
  },
]

export function MovimentacoesPage() {
  const [modalOpen, setModalOpen] = useState(false)
  const { page, sort, direction, setPage, setSort, update, searchParams } = useTableState({
    defaultSort: 'data',
    defaultDirection: 'desc',
  })

  const tipo = searchParams.get('tipo') || ''
  const busca = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))

  const { data, isLoading, isFetching, refetch, isError, error } = useQuery({
    queryKey: ['movimentacoes', { busca: busca.debounced, tipo, page, sort, direction }],
    queryFn: () => {
      const params = new URLSearchParams()
      if (busca.debounced) params.set('busca', busca.debounced)
      if (tipo) params.set('tipo', tipo)
      params.set('page', String(page))
      params.set('page_size', '25')
      params.set('sort', sort)
      params.set('direction', direction)
      return api.get<{ ok: boolean; itens: MovimentacaoItem[]; paginacao: Paginacao }>(
        `/api/v1/movimentacoes/?${params.toString()}`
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
          <h1 className="text-2xl font-bold tracking-tight">Registro de Movimentações</h1>
          <p className="text-sm text-muted-foreground">
            Histórico e auditoria de todas as entradas e saídas físicas do estoque.
          </p>
        </div>
        <Button
          onClick={() => setModalOpen(true)}
          className="gap-1.5 self-start sm:self-auto shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>Registrar Movimentação</span>
        </Button>
      </div>

      {/* Barra de Filtros e Busca */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por produto, observação ou usuário..."
            value={busca.value}
            aria-label="Buscar movimentações"
            onChange={(e) => busca.onChange(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>

        {/* Chips de Tipo */}
        <div className="flex items-center gap-1.5">
          {[
            { key: '', label: 'Todas' },
            { key: 'ENTRADA', label: 'Entradas' },
            { key: 'SAIDA', label: 'Saídas' },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => update({ tipo: t.key })}
              aria-pressed={tipo === t.key}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tipo === t.key
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'bg-card border border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tabela de Movimentações */}
      <Card>
        <FetchingBar active={isFetching && !isLoading} />
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={8} columns={6} />
          ) : itens.length === 0 ? (
            <EmptyState
              icon={ArrowLeftRight}
              title="Nenhuma movimentação encontrada"
              description="Não há registros com os filtros atuais."
            />
          ) : (
            <DataTable
              ariaLabel="Movimentações de estoque"
              columns={COLUNAS}
              rows={itens}
              rowKey={(mov) => mov.id}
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
        rotulo="movimentações"
        isLoading={isLoading}
      />

      {/* Modal de Movimentação */}
      <MovimentacaoModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={refetch}
      />
    </div>
  )
}

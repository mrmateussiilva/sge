import type { LogItem, LogsResponse, Paginacao } from '@/types'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, FetchingBar, TableSkeleton } from '@/components/common/QueryStates'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { History, Search, User, Clock, Layers } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/data-table'
import { Pagination } from '@/components/ui/pagination'

const PAGINACAO_VAZIA: Paginacao = {
  pagina_atual: 1,
  total_paginas: 1,
  total_itens: 0,
  tem_proxima: false,
  tem_anterior: false,
  itens_por_pagina: 20,
}

export function LogsPage() {
  const { page, sort, direction, setPage, setSort, update, searchParams } = useTableState({
    defaultSort: 'data',
    defaultDirection: 'desc',
  })
  const acaoFiltro = searchParams.get('acao') ?? ''
  const busca = useSearchInput(searchParams.get('busca') ?? '', (valor) => update({ busca: valor }))
  const debouncedBusca = busca.debounced

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['logs', page, debouncedBusca, acaoFiltro, sort, direction],
    queryFn: () => {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('page_size', '20')
      params.set('sort', sort)
      params.set('direction', direction)
      if (debouncedBusca.trim()) params.set('busca', debouncedBusca.trim())
      if (acaoFiltro) params.set('acao', acaoFiltro)
      return api.get<LogsResponse>(`/api/v1/logs/?${params.toString()}`)
    },
    placeholderData: keepPreviousData,
  })

  const itens = data?.itens ?? []
  const paginacao = data?.paginacao ?? PAGINACAO_VAZIA
  const acoesDisponiveis = data?.acoes_disponiveis ?? []

  // Filtros e página mudam juntos numa única atualização da URL (volta para a página 1)
  const handleAcaoChange = (acao: string) => update({ acao })

  function renderAcaoBadge(acao: string) {
    switch (acao) {
      case 'ENTRADA':
      case 'RECEBER':
        return (
          <Badge className="bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            {acao}
          </Badge>
        )
      case 'SAIDA':
        return (
          <Badge className="bg-blue-600/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            {acao}
          </Badge>
        )
      case 'EXCLUIR':
      case 'CANCELAR':
        return (
          <Badge className="bg-destructive/10 text-destructive border border-destructive/20">
            {acao}
          </Badge>
        )
      case 'CRIAR':
        return (
          <Badge className="bg-purple-600/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
            {acao}
          </Badge>
        )
      case 'APROVAR':
        return (
          <Badge className="bg-teal-600/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
            {acao}
          </Badge>
        )
      default:
        return <Badge variant="outline">{acao}</Badge>
    }
  }

  const colunas: Column<LogItem>[] = [
    {
      key: 'data',
      header: 'Data / Hora',
      sortKey: 'data',
      nowrap: true,
      className: 'text-xs text-muted-foreground font-mono',
      cell: (log) => (
        <div className="flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
          <span>{log.data_formatada}</span>
        </div>
      ),
    },
    {
      key: 'acao',
      header: 'Ação',
      sortKey: 'acao',
      nowrap: true,
      cell: (log) => renderAcaoBadge(log.acao),
    },
    {
      key: 'usuario',
      header: 'Usuário',
      sortKey: 'usuario',
      nowrap: true,
      className: 'font-medium text-foreground',
      cell: (log) => (
        <div className="flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
          <span>{log.usuario}</span>
        </div>
      ),
    },
    {
      key: 'modelo',
      header: 'Módulo',
      sortKey: 'modelo',
      nowrap: true,
      className: 'text-xs text-muted-foreground',
      cell: (log) =>
        log.modelo ? (
          <div className="flex items-center gap-1">
            <Layers className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
            <span>{log.modelo}</span>
          </div>
        ) : (
          '—'
        ),
    },
    {
      key: 'descricao',
      header: 'Descrição do Evento',
      sortKey: 'descricao',
      mobile: 'primary',
      className: 'text-foreground max-w-md',
      cell: (log) => log.descricao,
    },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Trilha de Auditoria & Segurança</h1>
        <p className="text-sm text-muted-foreground">
          Registro cronológico e imutável de todas as ações operacionais, alterações cadastrais e movimentações.
        </p>
      </div>

      {/* Filtros e Busca */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        {/* Chips de Ação */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
          <Button
            variant={acaoFiltro === '' ? 'default' : 'outline'}
            size="sm"
            onClick={() => handleAcaoChange('')}
            className="h-8 text-xs shrink-0"
          >
            Todas ({paginacao.total_itens})
          </Button>
          {acoesDisponiveis.map((a) => {
            const isSelected = acaoFiltro === a.value
            return (
              <Button
                key={a.value}
                variant={isSelected ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleAcaoChange(isSelected ? '' : a.value)}
                className="h-8 text-xs shrink-0"
              >
                {a.label}
              </Button>
            )
          })}
        </div>

        {/* Input de Busca */}
        <div className="relative w-full md:w-72 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={busca.value}
            onChange={(e) => busca.onChange(e.target.value)}
            aria-label="Buscar nos registros"
            placeholder="Buscar por descrição, usuário..."
            className="pl-9 h-9"
          />
        </div>
      </div>

      {/* Tabela de Logs */}
      <Card>
        <FetchingBar active={isFetching && !isLoading} />
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={8} columns={5} />
          ) : itens.length === 0 ? (
            <EmptyState
              icon={History}
              title="Nenhum registro encontrado"
              description="Tente ajustar os filtros ou os termos de pesquisa acima."
            />
          ) : (
            <DataTable
              ariaLabel="Registros de auditoria"
              columns={colunas}
              rows={itens}
              rowKey={(log) => log.id}
              sort={sort}
              direction={direction}
              onSort={setSort}
              stickyHeader
              maxHeight="70vh"
            />
          )}
        </CardContent>
      </Card>

      <Pagination paginacao={paginacao} onPage={setPage} rotulo="registros" isLoading={isLoading} />
    </div>
  )
}

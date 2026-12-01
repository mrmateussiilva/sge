import { useState } from 'react'
import type { FechamentoListItem, FechamentosResponse } from '@/types'
import { QueryError } from '@/components/common/QueryError'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Lock, Plus, ArrowRight, CheckCircle2, AlertTriangle, Calendar } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/data-table'
import { TableSkeleton } from '@/components/common/QueryStates'
import { useClientSort } from '@/hooks/useClientSort'
import { FechamentoNovoModal } from '@/components/fechamentos/FechamentoNovoModal'

export function FechamentosPage() {
  const navigate = useNavigate()
  const [modalNovoAberto, setModalNovoAberto] = useState(false)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['fechamentos'],
    queryFn: () => api.get<FechamentosResponse>('/api/v1/fechamentos/'),
  })

  const itens = data?.itens || []

  const { sorted, sort, direction, toggleSort } = useClientSort(
    itens,
    {
      periodo: (f) => f.data_inicio,
      itens: (f) => f.total_itens,
      valor: (f) => f.valor_total,
      status: (f) => f.produtos_sem_custo,
      usuario: (f) => f.usuario,
      data: (f) => f.data_fechamento,
    },
    { key: 'data', direction: 'desc' }
  )

  const colunas: Column<FechamentoListItem>[] = [
    {
      key: 'periodo',
      header: 'Período de Competência',
      sortKey: 'periodo',
      mobile: 'primary',
      className: 'font-semibold text-foreground',
      cell: (f) => (
        <Link
          to={`/fechamentos/${f.id}`}
          className="flex items-center gap-2 hover:text-primary transition-colors"
        >
          <Calendar className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <span>{f.periodo_formatado}</span>
        </Link>
      ),
    },
    {
      key: 'itens',
      header: 'Itens no Snapshot',
      sortKey: 'itens',
      align: 'center',
      className: 'text-muted-foreground',
      cell: (f) => (
        <Badge variant="outline" className="font-mono text-xs">
          {f.total_itens} item(ns)
        </Badge>
      ),
    },
    {
      key: 'valor',
      header: 'Valuation Total (Custo)',
      sortKey: 'valor',
      numeric: true,
      mobileLabel: 'Valuation Total',
      className: 'font-semibold text-foreground',
      cell: (f) => <span className="valor-sensivel">{f.valor_total_formatado}</span>,
    },
    {
      key: 'status',
      header: 'Status dos Custos',
      sortKey: 'status',
      align: 'center',
      cell: (f) =>
        f.calculo_completo ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Completo
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400 font-medium">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> {f.produtos_sem_custo} s/ custo
          </span>
        ),
    },
    {
      key: 'usuario',
      header: 'Realizado por',
      sortKey: 'usuario',
      className: 'text-muted-foreground text-xs',
      cell: (f) => f.usuario,
    },
    {
      key: 'data',
      header: 'Data do Freeze',
      sortKey: 'data',
      nowrap: true,
      className: 'text-muted-foreground text-xs',
      cell: (f) => f.data_fechamento_formatada,
    },
    {
      key: 'acoes',
      header: 'Ações',
      align: 'right',
      mobile: 'actions',
      cell: (f) => (
        <Button asChild variant="ghost" size="sm" className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground">
          <Link to={`/fechamentos/${f.id}`}>
            <span>Abrir</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </Button>
      ),
    },
  ]
  const periodoSugerido = data?.periodo_sugerido

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fechamento Mensal de Estoque</h1>
          <p className="text-sm text-muted-foreground">
            Snapshots históricos imutáveis do saldo físico e valuation em datas congeladas para auditoria e contabilidade.
          </p>
        </div>
        <Button
          onClick={() => setModalNovoAberto(true)}
          className="gap-1.5 self-start sm:self-auto shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>Novo Fechamento</span>
        </Button>
      </div>

      {/* Lista de Fechamentos Históricos */}
      <Card>
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={5} columns={6} />
          ) : itens.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <Lock className="w-10 h-10 text-muted-foreground/60 mx-auto" />
              <p className="font-semibold text-sm text-foreground">Nenhum fechamento registrado</p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                Efetue o fechamento mensal para congelar o valuation e gerar o relatório oficial de inventário.
              </p>
              <Button
                size="sm"
                onClick={() => setModalNovoAberto(true)}
                className="gap-1.5 mt-2"
              >
                <Plus className="w-4 h-4" />
                <span>Iniciar Primeiro Fechamento</span>
              </Button>
            </div>
          ) : (
            <DataTable
              ariaLabel="Fechamentos mensais"
              columns={colunas}
              rows={sorted}
              rowKey={(f) => f.id}
              sort={sort}
              direction={direction}
              onSort={toggleSort}
              onRowClick={(f) => navigate(`/fechamentos/${f.id}`)}
            />
          )}
        </CardContent>
      </Card>

      {/* Modal Novo Fechamento */}
      <FechamentoNovoModal
        isOpen={modalNovoAberto}
        onClose={() => setModalNovoAberto(false)}
        periodoSugerido={periodoSugerido}
      />
    </div>
  )
}

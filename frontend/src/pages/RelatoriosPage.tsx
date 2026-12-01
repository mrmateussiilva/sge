import { useQuery } from '@tanstack/react-query'
import type { ProdutoAfetado, RelatorioResponse } from '@/types'
import { QueryError } from '@/components/common/QueryError'
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable, type Column } from '@/components/ui/data-table'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { useClientSort } from '@/hooks/useClientSort'

/** O Django serializa Decimal como string; formata no padrão pt-BR. */
function formatarTotal(valor: string | number): string {
  const n = Number(valor)
  return Number.isFinite(n) ? n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : String(valor)
}

const COLUNAS: Column<ProdutoAfetado>[] = [
  {
    key: 'nome',
    header: 'Produto',
    sortKey: 'nome',
    mobile: 'primary',
    className: 'font-medium',
    cell: (item) => item.nome,
  },
  {
    key: 'entradas',
    header: 'Entradas',
    sortKey: 'entradas',
    numeric: true,
    className: 'text-emerald-600 dark:text-emerald-400 font-mono',
    cell: (item) => `+${item.entradas_formatadas}`,
  },
  {
    key: 'saidas',
    header: 'Saídas',
    sortKey: 'saidas',
    numeric: true,
    className: 'text-rose-600 dark:text-rose-400 font-mono',
    cell: (item) => `-${item.saidas_formatadas}`,
  },
  {
    key: 'saldo',
    header: 'Variação Líquida',
    sortKey: 'saldo',
    numeric: true,
    className: 'font-bold font-mono',
    cell: (item) => item.saldo_formatado,
  },
]

export function RelatoriosPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['relatorio'],
    queryFn: () => api.get<RelatorioResponse>('/api/v1/relatorio/'),
  })

  const { sorted, sort, direction, toggleSort } = useClientSort(
    data?.produtos_afetados ?? [],
    {
      nome: (i) => i.nome,
      entradas: (i) => i.entradas,
      saidas: (i) => i.saidas,
      saldo: (i) => i.saldo,
    },
    { key: 'nome' }
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Relatório de Movimentações</h1>
        <p className="text-sm text-muted-foreground">
          Consolidação de entradas, saídas e saldos de insumos no período.
        </p>
      </div>

      {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
        <Card>
          <CardContent className="p-0">
            <TableSkeleton rows={4} columns={4} />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  Total Entradas no Período
                </CardTitle>
                <ArrowDownRight className="w-4 h-4 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-sm space-y-1">
                  {data?.totais_entradas?.map((t, i) => (
                    <div key={i} className="flex justify-between py-1 border-b border-border/50">
                      <span className="text-muted-foreground">{t.simbolo || t.codigo}:</span>
                      <span className="font-semibold">{formatarTotal(t.quantidade)}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                  Total Saídas no Período
                </CardTitle>
                <ArrowUpRight className="w-4 h-4 text-rose-500" />
              </CardHeader>
              <CardContent>
                <div className="text-sm space-y-1">
                  {data?.totais_saidas?.map((t, i) => (
                    <div key={i} className="flex justify-between py-1 border-b border-border/50">
                      <span className="text-muted-foreground">{t.simbolo || t.codigo}:</span>
                      <span className="font-semibold">{formatarTotal(t.quantidade)}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Produtos Afetados no Período</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {sorted.length === 0 ? (
                <EmptyState
                  icon={ArrowLeftRight}
                  title="Nenhuma movimentação no período"
                  description="Registre entradas e saídas de estoque para ver o consolidado aqui."
                />
              ) : (
                <DataTable
                  ariaLabel="Produtos afetados no período"
                  columns={COLUNAS}
                  rows={sorted}
                  rowKey={(item) => item.produto_id}
                  sort={sort}
                  direction={direction}
                  onSort={toggleSort}
                />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}

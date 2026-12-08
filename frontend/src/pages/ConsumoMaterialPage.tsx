import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, PackageCheck, TrendingDown } from 'lucide-react'
import { api } from '@/api/client'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DataTable, type Column } from '@/components/ui/data-table'
import { SearchInput } from '@/components/ui/search-input'
import type { ConsumoMaterialItem, ConsumoMaterialResponse } from '@/types'

const numero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 })

const PERIODOS = [
  { meses: 1, chave: '1', titulo: 'Último mês' },
  { meses: 6, chave: '6', titulo: 'Últimos 6 meses' },
  { meses: 12, chave: '12', titulo: 'Últimos 12 meses' },
] as const

function dataBR(iso: string) {
  const [ano, mes, dia] = iso.split('-')
  return `${dia}/${mes}/${ano}`
}

function qtd(valor: number, unidade: string) {
  return `${numero.format(valor)}${unidade ? ` ${unidade}` : ''}`
}

const COLUNAS: Column<ConsumoMaterialItem>[] = [
  {
    key: 'produto',
    header: 'Material',
    mobile: 'primary',
    className: 'font-medium text-foreground',
    cell: (i) => (
      <Link to={`/produtos/${i.produto_id}`} className="hover:text-primary transition-colors">
        {i.descricao}
        {i.categoria && <span className="block text-xs font-normal text-muted-foreground">{i.categoria}</span>}
      </Link>
    ),
  },
  {
    key: 'saldo',
    header: 'Saldo',
    numeric: true,
    cell: (i) => (
      <span className={i.saldo <= 0 ? 'text-destructive font-semibold' : undefined}>{qtd(i.saldo, i.unidade)}</span>
    ),
  },
  ...PERIODOS.map(
    (p): Column<ConsumoMaterialItem> => ({
      key: `consumo-${p.chave}`,
      header: p.meses === 1 ? '1 mês' : `${p.meses} meses`,
      numeric: true,
      cell: (i) => qtd(i.consumo[p.chave], i.unidade),
    }),
  ),
  {
    key: 'media',
    header: 'Média por dia',
    numeric: true,
    cell: (i) => qtd(i.media_diaria, i.unidade),
  },
  {
    key: 'cobertura',
    header: 'Dura mais',
    numeric: true,
    cell: (i) =>
      i.cobertura_dias === null ? (
        '—'
      ) : (
        <Badge variant={i.status === 'urgente' ? 'destructive' : i.status === 'comprar' ? 'warning' : 'success'}>
          {numero.format(Math.floor(i.cobertura_dias))} dias
        </Badge>
      ),
  },
  {
    key: 'comprar',
    header: 'Comprar (para 30 dias)',
    numeric: true,
    className: 'font-semibold text-foreground',
    cell: (i) =>
      i.comprar > 0 ? (
        <>
          {qtd(i.comprar, i.unidade)}
          {i.embalagens && <span className="block text-xs font-normal text-muted-foreground">{i.embalagens}</span>}
        </>
      ) : i.em_ordem > 0 ? (
        <span className="text-xs font-normal text-muted-foreground">Já pedido: {qtd(i.em_ordem, i.unidade)}</span>
      ) : (
        <span className="font-normal text-muted-foreground">—</span>
      ),
  },
]

export function ConsumoMaterialPage() {
  const [busca, setBusca] = useState('')
  const [soComprar, setSoComprar] = useState(false)

  const consulta = useQuery({
    queryKey: ['consumo-material'],
    queryFn: () => api.get<ConsumoMaterialResponse>('/api/v1/consumo-material/'),
  })
  const dados = consulta.data

  const linhas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return (dados?.produtos ?? []).filter(
      (i) =>
        (!soComprar || i.status !== 'ok') &&
        (!termo || `${i.descricao} ${i.categoria}`.toLowerCase().includes(termo)),
    )
  }, [dados, busca, soComprar])

  const periodosIncompletos = (dados?.periodos ?? []).filter((p) => !p.completo)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Consumo de Material</h1>
        <p className="text-sm text-muted-foreground">
          Quanto de cada material saiu do estoque no último mês, em 6 e em 12 meses, e quanto comprar para ficar sempre
          com {dados?.dias_cobertura ?? 30} dias de material à frente.
        </p>
      </div>

      {dados && dados.dados_desde && (periodosIncompletos.length > 0 || dados.historico_curto) && (
        <div
          role="note"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            O sistema tem movimentações só desde <strong>{dataBR(dados.dados_desde)}</strong>
            {periodosIncompletos.length > 0 && (
              <>
                : os totais de {periodosIncompletos.map((p) => `${p.meses} ${p.meses === 1 ? 'mês' : 'meses'}`).join(' e ')}{' '}
                cobrem apenas esse período
              </>
            )}
            .{dados.historico_curto && ' Com menos de 30 dias de histórico, a sugestão de compra ainda é pouco confiável.'}
          </p>
        </div>
      )}

      <section aria-labelledby="titulo-totais" className="space-y-3">
        <h2 id="titulo-totais" className="sr-only">
          Totais consumidos
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {PERIODOS.map((p) => (
            <Card key={p.chave}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">{p.titulo}</CardTitle>
              </CardHeader>
              <CardContent>
                {consulta.isLoading ? (
                  <div className="h-8 animate-pulse rounded bg-muted" />
                ) : (dados?.totais ?? []).filter((t) => t.consumo[p.chave] > 0).length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma saída no período.</p>
                ) : (
                  <ul className="space-y-1">
                    {(dados?.totais ?? [])
                      .filter((t) => t.consumo[p.chave] > 0)
                      .map((t) => (
                        <li key={t.unidade} className="text-xl font-bold tabular-nums">
                          {qtd(t.consumo[p.chave], t.unidade)}
                        </li>
                      ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="titulo-materiais" className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="titulo-materiais" className="text-lg font-semibold">
            Por material
          </h2>
          {dados && dados.resumo.urgentes > 0 && <Badge variant="destructive">{dados.resumo.urgentes} urgente(s)</Badge>}
          {dados && dados.resumo.a_comprar > 0 && <Badge variant="warning">{dados.resumo.a_comprar} para comprar</Badge>}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput
            aria-label="Buscar material"
            placeholder="Buscar material ou categoria"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            wrapperClassName="sm:max-w-sm"
          />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={soComprar} onChange={(e) => setSoComprar(e.target.checked)} />
            Só o que precisa comprar
          </label>
        </div>

        <Card>
          <CardContent className="p-0">
            {consulta.isError ? (
              <QueryError error={consulta.error} onRetry={() => consulta.refetch()} />
            ) : consulta.isLoading ? (
              <TableSkeleton rows={6} columns={6} />
            ) : (dados?.produtos ?? []).length === 0 ? (
              <EmptyState
                icon={TrendingDown}
                title="Nenhuma saída registrada nos últimos 12 meses"
                description="Quando houver saídas de material, o consumo aparece aqui."
              />
            ) : linhas.length === 0 ? (
              <EmptyState
                icon={PackageCheck}
                title="Nenhum material encontrado"
                description="Ajuste a busca ou desmarque o filtro."
              />
            ) : (
              <DataTable
                ariaLabel="Consumo de material por produto"
                columns={COLUNAS}
                rows={linhas}
                rowKey={(i) => i.produto_id}
              />
            )}
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">
          A média por dia usa os últimos {dados?.janela_dias ?? 90} dias de saídas. Ajustes de inventário não contam como
          consumo. &quot;Comprar&quot; = média por dia × {dados?.dias_cobertura ?? 30} dias − saldo − o que já está em
          ordem de compra aberta, arredondado para rolo ou vidro fechado.
        </p>
      </section>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ClipboardCopy, PackageCheck, ShoppingCart, TrendingDown } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/ui/pagination'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import type { SortDirection } from '@/components/ui/table'
import { DataTable, type Column } from '@/components/ui/data-table'
import { SearchInput } from '@/components/ui/search-input'
import type { ConfiancaConsumo, ConsumoMaterialItem, ConsumoMaterialResponse, StatusConsumo } from '@/types'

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

const numeroInteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })

/** Acima de 100 as casas decimais só atrapalham a leitura. */
function qtd(valor: number, unidade: string) {
  const texto = Math.abs(valor) >= 100 ? numeroInteiro.format(valor) : numero.format(valor)
  return `${texto}${unidade ? `\u00a0${unidade}` : ''}`
}

const POR_PAGINA = 15
const CARDS_INICIAIS = 6

const ROTULO_STATUS: Record<StatusConsumo, string> = {
  urgente: 'Urgente',
  comprar: 'Comprar',
  ok: 'Em dia',
}

const COR_BARRA: Record<StatusConsumo, string> = {
  urgente: 'bg-destructive',
  comprar: 'bg-amber-500',
  ok: 'bg-emerald-500',
}

const COR_BORDA: Record<StatusConsumo, string> = {
  urgente: 'border-l-destructive',
  comprar: 'border-l-amber-500',
  ok: 'border-l-emerald-500',
}

type FiltroStatus = 'todos' | StatusConsumo | 'atrasado' | 'anormal'

const atrasado = (i: ConsumoMaterialItem) => i.comprar > 0 && (i.ruptura?.atraso_dias ?? 0) > 0

function diasTexto(dias: number | null) {
  if (dias === null) return '—'
  const n = Math.floor(dias)
  return `${numero.format(n)} ${n === 1 ? 'dia' : 'dias'}`
}

function dataCurta(iso: string | null) {
  if (!iso) return ''
  const [, mes, dia] = iso.split('-')
  return `${dia}/${mes}`
}

/** Ruptura prevista (data e intervalo), prazo para pedir e barra de cobertura. */
function Cobertura({ item, alvo }: { item: ConsumoMaterialItem; alvo: number }) {
  const r = item.ruptura
  const dias = r?.dias ?? item.cobertura_dias
  if (dias === null || dias === undefined) return <span className="text-muted-foreground">—</span>
  const pct = Math.max(dias > 0 ? 4 : 0, Math.min(100, (dias / alvo) * 100))
  const intervalo =
    r?.data_cedo && r.data_tarde && r.data_cedo !== r.data_tarde
      ? `entre ${dataCurta(r.data_cedo)} e ${dataCurta(r.data_tarde)}`
      : ''
  return (
    <div className="flex min-w-[8rem] flex-col items-end gap-1">
      <span className={cn('text-xs font-semibold', item.status === 'urgente' && 'text-destructive')}>
        {r?.data ? `Acaba ${dataCurta(r.data)}` : diasTexto(dias)}
        {r?.data && <span className="font-normal text-muted-foreground"> · {diasTexto(dias)}</span>}
      </span>
      {intervalo && <span className="text-xs font-normal text-muted-foreground">{intervalo}</span>}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={cn('h-full rounded-full', COR_BARRA[item.status])} style={{ width: `${pct}%` }} />
      </div>
      {atrasado(item) ? (
        <span className="text-xs font-semibold text-destructive">
          Pedido atrasado há {r!.atraso_dias} {r!.atraso_dias === 1 ? 'dia' : 'dias'}
        </span>
      ) : (
        item.comprar > 0 &&
        r?.limite_pedido && (
          <span className="text-xs font-normal text-muted-foreground">Pedir até {dataCurta(r.limite_pedido)}</span>
        )
      )}
    </div>
  )
}

/** Totais semanais (até 8 semanas) em barras minúsculas, com a tendência em %/semana. */
function Tendencia({ item }: { item: ConsumoMaterialItem }) {
  const r = item.ruptura
  const semanas = r?.semanas ?? []
  if (semanas.length < 2) return null
  const max = Math.max(...semanas, 1)
  const pct = r?.tendencia_pct_semana ?? 0
  const rotulo = `Consumo semanal das últimas ${semanas.length} semanas${
    pct ? `, ${pct > 0 ? 'subindo' : 'caindo'} ${numero.format(Math.abs(pct))}% por semana` : ''
  }`
  return (
    <span className="mt-1 flex items-end justify-end gap-2" role="img" aria-label={rotulo} title={rotulo}>
      <span className="flex h-5 items-end gap-0.5" aria-hidden="true">
        {semanas.map((v, idx) => (
          <span
            key={idx}
            className={cn('w-1 rounded-sm', idx === semanas.length - 1 ? 'bg-primary' : 'bg-muted-foreground/40')}
            style={{ height: `${Math.max(8, (v / max) * 100)}%` }}
          />
        ))}
      </span>
      {Math.abs(pct) >= 1 && (
        <span className={cn('text-xs font-medium', pct > 0 ? 'text-warning-foreground' : 'text-muted-foreground')}>
          {pct > 0 ? '↑' : '↓'} {numero.format(Math.abs(pct))}%
        </span>
      )}
    </span>
  )
}

const ROTULO_CONFIANCA: Record<ConfiancaConsumo, string> = {
  alta: 'Previsão confiável',
  media: 'Previsão razoável',
  baixa: 'Poucos dados',
}

/** Avisos da previsão: histórico curto e consumo recente fora do padrão. */
function Avisos({ item }: { item: ConsumoMaterialItem }) {
  if (item.confianca !== 'baixa' && !item.divergencia) return null
  return (
    <span className="mt-1 flex flex-wrap gap-1 font-normal">
      {item.confianca === 'baixa' && (
        <Badge variant="outline" title="Pouco histórico de saídas: a sugestão pode estar imprecisa.">
          {ROTULO_CONFIANCA.baixa}
        </Badge>
      )}
      {item.divergencia === 'alta' && (
        <Badge variant="warning" title="O consumo dos últimos 30 dias está bem acima do restante do período.">
          Consumo em alta
        </Badge>
      )}
      {item.divergencia === 'queda' && (
        <Badge variant="outline" title="Não houve saídas nos últimos 30 dias, mas havia antes.">
          Parou de sair
        </Badge>
      )}
    </span>
  )
}

/** Mínimo atual x sugerido (consumo no prazo de entrega + segurança), com botão para aplicar. */
function MinimoSugerido({
  item,
  onAplicar,
  aplicando,
}: {
  item: ConsumoMaterialItem
  onAplicar: (i: ConsumoMaterialItem) => void
  aplicando: boolean
}) {
  if (item.minimo_sugerido === null) return <span className="text-muted-foreground">—</span>
  const igual = item.minimo !== null && Math.abs(item.minimo - item.minimo_sugerido) < 0.01
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="text-xs text-muted-foreground">
        atual {item.minimo === null ? 'não definido' : qtd(item.minimo, item.unidade)}
      </span>
      <span className="font-semibold">{qtd(item.minimo_sugerido, item.unidade)}</span>
      {!igual && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={aplicando}
          onClick={() => onAplicar(item)}
          aria-label={`Aplicar mínimo sugerido de ${item.descricao}`}
        >
          Aplicar
        </Button>
      )}
    </div>
  )
}

function textoCompra(item: ConsumoMaterialItem) {
  const base = `${item.descricao}: ${qtd(item.comprar, item.unidade)}`
  return (item.embalagens ? `${base} (${item.embalagens})` : base).replace(/\u00a0/g, ' ')
}

function valorOrdenavel(i: ConsumoMaterialItem, chave: string): string | number {
  switch (chave) {
    case 'produto':
      return i.descricao.toLowerCase()
    case 'saldo':
      return i.saldo
    case 'consumo-1':
      return i.consumo['1']
    case 'consumo-6':
      return i.consumo['6']
    case 'consumo-12':
      return i.consumo['12']
    case 'media':
      return i.media_diaria
    case 'cobertura':
      return i.ruptura?.dias ?? i.cobertura_dias ?? Number.POSITIVE_INFINITY
    case 'minimo':
      return i.minimo_sugerido ?? -1
    case 'comprar':
      return i.comprar
    default:
      return 0
  }
}

function colunas(
  alvo: number,
  aplicar: (i: ConsumoMaterialItem) => void,
  aplicando: boolean,
): Column<ConsumoMaterialItem>[] {
  return [
    {
      key: 'produto',
      header: 'Material',
      sortKey: 'produto',
      mobile: 'primary',
      className: 'font-medium text-foreground',
      cell: (i) => (
        <>
          <Link to={`/produtos/${i.produto_id}`} className="hover:text-primary transition-colors">
            {i.descricao}
            {i.categoria && <span className="block text-xs font-normal text-muted-foreground">{i.categoria}</span>}
          </Link>
          <Avisos item={i} />
        </>
      ),
    },
    {
      key: 'saldo',
      header: 'Saldo',
      sortKey: 'saldo',
      numeric: true,
      nowrap: true,
      cell: (i) => (
        <span className={i.saldo <= 0 ? 'text-destructive font-semibold' : undefined}>{qtd(i.saldo, i.unidade)}</span>
      ),
    },
    ...PERIODOS.map(
      (p): Column<ConsumoMaterialItem> => ({
        key: `consumo-${p.chave}`,
        header: p.meses === 1 ? '1 mês' : `${p.meses} meses`,
        sortKey: `consumo-${p.chave}`,
        numeric: true,
      nowrap: true,
        mobile: p.meses === 1 ? 'secondary' : 'hidden',
        cell: (i) => (
          <span className={i.consumo[p.chave] === 0 ? 'text-muted-foreground' : undefined}>
            {qtd(i.consumo[p.chave], i.unidade)}
          </span>
        ),
      }),
    ),
    {
      key: 'media',
      header: 'Média/dia',
      sortKey: 'media',
      numeric: true,
      nowrap: true,
      mobile: 'hidden',
      cell: (i) => (
        <>
          {qtd(i.media_diaria, i.unidade)}
          <Tendencia item={i} />
        </>
      ),
    },
    {
      key: 'cobertura',
      header: 'Ruptura prevista',
      sortKey: 'cobertura',
      numeric: true,
      nowrap: true,
      mobileCell: (i) => diasTexto(i.cobertura_dias),
      cell: (i) => <Cobertura item={i} alvo={alvo} />,
    },
    {
      key: 'minimo',
      header: 'Mínimo sugerido',
      sortKey: 'minimo',
      numeric: true,
      nowrap: true,
      mobile: 'hidden',
      cell: (i) => <MinimoSugerido item={i} onAplicar={aplicar} aplicando={aplicando} />,
    },
    {
      key: 'comprar',
      header: 'Comprar',
      sortKey: 'comprar',
      numeric: true,
      nowrap: true,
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
}

function CartaoCompra({ item }: { item: ConsumoMaterialItem }) {
  return (
    <li
      className={cn(
        'flex flex-col justify-between gap-3 rounded-lg border border-l-4 bg-card p-4 shadow-sm',
        COR_BORDA[item.status],
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={`/produtos/${item.produto_id}`}
            className="block truncate text-sm font-semibold hover:text-primary transition-colors"
            title={item.descricao}
          >
            {item.descricao}
          </Link>
          {item.categoria && <p className="text-xs text-muted-foreground">{item.categoria}</p>}
        </div>
        <Badge variant={item.status === 'urgente' ? 'destructive' : 'warning'}>{ROTULO_STATUS[item.status]}</Badge>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Comprar</p>
        <p className="text-2xl font-bold tabular-nums leading-tight">{qtd(item.comprar, item.unidade)}</p>
        {item.embalagens && <p className="text-xs text-muted-foreground">{item.embalagens}</p>}
      </div>
      <Avisos item={item} />
      {atrasado(item) && (
        <p className="text-xs font-semibold text-destructive">
          Pedido atrasado há {item.ruptura!.atraso_dias} {item.ruptura!.atraso_dias === 1 ? 'dia' : 'dias'}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-2 border-t pt-2 text-xs">
        <div>
          <dt className="text-muted-foreground">Saldo</dt>
          <dd className={cn('font-medium tabular-nums', item.saldo <= 0 && 'text-destructive')}>
            {qtd(item.saldo, item.unidade)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{item.ruptura?.data ? 'Acaba em' : 'Dura mais'}</dt>
          <dd className={cn('font-medium tabular-nums', item.status === 'urgente' && 'text-destructive')}>
            {item.ruptura?.data
              ? `${dataCurta(item.ruptura.data)} (${diasTexto(item.ruptura.dias)})`
              : diasTexto(item.cobertura_dias)}
          </dd>
        </div>
      </dl>
    </li>
  )
}

export function ConsumoMaterialPage() {
  const queryClient = useQueryClient()
  const { page: pagina, sort, direction, setPage: setPagina, update, searchParams } = useTableState()
  const busca = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))
  const situacao = searchParams.get('situacao')
  const FILTROS_VALIDOS: FiltroStatus[] = ['urgente', 'comprar', 'ok', 'atrasado', 'anormal']
  const filtro: FiltroStatus = FILTROS_VALIDOS.find((f) => f === situacao) ?? 'todos'
  const categoria = searchParams.get('categoria') || ''
  const ordem = useMemo<{ chave: string; direcao: SortDirection } | null>(
    () => (sort ? { chave: sort, direcao: direction } : null),
    [sort, direction],
  )
  const [verTodosCards, setVerTodosCards] = useState(false)

  const aplicarMinimo = useMutation({
    mutationFn: (i: ConsumoMaterialItem) => api.post(`/api/v1/produtos/${i.produto_id}/aplicar-minimo-sugerido/`),
    onSuccess: () => {
      toast.success('Mínimo atualizado!')
      queryClient.invalidateQueries({ queryKey: ['consumo-material'] })
      queryClient.invalidateQueries({ queryKey: ['produtos'] })
    },
    onError: (err: unknown) => toast.error(getErrorMessage(err, 'Não foi possível aplicar o mínimo.')),
  })
  const aplicar = (i: ConsumoMaterialItem) => {
    if (window.confirm(`Definir o estoque mínimo de "${i.descricao}" como ${qtd(i.minimo_sugerido ?? 0, i.unidade)}?`)) {
      aplicarMinimo.mutate(i)
    }
  }

  const consulta = useQuery({
    queryKey: ['consumo-material'],
    queryFn: () => api.get<ConsumoMaterialResponse>('/api/v1/consumo-material/'),
  })
  const dados = consulta.data
  const alvo = dados?.dias_cobertura ?? 30

  const categorias = useMemo(
    () => Array.from(new Set((dados?.produtos ?? []).map((i) => i.categoria).filter(Boolean))).sort(),
    [dados],
  )

  const paraComprar = useMemo(() => (dados?.produtos ?? []).filter((i) => i.comprar > 0), [dados])

  const linhas = useMemo(() => {
    const termo = busca.value.trim().toLowerCase()
    const filtradas = (dados?.produtos ?? []).filter(
      (i) =>
        (filtro === 'todos' ||
          (filtro === 'atrasado' ? atrasado(i) : filtro === 'anormal' ? i.divergencia === 'alta' : i.status === filtro)) &&
        (!categoria || i.categoria === categoria) &&
        (!termo || `${i.descricao} ${i.categoria}`.toLowerCase().includes(termo)),
    )
    if (!ordem) return filtradas
    const fator = ordem.direcao === 'asc' ? 1 : -1
    return [...filtradas].sort((a, b) => {
      const va = valorOrdenavel(a, ordem.chave)
      const vb = valorOrdenavel(b, ordem.chave)
      return (va < vb ? -1 : va > vb ? 1 : 0) * fator
    })
  }, [dados, busca.value, filtro, categoria, ordem])

  const totalPaginas = Math.max(1, Math.ceil(linhas.length / POR_PAGINA))
  const paginaAtual = Math.min(pagina, totalPaginas)
  const visiveis = linhas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA)

  const periodosIncompletos = (dados?.periodos ?? []).filter((p) => !p.completo)
  const incompleto = (meses: number) => periodosIncompletos.some((p) => p.meses === meses)

  const alternarOrdem = (chave: string) => {
    if (ordem?.chave !== chave) update({ sort: chave, direction: chave === 'produto' ? 'asc' : 'desc' })
    else if (ordem.direcao === 'desc') update({ sort: chave, direction: 'asc' })
    else update({ sort: null, direction: null })
  }

  const copiarLista = async () => {
    const texto = [`Lista de compras (${alvo} dias à frente):`, ...paraComprar.map((i) => `- ${textoCompra(i)}`)].join('\n')
    try {
      await navigator.clipboard.writeText(texto)
      toast.success('Lista de compras copiada!')
    } catch {
      toast.error('Não foi possível copiar a lista.')
    }
  }

  const cartoes = verTodosCards ? paraComprar : paraComprar.slice(0, CARDS_INICIAIS)
  const contagem = (s: StatusConsumo) => (dados?.produtos ?? []).filter((i) => i.status === s).length
  const FILTROS: Array<{ valor: FiltroStatus; rotulo: string; total: number }> = [
    { valor: 'todos', rotulo: 'Todos', total: dados?.produtos.length ?? 0 },
    { valor: 'urgente', rotulo: 'Urgentes', total: contagem('urgente') },
    { valor: 'comprar', rotulo: 'Comprar', total: contagem('comprar') },
    { valor: 'ok', rotulo: 'Em dia', total: contagem('ok') },
    { valor: 'atrasado', rotulo: 'Pedido atrasado', total: (dados?.produtos ?? []).filter(atrasado).length },
    { valor: 'anormal', rotulo: 'Consumo anormal', total: (dados?.produtos ?? []).filter((i) => i.divergencia === 'alta').length },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Consumo de Material</h1>
        <p className="text-sm text-muted-foreground">
          Quanto de cada material saiu do estoque no último mês, em 6 e em 12 meses, e quanto comprar para ficar sempre
          com {alvo} dias de material à frente.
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
          {PERIODOS.map((p) => {
            const totais = (dados?.totais ?? []).filter((t) => t.consumo[p.chave] > 0)
            return (
              <Card key={p.chave}>
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">{p.titulo}</CardTitle>
                  {incompleto(p.meses) && <Badge variant="outline">dados parciais</Badge>}
                </CardHeader>
                <CardContent>
                  {consulta.isLoading ? (
                    <div className="h-8 animate-pulse rounded bg-muted" />
                  ) : totais.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhuma saída no período.</p>
                  ) : (
                    <ul className="divide-y">
                      {totais.map((t) => (
                        <li key={t.unidade} className="flex items-baseline justify-between py-1.5 first:pt-0 last:pb-0">
                          <span className="text-xs font-medium text-muted-foreground">
                            {t.unidade || 'un'}
                          </span>
                          <span className="text-xl font-bold tabular-nums">{qtd(t.consumo[p.chave], t.unidade)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </section>

      {paraComprar.length > 0 && (
        <section aria-labelledby="titulo-comprar" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              <h2 id="titulo-comprar" className="text-lg font-semibold">
                O que comprar agora
              </h2>
              {dados && dados.resumo.urgentes > 0 && (
                <Badge variant="destructive">{dados.resumo.urgentes} urgente(s)</Badge>
              )}
              {dados && dados.resumo.a_comprar > 0 && <Badge variant="warning">{dados.resumo.a_comprar} para comprar</Badge>}
              {dados && dados.resumo.pedido_atrasado > 0 && (
                <Badge variant="destructive">{dados.resumo.pedido_atrasado} com pedido atrasado</Badge>
              )}
              {dados && dados.resumo.consumo_anormal > 0 && (
                <Badge variant="outline">{dados.resumo.consumo_anormal} com consumo anormal</Badge>
              )}
            </div>
            <Button variant="outline" size="sm" onClick={copiarLista} className="gap-2">
              <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
              Copiar lista
            </Button>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Materiais para comprar">
            {cartoes.map((i) => (
              <CartaoCompra key={i.produto_id} item={i} />
            ))}
          </ul>
          {paraComprar.length > CARDS_INICIAIS && (
            <div className="flex justify-center">
              <Button variant="ghost" size="sm" onClick={() => setVerTodosCards((v) => !v)}>
                {verTodosCards ? 'Mostrar menos' : `Mostrar todos (${paraComprar.length})`}
              </Button>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="titulo-materiais" className="space-y-4">
        <h2 id="titulo-materiais" className="text-lg font-semibold">
          Todos os materiais
        </h2>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por situação">
            {FILTROS.map((f) => (
              <Button
                key={f.valor}
                size="sm"
                variant={filtro === f.valor ? 'default' : 'outline'}
                aria-pressed={filtro === f.valor}
                onClick={() => update({ situacao: f.valor === 'todos' ? null : f.valor })}
                className="h-8 gap-1.5"
              >
                {f.rotulo}
                <span className="text-xs opacity-70">{f.total}</span>
              </Button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchInput
              aria-label="Buscar material"
              placeholder="Buscar material ou categoria"
              value={busca.value}
              onChange={(e) => busca.onChange(e.target.value)}
              wrapperClassName="sm:w-64"
            />
            {categorias.length > 1 && (
              <Select
                aria-label="Filtrar por categoria"
                value={categoria}
                onChange={(e) => update({ categoria: e.target.value })}
                wrapperClassName="sm:w-48"
              >
                <option value="">Todas as categorias</option>
                {categorias.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            )}
          </div>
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
                description="Ajuste a busca ou os filtros."
              />
            ) : (
              <DataTable
                ariaLabel="Consumo de material por produto"
                columns={colunas(alvo, aplicar, aplicarMinimo.isPending)}
                rows={visiveis}
                rowKey={(i) => i.produto_id}
                sort={ordem?.chave}
                direction={ordem?.direcao}
                onSort={alternarOrdem}
                stickyHeader
              />
            )}
          </CardContent>
        </Card>
        {linhas.length > POR_PAGINA && (
          <Pagination
            rotulo="materiais"
            onPage={setPagina}
            paginacao={{
              pagina_atual: paginaAtual,
              total_paginas: totalPaginas,
              total_itens: linhas.length,
              tem_proxima: paginaAtual < totalPaginas,
              tem_anterior: paginaAtual > 1,
              itens_por_pagina: POR_PAGINA,
            }}
          />
        )}
        <p className="text-xs text-muted-foreground">
          A média por dia usa os últimos {dados?.janela_dias ?? 90} dias de saídas. Ajustes de inventário não contam como
          consumo. &quot;Comprar&quot; = média por dia × {alvo} dias − saldo − o que já está em ordem de compra aberta,
          arredondado para rolo ou vidro fechado.
        </p>
      </section>
    </div>
  )
}

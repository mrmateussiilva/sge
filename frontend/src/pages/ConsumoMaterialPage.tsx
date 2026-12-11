import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, ChevronDown, ClipboardCopy, PackageCheck, ShoppingCart, TrendingDown, Activity, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/ui/pagination'
import { Select } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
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

const POR_PAGINA = 12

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

const COR_FAIXA: Record<StatusConsumo, string> = {
  urgente: 'bg-destructive',
  comprar: 'bg-amber-500',
  ok: 'bg-emerald-500/60',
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

const ROTULO_CONFIANCA: Record<ConfiancaConsumo, string> = {
  alta: 'Previsão confiável',
  media: 'Previsão razoável',
  baixa: 'Poucos dados',
}

const ORDENACOES = [
  { valor: '', rotulo: 'Mais urgentes primeiro', sort: null, direction: null },
  { valor: 'produto:asc', rotulo: 'Material (A–Z)', sort: 'produto', direction: 'asc' },
  { valor: 'comprar:desc', rotulo: 'Maior quantidade a comprar', sort: 'comprar', direction: 'desc' },
  { valor: 'saldo:asc', rotulo: 'Menor saldo', sort: 'saldo', direction: 'asc' },
  { valor: 'consumo-1:desc', rotulo: 'Maior consumo no mês', sort: 'consumo-1', direction: 'desc' },
] as const

function valorOrdenavel(i: ConsumoMaterialItem, chave: string): string | number {
  switch (chave) {
    case 'produto':
      return i.descricao.toLowerCase()
    case 'saldo':
      return i.saldo
    case 'consumo-1':
      return i.consumo['1']
    case 'comprar':
      return i.comprar
    default:
      return 0
  }
}

function textoCompra(item: ConsumoMaterialItem) {
  const base = `${item.descricao}: ${qtd(item.comprar, item.unidade)}`
  return (item.embalagens ? `${base} (${item.embalagens})` : base).replace(/ /g, ' ')
}

/** Ruptura prevista: data em destaque, barra de cobertura e prazo para pedir. */
function Cobertura({ item, alvo }: { item: ConsumoMaterialItem; alvo: number }) {
  const r = item.ruptura
  const dias = r?.dias ?? item.cobertura_dias
  if (dias === null || dias === undefined) {
    return <span className="text-sm text-muted-foreground">Sem consumo recente</span>
  }
  const pct = Math.max(dias > 0 ? 4 : 0, Math.min(100, (dias / alvo) * 100))
  const intervalo =
    r?.data_cedo && r.data_tarde && r.data_cedo !== r.data_tarde
      ? `entre ${dataCurta(r.data_cedo)} e ${dataCurta(r.data_tarde)}`
      : ''
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline gap-2">
        <span className={cn('text-sm font-semibold', item.status === 'urgente' && 'text-destructive')}>
          {r?.data ? `Acaba ${dataCurta(r.data)}` : diasTexto(dias)}
        </span>
        <span className="text-xs text-muted-foreground">
          {r?.data ? `em ${diasTexto(dias)}` : 'de cobertura'}
          {intervalo && ` · ${intervalo}`}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={cn('h-full rounded-full', COR_BARRA[item.status])} style={{ width: `${pct}%` }} />
      </div>
      {atrasado(item) ? (
        <p className="flex items-center gap-1 text-xs font-semibold text-destructive">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          Pedido atrasado há {r!.atraso_dias} {r!.atraso_dias === 1 ? 'dia' : 'dias'}
        </p>
      ) : (
        item.comprar > 0 &&
        r?.limite_pedido && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            Pedir até {dataCurta(r.limite_pedido)}
          </p>
        )
      )}
    </div>
  )
}

/** Totais semanais (até 8 semanas) em barras minúsculas, com a tendência em %/semana. */
function Tendencia({ item }: { item: ConsumoMaterialItem }) {
  const r = item.ruptura
  const semanas = r?.semanas ?? []
  if (semanas.length < 2) return <span className="text-muted-foreground">—</span>
  const max = Math.max(...semanas, 1)
  const pct = r?.tendencia_pct_semana ?? 0
  const rotulo = `Consumo semanal das últimas ${semanas.length} semanas${
    pct ? `, ${pct > 0 ? 'subindo' : 'caindo'} ${numero.format(Math.abs(pct))}% por semana` : ''
  }`
  return (
    <span className="flex items-end gap-2" role="img" aria-label={rotulo} title={rotulo}>
      <span className="flex h-6 items-end gap-0.5" aria-hidden="true">
        {semanas.map((v, idx) => (
          <span
            key={idx}
            className={cn('w-1.5 rounded-sm', idx === semanas.length - 1 ? 'bg-primary' : 'bg-muted-foreground/30')}
            style={{ height: `${Math.max(10, (v / max) * 100)}%` }}
          />
        ))}
      </span>
      {Math.abs(pct) >= 1 && (
        <span className={cn('text-xs font-medium', pct > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
          {pct > 0 ? '↑' : '↓'} {numero.format(Math.abs(pct))}%/sem
        </span>
      )}
    </span>
  )
}

/** Avisos curtos da previsão (histórico curto, consumo fora do padrão). */
function Avisos({ item }: { item: ConsumoMaterialItem }) {
  if (item.confianca !== 'baixa' && !item.divergencia) return null
  return (
    <span className="mt-1.5 flex flex-wrap gap-1 font-normal">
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

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 text-sm font-medium tabular-nums">{children}</dd>
    </div>
  )
}

/** Uma linha por material: o essencial à vista, o detalhe ao expandir. */
function LinhaMaterial({
  item,
  alvo,
  aberto,
  onAlternar,
  onAplicar,
  aplicando,
}: {
  item: ConsumoMaterialItem
  alvo: number
  aberto: boolean
  onAlternar: () => void
  onAplicar: (i: ConsumoMaterialItem) => void
  aplicando: boolean
}) {
  const painel = `detalhe-${item.produto_id}`
  const minimoIgual = item.minimo !== null && item.minimo_sugerido !== null && Math.abs(item.minimo - item.minimo_sugerido) < 0.01
  return (
    <li className="relative overflow-hidden bg-card">
      <span className={cn('absolute inset-y-0 left-0 w-1', COR_FAIXA[item.status])} aria-hidden="true" />
      <div className="grid gap-x-6 gap-y-3 py-4 pl-5 pr-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.2fr)_2rem] md:items-center">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Link
              to={`/produtos/${item.produto_id}`}
              className="truncate text-sm font-semibold hover:text-primary transition-colors"
              title={item.descricao}
            >
              {item.descricao}
            </Link>
            {item.status !== 'ok' && (
              <Badge variant={item.status === 'urgente' ? 'destructive' : 'warning'} className="shrink-0">
                {ROTULO_STATUS[item.status]}
              </Badge>
            )}
          </div>
          {item.categoria && <p className="text-xs text-muted-foreground">{item.categoria}</p>}
          <Avisos item={item} />
        </div>

        <div className="flex items-baseline justify-between md:block">
          <span className="text-xs text-muted-foreground md:block">Saldo</span>
          <span className={cn('text-sm font-semibold tabular-nums', item.saldo <= 0 && 'text-destructive')}>
            {qtd(item.saldo, item.unidade)}
          </span>
        </div>

        <div>
          <Cobertura item={item} alvo={alvo} />
        </div>

        <div className="flex items-baseline justify-between md:block md:text-right">
          <span className="text-xs text-muted-foreground md:block">Comprar</span>
          {item.comprar > 0 ? (
            <div>
              <span className="text-base font-bold tabular-nums">{qtd(item.comprar, item.unidade)}</span>
              {item.embalagens && <span className="block text-xs text-muted-foreground">{item.embalagens}</span>}
            </div>
          ) : item.em_ordem > 0 ? (
            <span className="text-xs text-muted-foreground">Já pedido: {qtd(item.em_ordem, item.unidade)}</span>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="hidden h-8 w-8 md:inline-flex"
          aria-expanded={aberto}
          aria-controls={painel}
          aria-label={`${aberto ? 'Ocultar' : 'Ver'} detalhes de ${item.descricao}`}
          onClick={onAlternar}
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', aberto && 'rotate-180')} aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start md:hidden"
          aria-expanded={aberto}
          aria-controls={painel}
          aria-label={`${aberto ? 'Ocultar' : 'Ver'} detalhes de ${item.descricao}`}
          onClick={onAlternar}
        >
          {aberto ? 'Ocultar detalhes' : 'Ver detalhes'}
          <ChevronDown className={cn('ml-1 h-4 w-4 transition-transform', aberto && 'rotate-180')} aria-hidden="true" />
        </Button>
      </div>

      {aberto && (
        <div id={painel} className="border-t bg-muted/30 py-4 pl-5 pr-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
            <Dado rotulo="Último mês">{qtd(item.consumo['1'], item.unidade)}</Dado>
            <Dado rotulo="6 meses">{qtd(item.consumo['6'], item.unidade)}</Dado>
            <Dado rotulo="12 meses">{qtd(item.consumo['12'], item.unidade)}</Dado>
            <Dado rotulo="Média por dia">{qtd(item.media_diaria, item.unidade)}</Dado>
            <Dado rotulo="Tendência semanal">
              <Tendencia item={item} />
            </Dado>
          </dl>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-3">
            <div className="text-sm">
              <p className="text-xs text-muted-foreground">
                Estoque mínimo · prazo de entrega {item.prazo_dias} dias · {ROTULO_CONFIANCA[item.confianca].toLowerCase()}
              </p>
              {item.minimo_sugerido === null ? (
                <p className="font-medium">Sem consumo para sugerir um mínimo.</p>
              ) : (
                <p className="font-medium tabular-nums">
                  Atual {item.minimo === null ? 'não definido' : qtd(item.minimo, item.unidade)}
                  <span className="mx-2 text-muted-foreground">→</span>
                  Sugerido {qtd(item.minimo_sugerido, item.unidade)}
                </p>
              )}
            </div>
            {item.minimo_sugerido !== null && !minimoIgual && (
              <Button
                size="sm"
                variant="outline"
                disabled={aplicando}
                onClick={() => onAplicar(item)}
                aria-label={`Aplicar mínimo sugerido de ${item.descricao}`}
              >
                Aplicar mínimo sugerido
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

interface Painel {
  valor: FiltroStatus
  rotulo: string
  total: number
  icone: React.ReactNode
  tom: string
}

export function ConsumoMaterialPage() {
  const queryClient = useQueryClient()
  const { page: pagina, sort, direction, setPage: setPagina, update, searchParams } = useTableState()
  const busca = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))
  const situacao = searchParams.get('situacao')
  const FILTROS_VALIDOS: FiltroStatus[] = ['urgente', 'comprar', 'ok', 'atrasado', 'anormal']
  const filtro: FiltroStatus = FILTROS_VALIDOS.find((f) => f === situacao) ?? 'todos'
  const categoria = searchParams.get('categoria') || ''
  const ordem = useMemo<{ chave: string; direcao: 'asc' | 'desc' } | null>(
    () => (sort ? { chave: sort, direcao: direction === 'asc' ? 'asc' : 'desc' } : null),
    [sort, direction],
  )
  const [abertos, setAbertos] = useState<ReadonlySet<number>>(new Set())
  const alternar = (id: number) =>
    setAbertos((atual) => {
      const novo = new Set(atual)
      if (!novo.delete(id)) novo.add(id)
      return novo
    })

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
  const produtos = useMemo(() => dados?.produtos ?? [], [dados])

  const categorias = useMemo(
    () => Array.from(new Set(produtos.map((i) => i.categoria).filter(Boolean))).sort(),
    [produtos],
  )

  const paraComprar = useMemo(() => produtos.filter((i) => i.comprar > 0), [produtos])

  const linhas = useMemo(() => {
    const termo = busca.value.trim().toLowerCase()
    const filtradas = produtos.filter(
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
  }, [produtos, busca.value, filtro, categoria, ordem])

  const totalPaginas = Math.max(1, Math.ceil(linhas.length / POR_PAGINA))
  const paginaAtual = Math.min(pagina, totalPaginas)
  const visiveis = linhas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA)

  const periodosIncompletos = (dados?.periodos ?? []).filter((p) => !p.completo)
  const incompleto = (meses: number) => periodosIncompletos.some((p) => p.meses === meses)

  const copiarLista = async () => {
    const texto = [`Lista de compras (${alvo} dias à frente):`, ...paraComprar.map((i) => `- ${textoCompra(i)}`)].join('\n')
    try {
      await navigator.clipboard.writeText(texto)
      toast.success('Lista de compras copiada!')
    } catch {
      toast.error('Não foi possível copiar a lista.')
    }
  }

  const contagem = (s: StatusConsumo) => produtos.filter((i) => i.status === s).length
  const PAINEIS: Painel[] = [
    { valor: 'urgente', rotulo: 'Urgentes', total: contagem('urgente'), icone: <AlertTriangle className="h-4 w-4" />, tom: 'text-destructive' },
    { valor: 'atrasado', rotulo: 'Pedido atrasado', total: produtos.filter(atrasado).length, icone: <CalendarClock className="h-4 w-4" />, tom: 'text-destructive' },
    { valor: 'comprar', rotulo: 'Comprar', total: contagem('comprar'), icone: <ShoppingCart className="h-4 w-4" />, tom: 'text-amber-600 dark:text-amber-400' },
    { valor: 'anormal', rotulo: 'Consumo anormal', total: produtos.filter((i) => i.divergencia === 'alta').length, icone: <Activity className="h-4 w-4" />, tom: 'text-amber-600 dark:text-amber-400' },
    { valor: 'ok', rotulo: 'Em dia', total: contagem('ok'), icone: <CheckCircle2 className="h-4 w-4" />, tom: 'text-emerald-600 dark:text-emerald-400' },
  ]
  const valorOrdenacao = ordem ? `${ordem.chave}:${ordem.direcao}` : ''

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">Consumo de Material</h1>
          <p className="text-sm text-muted-foreground">
            O que está acabando, quando pedir e quanto comprar para manter {alvo} dias de material à frente.
          </p>
        </div>
        <Button variant="outline" onClick={copiarLista} disabled={paraComprar.length === 0} className="gap-2">
          <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
          Copiar lista
        </Button>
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

      <section aria-label="Situação do estoque" className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {PAINEIS.map((p) => {
          const ativo = filtro === p.valor
          return (
            <button
              key={p.valor}
              type="button"
              aria-pressed={ativo}
              onClick={() => update({ situacao: ativo ? null : p.valor })}
              className={cn(
                'rounded-lg border bg-card p-3 text-left shadow-sm transition-colors hover:bg-accent',
                ativo && 'border-primary ring-1 ring-primary',
              )}
            >
              <span className={cn('flex items-center gap-1.5 text-xs font-medium', p.tom)}>
                {p.icone}
                {p.rotulo}
              </span>
              <span className="mt-1 block text-2xl font-bold tabular-nums">{consulta.isLoading ? '–' : p.total}</span>
            </button>
          )
        })}
      </section>

      <section aria-labelledby="titulo-totais">
        <h2 id="titulo-totais" className="sr-only">
          Totais consumidos
        </h2>
        <Card>
          <CardContent className="grid gap-4 p-4 sm:grid-cols-3 sm:divide-x">
            {PERIODOS.map((p) => {
              const totais = (dados?.totais ?? []).filter((t) => t.consumo[p.chave] > 0)
              return (
                <div key={p.chave} className="space-y-1 sm:px-4 sm:first:pl-0 sm:last:pr-0">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-medium text-muted-foreground">{p.titulo}</p>
                    {incompleto(p.meses) && <Badge variant="outline">dados parciais</Badge>}
                  </div>
                  {consulta.isLoading ? (
                    <div className="h-7 animate-pulse rounded bg-muted" />
                  ) : totais.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhuma saída no período.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
                      {totais.map((t) => (
                        <li key={t.unidade} className="text-lg font-bold tabular-nums">
                          {qtd(t.consumo[p.chave], t.unidade)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="titulo-materiais" className="space-y-4">
        <h2 id="titulo-materiais" className="sr-only">
          Todos os materiais
        </h2>

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <SearchInput
            aria-label="Buscar material"
            placeholder="Buscar material ou categoria"
            value={busca.value}
            onChange={(e) => busca.onChange(e.target.value)}
            wrapperClassName="lg:w-72"
          />
          {categorias.length > 1 && (
            <Select
              aria-label="Filtrar por categoria"
              value={categoria}
              onChange={(e) => update({ categoria: e.target.value })}
              wrapperClassName="lg:w-48"
            >
              <option value="">Todas as categorias</option>
              {categorias.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
          <Select
            aria-label="Ordenar por"
            value={valorOrdenacao}
            onChange={(e) => {
              const o = ORDENACOES.find((x) => x.valor === e.target.value)
              update({ sort: o?.sort ?? null, direction: o?.direction ?? null })
            }}
            wrapperClassName="lg:ml-auto lg:w-60"
          >
            {ORDENACOES.map((o) => (
              <option key={o.valor} value={o.valor}>
                {o.rotulo}
              </option>
            ))}
          </Select>
        </div>

        <Card>
          <CardContent className="p-0">
            {consulta.isError ? (
              <QueryError error={consulta.error} onRetry={() => consulta.refetch()} />
            ) : consulta.isLoading ? (
              <TableSkeleton rows={6} columns={4} />
            ) : produtos.length === 0 ? (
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
              <>
                <div
                  className="hidden gap-x-6 border-b bg-muted/40 py-2 pl-5 pr-4 text-xs font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_minmax(0,1.2fr)_2rem]"
                  aria-hidden="true"
                >
                  <span>Material</span>
                  <span>Saldo</span>
                  <span>Ruptura prevista</span>
                  <span className="text-right">Comprar</span>
                  <span />
                </div>
                <ul className="divide-y" aria-label="Consumo de material por produto">
                  {visiveis.map((i) => (
                    <LinhaMaterial
                      key={i.produto_id}
                      item={i}
                      alvo={alvo}
                      aberto={abertos.has(i.produto_id)}
                      onAlternar={() => alternar(i.produto_id)}
                      onAplicar={aplicar}
                      aplicando={aplicarMinimo.isPending}
                    />
                  ))}
                </ul>
              </>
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

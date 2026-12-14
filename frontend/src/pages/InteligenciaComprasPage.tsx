import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChartNoAxesCombined } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { useTableState } from '@/hooks/useTableState'
import { useSearchInput } from '@/hooks/useSearchInput'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState } from '@/components/common/QueryStates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/ui/data-table'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { NumberInput } from '@/components/ui/number-input'
import { Pagination } from '@/components/ui/pagination'
import { SearchInput } from '@/components/ui/search-input'
import { Select } from '@/components/ui/select'

const acoes = ['Urgente', 'Conferir ordem', 'Comprar', 'Revisar', 'Excesso', 'Manter'] as const
type Acao = (typeof acoes)[number]
type Plano = {
  id: number
  descricao: string
  unidade: string
  fornecedor: string
  classe: string
  acao: Acao
  motivo: string
  comprar: number
  embalagens: string
  fisico: number
  reservado: number
  lote: number
  livre: number
  prazo: number
  confirmado: number
  em_prazo: number
  incerto: number
  pendente: number
  projetado: number
  alvo: number
  minimo: number
  seguranca: number
  ponto: number
  media: number
  frequencia: number
  dias: number
  cv: number | null
  cobertura: number | null
  ruptura: string | null
  limite: string | null
  ultima: string | null
  modelo: string
  confianca: string
  wape: number | null
  amostras: number
  erros: Record<string, number>
  historico: number[]
  projecoes: Record<string, number>
  resultados: {
    inicio: string
    previsto: number
    real: number
    erro: number
    modelo: string
    unidade: string
  }[]
  ordens: { id: number; status: string; quantidade: number; entrega: string | null }[]
}
const url = '/api/v1/inteligencia-compras/'
const fmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 })
const data = (s: string | null) => (s ? s.split('-').reverse().join('/') : '—')
const qtd = (v: number, p: Plano) => fmt.format(v) + ' ' + p.unidade
const tom = {
  Urgente: 'danger',
  Comprar: 'warning',
  Manter: 'success',
  Revisar: 'outline',
  Excesso: 'secondary',
  'Conferir ordem': 'warning',
} as const
const colunas: Column<Plano>[] = [
  {
    key: 'material',
    header: 'Material',
    mobile: 'primary',
    cell: (p) => (
      <>
        <strong>{p.descricao}</strong>
        <div className="text-xs text-muted-foreground">{p.fornecedor}</div>
      </>
    ),
  },
  { key: 'perfil', header: 'Classe', cell: (p) => <Badge variant="outline">{p.classe}</Badge> },
  { key: 'livre', header: 'Livre', numeric: true, cell: (p) => qtd(p.livre, p) },
  { key: 'ponto', header: 'Ponto de pedido', numeric: true, cell: (p) => qtd(p.ponto, p) },
  { key: 'limite', header: 'Pedir até', cell: (p) => data(p.limite) },
  { key: 'acao', header: 'Ação', cell: (p) => <Badge variant={tom[p.acao]}>{p.acao}</Badge> },
  {
    key: 'comprar',
    header: 'Comprar',
    numeric: true,
    cell: (p) => <strong>{p.comprar ? qtd(p.comprar, p) : '—'}</strong>,
  },
]

function Detalhe({ p, fechar, editar }: { p: Plano; fechar: () => void; editar: boolean }) {
  const client = useQueryClient()
  const [reserva, setReserva] = useState(String(p.reservado))
  const [lote, setLote] = useState(String(p.lote))
  const [entregas, setEntregas] = useState<Record<number, string>>({})
  const salvar = useMutation({
    mutationFn: () => api.post(url + p.id + '/', { reservado: reserva, lote_minimo: lote, entregas }),
    onSuccess: () => {
      for (const key of ['inteligencia', 'consumo-material', 'reposicao', 'ordens'])
        void client.invalidateQueries({ queryKey: [key] })
      toast.success('Planejamento atualizado')
      fechar()
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Não foi possível salvar.')),
  })
  const indicadores = {
    Físico: p.fisico,
    Reserva: p.reservado,
    Livre: p.livre,
    'Chega no prazo': p.em_prazo,
    Projetado: p.projetado,
    Segurança: p.seguranca,
    'Mínimo cadastrado': p.minimo,
    'Ponto de pedido': p.ponto,
    Meta: p.alvo,
    'Aprovado com data': p.confirmado,
    'A confirmar': p.incerto,
    Pendente: p.pendente,
  }
  const barras = [...p.historico, p.projecoes[7]]
  const max = Math.max(1, ...barras)
  return (
    <Modal
      isOpen
      onClose={fechar}
      title={p.descricao}
      description={p.fornecedor + ' · ' + p.classe}
      maxWidth="2xl"
    >
      <div className="space-y-5 text-sm">
        <section className="rounded-lg bg-muted p-4 space-y-2">
          <div className="flex justify-between">
            <Badge variant={tom[p.acao]}>{p.acao}</Badge>
            <strong>{p.comprar ? qtd(p.comprar, p) + ' ' + p.embalagens : 'Sem compra adicional'}</strong>
          </div>
          <p>{p.motivo}</p>
          <p>
            Prazo de {p.prazo} dias · Pedir até {data(p.limite)} · Falta prevista em {data(p.ruptura)}
          </p>
        </section>
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Object.entries(indicadores).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-semibold tabular-nums">{qtd(v, p)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          Projetado = livre + entregas aprovadas dentro do prazo. Todas as ordens abertas reduzem a compra
          adicional. Confira as pendentes, atrasadas ou sem data.
        </p>
        <section className="space-y-2">
          <h3 className="font-semibold">Consumo semanal em {p.unidade}</h3>
          <div className="flex h-28 gap-1 items-end border-b">
            {barras.map((v, i) => {
              const futuro = i === barras.length - 1
              const label = (futuro ? 'Próximos 7 dias' : 'Semana ' + (i + 1)) + ' · ' + qtd(v, p)
              return (
                <div
                  key={i}
                  role="img"
                  aria-label={label}
                  title={label}
                  className={'flex-1 rounded-t ' + (futuro ? 'bg-primary' : 'bg-primary/30')}
                  style={{ height: Math.max(1, (v / max) * 100) + '%' }}
                />
              )
            })}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{p.historico.length} semanas anteriores</span>
            <span>Previsão de 7 dias</span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 pt-2">
            {Object.entries(p.projecoes).map(([d, v]) => (
              <div key={d} className="rounded-md border p-2 text-xs">
                {d} dias<strong className="block mt-1">{qtd(v, p)}</strong>
              </div>
            ))}
          </div>
        </section>
        <section>
          <h3 className="font-semibold">
            {p.modelo} · {qtd(p.media, p)}/dia
          </h3>
          <p>
            Saídas em {p.frequencia} de {p.dias} dias · Última saída {data(p.ultima)}
          </p>
          <p>
            Confiança do histórico {p.confianca} · Variação semanal{' '}
            {p.cv === null ? 'indefinida' : fmt.format(p.cv * 100) + '%'}
          </p>
          {p.wape === null ? (
            <p>Dados insuficientes para medir o erro.</p>
          ) : (
            <details className="mt-2">
              <summary className="cursor-pointer text-primary">
                Erro de {fmt.format(p.wape)}% em {p.amostras} semanas de teste
              </summary>
              <p className="text-xs mt-2">Erro absoluto médio por semana</p>
              {Object.entries(p.erros)
                .sort((a, b) => a[1] - b[1])
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <span>{k}</span>
                    <span>{qtd(v, p)}</span>
                  </div>
                ))}
            </details>
          )}
        </section>
        <details>
          <summary className="cursor-pointer font-semibold">Previsão × consumo real</summary>
          {p.resultados.length === 0 && <p>Aguardando a primeira semana completa de acompanhamento.</p>}
          {p.resultados.map((r) => (
            <div className="border-b py-2" key={r.inicio}>
              Semana de {data(r.inicio)} · {r.modelo}
              <br />
              Previsto {fmt.format(r.previsto)} · Real {fmt.format(r.real)} · Erro absoluto{' '}
              {fmt.format(r.erro)} {r.unidade}
            </div>
          ))}
        </details>
        <form
          className="border-t pt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (editar) salvar.mutate()
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <label>
              Reserva ({p.unidade})
              <NumberInput required disabled={!editar} value={reserva} onValueChange={setReserva} />
            </label>
            <label>
              Lote mínimo ({p.unidade})
              <NumberInput required disabled={!editar} value={lote} onValueChange={setLote} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Libere a reserva manualmente após o uso. Ela não impede saídas. A data de entrega vale para a
            ordem inteira.
          </p>
          {p.ordens.map((o) => (
            <label key={o.id} className="block">
              Entrega da ordem #{o.id} · {o.status} · {qtd(o.quantidade, p)}
              <Input
                type="date"
                disabled={!editar}
                value={entregas[o.id] ?? o.entrega ?? ''}
                onChange={(e) => setEntregas({ ...entregas, [o.id]: e.target.value })}
              />
            </label>
          ))}
          {editar && (
            <Button type="submit" disabled={salvar.isPending}>
              Salvar planejamento
            </Button>
          )}
        </form>
      </div>
    </Modal>
  )
}

export function InteligenciaComprasPage() {
  const { user } = useAuth()
  const { page, searchParams, setPage, update } = useTableState()
  const busca = useSearchInput(searchParams.get('q') || '', (q) => update({ q }))
  const filtro = searchParams.get('acao') || ''
  const classe = searchParams.get('classe') || ''
  const [aberto, setAberto] = useState<number>()
  const consulta = useQuery({ queryKey: ['inteligencia'], queryFn: () => api.get<{ itens: Plano[] }>(url) })
  const itens = consulta.data?.itens ?? []
  const selecionado = itens.find((p) => p.id === aberto)
  const linhas = itens
    .filter(
      (p) =>
        (!filtro || p.acao === filtro) &&
        (!classe || p.classe === classe) &&
        (p.descricao + ' ' + p.fornecedor).toLowerCase().includes(busca.value.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        acoes.indexOf(a.acao) - acoes.indexOf(b.acao) ||
        (a.cobertura ?? Infinity) - (b.cobertura ?? Infinity),
    )
  const paginas = Math.max(1, Math.ceil(linhas.length / 15))
  const atual = Math.min(page, paginas)
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap justify-between gap-3 items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inteligência de Compras</h1>
          <p className="text-sm text-muted-foreground">
            Selecione um material para ver a previsão e ajustar reservas e entregas.
          </p>
        </div>
        <Link className="text-sm font-medium text-primary hover:underline" to="/reposicao">
          Ver compras por fornecedor →
        </Link>
      </header>
      {consulta.isError ? (
        <QueryError error={consulta.error} onRetry={() => consulta.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            {acoes.map((a) => (
              <button
                key={a}
                aria-pressed={filtro === a}
                className="rounded-xl border bg-card p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5"
                onClick={() => update({ acao: filtro === a ? '' : a })}
              >
                <Badge variant={tom[a]}>{a}</Badge>
                <span className="mt-2 block text-2xl font-semibold tabular-nums">
                  {consulta.isLoading ? '…' : itens.filter((p) => p.acao === a).length}
                </span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <SearchInput
              wrapperClassName="flex-1 min-w-48"
              aria-label="Buscar material ou fornecedor"
              placeholder="Material ou fornecedor"
              value={busca.value}
              onChange={(e) => busca.onChange(e.target.value)}
            />
            <div>
              <Select aria-label="Classe" value={classe} onChange={(e) => update({ classe: e.target.value })}>
                <option value="">Todas as classes</option>
                {[...new Set(itens.map((p) => p.classe))].sort().map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </div>
          </div>
          <DataTable
            ariaLabel="Planejamento de compras"
            rows={linhas.slice((atual - 1) * 15, atual * 15)}
            columns={colunas}
            rowKey={(p) => p.id}
            loading={consulta.isLoading}
            onRowClick={(p) => setAberto(p.id)}
            empty={
              <EmptyState
                icon={ChartNoAxesCombined}
                title="Nenhum material encontrado"
                description="Confira os filtros e o cadastro de materiais."
              />
            }
          />
          <Pagination
            onPage={setPage}
            rotulo="materiais"
            paginacao={{
              pagina_atual: atual,
              total_paginas: paginas,
              total_itens: linhas.length,
              tem_proxima: atual < paginas,
              tem_anterior: atual > 1,
              itens_por_pagina: 15,
            }}
          />
          <p className="text-xs text-muted-foreground">
            ABC compara volume na mesma unidade. XYZ mede variação semanal, de estável a irregular. O símbolo
            ? indica histórico insuficiente. Dias sem estoque podem reduzir a previsão.
          </p>
        </>
      )}
      {selecionado && (
        <Detalhe
          key={selecionado.id}
          p={selecionado}
          editar={!!user?.permissoes?.operacional}
          fechar={() => setAberto(undefined)}
        />
      )}
    </div>
  )
}

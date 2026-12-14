import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart3,
  ChevronRight,
  Download,
  FileText,
  List,
  PackagePlus,
  RefreshCw,
  Settings2,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { useDebounce } from '@/hooks/useDebounce'
import { useTableState } from '@/hooks/useTableState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { SearchInput } from '@/components/ui/search-input'
import { Pagination } from '@/components/ui/pagination'
import { DataTable, type Column } from '@/components/ui/data-table'
import { EmptyState, FetchingBar } from '@/components/common/QueryStates'
import { QueryError } from '@/components/common/QueryError'
import { OmieConfigModal } from '@/components/omie/OmieConfigModal'
import { OmieImportarModal } from '@/components/omie/OmieImportarModal'
import { AnaliseNotas } from '@/components/omie/AnaliseNotas'
import { EstadoNota, NotaDetalhes } from '@/components/omie/NotaDetalhes'
import {
  dataOrdenavel,
  exportarCSV,
  formatarCNPJ,
  fornecedor,
  reais,
  situacao,
} from '@/components/omie/notas'
import type { OmieNotasResponse, NotaOmie, OmieConfigResponse, OmieSyncResponse } from '@/types'

const periodos = [7, 15, 30, 60, 90, 0]
const filtros = ['Todas', 'Pendentes', 'Importadas', 'Incompletas']
const tamanho = 15
function comparar(a: NotaOmie, b: NotaOmie, campo: string) {
  switch (campo) {
    case 'valor':
      return a.valor_total - b.valor_total
    case 'fornecedor':
      return fornecedor(a).localeCompare(fornecedor(b), 'pt-BR')
    case 'numero':
      return String(a.numero_nfe).localeCompare(String(b.numero_nfe), 'pt-BR', { numeric: true })
    default:
      return dataOrdenavel(a.data_emissao).localeCompare(dataOrdenavel(b.data_emissao))
  }
}
export function NotasFiscaisPage() {
  const { user } = useAuth()
  const operacional = !!user?.permissoes?.operacional
  const client = useQueryClient()
  const { page, setPage, searchParams, update, sort, direction, setSort } = useTableState({
    defaultSort: 'data',
    defaultDirection: 'desc',
  })
  const [configurar, setConfigurar] = useState(false)
  const [detalhe, setDetalhe] = useState<NotaOmie | null>(null)
  const [importar, setImportar] = useState<NotaOmie | null>(null)
  const busca = searchParams.get('busca') || ''
  const q = useDebounce(busca.trim(), 350)
  const diasParam = Number(searchParams.get('dias') ?? 30)
  const dias = periodos.includes(diasParam) ? diasParam : 30
  const inicio = searchParams.get('data_inicio') || ''
  const fim = searchParams.get('data_fim') || ''
  const personalizado = dias === 0
  const aviso = personalizado
    ? !inicio || !fim
      ? 'Informe as duas datas.'
      : fim < inicio
        ? 'A data final deve ser igual ou posterior à inicial.'
        : ''
    : ''
  const filtro = filtros.find((f) => f === searchParams.get('situacao')) || 'Todas'
  const analise = searchParams.get('aba') === 'analise'
  const periodo: Record<string, string> = personalizado
    ? { data_inicio: inicio, data_fim: fim }
    : { dias: String(dias) }
  const { data: config } = useQuery({
    queryKey: ['omie-config'],
    queryFn: () => api.get<OmieConfigResponse>('/api/v1/omie/configuracao/'),
    staleTime: 30000,
  })
  const notasQuery = useQuery({
    queryKey: ['omie-notas', periodo, q],
    queryFn: () =>
      api.get<OmieNotasResponse>(
        '/api/v1/omie/notas/?' + new URLSearchParams(q ? { ...periodo, q } : periodo),
      ),
    placeholderData: keepPreviousData,
    enabled: !aviso,
    staleTime: 300000,
    refetchOnWindowFocus: false,
  })
  const sync = useMutation({
    mutationFn: () =>
      api.post<OmieSyncResponse>('/api/v1/omie/sincronizar/', personalizado ? periodo : { dias }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.error(res.mensagem || 'Falha na sincronização.')
        return
      }
      toast.success(res.mensagem || 'Notas sincronizadas.')
      for (const key of ['omie-notas', 'omie-config']) void client.invalidateQueries({ queryKey: [key] })
    },
    onError: (e) => toast.error(getErrorMessage(e, 'Falha ao sincronizar com a Omie.')),
  })
  const atualizando = notasQuery.isFetching || sync.isPending || q !== busca.trim()
  const todas = aviso ? [] : (notasQuery.data?.notas ?? [])
  const contagens = filtros.map((_, i) =>
    i ? todas.filter((n) => situacao(n) + 's' === filtros[i]).length : todas.length,
  )
  const notas = todas
    .filter((n) => filtro === 'Todas' || situacao(n) + 's' === filtro)
    .sort((a, b) => (direction === 'asc' ? 1 : -1) * comparar(a, b, sort))
  const total = notas.reduce((a, n) => a + Math.round(n.valor_total * 100), 0) / 100
  const fornecedores = new Set(
    notas.map((n) => n.fornecedor_cnpj || n.fornecedor_nome || n.fornecedor_razao).filter(Boolean),
  ).size
  const paginas = Math.max(1, Math.ceil(notas.length / tamanho))
  const pagina = Math.min(paginas, page)
  const limpar = () =>
    update({
      dias: null,
      data_inicio: null,
      data_fim: null,
      busca: null,
      situacao: null,
      sort: null,
      direction: null,
    })
  const colunas: Column<NotaOmie>[] = [
    {
      key: 'numero',
      header: 'NF-e',
      sortKey: 'numero',
      mobile: 'primary',
      cell: (n) => (
        <div className="whitespace-nowrap">
          <span className="font-semibold text-primary">{n.numero_nfe || 'S/N'}</span>
          <div className="text-xs text-muted-foreground">Série {n.serie || '—'}</div>
        </div>
      ),
      mobileCell: (n) => (
        <div className="flex justify-between gap-2">
          <span>
            NF-e {n.numero_nfe || 'S/N'} · Série {n.serie || '—'}
          </span>
          <EstadoNota nota={n} />
        </div>
      ),
    },
    {
      key: 'fornecedor',
      header: 'Fornecedor',
      sortKey: 'fornecedor',
      mobile: 'primary',
      cell: (n) => (
        <div className="md:max-w-[18vw] xl:max-w-[22vw]">
          <p className="truncate font-medium" title={fornecedor(n)}>
            {fornecedor(n)}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">{formatarCNPJ(n.fornecedor_cnpj)}</p>
        </div>
      ),
    },
    {
      key: 'data',
      header: 'Emissão',
      sortKey: 'data',
      mobileCell: (n) => (
        <span>
          {n.data_emissao} · {n.itens?.length ?? 0} {n.itens?.length === 1 ? 'item' : 'itens'}
        </span>
      ),
      cell: (n) => <span className="tabular-nums">{n.data_emissao || '—'}</span>,
    },
    {
      key: 'itens',
      header: 'Itens',
      mobile: 'hidden',
      numeric: true,
      className: 'hidden xl:table-cell',
      cell: (n) => n.itens?.length ?? 0,
    },
    {
      key: 'valor',
      header: 'Total',
      sortKey: 'valor',
      numeric: true,
      cell: (n) => (
        <span className="valor-sensivel font-semibold whitespace-nowrap">{reais(n.valor_total)}</span>
      ),
    },
    { key: 'situacao', header: 'Estoque', mobile: 'hidden', cell: (n) => <EstadoNota nota={n} /> },
    {
      key: 'acoes',
      header: <span className="sr-only">Ações</span>,
      align: 'right',
      mobile: 'actions',
      cell: (n) => (
        <div className="flex items-center justify-end gap-1">
          {operacional && situacao(n) === 'Pendente' && (
            <Button
              disabled={atualizando}
              variant="outline"
              size="sm"
              onClick={() => setImportar(n)}
              aria-label={'Importar NF-e ' + n.numero_nfe}
            >
              <PackagePlus />
              <span className="md:hidden xl:inline">Importar</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="md:px-1"
            aria-label={'Ver detalhes da NF-e ' + n.numero_nfe}
            onClick={() => setDetalhe(n)}
          >
            <span className="md:hidden">Detalhes</span>
            <ChevronRight />
          </Button>
        </div>
      ),
    },
  ]
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notas fiscais de entrada</h1>
          <p className="mt-1 text-xs text-muted-foreground" title={config?.ultimo_sync_status}>
            Omie ·{' '}
            {config?.ultimo_sync_em
              ? 'Última sincronização em ' + config.ultimo_sync_em
              : config?.configurado === false
                ? 'Integração não configurada'
                : 'NF-e de fornecedores'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {config?.is_admin && (
            <Button
              variant="outline"
              size="icon"
              title="Configurar Omie"
              aria-label="Configurar Omie"
              onClick={() => setConfigurar(true)}
            >
              <Settings2 />
            </Button>
          )}
          <Button
            variant="outline"
            aria-label="Exportar CSV"
            disabled={!notas.length || atualizando}
            onClick={() => exportarCSV(notas)}
          >
            <Download />
            <span className="hidden sm:inline">Exportar</span> CSV
          </Button>
          {operacional && (
            <Button
              disabled={atualizando || !!aviso || config?.configurado === false}
              onClick={() => sync.mutate()}
            >
              <RefreshCw className={sync.isPending ? 'animate-spin' : ''} />
              {sync.isPending ? 'Sincronizando…' : 'Sincronizar'}
            </Button>
          )}
        </div>
      </header>
      <section className="rounded-xl border bg-card shadow-sm overflow-hidden">
        <div className="flex flex-wrap gap-2 items-center p-4">
          <SearchInput
            wrapperClassName="basis-full min-w-0 sm:flex-1 sm:min-w-[16rem]"
            aria-label="Buscar notas fiscais"
            placeholder="NF-e, fornecedor, produto"
            title="Busque também por CNPJ, chave de acesso ou código do produto"
            value={busca}
            onChange={(e) => update({ busca: e.target.value })}
          />
          <Select
            wrapperClassName="w-auto max-sm:flex-1 max-sm:min-w-0"
            className="max-sm:text-xs max-sm:px-2 max-sm:pr-6"
            aria-label="Período"
            value={dias}
            onChange={(e) => update({ dias: e.target.value })}
          >
            {periodos.map((d) => (
              <option key={d} value={d}>
                {d ? 'Últimos ' + d + ' dias' : 'Personalizado'}
              </option>
            ))}
          </Select>
          <div className="flex items-center rounded-lg bg-muted p-1">
            {['Notas', 'Análise'].map((nome, i) => (
              <button
                key={nome}
                aria-pressed={analise === !!i}
                onClick={() => update({ aba: i ? 'analise' : null }, { keepPage: true })}
                className="flex min-h-8 items-center gap-1.5 rounded-md px-1.5 sm:px-3 text-xs font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
              >
                {i ? (
                  <BarChart3 size={15} className="hidden min-[400px]:block" />
                ) : (
                  <List size={15} className="hidden min-[400px]:block" />
                )}
                {nome}
              </button>
            ))}
          </div>
        </div>
        {personalizado && (
          <div className="px-4 pb-3 flex flex-wrap gap-3 text-xs items-end">
            <label>
              De
              <Input type="date" value={inicio} onChange={(e) => update({ data_inicio: e.target.value })} />
            </label>
            <label>
              Até
              <Input type="date" value={fim} onChange={(e) => update({ data_fim: e.target.value })} />
            </label>
            {aviso && (
              <p role="alert" className="pb-2 text-muted-foreground">
                {aviso}
              </p>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 sm:flex sm:gap-4 px-3 sm:px-4 border-t bg-muted/20">
          {filtros.map((f, i) => (
            <button
              key={f}
              aria-pressed={filtro === f}
              aria-label={notasQuery.isLoading ? f : f + " " + contagens[i]}
              onClick={() => update({ situacao: i ? f : null })}
              className="inline-flex items-center justify-between gap-1 px-2 sm:px-0 sm:gap-2 border-b-2 border-transparent py-2 sm:py-3 text-xs sm:text-sm font-medium text-muted-foreground aria-pressed:text-primary aria-pressed:border-primary hover:text-foreground"
            >
              {f}
              <span
                className={
                  'text-xs tabular-nums rounded-full px-2 py-0.5 ' +
                  (i === 1 && contagens[i]
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                    : 'bg-muted')
                }
              >
                {notasQuery.isLoading ? '…' : contagens[i]}
              </span>
            </button>
          ))}
        </div>
        <FetchingBar active={atualizando} />
        {!aviso &&
          (notasQuery.isError ? (
            <QueryError error={notasQuery.error} onRetry={() => notasQuery.refetch()} />
          ) : (
            <>
              {!notasQuery.isLoading && !!notas.length && (
                <dl className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4 border-b px-4 py-3 sm:px-5 sm:py-4 tabular-nums">
                  {['Valor das notas', 'Notas fiscais', 'Fornecedores', 'Média por nota'].map((label, i) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd
                        className={
                          'mt-1 text-lg font-semibold tracking-tight break-words ' +
                          (i === 0 || i === 3 ? 'valor-sensivel ' : '') +
                          (i === 0 ? 'text-primary' : '')
                        }
                      >
                        {[reais(total), notas.length, fornecedores, reais(total / notas.length)][i]}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {analise && notas.length > 0 ? (
                <AnaliseNotas notas={notas} />
              ) : (
                <DataTable
                  columns={colunas}
                  rows={notas.slice((pagina - 1) * tamanho, pagina * tamanho)}
                  ariaLabel="Notas fiscais"
                  rowKey={(n) =>
                    n.id_receb || n.chave_nfe || [n.numero_nfe, n.serie, n.fornecedor_cnpj].join('-')
                  }
                  sort={sort}
                  direction={direction}
                  onSort={setSort}
                  onRowClick={setDetalhe}
                  loading={notasQuery.isLoading}
                  empty={
                    <EmptyState
                      icon={FileText}
                      title="Nenhuma nota encontrada"
                      description="Confira o período, a busca e a situação selecionada."
                      action={
                        <Button variant="outline" size="sm" onClick={limpar}>
                          Limpar filtros
                        </Button>
                      }
                    />
                  }
                />
              )}
            </>
          ))}
      </section>
      {!analise && (
        <Pagination
          rotulo="notas"
          onPage={setPage}
          paginacao={{
            pagina_atual: pagina,
            total_paginas: paginas,
            total_itens: notas.length,
            tem_proxima: pagina < paginas,
            tem_anterior: pagina > 1,
            itens_por_pagina: tamanho,
          }}
        />
      )}
      {detalhe && (
        <NotaDetalhes
          nota={detalhe}
          fechar={() => setDetalhe(null)}
          importar={
            operacional && !atualizando
              ? () => {
                  setImportar(detalhe)
                  setDetalhe(null)
                }
              : undefined
          }
        />
      )}
      {configurar && <OmieConfigModal isOpen onClose={() => setConfigurar(false)} />}
      {importar && <OmieImportarModal nota={importar} isOpen onClose={() => setImportar(null)} />}
    </div>
  )
}

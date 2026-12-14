import { useState, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ArrowRight, CheckCircle2, Loader2, Package, Search } from 'lucide-react'
import { fornecedor, reais } from './notas'
import { prepararItens, pendencia, entrada, type ItemFormState } from './conciliacao'
import { EditarItem } from './EditarItem'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import type {
  NotaOmie,
  ImportarNotaPayload,
  OpcoesProduto,
  DeParaResponse,
  OrdensPendentesResponse,
} from '@/types'

interface OmieImportarModalProps {
  nota: NotaOmie | null
  isOpen: boolean
  onClose: () => void
  onSuccess?: () => void
}

export function OmieImportarModal({ nota, isOpen, onClose, onSuccess }: OmieImportarModalProps) {
  // Busca opções de produtos (tipos, unidades, lista completa de produtos)
  const {
    data: opcoes,
    isError,
    refetch,
  } = useQuery<OpcoesProduto>({
    queryKey: ['produtos-opcoes'],
    queryFn: () => api.get<OpcoesProduto>('/api/v1/produtos/opcoes/'),
    enabled: isOpen,
    staleTime: 1000 * 60 * 5,
  })

  // Memória de De-Para deste fornecedor
  const {
    data: deParaData,
    isLoading: buscando,
    isError: erroMapa,
  } = useQuery<DeParaResponse>({
    queryKey: ['omie-depara', nota?.fornecedor_cnpj],
    queryFn: () => api.get<DeParaResponse>(`/api/v1/omie/depara/?cnpj=${nota?.fornecedor_cnpj || ''}`),
    enabled: isOpen && Boolean(nota?.fornecedor_cnpj),
    staleTime: 1000 * 60 * 5,
  })

  // Ordens de Compra em aberto deste fornecedor
  const {
    data: ordensData,
    isError: erroOrdens,
    isLoading: carregandoOrdens,
  } = useQuery<OrdensPendentesResponse>({
    queryKey: ['omie-ordens-pendentes', nota?.fornecedor_cnpj],
    queryFn: () =>
      api.get<OrdensPendentesResponse>(
        `/api/v1/omie/ordens-pendentes/?cnpj=${nota?.fornecedor_cnpj || ''}`,
      ),
    enabled: isOpen,
    staleTime: 1000 * 60 * 2,
  })

  if (!nota || !isOpen) return null
  if (!opcoes || buscando || carregandoOrdens)
    return (
      <Modal isOpen onClose={onClose} title="Importar nota fiscal">
        {isError && !opcoes ? (
          <Button onClick={() => refetch()}>Falha ao carregar produtos. Tentar novamente</Button>
        ) : (
          'Buscando produtos e vínculos…'
        )}
      </Modal>
    )
  return (
    <Conciliar
      key={nota.id_receb}
      nota={nota}
      onClose={onClose}
      onSuccess={onSuccess}
      opcoes={opcoes}
      mapa={deParaData}
      ordens={ordensData?.ordens ?? []}
      erroMapa={erroMapa}
      erroOrdens={erroOrdens}
    />
  )
}

function Conciliar({
  nota,
  onClose,
  onSuccess,
  opcoes,
  mapa,
  ordens,
  erroMapa,
  erroOrdens,
}: {
  nota: NotaOmie
  onClose: () => void
  onSuccess?: () => void
  opcoes: OpcoesProduto
  mapa?: DeParaResponse
  ordens: OrdensPendentesResponse['ordens']
  erroMapa: boolean
  erroOrdens: boolean
}) {
  const queryClient = useQueryClient()
  const [itensState, setItensState] = useState(() => prepararItens(nota, opcoes.produtos ?? [], mapa))
  const [ordemCompraId, setOrdemCompraId] = useState<number | null>(null)
  const [aberto, abrir] = useState<number | null>(
    () => itensState.find((i) => pendencia(i, opcoes))?.idx ?? null,
  )
  const [busca, filtrar] = useState('')
  const [pendentes, soPendentes] = useState(false)
  const [revisao, revisar] = useState(false)
  const [aceite, aceitar] = useState(false)
  const corpo = useRef<HTMLDivElement>(null)
  function mudarEtapa(valor: boolean) {
    revisar(valor)
    aceitar(false)
    if (corpo.current) corpo.current.scrollTop = 0
  }
  // Mutation de importação
  const importarMutation = useMutation({
    mutationFn: async (payload: ImportarNotaPayload) => {
      if (!nota) throw new Error('Nota fiscal não definida.')
      return api.post<{ ok: boolean; mensagem: string; movimentacoes_criadas: number }>(
        `/api/v1/omie/notas/${nota.id_receb}/importar/`,
        payload,
      )
    },
    onSuccess: (data) => {
      toast.success(data.mensagem || 'Entradas de estoque registradas com sucesso!')
      queryClient.invalidateQueries({ queryKey: ['omie-notas'] })
      queryClient.invalidateQueries({ queryKey: ['omie-depara'] })
      queryClient.invalidateQueries({ queryKey: ['omie-ordens-pendentes'] })
      queryClient.invalidateQueries({ queryKey: ['ordens'] })
      queryClient.invalidateQueries({ queryKey: ['produtos'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      for (const key of ['inteligencia', 'reposicao', 'consumo-material']) {
        queryClient.invalidateQueries({ queryKey: [key] })
      }
      queryClient.invalidateQueries({ queryKey: ['movimentacoes'] })
      queryClient.invalidateQueries({ queryKey: ['produtos-opcoes'] })
      onSuccess?.()
      onClose()
    },
    onError: (err: unknown) => {
      toast.error(getErrorMessage(err, 'Erro ao importar itens da nota fiscal.'))
    },
  })

  // Helpers de manipulação de itens
  const atualizarItem = (idx: number, patch: Partial<ItemFormState>) => {
    setItensState((prev) => prev.map((it) => (it.idx === idx ? { ...it, ...patch } : it)))
  }

  const toggleSelecionarTodos = () => {
    const todosMarcados = itensState.every((it) => it.selecionado)
    setItensState((prev) => prev.map((it) => ({ ...it, selecionado: !todosMarcados })))
  }

  const itensSelecionados = itensState.filter((it) => it.selecionado)
  const totalSelecionados = itensSelecionados.length
  const totalCriar = itensSelecionados.filter((it) => it.acao === 'criar').length
  const totalVincular = itensSelecionados.filter((it) => it.acao === 'vincular').length

  const erros = itensSelecionados.filter((i) => pendencia(i, opcoes))
  const excluidos = itensState.filter((i) => !i.selecionado)
  const semVinculo = itensSelecionados.filter((i) => i.acao === 'vincular' && !i.produto_id)
  const visiveis = revisao
    ? itensSelecionados
    : itensState.filter(
        (i) =>
          (!pendentes || erros.includes(i) || aberto === i.idx) &&
          [i.descricao_omie, i.codigo_omie].join(' ').toLowerCase().includes(busca.trim().toLowerCase()),
      )
  const bloqueado = !totalSelecionados || !!erros.length || importarMutation.isPending
  const handleSubmit = () => {
    if (!revisao || bloqueado || (excluidos.length && !aceite)) return
    const payload: ImportarNotaPayload = {
      numero_nfe: nota.numero_nfe,
      fornecedor_nome: nota.fornecedor_nome || nota.fornecedor_razao || '',
      fornecedor_cnpj: nota.fornecedor_cnpj || '',
      chave_nfe: nota.chave_nfe || '',
      ordem_compra_id: ordemCompraId,
      itens: itensSelecionados.map((it) => ({
        descricao_omie: it.descricao_omie,
        codigo_omie: it.codigo_omie,
        quantidade: Number(it.quantidade),
        unidade_omie: it.unidade_omie,
        valor_unitario: it.valor_unitario,
        fator_conversao: Number(it.fator_conversao),
        acao: it.acao,
        produto_id: it.acao === 'vincular' ? it.produto_id : null,
        novo_produto:
          it.acao === 'criar'
            ? {
                descricao: it.novo_descricao.trim(),
                tipo_produto: it.novo_tipo_produto,
                unidade_medida: it.novo_unidade_medida,
                estoque_minimo: it.novo_estoque_minimo ? Number(it.novo_estoque_minimo) : null,
                categoria_id: it.novo_categoria_id ? Number(it.novo_categoria_id) : null,
              }
            : undefined,
        atualizar_custo: it.atualizar_custo,
      })),
    }

    importarMutation.mutate(payload)
  }

  const produtos = new Map(opcoes.produtos?.map((p) => [p.id, p]))
  return (
    <Modal
      isOpen
      onClose={() => {
        if (!importarMutation.isPending) onClose()
      }}
      maxWidth="4xl"
      className="flex max-h-[92dvh] flex-col [&>div:last-child]:flex [&>div:last-child]:min-h-0 [&>div:last-child]:flex-col [&>div:last-child]:p-0"
      title={
        <span className="flex items-center gap-2">
          <Package className="size-5 shrink-0 text-primary" />
          {revisao ? 'Revisar entrada' : 'Importar NF-e'} #{nota.numero_nfe}
        </span>
      }
      description={
        <span className="line-clamp-2 break-words">
          {fornecedor(nota)} · {nota.data_emissao} · <span className="whitespace-nowrap">{reais(nota.valor_total)}</span>
        </span>
      }
    >
      <div
        tabIndex={0}
        aria-label="Itens da nota"
        ref={corpo}
        className="min-h-0 space-y-4 overflow-y-auto p-3 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
          <span>
            Seleção · {totalSelecionados} de {itensState.length}
          </span>
          <span className="text-muted-foreground">
            Vínculos · {totalVincular - erros.filter((i) => i.acao === 'vincular').length} / Novos ·{' '}
            {totalCriar}
          </span>
        </div>
        {!revisao && (
          <>
            {erroMapa && (
              <p role="alert" className="text-sm text-destructive">
                Vínculos anteriores indisponíveis. Confira os produtos e fatores manualmente.
              </p>
            )}
            {erroOrdens && (
              <p role="alert" className="text-sm text-destructive">
                Não foi possível consultar as ordens de compra.
              </p>
            )}
            {ordens.length > 0 && (
              <label className="block text-xs font-medium">
                Ordem de compra
                <Select
                  value={ordemCompraId ?? ''}
                  onChange={(e) => setOrdemCompraId(Number(e.target.value) || null)}
                >
                  <option value="">Entrada avulsa</option>
                  {ordens.map((o) => (
                    <option key={o.id} value={o.id}>
                      #{o.id} · {o.status_display} · {reais(o.valor_total)} · {o.total_itens} itens
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-0 flex-auto">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Buscar item da nota"
                  className="pl-9"
                  placeholder="Descrição ou código na nota"
                  value={busca}
                  onChange={(e) => filtrar(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                variant={pendentes ? 'default' : 'outline'}
                aria-pressed={pendentes}
                onClick={() => {
                  soPendentes(!pendentes)
                  abrir(null)
                }}
              >
                Pendências ({erros.length})
              </Button>
              <Button size="sm" variant="ghost" onClick={toggleSelecionarTodos}>
                {totalSelecionados === itensState.length ? 'Desmarcar todos' : 'Selecionar todos'}
              </Button>
            </div>
            {(semVinculo.length > 1 || totalCriar > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {semVinculo.length > 1 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setItensState((prev) =>
                        prev.map((i) => (semVinculo.includes(i) ? { ...i, acao: 'criar' } : i)),
                      )
                    }
                  >
                    Criar como novos os {semVinculo.length} sem vínculo
                  </Button>
                )}
                {!!totalCriar && (
                  <Select
                    className="sm:max-w-xs"
                    size="sm"
                    aria-label="Categoria dos novos selecionados"
                    value=""
                    onChange={(e) => {
                      const id = e.target.value
                      if (id)
                        setItensState((prev) =>
                          prev.map((i) =>
                            i.selecionado && i.acao === 'criar' ? { ...i, novo_categoria_id: id } : i,
                          ),
                        )
                    }}
                  >
                    <option value="">Aplicar categoria aos novos ({totalCriar})</option>
                    {opcoes.categorias.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            )}
          </>
        )}
        {ordemCompraId && (
          <p className="rounded-lg bg-amber-500/10 p-3 text-sm">
            A ordem #{ordemCompraId} será marcada como recebida por completo.
          </p>
        )}
        <div className="space-y-2">
          {!visiveis.length && (
            <p className="p-4 text-center text-sm text-muted-foreground">Nenhum item neste filtro.</p>
          )}
          {visiveis.map((i) => {
            const erro = pendencia(i, opcoes)
            const criar = i.acao === 'criar'
            const destino = produtos.get(i.produto_id ?? -1)
            const unidade = criar ? i.novo_unidade_medida : destino?.unidade_medida
            const expandido = !revisao && aberto === i.idx && i.selecionado
            const original = nota.itens[i.idx]
            return (
              <div
                key={i.idx}
                className={'rounded-xl border ' + (expandido ? 'border-primary/50' : 'border-border')}
              >
                <div className="flex items-start gap-3 p-3">
                  {!revisao && (
                    <Checkbox
                      className="mt-1"
                      aria-label={'Incluir ' + i.descricao_omie}
                      checked={i.selecionado}
                      onChange={(e) => atualizarItem(i.idx, { selecionado: e.target.checked })}
                    />
                  )}
                  <button
                    disabled={revisao || !i.selecionado}
                    aria-expanded={expandido}
                    onClick={() => abrir(expandido ? null : i.idx)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left enabled:hover:text-primary"
                  >
                    <span className="grid min-w-0 flex-1 gap-2 break-words text-sm sm:grid-cols-2">
                      <span>
                        <strong className="block">{i.descricao_omie || 'Item ' + (i.idx + 1)}</strong>
                        <span className="text-xs text-muted-foreground">
                          {i.codigo_omie && i.codigo_omie + ' · '}
                          {original.quantidade} {i.unidade_omie} × {reais(i.valor_unitario)}
                        </span>
                      </span>
                      {i.selecionado ? (
                        <span>
                          <span
                            className={
                              'block text-xs font-semibold ' +
                              (erro
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300')
                            }
                          >
                            {erro ||
                              (criar
                                ? 'Novo produto'
                                : i.de_para_reconhecido
                                  ? 'Vínculo salvo'
                                  : 'Vinculado')}
                          </span>
                          {criar ? i.novo_descricao : destino?.descricao}
                          {!erro && (
                            <span className="block text-xs text-muted-foreground">
                              +{entrada(i).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}{' '}
                              {unidade}
                              {revisao &&
                                ((criar || i.atualizar_custo) && i.valor_unitario > 0
                                  ? ' · Custo ' + reais(i.valor_unitario / Number(i.fator_conversao))
                                  : ' · Sem alteração de custo')}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">Fora da entrada</span>
                      )}
                    </span>
                    {!revisao && i.selecionado && (
                      <ChevronDown className={'size-4 shrink-0 ' + (expandido ? 'rotate-180' : '')} />
                    )}
                  </button>
                </div>
                {expandido && (
                  <EditarItem
                    item={i}
                    opcoes={opcoes}
                    alterar={(patch) => atualizarItem(i.idx, patch)}
                  />
                )}
              </div>
            )
          })}
        </div>
        {revisao && !!excluidos.length && (
          <div className="space-y-2 rounded-lg bg-amber-500/10 p-3 text-sm">
            <strong>Fora da entrada ({excluidos.length})</strong>
            <p className="break-words">{excluidos.map((i) => i.descricao_omie).join(', ')}</p>
            <label className="flex items-start gap-2">
              <Checkbox checked={aceite} onChange={(e) => aceitar(e.target.checked)} />
              Entendo que esses itens ficarão de fora e que a nota não poderá ser importada novamente.
            </label>
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t p-3 sm:px-5">
        <span aria-live="polite" className="text-xs font-medium">
          {!totalSelecionados
            ? 'Selecione ao menos um item'
            : erros.length
              ? erros.length + ' para conferir'
              : revisao
                ? 'Confira antes de confirmar'
                : 'Tudo pronto para revisar'}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={importarMutation.isPending}
            onClick={() => (revisao ? mudarEtapa(false) : onClose())}
          >
            {revisao ? 'Voltar' : 'Cancelar'}
          </Button>
          {revisao ? (
            <Button
              key="confirmar"
              size="sm"
              disabled={bloqueado || (!!excluidos.length && !aceite)}
              onClick={handleSubmit}
            >
              {importarMutation.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
              Confirmar entrada
            </Button>
          ) : (
            <Button key="revisar" size="sm" disabled={bloqueado} onClick={() => mudarEtapa(true)}>
              Revisar entrada <ArrowRight />
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}

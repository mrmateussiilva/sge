import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/ui/data-table'
import { useClientSort } from '@/hooks/useClientSort'
import type { FechamentoDetalheItem, FechamentoDetalheResponse } from '@/types'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ArrowLeft,
  Lock,
  Download,
  Trash2,
  Search,
  CheckCircle2,
  AlertTriangle,
  User,
  Calendar,
  Layers,
  CircleDollarSign,
  TrendingUp,
} from 'lucide-react'
import { api, getErrorMessage } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ConfirmDeleteModal } from '@/components/ui/confirm-delete-modal'

const dinheiro = (valor: string) => <span className="valor-sensivel">{valor}</span>

const COLUNAS: Column<FechamentoDetalheItem>[] = [
  { key: 'descricao', header: 'Descrição do Insumo', sortKey: 'descricao', mobile: 'primary', className: 'font-medium text-foreground', cell: (it) => it.descricao },
  { key: 'tipo', header: 'Tipo', sortKey: 'tipo', className: 'text-xs text-muted-foreground', cell: (it) => it.tipo },
  { key: 'categoria', header: 'Categoria', sortKey: 'categoria', className: 'text-xs text-muted-foreground', cell: (it) => it.categoria },
  {
    key: 'quantidade',
    header: 'Saldo Físico',
    sortKey: 'quantidade',
    numeric: true,
    className: 'font-semibold text-foreground',
    cell: (it) =>
      `${it.quantidade.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${it.unidade}`,
  },
  { key: 'custo', header: 'Custo Unit.', sortKey: 'custo', numeric: true, className: 'text-xs text-muted-foreground', cell: (it) => dinheiro(it.preco_custo_formatado) },
  { key: 'subtotal_custo', header: 'Subtotal Custo', sortKey: 'subtotal_custo', numeric: true, className: 'font-semibold text-foreground', cell: (it) => dinheiro(it.valor_custo_formatado) },
  { key: 'venda', header: 'Preço Venda', sortKey: 'venda', numeric: true, className: 'text-xs text-muted-foreground', cell: (it) => dinheiro(it.preco_venda_formatado) },
  { key: 'subtotal_venda', header: 'Subtotal Venda', sortKey: 'subtotal_venda', numeric: true, className: 'font-semibold text-foreground', cell: (it) => dinheiro(it.valor_venda_formatado) },
]

export function FechamentoDetalhePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()

  const [busca, setBusca] = useState('')
  const [modalExcluirAberto, setModalExcluirAberto] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['fechamento', id],
    queryFn: () => api.get<FechamentoDetalheResponse>(`/api/v1/fechamentos/${id}/`),
    enabled: Boolean(id),
  })

  const excluirMutation = useMutation({
    mutationFn: async () => {
      return api.post<{ ok: boolean; mensagem?: string; erro?: string }>(
        `/api/v1/fechamentos/${id}/excluir/`,
        {}
      )
    },
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.mensagem || 'Fechamento excluído com sucesso!')
        queryClient.invalidateQueries({ queryKey: ['fechamentos'] })
        navigate('/fechamentos')
      } else {
        toast.error(res.erro || 'Erro ao excluir fechamento.')
      }
    },
    onError: (err: unknown) => {
      const msg = getErrorMessage(err, 'Erro inesperado ao excluir.')
      toast.error(msg)
    },
  })

  // Hooks (useMemo/useClientSort) precisam vir antes dos retornos antecipados abaixo
  const itens = useMemo(() => data?.itens ?? [], [data])
  const itensFiltrados = useMemo(() => {
    if (!busca.trim()) return itens
    const termo = busca.toLowerCase()
    return itens.filter(
      (item) =>
        item.descricao.toLowerCase().includes(termo) ||
        (item.categoria && item.categoria.toLowerCase().includes(termo)) ||
        (item.fornecedor && item.fornecedor.toLowerCase().includes(termo)) ||
        (item.tipo && item.tipo.toLowerCase().includes(termo))
    )
  }, [itens, busca])
  const { sorted, sort, direction, toggleSort } = useClientSort(
    itensFiltrados,
    {
      descricao: (i) => i.descricao,
      tipo: (i) => i.tipo,
      categoria: (i) => i.categoria,
      quantidade: (i) => i.quantidade,
      custo: (i) => i.preco_custo,
      subtotal_custo: (i) => i.valor_custo,
      venda: (i) => i.preco_venda,
      subtotal_venda: (i) => i.valor_venda,
    },
    { key: 'descricao' }
  )

  if (isLoading) {
    return (
      <div className="p-12 text-center text-sm text-muted-foreground animate-pulse">
        Carregando dados do fechamento histórico...
      </div>
    )
  }

  const fechamento = data?.fechamento

  if (!fechamento) {
    return (
      <div className="p-8 text-center space-y-4">
        <p className="text-muted-foreground">Fechamento não encontrado.</p>
        <Button asChild variant="outline">
          <Link to="/fechamentos">Voltar para a lista</Link>
        </Button>
      </div>
    )
  }

  const lucroProjetado = fechamento.valor_total_venda - fechamento.valor_total
  const margemProjetada =
    fechamento.valor_total > 0
      ? ((lucroProjetado / fechamento.valor_total) * 100).toFixed(1)
      : null

  return (
    <div className="space-y-6">
      {/* Topo / Navegação */}
      <div className="flex items-center justify-between gap-4">
        <Button asChild variant="ghost" size="sm" className="gap-1 text-muted-foreground hover:text-foreground">
          <Link to="/fechamentos">
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar para Fechamentos</span>
          </Link>
        </Button>

        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm" className="gap-1.5 shadow-2xs">
            <a href={`/api/v1/fechamentos/${fechamento.id}/exportar/`} download>
              <Download className="w-4 h-4" />
              <span>Exportar Excel (XLSX)</span>
            </a>
          </Button>

          {user?.is_superuser && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setModalExcluirAberto(true)}
              className="text-destructive hover:text-destructive hover:bg-destructive/10"
              title="Excluir este fechamento e liberar o período"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Hero Header */}
      <Card className="border-border bg-gradient-to-r from-card via-card to-primary/5">
        <CardContent className="p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-lg bg-primary/10 text-primary">
                  <Lock className="w-5 h-5" />
                </span>
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">
                    Fechamento de {fechamento.periodo_formatado}
                  </h1>
                  <p className="text-xs text-muted-foreground flex items-center gap-3 pt-0.5">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                      Gravado em {fechamento.data_fechamento_formatada}
                    </span>
                    <span className="flex items-center gap-1">
                      <User className="w-3.5 h-3.5 text-muted-foreground" />
                      Responsável: <strong className="text-foreground">{fechamento.usuario}</strong>
                    </span>
                  </p>
                </div>
              </div>
              {fechamento.observacao && (
                <p className="text-xs text-muted-foreground/90 italic pt-1 pl-1">
                  "{fechamento.observacao}"
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 self-start lg:self-auto">
              {fechamento.calculo_completo ? (
                <Badge className="bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-medium text-xs py-1">
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Valuation 100% Precificado
                </Badge>
              ) : (
                <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 font-medium text-xs py-1">
                  <AlertTriangle className="w-3.5 h-3.5 mr-1" /> {fechamento.produtos_sem_custo} item(ns) sem custo
                </Badge>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total de Itens */}
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-muted-foreground font-medium">Itens no Snapshot</span>
              <div className="text-2xl font-bold tracking-tight mt-0.5">
                {fechamento.total_itens}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-blue-500/10 text-blue-500">
              <Layers className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        {/* Valuation Custo */}
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-muted-foreground font-medium">Valuation (Preço de Custo)</span>
              <div className="text-2xl font-bold tracking-tight mt-0.5 valor-sensivel text-foreground">
                {fechamento.valor_total_formatado}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-primary/10 text-primary">
              <CircleDollarSign className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        {/* Valuation Venda */}
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-muted-foreground font-medium">Potencial de Venda</span>
              <div className="text-2xl font-bold tracking-tight mt-0.5 valor-sensivel text-foreground">
                {fechamento.valor_total_venda_formatado}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-emerald-500/10 text-emerald-500">
              <TrendingUp className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        {/* Margem Projetada */}
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-muted-foreground font-medium">Margem Projetada</span>
              <div className="text-2xl font-bold tracking-tight mt-0.5 text-foreground">
                {margemProjetada ? `+${margemProjetada}%` : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-purple-500/10 text-purple-500">
              <TrendingUp className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabela de Itens Congelados */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Filtrar por item, categoria..."
              className="pl-9"
            />
          </div>
          <span className="text-xs text-muted-foreground self-end sm:self-auto">
            Exibindo <span className="font-semibold text-foreground">{itensFiltrados.length}</span> de {itens.length} insumos congelados
          </span>
        </div>

        <Card>
          <CardContent className="p-0">
            <DataTable
              ariaLabel="Itens do fechamento"
              columns={COLUNAS}
              rows={sorted}
              rowKey={(it) => it.id}
              sort={sort}
              direction={direction}
              onSort={toggleSort}
              stickyHeader
              maxHeight="70vh"
            />
          </CardContent>
        </Card>
      </div>

      {/* Modal Confirmação de Exclusão */}
      <ConfirmDeleteModal
        isOpen={modalExcluirAberto}
        onClose={() => setModalExcluirAberto(false)}
        onConfirm={() => excluirMutation.mutate()}
        isPending={excluirMutation.isPending}
        title="Excluir Fechamento Histórico"
        description="Atenção: esta ação apagará permanentemente o snapshot congelado deste período. O período voltará a ficar disponível para um novo freeze se necessário."
      >
        Confirma a exclusão definitiva do fechamento de{' '}
        <strong className="text-foreground">{fechamento.periodo_formatado}</strong>?
      </ConfirmDeleteModal>
    </div>
  )
}

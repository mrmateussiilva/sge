import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ClipboardList, Loader2, PackageCheck, ShoppingCart } from 'lucide-react'
import { api, getErrorMessage } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DataTable, type Column } from '@/components/ui/data-table'
import type { ConsumoRecebido, SugestaoFornecedor, SugestaoItem } from '@/types'

const numero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 })
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

const COLUNAS_SUGESTAO: Column<SugestaoItem>[] = [
  {
    key: 'produto',
    header: 'Produto',
    mobile: 'primary',
    className: 'font-medium text-foreground',
    cell: (item) => (
      <Link to={`/produtos/${item.produto_id}`} className="hover:text-primary transition-colors">
        {item.descricao}
      </Link>
    ),
  },
  {
    key: 'saldo',
    header: 'Saldo / Mínimo',
    numeric: true,
    cell: (item) => (
      <span className={item.saldo <= 0 ? 'text-destructive font-semibold' : undefined}>
        {numero.format(item.saldo)} / {numero.format(item.minimo)} {item.unidade}
      </span>
    ),
  },
  {
    key: 'sugerido',
    header: 'Comprar',
    numeric: true,
    className: 'font-semibold text-foreground',
    cell: (item) => (
      <>
        {numero.format(item.quantidade_sugerida)} {item.unidade}
        {item.embalagens && (
          <span className="block text-xs font-normal text-muted-foreground">{item.embalagens}</span>
        )}
        <span className="block text-xs font-normal text-muted-foreground">
          {item.motivo === 'consumo' ? 'Pelo consumo dos últimos dias' : 'Pelo estoque mínimo'}
          {item.motivo === 'consumo' && item.confianca === 'baixa' && ' (poucos dados)'}
        </span>
      </>
    ),
  },
  {
    key: 'total',
    header: 'Valor estimado',
    numeric: true,
    cell: (item) => <span className="valor-sensivel">{moeda.format(item.total)}</span>,
  },
]

const COLUNAS_CONSUMO: Column<ConsumoRecebido>[] = [
  {
    key: 'referencia',
    header: 'Referência',
    mobile: 'primary',
    className: 'font-medium text-foreground',
    cell: (c) => c.referencia,
  },
  {
    key: 'data',
    header: 'Recebido em',
    nowrap: true,
    className: 'text-muted-foreground text-xs',
    cell: (c) => c.criado_em_formatado,
  },
  {
    key: 'itens',
    header: 'Itens baixados',
    cell: (c) => (
      <ul className="space-y-0.5 text-xs">
        {c.itens.map((i) => (
          <li key={i.produto_id}>
            {i.produto}: <span className="font-semibold">−{i.quantidade_formatada}</span>
          </li>
        ))}
      </ul>
    ),
  },
]

function GrupoFornecedor({
  grupo,
  podeCriar,
  criando,
  onCriar,
}: {
  grupo: SugestaoFornecedor
  podeCriar: boolean
  criando: boolean
  onCriar: (fornecedorId: number) => void
}) {
  const semFornecedor = grupo.fornecedor_id === null
  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="text-base">{grupo.fornecedor}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {grupo.itens.length} produto(s) ·{' '}
            <span className="valor-sensivel">{grupo.total_formatado}</span> estimado
          </p>
        </div>
        {semFornecedor ? (
          <p className="text-xs text-muted-foreground max-w-xs">
            Cadastre um fornecedor nestes produtos para gerar a ordem automaticamente.
          </p>
        ) : (
          podeCriar && (
            <Button
              onClick={() => onCriar(grupo.fornecedor_id as number)}
              disabled={criando}
              className="gap-1.5 self-start sm:self-auto"
            >
              {criando ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShoppingCart className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Gerar ordem de compra</span>
            </Button>
          )
        )}
      </CardHeader>
      <CardContent className="p-0">
        <DataTable
          ariaLabel={`Sugestão de compra de ${grupo.fornecedor}`}
          columns={COLUNAS_SUGESTAO}
          rows={grupo.itens}
          rowKey={(item) => item.produto_id}
        />
      </CardContent>
    </Card>
  )
}

export function ReposicaoPage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const podeCriar = Boolean(user?.permissoes?.operacional)

  const sugestoes = useQuery({
    queryKey: ['reposicao', 'sugestoes'],
    queryFn: () => api.get<{ ok: boolean; sugestoes: SugestaoFornecedor[] }>('/api/v1/ordens/sugestoes/'),
  })
  const consumos = useQuery({
    queryKey: ['reposicao', 'consumos'],
    queryFn: () => api.get<{ ok: boolean; consumos: ConsumoRecebido[] }>('/api/v1/consumo/historico/'),
  })

  const criarOrdem = useMutation({
    mutationFn: (fornecedorId: number) =>
      api.post<{ ok: boolean; id: number; itens: number }>('/api/v1/ordens/sugestoes/criar/', {
        fornecedor_id: fornecedorId,
      }),
    onSuccess: (res) => {
      toast.success(`Ordem de compra #${res.id} criada como pendente com ${res.itens} item(ns).`)
      queryClient.invalidateQueries({ queryKey: ['reposicao', 'sugestoes'] })
      queryClient.invalidateQueries({ queryKey: ['ordens'] })
      queryClient.invalidateQueries({ queryKey: ['me'] })
    },
    onError: (err) => {
      toast.error(getErrorMessage(err, 'Não foi possível gerar a ordem de compra.'))
      queryClient.invalidateQueries({ queryKey: ['reposicao', 'sugestoes'] })
    },
  })

  const grupos = sugestoes.data?.sugestoes ?? []
  const totalProdutos = grupos.reduce((soma, g) => soma + g.itens.length, 0)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Reposição de Estoque</h1>
        <p className="text-sm text-muted-foreground">
          Produtos abaixo do mínimo, com a quantidade sugerida por fornecedor e as baixas automáticas por consumo.
        </p>
      </div>

      <section aria-labelledby="titulo-sugestoes" className="space-y-4">
        <div className="flex items-center gap-2">
          <h2 id="titulo-sugestoes" className="text-lg font-semibold">
            Sugestão de compra
          </h2>
          {totalProdutos > 0 && <Badge variant="warning">{totalProdutos} produto(s)</Badge>}
        </div>

        {sugestoes.isError ? (
          <QueryError error={sugestoes.error} onRetry={() => sugestoes.refetch()} />
        ) : sugestoes.isLoading ? (
          <Card>
            <CardContent className="p-0">
              <TableSkeleton rows={4} columns={4} />
            </CardContent>
          </Card>
        ) : grupos.length === 0 ? (
          <Card>
            <CardContent className="p-0">
              <EmptyState
                icon={PackageCheck}
                title="Nada a repor agora"
                description="Nenhum produto está abaixo do mínimo sem ordem de compra em aberto."
              />
            </CardContent>
          </Card>
        ) : (
          grupos.map((grupo) => (
            <GrupoFornecedor
              key={grupo.fornecedor_id ?? 'sem-fornecedor'}
              grupo={grupo}
              podeCriar={podeCriar}
              criando={criarOrdem.isPending && criarOrdem.variables === grupo.fornecedor_id}
              onCriar={(id) => criarOrdem.mutate(id)}
            />
          ))
        )}
      </section>

      <section aria-labelledby="titulo-consumos" className="space-y-4">
        <h2 id="titulo-consumos" className="text-lg font-semibold">
          Baixas automáticas recebidas
        </h2>
        <Card>
          <CardContent className="p-0">
            {consumos.isError ? (
              <QueryError error={consumos.error} onRetry={() => consumos.refetch()} />
            ) : consumos.isLoading ? (
              <TableSkeleton rows={4} columns={3} />
            ) : (consumos.data?.consumos ?? []).length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="Nenhuma baixa automática recebida"
                description="Quando o sistema de produção enviar um consumo, ele aparece aqui."
              />
            ) : (
              <DataTable
                ariaLabel="Baixas automáticas por consumo"
                columns={COLUNAS_CONSUMO}
                rows={consumos.data?.consumos ?? []}
                rowKey={(c) => c.id}
              />
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  )
}

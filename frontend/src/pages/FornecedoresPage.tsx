import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Truck, Plus, Search, Trash2, Edit2, Phone, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ConfirmDeleteModal } from '@/components/ui/confirm-delete-modal'
import { DataTable, type Column } from '@/components/ui/data-table'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { useClientSort } from '@/hooks/useClientSort'
import { FornecedorFormModal } from '@/components/fornecedores/FornecedorFormModal'
import type { FornecedorItem } from '@/types'

export function FornecedoresPage() {
  const queryClient = useQueryClient()
  const [busca, setBusca] = useState('')
  const [modalFormOpen, setModalFormOpen] = useState(false)
  const [fornecedorParaEditar, setFornecedorParaEditar] = useState<FornecedorItem | null>(null)
  const [fornecedorParaExcluir, setFornecedorParaExcluir] = useState<FornecedorItem | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['fornecedores'],
    queryFn: () => api.get<{ ok: boolean; itens: FornecedorItem[] }>('/api/v1/fornecedores/'),
  })

  const excluirMutation = useMutation({
    mutationFn: async (id: number) => {
      return api.post<{ ok: boolean; mensagem?: string; erro?: string; codigo?: string }>(
        `/api/v1/fornecedores/${id}/excluir/`,
        {}
      )
    },
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.mensagem || 'Fornecedor excluído com sucesso!')
        queryClient.invalidateQueries({ queryKey: ['fornecedores'] })
        queryClient.invalidateQueries({ queryKey: ['produtos'] })
        queryClient.invalidateQueries({ queryKey: ['produtos_opcoes'] })
        setFornecedorParaExcluir(null)
      } else {
        toast.error(res.erro || 'Não foi possível excluir o fornecedor.')
      }
    },
    onError: (err: unknown) => {
      const msg = getErrorMessage(err, 'Erro ao excluir fornecedor.')
      toast.error(msg)
    },
  })

  const itens = data?.itens || []
  const itensFiltrados = itens.filter((f) => {
    if (!busca.trim()) return true
    const termo = busca.toLowerCase()
    return (
      f.nome.toLowerCase().includes(termo) ||
      (f.cnpj && f.cnpj.toLowerCase().includes(termo)) ||
      (f.email && f.email.toLowerCase().includes(termo)) ||
      (f.telefone && f.telefone.toLowerCase().includes(termo))
    )
  })

  const { sorted, sort, direction, toggleSort } = useClientSort(
    itensFiltrados,
    {
      nome: (f) => f.nome,
      cnpj: (f) => f.cnpj,
      produtos: (f) => f.total_produtos,
    },
    { key: 'nome' }
  )

  const colunas: Column<FornecedorItem>[] = [
    {
      key: 'nome',
      header: 'Fornecedor / Razão Social',
      sortKey: 'nome',
      mobile: 'primary',
      cell: (f) => (
        <>
          <div className="font-semibold text-foreground">{f.nome}</div>
          {f.observacao && (
            <div className="text-xs text-muted-foreground max-w-xs truncate font-normal" title={f.observacao}>
              {f.observacao}
            </div>
          )}
        </>
      ),
    },
    {
      key: 'cnpj',
      header: 'CNPJ',
      sortKey: 'cnpj',
      className: 'text-muted-foreground font-mono text-xs',
      cell: (f) => f.cnpj || '—',
    },
    {
      key: 'contato',
      header: 'Contato Direto',
      className: 'text-xs text-muted-foreground space-y-0.5',
      cell: (f) => (
        <>
          {f.email && (
            <div className="flex items-center gap-1 text-foreground/90">
              <Mail className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
              <span>{f.email}</span>
            </div>
          )}
          {f.telefone && (
            <div className="flex items-center gap-1 text-foreground/90">
              <Phone className="w-3 h-3 text-muted-foreground" aria-hidden="true" />
              <span>{f.telefone}</span>
            </div>
          )}
          {!f.email && !f.telefone && '—'}
        </>
      ),
    },
    {
      key: 'produtos',
      header: 'Insumos Vinculados',
      sortKey: 'produtos',
      align: 'center',
      cell: (f) => (
        <Badge variant={f.total_produtos > 0 ? 'secondary' : 'outline'} className="font-medium">
          {f.total_produtos} produto(s)
        </Badge>
      ),
    },
    {
      key: 'acoes',
      header: 'Ações',
      align: 'right',
      mobile: 'actions',
      cell: (f) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => abrirEditar(f)}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
            title="Editar Fornecedor"
            aria-label={`Editar ${f.nome}`}
          >
            <Edit2 className="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setFornecedorParaExcluir(f)}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            title="Excluir Fornecedor"
            aria-label={`Excluir ${f.nome}`}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ]

  function abrirNovo() {
    setFornecedorParaEditar(null)
    setModalFormOpen(true)
  }

  function abrirEditar(f: FornecedorItem) {
    setFornecedorParaEditar(f)
    setModalFormOpen(true)
  }

  function confirmarExclusao() {
    if (fornecedorParaExcluir) {
      excluirMutation.mutate(fornecedorParaExcluir.id)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gestão de Fornecedores</h1>
          <p className="text-sm text-muted-foreground">
            Cadastre parceiros, indústrias e fornecedores de insumos e matérias-primas.
          </p>
        </div>
        <Button onClick={abrirNovo} className="gap-1.5 self-start sm:self-auto shadow-xs">
          <Plus className="w-4 h-4" />
          <span>Novo Fornecedor</span>
        </Button>
      </div>

      {/* Busca e Estatísticas rápidas */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Buscar fornecedores"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome, CNPJ, e-mail..."
            className="pl-9"
          />
        </div>
        <div className="text-xs text-muted-foreground self-end sm:self-auto">
          Total: <span className="font-semibold text-foreground">{itensFiltrados.length}</span> fornecedor(es)
        </div>
      </div>

      {/* Tabela de Fornecedores */}
      <Card>
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={6} columns={5} />
          ) : sorted.length === 0 ? (
            <EmptyState
              icon={Truck}
              title={busca ? 'Nenhum fornecedor encontrado para a busca' : 'Nenhum fornecedor cadastrado'}
              description={busca ? 'Tente outros termos de pesquisa.' : 'Cadastre seu primeiro parceiro no botão acima.'}
            />
          ) : (
            <DataTable
              ariaLabel="Fornecedores"
              columns={colunas}
              rows={sorted}
              rowKey={(f) => f.id}
              sort={sort}
              direction={direction}
              onSort={toggleSort}
            />
          )}
        </CardContent>
      </Card>

      {/* Modal Formulário (Criar / Editar) */}
      <FornecedorFormModal
        isOpen={modalFormOpen}
        onClose={() => setModalFormOpen(false)}
        fornecedor={fornecedorParaEditar}
      />

      {/* Modal Confirmação de Exclusão */}
      <ConfirmDeleteModal
        isOpen={Boolean(fornecedorParaExcluir)}
        onClose={() => setFornecedorParaExcluir(null)}
        onConfirm={confirmarExclusao}
        isPending={excluirMutation.isPending}
        title="Excluir Fornecedor"
        description="Esta ação removerá o parceiro do cadastro. Se houver matérias-primas associadas a ele, o sistema bloqueará a exclusão para manter a rastreabilidade do estoque."
        confirmLabel="Excluir Fornecedor"
      >
        Deseja realmente excluir o fornecedor{' '}
        <strong className="text-foreground">{fornecedorParaExcluir?.nome}</strong>?
      </ConfirmDeleteModal>
    </div>
  )
}

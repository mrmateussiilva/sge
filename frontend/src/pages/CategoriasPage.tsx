import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Tags, Plus, Search, Trash2, Edit2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { useClientSort } from '@/hooks/useClientSort'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ConfirmDeleteModal } from '@/components/ui/confirm-delete-modal'
import { DataTable, type Column } from '@/components/ui/data-table'
import { QueryError } from '@/components/common/QueryError'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { CategoriaFormModal } from '@/components/categorias/CategoriaFormModal'
import type { CategoriaItem } from '@/types'

export function CategoriasPage() {
  const queryClient = useQueryClient()
  const { update, searchParams } = useTableState()
  const buscaInput = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))
  const busca = buscaInput.value

  const [modalFormOpen, setModalFormOpen] = useState(false)
  const [categoriaParaEditar, setCategoriaParaEditar] = useState<CategoriaItem | null>(null)
  const [categoriaParaExcluir, setCategoriaParaExcluir] = useState<CategoriaItem | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['categorias'],
    queryFn: () => api.get<{ ok: boolean; itens: CategoriaItem[] }>('/api/v1/categorias/'),
  })

  const excluirMutation = useMutation({
    mutationFn: async (id: number) => {
      return api.post<{ ok: boolean; mensagem?: string; erro?: string; codigo?: string }>(
        `/api/v1/categorias/${id}/excluir/`,
        {}
      )
    },
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.mensagem || 'Categoria excluída com sucesso!')
        queryClient.invalidateQueries({ queryKey: ['categorias'] })
        queryClient.invalidateQueries({ queryKey: ['produtos'] })
        queryClient.invalidateQueries({ queryKey: ['produtos_opcoes'] })
        setCategoriaParaExcluir(null)
      } else {
        toast.error(res.erro || 'Não foi possível excluir a categoria.')
      }
    },
    onError: (err: unknown) => {
      const msg = getErrorMessage(err, 'Erro ao excluir categoria.')
      toast.error(msg)
    },
  })

  const itens = data?.itens || []
  const itensFiltrados = itens.filter((c) => {
    if (!busca.trim()) return true
    const termo = busca.toLowerCase()
    return (
      c.nome.toLowerCase().includes(termo) ||
      (c.descricao && c.descricao.toLowerCase().includes(termo))
    )
  })

  const { sorted, sort, direction, toggleSort } = useClientSort(
    itensFiltrados,
    {
      nome: (c) => c.nome,
      descricao: (c) => c.descricao,
      produtos: (c) => c.total_produtos,
    },
    { key: 'nome' }
  )

  const colunas: Column<CategoriaItem>[] = [
    {
      key: 'nome',
      header: 'Cor & Grupo',
      sortKey: 'nome',
      mobile: 'primary',
      cell: (c) => (
        <div className="flex items-center gap-2.5">
          <span
            className="w-4 h-4 rounded-full border border-black/10 shrink-0 shadow-2xs"
            style={{ backgroundColor: c.cor }}
            aria-hidden="true"
          />
          <div>
            <span className="font-semibold text-foreground">{c.nome}</span>
            <span className="block font-mono text-[10px] text-muted-foreground font-normal">
              {c.cor.toUpperCase()}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'descricao',
      header: 'Descrição',
      sortKey: 'descricao',
      className: 'text-muted-foreground max-w-xs truncate',
      cell: (c) => c.descricao || '—',
    },
    {
      key: 'produtos',
      header: 'Itens Vinculados',
      sortKey: 'produtos',
      align: 'center',
      cell: (c) => (
        <Badge variant={c.total_produtos > 0 ? 'secondary' : 'outline'} className="font-medium">
          {c.total_produtos} produto(s)
        </Badge>
      ),
    },
    {
      key: 'acoes',
      header: 'Ações',
      align: 'right',
      mobile: 'actions',
      cell: (c) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => abrirEditar(c)}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
            title="Editar Categoria"
            aria-label={`Editar ${c.nome}`}
          >
            <Edit2 className="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCategoriaParaExcluir(c)}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            title="Excluir Categoria"
            aria-label={`Excluir ${c.nome}`}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ]

  function abrirNovo() {
    setCategoriaParaEditar(null)
    setModalFormOpen(true)
  }

  function abrirEditar(c: CategoriaItem) {
    setCategoriaParaEditar(c)
    setModalFormOpen(true)
  }

  function confirmarExclusao() {
    if (categoriaParaExcluir) {
      excluirMutation.mutate(categoriaParaExcluir.id)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Categorias de Insumos</h1>
          <p className="text-sm text-muted-foreground">
            Classifique materiais por grupos para relatórios, agrupamentos e filtros de estoque.
          </p>
        </div>
        <Button onClick={abrirNovo} className="gap-1.5 self-start sm:self-auto shadow-xs">
          <Plus className="w-4 h-4" />
          <span>Nova Categoria</span>
        </Button>
      </div>

      {/* Busca e Estatísticas rápidas */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={busca}
            aria-label="Buscar categorias"
            onChange={(e) => buscaInput.onChange(e.target.value)}
            placeholder="Buscar por nome ou descrição..."
            className="pl-9"
          />
        </div>
        <div className="text-xs text-muted-foreground self-end sm:self-auto">
          Total: <span className="font-semibold text-foreground">{itensFiltrados.length}</span> categoria(s)
        </div>
      </div>

      {/* Tabela de Categorias */}
      <Card>
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={6} columns={4} />
          ) : sorted.length === 0 ? (
            <EmptyState
              icon={Tags}
              title={busca ? 'Nenhuma categoria encontrada para a busca' : 'Nenhuma categoria cadastrada'}
              description={busca ? 'Tente outros termos de pesquisa.' : 'Crie sua primeira categoria no botão acima.'}
            />
          ) : (
            <DataTable
              ariaLabel="Categorias"
              columns={colunas}
              rows={sorted}
              rowKey={(c) => c.id}
              sort={sort}
              direction={direction}
              onSort={toggleSort}
            />
          )}
        </CardContent>
      </Card>

      {/* Modal Formulário (Criar / Editar) */}
      <CategoriaFormModal
        isOpen={modalFormOpen}
        onClose={() => setModalFormOpen(false)}
        categoria={categoriaParaEditar}
      />

      {/* Modal Confirmação de Exclusão */}
      <ConfirmDeleteModal
        isOpen={Boolean(categoriaParaExcluir)}
        onClose={() => setCategoriaParaExcluir(null)}
        onConfirm={confirmarExclusao}
        isPending={excluirMutation.isPending}
        title="Excluir Categoria"
        description="Esta ação removerá a categoria do catálogo. Se houver produtos associados, o sistema impedirá a exclusão para preservar a integridade dos dados."
        confirmLabel="Excluir Categoria"
      >
        Deseja realmente excluir a categoria{' '}
        <strong className="text-foreground">{categoriaParaExcluir?.nome}</strong>?
      </ConfirmDeleteModal>
    </div>
  )
}

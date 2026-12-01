import { useState } from 'react'
import type { UsuarioItem, UsuariosResponse } from '@/types'
import { QueryError } from '@/components/common/QueryError'
import { useQuery } from '@tanstack/react-query'
import { Plus, ShieldCheck, UserCheck, Search, Users, CheckCircle2, XCircle } from 'lucide-react'
import { api } from '@/api/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/data-table'
import { EmptyState, TableSkeleton } from '@/components/common/QueryStates'
import { useClientSort } from '@/hooks/useClientSort'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useTableState } from '@/hooks/useTableState'
import { UsuarioCriarModal } from '@/components/usuarios/UsuarioCriarModal'
import { UsuarioPerfilModal } from '@/components/usuarios/UsuarioPerfilModal'

export function UsuariosPage() {
  // Busca na URL (compartilhável, sobrevive ao F5)
  const { update, searchParams } = useTableState()
  const buscaInput = useSearchInput(searchParams.get('busca') || '', (valor) => update({ busca: valor }))
  const busca = buscaInput.value
  const [modalCriarAberto, setModalCriarAberto] = useState(false)
  const [usuarioSelecionado, setUsuarioSelecionado] = useState<UsuarioItem | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['usuarios'],
    queryFn: () => api.get<UsuariosResponse>('/api/v1/usuarios/'),
  })

  const usuarios = data?.usuarios || []
  const perfis = data?.perfis || []

  const usuariosFiltrados = usuarios.filter((u) => {
    if (!busca.trim()) return true
    const termo = busca.toLowerCase()
    return (
      u.username.toLowerCase().includes(termo) ||
      (u.email && u.email.toLowerCase().includes(termo)) ||
      (u.perfil && u.perfil.toLowerCase().includes(termo))
    )
  })

  const { sorted, sort, direction, toggleSort } = useClientSort(
    usuariosFiltrados,
    {
      username: (u) => u.username,
      email: (u) => u.email,
      perfil: (u) => u.perfil,
      status: (u) => (u.is_active ? 0 : 1),
      master: (u) => (u.is_superuser ? 0 : 1),
    },
    { key: 'username' }
  )

  const colunas: Column<UsuarioItem>[] = [
    {
      key: 'username',
      header: 'Login / Usuário',
      sortKey: 'username',
      mobile: 'primary',
      className: 'font-semibold text-foreground',
      cell: (u) => u.username,
    },
    {
      key: 'email',
      header: 'E-mail',
      sortKey: 'email',
      className: 'text-muted-foreground text-xs',
      cell: (u) => u.email || '—',
    },
    {
      key: 'perfil',
      header: 'Perfil de Acesso',
      sortKey: 'perfil',
      cell: (u) => (
        <Badge variant={u.perfil === 'Administrador' ? 'default' : 'secondary'} className="font-medium">
          {u.perfil}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortKey: 'status',
      align: 'center',
      cell: (u) =>
        u.is_active ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Ativo
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground font-medium">
            <XCircle className="w-3.5 h-3.5" aria-hidden="true" /> Inativo
          </span>
        ),
    },
    {
      key: 'master',
      header: 'Nível Master',
      sortKey: 'master',
      align: 'center',
      cell: (u) =>
        u.is_superuser ? (
          <span className="inline-flex items-center gap-1 text-xs text-primary font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> Superusuário
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Padrão</span>
        ),
    },
    {
      key: 'acoes',
      header: 'Ações',
      align: 'right',
      mobile: 'actions',
      cell: (u) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setUsuarioSelecionado(u)}
          className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          aria-label={`Gerenciar acesso de ${u.username}`}
        >
          <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Gerenciar Acesso</span>
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Controle de Acessos & Usuários</h1>
          <p className="text-sm text-muted-foreground">
            Gerenciamento centralizado de contas, perfis operacionais e permissões administrativas.
          </p>
        </div>
        <Button
          onClick={() => setModalCriarAberto(true)}
          className="gap-1.5 self-start sm:self-auto shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>Cadastrar Usuário</span>
        </Button>
      </div>

      {/* Busca */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={busca}
            aria-label="Buscar usuários"
            onChange={(e) => buscaInput.onChange(e.target.value)}
            placeholder="Buscar por nome, login, e-mail..."
            className="pl-9"
          />
        </div>
        <div className="text-xs text-muted-foreground self-end sm:self-auto">
          Total: <span className="font-semibold text-foreground">{usuariosFiltrados.length}</span> usuário(s)
        </div>
      </div>

      {/* Tabela de Usuários */}
      <Card>
        <CardContent className="p-0">
          {isError && !data ? (
            <QueryError error={error} onRetry={() => refetch()} />
          ) : isLoading ? (
            <TableSkeleton rows={6} columns={5} />
          ) : sorted.length === 0 ? (
            <EmptyState
              icon={Users}
              title="Nenhum usuário encontrado"
              description="Tente ajustar os filtros ou cadastre um novo usuário."
            />
          ) : (
            <DataTable
              ariaLabel="Usuários"
              columns={colunas}
              rows={sorted}
              rowKey={(u) => u.id}
              sort={sort}
              direction={direction}
              onSort={toggleSort}
            />
          )}
        </CardContent>
      </Card>

      {/* Modais */}
      <UsuarioCriarModal
        isOpen={modalCriarAberto}
        onClose={() => setModalCriarAberto(false)}
        perfis={perfis}
      />

      <UsuarioPerfilModal
        isOpen={Boolean(usuarioSelecionado)}
        onClose={() => setUsuarioSelecionado(null)}
        usuario={usuarioSelecionado}
        perfis={perfis}
      />
    </div>
  )
}

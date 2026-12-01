import { render, screen } from '@testing-library/react'
import { Inbox } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { EmptyState, FetchingBar, TableSkeleton } from './QueryStates'

describe('QueryStates', () => {
  it('TableSkeleton anuncia carregamento e respeita linhas/colunas', () => {
    const { container } = render(<TableSkeleton rows={3} columns={4} />)
    expect(screen.getByRole('status', { name: 'Carregando' })).toBeInTheDocument()
    expect(container.querySelectorAll('.flex.items-center.gap-4')).toHaveLength(3)
    expect(container.querySelectorAll('.rounded.bg-muted')).toHaveLength(12)
  })

  it('EmptyState mostra título, descrição e ação opcionais', () => {
    render(<EmptyState icon={Inbox} title="Nada aqui" description="Ajuste os filtros" action={<button>Limpar</button>} />)
    expect(screen.getByText('Nada aqui')).toBeInTheDocument()
    expect(screen.getByText('Ajuste os filtros')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Limpar' })).toBeInTheDocument()
  })

  it('EmptyState sem descrição nem ação não renderiza esses blocos', () => {
    render(<EmptyState icon={Inbox} title="Vazio" />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('FetchingBar só destaca quando ativa e é decorativa', () => {
    const { container, rerender } = render(<FetchingBar active={false} />)
    const barra = container.firstElementChild!
    expect(barra).toHaveAttribute('aria-hidden', 'true')
    expect(barra).not.toHaveClass('bg-primary')
    rerender(<FetchingBar active />)
    expect(container.firstElementChild).toHaveClass('bg-primary')
  })
})

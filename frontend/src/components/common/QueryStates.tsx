import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Linhas "esqueleto" enquanto a tabela carrega pela primeira vez. */
export function TableSkeleton({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div role="status" aria-label="Carregando" className="divide-y divide-border animate-pulse">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-4">
          {Array.from({ length: columns }, (_, j) => (
            <div
              key={j}
              className={cn('h-3.5 rounded bg-muted', j === 0 ? 'w-1/4' : 'flex-1')}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description?: ReactNode
  action?: ReactNode
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="p-12 text-center space-y-2">
      <Icon className="w-10 h-10 text-muted-foreground/60 mx-auto" aria-hidden="true" />
      <p className="font-semibold text-sm text-foreground">{title}</p>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  )
}

/** Barra fina no topo do card, visível durante refetch em segundo plano. */
export function FetchingBar({ active }: { active: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'h-0.5 rounded-t-xl transition-all duration-300',
        active ? 'bg-primary animate-pulse' : 'bg-transparent'
      )}
    />
  )
}

import * as React from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export type SortDirection = 'asc' | 'desc'

interface TableContainerProps {
  children: React.ReactNode
  /** Altura máxima (ex.: '70vh'). Ativa rolagem vertical; use com `stickyHeader` na Table. */
  maxHeight?: string
  /** Ocupa o restante da altura da janela, com rolagem interna e cabeçalho fixo. */
  fill?: boolean
  className?: string
}

/**
 * Calcula a altura que sobra na janela a partir do topo do elemento, para a tabela
 * ocupar a tela inteira e rolar por dentro (cabeçalho fixo) em vez de empurrar o conteúdo.
 */
function useAlturaRestante(ativo: boolean, ref: React.RefObject<HTMLDivElement | null>) {
  const [altura, setAltura] = React.useState<number | undefined>(undefined)

  React.useLayoutEffect(() => {
    if (!ativo) {
      setAltura(undefined)
      return
    }
    function medir() {
      const el = ref.current
      if (!el) return
      const topo = el.getBoundingClientRect().top
      // 48px: respiro inferior (padding da página) para o card não colar na borda.
      setAltura(Math.max(320, Math.floor(window.innerHeight - topo - 48)))
    }
    medir()
    window.addEventListener('resize', medir)
    window.addEventListener('scroll', medir, { passive: true })
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null
    obs?.observe(document.body)
    return () => {
      window.removeEventListener('resize', medir)
      window.removeEventListener('scroll', medir)
      obs?.disconnect()
    }
  }, [ativo, ref])

  return altura
}

/** Envolve a tabela com rolagem horizontal (e vertical opcional). */
export function TableContainer({ children, maxHeight, fill = false, className }: TableContainerProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const restante = useAlturaRestante(fill && !maxHeight, ref)
  const limite = maxHeight ?? (restante ? `${restante}px` : undefined)
  return (
    <div
      ref={ref}
      className={cn('overflow-x-auto', limite && 'overflow-y-auto', className)}
      style={limite ? { maxHeight: limite } : undefined}
    >
      {children}
    </div>
  )
}

interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  /** Cabeçalho que acompanha a rolagem do TableContainer com `maxHeight`. */
  stickyHeader?: boolean
  /** Nome acessível da tabela (leitores de tela). */
  'aria-label'?: string
}

const TableContext = React.createContext(false)

export function Table({ stickyHeader = false, className, children, ...props }: TableProps) {
  return (
    <TableContext.Provider value={stickyHeader}>
      <table className={cn('w-full text-sm text-left', className)} {...props}>
        {children}
      </table>
    </TableContext.Provider>
  )
}

export function THead({ children }: { children: React.ReactNode }) {
  const sticky = React.useContext(TableContext)
  return (
    <thead
      className={cn(
        'text-xs uppercase text-muted-foreground border-b border-border',
        sticky ? 'sticky top-0 z-10 bg-muted shadow-[0_1px_0_0_var(--border,#e5e7eb)]' : 'bg-muted/50'
      )}
    >
      {children}
    </thead>
  )
}

export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody className="divide-y divide-border">{children}</tbody>
}

interface ThProps extends Omit<React.ThHTMLAttributes<HTMLTableCellElement>, 'onClick'> {
  /** Chave de ordenação enviada a `onSort`. Sem ela, o cabeçalho não é clicável. */
  sortKey?: string
  /** Chave atualmente ordenada. */
  sort?: string
  direction?: SortDirection
  onSort?: (key: string) => void
  align?: 'left' | 'right' | 'center'
}

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const

export function Th({
  sortKey,
  sort,
  direction = 'asc',
  onSort,
  align = 'left',
  className,
  children,
  ...props
}: ThProps) {
  const sortable = Boolean(sortKey && onSort)
  const active = sortable && sort === sortKey
  const ariaSort = !sortable ? undefined : active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'
  const Icon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={cn('px-4 py-2.5 font-semibold', ALIGN[align], className)}
      {...props}
    >
      {sortable ? (
        <button
          type="button"
          onClick={() => onSort!(sortKey!)}
          className={cn(
            'inline-flex items-center gap-1 uppercase font-semibold rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            align === 'right' && 'flex-row-reverse',
            active && 'text-foreground'
          )}
        >
          <span>{children}</span>
          <Icon className={cn('w-3 h-3 shrink-0', !active && 'opacity-40')} aria-hidden="true" />
        </button>
      ) : (
        children
      )}
    </th>
  )
}

export function Tr({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn('hover:bg-muted/40 transition-colors', className)} {...props} />
}

interface TdProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  /** Valores numéricos: alinhados à direita com algarismos tabulares. */
  numeric?: boolean
  nowrap?: boolean
}

export function Td({ numeric, nowrap, className, ...props }: TdProps) {
  return (
    <td
      className={cn(
        'px-4 py-2.5',
        numeric && 'text-right tabular-nums',
        nowrap && 'whitespace-nowrap',
        className
      )}
      {...props}
    />
  )
}

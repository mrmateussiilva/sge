import * as React from 'react'
import { cn } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { TableSkeleton } from '@/components/common/QueryStates'
import { Checkbox } from './checkbox'
import { Table, TableContainer, TBody, Td, THead, Th, Tr, type SortDirection } from './table'

export interface Column<T> {
  key: string
  header: React.ReactNode
  cell: (row: T) => React.ReactNode
  /** Chave de ordenação (enviada a onSort). Sem ela a coluna não ordena. */
  sortKey?: string
  /** Valores numéricos: direita + algarismos tabulares. */
  numeric?: boolean
  /** Alinhamento da coluna (numeric implica 'right'). */
  align?: 'left' | 'right' | 'center'
  /** Conteúdo alternativo no card mobile (ex.: título "Ordem #12" em vez de "#12"). */
  mobileCell?: (row: T) => React.ReactNode
  nowrap?: boolean
  className?: string
  /**
   * Papel no card mobile:
   * - 'primary': título do card; - 'secondary' (padrão): linha "rótulo: valor";
   * - 'actions': rodapé do card (botões); - 'hidden': não aparece no mobile.
   */
  mobile?: 'primary' | 'secondary' | 'actions' | 'hidden'
  /** Rótulo no card mobile quando o header não é texto. */
  mobileLabel?: string
}

export interface Selection<T> {
  selectedKeys: Array<string | number>
  onChange: (keys: Array<string | number>) => void
  /** Texto usado no aria-label de cada checkbox (ex.: descrição do produto). */
  getLabel: (row: T) => string
}

interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string | number
  /** Nome acessível da tabela. */
  ariaLabel: string
  sort?: string
  direction?: SortDirection
  onSort?: (key: string) => void
  onRowClick?: (row: T) => void
  rowClassName?: (row: T) => string | undefined
  /** Classe extra só no card mobile (ex.: borda colorida por status). */
  mobileRowClassName?: (row: T) => string | undefined
  selection?: Selection<T>
  stickyHeader?: boolean
  maxHeight?: string
  /** Primeira carga: mostra esqueleto com as colunas reais (sem salto de layout ao chegar os dados). */
  loading?: boolean
  /** Quantidade de linhas do esqueleto (padrão 6). */
  loadingRows?: number
  /** Conteúdo exibido no lugar da tabela quando `rows` está vazio (ex.: `<EmptyState />`). */
  empty?: React.ReactNode
}

const ALINHAMENTO = { left: undefined, right: 'text-right', center: 'text-center' } as const

function alinhamento<T>(c: Column<T>) {
  return c.align ?? (c.numeric ? 'right' : 'left')
}

const INTERATIVO = 'button, a, input, select, textarea, label'

/**
 * Tabela em `md+` e lista de cards abaixo de `md`, a partir da mesma definição de colunas.
 * Renderiza só uma das duas (via matchMedia): sem DOM duplicado, sem conteúdo repetido para
 * leitores de tela e sem seletores ambíguos em testes.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  ariaLabel,
  sort,
  direction,
  onSort,
  onRowClick,
  rowClassName,
  mobileRowClassName,
  selection,
  stickyHeader,
  maxHeight,
  loading,
  loadingRows = 6,
  empty,
}: DataTableProps<T>) {
  const chaves = rows.map(rowKey)
  const selecionadas = new Set(selection?.selectedKeys ?? [])
  const todasSelecionadas = chaves.length > 0 && chaves.every((k) => selecionadas.has(k))
  const algumaSelecionada = chaves.some((k) => selecionadas.has(k))

  function alternarTodas() {
    if (!selection) return
    const restantes = selection.selectedKeys.filter((k) => !chaves.includes(k))
    selection.onChange(todasSelecionadas ? restantes : [...restantes, ...chaves])
  }

  function alternarLinha(chave: string | number) {
    if (!selection) return
    selection.onChange(
      selecionadas.has(chave)
        ? selection.selectedKeys.filter((k) => k !== chave)
        : [...selection.selectedKeys, chave]
    )
  }

  function cliqueLinha(e: React.MouseEvent, row: T) {
    if (!onRowClick) return
    if ((e.target as HTMLElement).closest(INTERATIVO)) return
    onRowClick(row)
  }

  function tecladoLinha(e: React.KeyboardEvent, row: T) {
    if (!onRowClick || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onRowClick(row)
    }
  }

  const desktop = useMediaQuery('(min-width: 768px)')
  const interativa = Boolean(onRowClick)
  const colunasMobile = columns.filter((c) => c.mobile !== 'hidden')
  const titulo = colunasMobile.filter((c) => c.mobile === 'primary')
  const detalhes = colunasMobile.filter((c) => (c.mobile ?? 'secondary') === 'secondary')
  const acoes = colunasMobile.filter((c) => c.mobile === 'actions')

  if (loading) {
    if (!desktop) {
      return (
        <div aria-busy="true">
          <TableSkeleton rows={loadingRows} columns={3} />
        </div>
      )
    }
    return (
      <TableContainer maxHeight={maxHeight}>
        <Table aria-label={ariaLabel} aria-busy="true">
          <THead>
            <tr>
              {selection && <Th className="w-10" />}
              {columns.map((c) => (
                <Th key={c.key} align={alinhamento(c)} className={c.className}>
                  {c.header}
                </Th>
              ))}
            </tr>
          </THead>
          <TBody>
            {Array.from({ length: loadingRows }, (_, i) => (
              <Tr key={i} className="animate-pulse hover:bg-transparent">
                {selection && <Td className="w-10" />}
                {columns.map((c) => (
                  <Td key={c.key} numeric={c.numeric} className={ALINHAMENTO[alinhamento(c)]}>
                    <div className={cn('h-3.5 rounded bg-muted', c.numeric ? 'ml-auto w-16' : 'w-3/4')} />
                  </Td>
                ))}
              </Tr>
            ))}
          </TBody>
        </Table>
      </TableContainer>
    )
  }

  if (rows.length === 0 && empty) return <>{empty}</>

  if (desktop) {
    return (
      <TableContainer maxHeight={maxHeight} fill={!maxHeight}>
        <Table aria-label={ariaLabel} stickyHeader={stickyHeader ?? true}>
          <THead>
            <tr>
              {selection && (
                <Th className="w-10">
                  <Checkbox
                    aria-label="Selecionar todos os itens da página"
                    checked={todasSelecionadas}
                    ref={(input) => {
                      if (input) input.indeterminate = algumaSelecionada && !todasSelecionadas
                    }}
                    onChange={alternarTodas}
                  />
                </Th>
              )}
              {columns.map((c) => (
                <Th
                  key={c.key}
                  sortKey={c.sortKey}
                  sort={sort}
                  direction={direction}
                  onSort={onSort}
                  align={alinhamento(c)}
                  className={c.className}
                >
                  {c.header}
                </Th>
              ))}
            </tr>
          </THead>
          <TBody>
            {rows.map((row, i) => {
              const chave = chaves[i]
              return (
                <Tr
                  key={chave}
                  tabIndex={interativa ? 0 : undefined}
                  onClick={interativa ? (e) => cliqueLinha(e, row) : undefined}
                  onKeyDown={interativa ? (e) => tecladoLinha(e, row) : undefined}
                  aria-selected={selection ? selecionadas.has(chave) : undefined}
                  className={cn(
                    interativa && 'cursor-pointer focus-visible:outline-none focus-visible:bg-muted/60',
                    selection && selecionadas.has(chave) && 'bg-primary/5',
                    rowClassName?.(row)
                  )}
                >
                  {selection && (
                    <Td className="w-10">
                      <Checkbox
                        aria-label={`Selecionar ${selection.getLabel(row)}`}
                        checked={selecionadas.has(chave)}
                        onChange={() => alternarLinha(chave)}
                          />
                    </Td>
                  )}
                  {columns.map((c) => (
                    <Td
                      key={c.key}
                      numeric={c.numeric}
                      nowrap={c.nowrap}
                      className={cn(ALINHAMENTO[alinhamento(c)], c.className)}
                    >
                      {c.cell(row)}
                    </Td>
                  ))}
                </Tr>
              )
            })}
          </TBody>
        </Table>
      </TableContainer>
    )
  }

  return (
      <ul aria-label={ariaLabel} className="divide-y divide-border">
        {rows.map((row, i) => {
          const chave = chaves[i]
          return (
            <li
              key={chave}
              className={cn(
                'p-4 space-y-2',
                interativa && 'cursor-pointer focus-visible:outline-none focus-visible:bg-muted/60',
                selection && selecionadas.has(chave) && 'bg-primary/5',
                rowClassName?.(row),
                mobileRowClassName?.(row)
              )}
              tabIndex={interativa ? 0 : undefined}
              onClick={interativa ? (e) => cliqueLinha(e, row) : undefined}
              onKeyDown={interativa ? (e) => tecladoLinha(e, row) : undefined}
            >
              <div className="flex items-start gap-3">
                {selection && (
                  <Checkbox
                    aria-label={`Selecionar ${selection.getLabel(row)}`}
                    checked={selecionadas.has(chave)}
                    onChange={() => alternarLinha(chave)}
                    className="mt-1"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-0.5 font-medium text-foreground">
                  {titulo.map((c) => (
                    <div key={c.key}>{(c.mobileCell ?? c.cell)(row)}</div>
                  ))}
                </div>
              </div>

              {detalhes.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {detalhes.map((c) => (
                    <div key={c.key} className={cn('min-w-0', c.numeric && 'tabular-nums')}>
                      <dt className="text-muted-foreground">
                        {c.mobileLabel ?? (typeof c.header === 'string' ? c.header : '')}
                      </dt>
                      <dd className="text-foreground break-words">{(c.mobileCell ?? c.cell)(row)}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {acoes.length > 0 && (
                <div className="flex items-center justify-end gap-2 pt-1">
                  {acoes.map((c) => (
                    <React.Fragment key={c.key}>{(c.mobileCell ?? c.cell)(row)}</React.Fragment>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
  )
}

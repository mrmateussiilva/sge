import { useMemo, useState } from 'react'
import type { SortDirection } from '@/components/ui/table'

type Valor = string | number | null | undefined
type Acessores<T> = Record<string, (row: T) => Valor>

function comparar(a: Valor, b: Valor): number {
  const aVazio = a === null || a === undefined || a === ''
  const bVazio = b === null || b === undefined || b === ''
  if (aVazio || bVazio) return aVazio === bVazio ? 0 : aVazio ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' })
}

/**
 * Ordenação em memória para listas pequenas e sem paginação.
 * Vazios ficam sempre no fim, independentemente da direção.
 */
export function useClientSort<T>(
  rows: T[],
  acessores: Acessores<T>,
  inicial?: { key: string; direction?: SortDirection }
) {
  const [sort, setSort] = useState<string | undefined>(inicial?.key)
  const [direction, setDirection] = useState<SortDirection>(inicial?.direction ?? 'asc')

  const sorted = useMemo(() => {
    const acessor = sort ? acessores[sort] : undefined
    if (!acessor) return rows
    const fator = direction === 'asc' ? 1 : -1
    return [...rows].sort((x, y) => {
      const a = acessor(x)
      const b = acessor(y)
      const aVazio = a === null || a === undefined || a === ''
      const bVazio = b === null || b === undefined || b === ''
      if (aVazio || bVazio) return comparar(a, b) // vazios sempre no fim
      return comparar(a, b) * fator
    })
    // acessores costuma ser um literal novo a cada render; a identidade das linhas e a chave bastam
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort, direction])

  function toggleSort(chave: string) {
    if (chave === sort) {
      setDirection((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSort(chave)
      setDirection('asc')
    }
  }

  return { sorted, sort, direction, toggleSort }
}

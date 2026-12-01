import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { SortDirection } from '@/components/ui/table'

interface Options {
  defaultSort?: string
  defaultDirection?: SortDirection
}

/**
 * Estado de tabela (página, ordenação e filtros) sincronizado com a URL.
 * - Mudar filtro ou ordenação volta para a página 1.
 * - Todas as mudanças vão numa única chamada de setSearchParams, que não enfileira
 *   atualizações (duas chamadas seguidas se sobrescrevem).
 * - Valores iguais ao padrão saem da URL; usa `replace` para não poluir o histórico.
 */
export function useTableState({ defaultSort = '', defaultDirection = 'asc' }: Options = {}) {
  const [searchParams, setSearchParams] = useSearchParams()

  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const sort = searchParams.get('sort') ?? defaultSort
  const rawDirection = searchParams.get('direction')
  const direction: SortDirection =
    rawDirection === 'asc' || rawDirection === 'desc' ? rawDirection : defaultDirection

  /** Aplica várias mudanças de uma vez. `null`/'' removem o parâmetro. */
  const update = useCallback(
    (patch: Record<string, string | number | null>, { keepPage = false } = {}) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [chave, valor] of Object.entries(patch)) {
            if (valor === null || valor === '' || (chave === 'page' && Number(valor) <= 1)) {
              next.delete(chave)
            } else {
              next.set(chave, String(valor))
            }
          }
          if (!keepPage && !('page' in patch)) next.delete('page')
          return next
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  const setPage = useCallback((n: number) => update({ page: Math.max(1, n) }, { keepPage: true }), [update])

  /** Clique no cabeçalho: nova coluna → asc; mesma coluna → inverte. */
  const setSort = useCallback(
    (chave: string) => {
      const proxima: SortDirection = chave === sort && direction === 'asc' ? 'desc' : 'asc'
      const ehPadrao = chave === defaultSort && proxima === defaultDirection
      update({ sort: ehPadrao ? null : chave, direction: ehPadrao ? null : proxima })
    },
    [sort, direction, defaultSort, defaultDirection, update]
  )

  return { page, sort, direction, setPage, setSort, update, searchParams }
}

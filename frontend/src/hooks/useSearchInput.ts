import { useState } from 'react'
import { useDebounce } from './useDebounce'

/**
 * Campo de busca com estado local (digitação fluida) + valor com debounce para a consulta.
 * `onCommit` roda a cada alteração e normalmente grava a busca na URL (e volta à página 1)
 * numa única atualização — ver `useTableState().update`.
 */
export function useSearchInput(inicial: string, onCommit: (valor: string) => void, delay = 350) {
  const [value, setValue] = useState(inicial)
  const debounced = useDebounce(value, delay)

  function onChange(novo: string) {
    setValue(novo)
    onCommit(novo)
  }

  /** Altera só o campo (sem onCommit): use quando a URL é atualizada junto com outros filtros. */
  const set = (novo: string) => setValue(novo)

  return { value, debounced, onChange, set }
}

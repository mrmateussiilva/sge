import { useCallback, useSyncExternalStore } from 'react'

/**
 * Reage a uma media query (ex.: '(min-width: 768px)').
 * Sem matchMedia (SSR/jsdom) devolve `valorPadrao`, que por padrão é o layout desktop.
 */
export function useMediaQuery(query: string, valorPadrao = true): boolean {
  const subscribe = useCallback(
    (aviso: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {}
      const lista = window.matchMedia(query)
      lista.addEventListener('change', aviso)
      return () => lista.removeEventListener('change', aviso)
    },
    [query]
  )
  const atual = useCallback(
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : valorPadrao),
    [query, valorPadrao]
  )
  return useSyncExternalStore(subscribe, atual, () => valorPadrao)
}

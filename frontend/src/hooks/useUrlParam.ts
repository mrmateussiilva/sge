import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * Estado de string sincronizado com um parâmetro da URL (?chave=valor).
 * - Valores iguais ao padrão (ou vazios) saem da URL, mantendo links curtos.
 * - Usa `replace` para não poluir o histórico a cada tecla/clique.
 */
export function useUrlParam(
  chave: string,
  padrao = ''
): [string, (valor: string | ((atual: string) => string)) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const valor = searchParams.get(chave) ?? padrao

  const setValor = useCallback(
    (novo: string | ((atual: string) => string)) => {
      setSearchParams(
        (prev) => {
          const atual = prev.get(chave) ?? padrao
          const proximo = typeof novo === 'function' ? novo(atual) : novo
          const next = new URLSearchParams(prev)
          if (!proximo || proximo === padrao) next.delete(chave)
          else next.set(chave, proximo)
          return next
        },
        { replace: true }
      )
    },
    [chave, padrao, setSearchParams]
  )

  return [valor, setValor]
}

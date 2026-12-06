import * as React from 'react'
import { Input, type InputProps } from './input'

export interface NumberInputProps
  extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'inputMode' | 'step' | 'min' | 'max'> {
  /** Valor canônico em string com ponto decimal (ex.: "12.5"), o mesmo formato enviado à API. */
  value: string
  /** Recebe o valor canônico (ponto decimal). Digitar "12,5" ou "12.5" resulta em "12.5". */
  onValueChange: (valor: string) => void
}

/**
 * Mantém só dígitos e um separador decimal e devolve com ponto.
 * - Com vírgula (pt-BR), a vírgula é o decimal e os pontos são milhar: "1.234,56" -> "1234.56".
 * - Só com ponto, o primeiro ponto é o decimal: "12.5" -> "12.5".
 * - Ao colar (`colando`), "1.500" vira 1500 e o último separador de "1.234,56"/"1,234.56" é o decimal.
 *   Digitando, um ponto único continua sendo decimal ("1.500" = 1,5), para não mudar o valor no meio da digitação.
 * - Separador sozinho ou no início ganha zero: "," -> "0.", ",5" -> "0.5".
 */
export function normalizarDecimal(entrada: string, colando = false): string {
  let limpo = entrada.replace(/[^\d.,]/g, '')
  if (colando) {
    // Texto colado vem de planilhas/NF-e: o último separador é o decimal ("1.234,56" ou "1,234.56").
    const ultimo = Math.max(limpo.lastIndexOf(','), limpo.lastIndexOf('.'))
    if (limpo.includes(',') && limpo.includes('.')) {
      const dec = limpo[ultimo]
      const milhar = dec === ',' ? /\./g : /,/g
      limpo = limpo.replace(milhar, '').replace(dec, '.')
    } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(limpo)) {
      // Só pontos agrupando de três em três ("1.500", "1.234.567"): milhar pt-BR.
      limpo = limpo.replace(/\./g, '')
    }
  }
  if (limpo.includes(',')) limpo = limpo.replace(/\./g, '').replace(',', '.').replace(/,/g, '')
  const [inteiro, ...resto] = limpo.split('.')
  if (!resto.length) return inteiro
  return `${inteiro || '0'}.${resto.join('')}`
}

/**
 * Campo numérico em pt-BR: exibe vírgula, abre o teclado decimal no mobile e não aceita
 * letras nem sinal negativo. O estado do formulário continua em string com ponto.
 */
const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ value, onValueChange, onPaste, ...props }, ref) => (
    <Input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value.replace('.', ',')}
      onChange={(e) => onValueChange(normalizarDecimal(e.target.value))}
      onPaste={(e) => {
        onPaste?.(e)
        if (e.defaultPrevented) return
        const colado = normalizarDecimal(e.clipboardData.getData('text'), true)
        const campo = e.currentTarget
        const atual = campo.value
        const inicio = campo.selectionStart ?? atual.length
        const fim = campo.selectionEnd ?? atual.length
        e.preventDefault()
        onValueChange(
          normalizarDecimal(atual.slice(0, inicio) + colado.replace('.', ',') + atual.slice(fim))
        )
      }}
      {...props}
    />
  )
)
NumberInput.displayName = 'NumberInput'

export { NumberInput }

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
 * - Separador sozinho ou no início ganha zero: "," -> "0.", ",5" -> "0.5".
 */
export function normalizarDecimal(entrada: string): string {
  let limpo = entrada.replace(/[^\d.,]/g, '')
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
  ({ value, onValueChange, ...props }, ref) => (
    <Input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value.replace('.', ',')}
      onChange={(e) => onValueChange(normalizarDecimal(e.target.value))}
      {...props}
    />
  )
)
NumberInput.displayName = 'NumberInput'

export { NumberInput }

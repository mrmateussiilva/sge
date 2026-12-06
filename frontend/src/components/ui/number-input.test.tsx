import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NumberInput, normalizarDecimal } from './number-input'

describe('normalizarDecimal', () => {
  it('troca vírgula por ponto e remove caracteres inválidos', () => {
    expect(normalizarDecimal('12,5')).toBe('12.5')
    expect(normalizarDecimal('abc-3,2x')).toBe('3.2')
    expect(normalizarDecimal('1,2,3')).toBe('1.23')
    expect(normalizarDecimal('1.234,56')).toBe('1234.56')
    expect(normalizarDecimal('1.234.567,8')).toBe('1234567.8')
    expect(normalizarDecimal(',')).toBe('0.')
    expect(normalizarDecimal('.')).toBe('0.')
    expect(normalizarDecimal(',5')).toBe('0.5')
    expect(normalizarDecimal('')).toBe('')
  })
})

describe('normalizarDecimal ao colar', () => {
  it('interpreta milhar pt-BR e en-US', () => {
    expect(normalizarDecimal('1.500', true)).toBe('1500')
    expect(normalizarDecimal('1.234.567', true)).toBe('1234567')
    expect(normalizarDecimal('1.234,56', true)).toBe('1234.56')
    expect(normalizarDecimal('1,234.56', true)).toBe('1234.56')
    expect(normalizarDecimal('12.5', true)).toBe('12.5')
    expect(normalizarDecimal('0.500', true)).toBe('0.500')
  })
  it('digitando, "1.500" continua sendo decimal', () => {
    expect(normalizarDecimal('1.500')).toBe('1.500')
  })
})

describe('NumberInput', () => {
  it('exibe vírgula e emite valor canônico com ponto', async () => {
    const onValueChange = vi.fn()
    render(<NumberInput aria-label="Preço" value="10.5" onValueChange={onValueChange} />)
    const campo = screen.getByLabelText('Preço') as HTMLInputElement
    expect(campo.value).toBe('10,5')
    expect(campo).toHaveAttribute('inputmode', 'decimal')
    await userEvent.type(campo, '7')
    expect(onValueChange).toHaveBeenLastCalledWith('10.57')
  })

  it('aceita digitar vírgula no meio da edição', async () => {
    function Teste() {
      const [v, setV] = useState('')
      return <NumberInput aria-label="Qtd" value={v} onValueChange={setV} />
    }
    render(<Teste />)
    const campo = screen.getByLabelText('Qtd') as HTMLInputElement
    await userEvent.type(campo, '3,25')
    expect(campo.value).toBe('3,25')
  })

  it('colar "1.500" resulta em 1500', async () => {
    function Teste() {
      const [v, setV] = useState('')
      return <NumberInput aria-label="Qtd" value={v} onValueChange={setV} />
    }
    render(<Teste />)
    const campo = screen.getByLabelText('Qtd') as HTMLInputElement
    await userEvent.click(campo)
    await userEvent.paste('1.500')
    expect(campo.value).toBe('1500')
  })
})

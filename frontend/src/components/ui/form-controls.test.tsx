import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FormField } from './field'
import { Input } from './input'
import { Select } from './select'
import { Textarea } from './textarea'
import { Checkbox } from './checkbox'
import { SearchInput } from './search-input'

describe('FormField', () => {
  it('liga label ao controle e expõe erro com role=alert', () => {
    render(
      <FormField label="Nome" required error="Obrigatório">
        {(p) => <Input {...p} />}
      </FormField>
    )
    const input = screen.getByLabelText(/Nome/)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    const alerta = screen.getByRole('alert')
    expect(alerta).toHaveTextContent('Obrigatório')
    expect(input.getAttribute('aria-describedby')).toContain(alerta.id)
  })

  it('mostra a dica quando não há erro', () => {
    render(
      <FormField label="Preço" hint="Em reais">
        {(p) => <Input {...p} />}
      </FormField>
    )
    expect(screen.getByLabelText('Preço')).not.toHaveAttribute('aria-invalid')
    expect(screen.getByText('Em reais')).toBeInTheDocument()
  })
})

describe('controles', () => {
  it('Select renderiza opções e aceita invalid', () => {
    render(
      <Select aria-label="Tipo" invalid>
        <option value="a">A</option>
      </Select>
    )
    const sel = screen.getByLabelText('Tipo')
    expect(sel).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('option', { name: 'A' })).toBeInTheDocument()
  })

  it('Textarea, Checkbox e SearchInput expõem o papel correto', () => {
    render(
      <>
        <Textarea aria-label="Obs" />
        <Checkbox aria-label="Marcar" />
        <SearchInput aria-label="Buscar" />
      </>
    )
    expect(screen.getByLabelText('Obs').tagName).toBe('TEXTAREA')
    expect(screen.getByLabelText('Marcar')).toHaveAttribute('type', 'checkbox')
    expect(screen.getByRole('searchbox', { name: 'Buscar' })).toBeInTheDocument()
  })

  it('invalid prevalece sobre aria-invalid explícito', () => {
    render(<Input aria-label="Campo" invalid aria-invalid={false} />)
    expect(screen.getByLabelText('Campo')).toHaveAttribute('aria-invalid', 'true')
  })
})

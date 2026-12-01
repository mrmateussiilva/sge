import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './button'

describe('Button', () => {
  it('renderiza um <button> comum', () => {
    render(<Button variant="outline">Salvar</Button>)
    const botao = screen.getByRole('button', { name: 'Salvar' })
    expect(botao.tagName).toBe('BUTTON')
    expect(botao).toHaveClass('border')
  })

  it('asChild aplica o estilo ao link filho, sem aninhar <a> em <button>', () => {
    const { container } = render(
      <Button asChild variant="ghost" size="sm">
        <a href="/x" className="extra">
          Detalhes
        </a>
      </Button>
    )
    const link = screen.getByRole('link', { name: 'Detalhes' })
    expect(link).toHaveAttribute('href', '/x')
    expect(link).toHaveClass('inline-flex', 'gap-2', 'extra')
    expect(container.querySelector('button')).toBeNull()
    expect(link).not.toHaveAttribute('asChild')
    expect(link).not.toHaveAttribute('aschild')
  })
})

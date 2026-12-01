import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Table, TBody, Td, THead, Th, Tr } from './table'

function Exemplo(props: { sort?: string; direction?: 'asc' | 'desc'; onSort?: (k: string) => void }) {
  return (
    <Table aria-label="Exemplo">
      <THead>
        <tr>
          <Th sortKey="nome" {...props}>
            Nome
          </Th>
          <Th sortKey="valor" align="right" {...props}>
            Valor
          </Th>
          <Th>Sem ordenação</Th>
        </tr>
      </THead>
      <TBody>
        <Tr>
          <Td>Papel</Td>
          <Td numeric>1.234,50</Td>
          <Td>x</Td>
        </Tr>
      </TBody>
    </Table>
  )
}

describe('Table / Th', () => {
  it('usa scope="col" e nome acessível', () => {
    render(<Exemplo />)
    expect(screen.getByRole('table', { name: 'Exemplo' })).toBeInTheDocument()
    for (const th of screen.getAllByRole('columnheader')) expect(th).toHaveAttribute('scope', 'col')
  })

  it('só colunas com sortKey e onSort viram botão', () => {
    render(<Exemplo onSort={() => {}} />)
    expect(screen.getByRole('button', { name: /Nome/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Valor/ })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  it('sem onSort nenhuma coluna é clicável nem tem aria-sort', () => {
    render(<Exemplo />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    for (const th of screen.getAllByRole('columnheader')) expect(th).not.toHaveAttribute('aria-sort')
  })

  it('expõe aria-sort conforme a coluna ativa e a direção', () => {
    const { rerender } = render(<Exemplo sort="nome" direction="asc" onSort={() => {}} />)
    const [nome, valor, outra] = screen.getAllByRole('columnheader')
    expect(nome).toHaveAttribute('aria-sort', 'ascending')
    expect(valor).toHaveAttribute('aria-sort', 'none')
    expect(outra).not.toHaveAttribute('aria-sort')
    rerender(<Exemplo sort="nome" direction="desc" onSort={() => {}} />)
    expect(screen.getAllByRole('columnheader')[0]).toHaveAttribute('aria-sort', 'descending')
  })

  it('clicar no cabeçalho chama onSort com a sortKey', async () => {
    const onSort = vi.fn()
    render(<Exemplo onSort={onSort} />)
    await userEvent.click(screen.getByRole('button', { name: /Valor/ }))
    expect(onSort).toHaveBeenCalledWith('valor')
  })

  it('Td numeric alinha à direita com tabular-nums', () => {
    render(<Exemplo />)
    expect(screen.getByText('1.234,50')).toHaveClass('text-right', 'tabular-nums')
    expect(screen.getByText('Papel')).not.toHaveClass('text-right')
  })
})

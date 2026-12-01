import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Paginacao } from '@/types'
import { Pagination } from './pagination'

const base: Paginacao = {
  pagina_atual: 2,
  total_paginas: 5,
  total_itens: 120,
  tem_proxima: true,
  tem_anterior: true,
  itens_por_pagina: 25,
}

describe('Pagination', () => {
  it('não renderiza com uma página só', () => {
    const { container } = render(<Pagination paginacao={{ ...base, total_paginas: 1 }} onPage={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('mostra página, total e o rótulo informado', () => {
    render(<Pagination paginacao={base} onPage={() => {}} rotulo="movimentações" />)
    expect(screen.getByRole('navigation', { name: 'Paginação' })).toBeInTheDocument()
    expect(screen.getByText(/120 movimentações/)).toBeInTheDocument()
  })

  it('navega para anterior e próxima com o número da página', async () => {
    const onPage = vi.fn()
    render(<Pagination paginacao={base} onPage={onPage} />)
    await userEvent.click(screen.getByRole('button', { name: 'Página anterior' }))
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    expect(onPage.mock.calls).toEqual([[1], [3]])
  })

  it('desabilita nos extremos', () => {
    render(
      <Pagination paginacao={{ ...base, pagina_atual: 1, tem_anterior: false }} onPage={() => {}} />
    )
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeEnabled()
  })

  it('desabilita os dois botões enquanto carrega', () => {
    render(<Pagination paginacao={base} onPage={() => {}} isLoading />)
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeDisabled()
  })
})

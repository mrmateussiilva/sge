import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { useTableState } from './useTableState'

function setup(inicial = '/', opts = { defaultSort: 'data', defaultDirection: 'desc' as const }) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[inicial]}>{children}</MemoryRouter>
  )
  return renderHook(() => ({ t: useTableState(opts), loc: useLocation() }), { wrapper })
}

describe('useTableState', () => {
  it('usa os padrões quando a URL está limpa', () => {
    const { result } = setup()
    expect(result.current.t).toMatchObject({ page: 1, sort: 'data', direction: 'desc' })
  })

  it('lê página, ordenação e direção da URL; ignora direção inválida e página inválida', () => {
    expect(setup('/?page=3&sort=nome&direction=asc').result.current.t).toMatchObject({
      page: 3,
      sort: 'nome',
      direction: 'asc',
    })
    expect(setup('/?page=abc&direction=xyz').result.current.t).toMatchObject({ page: 1, direction: 'desc' })
    expect(setup('/?page=-4').result.current.t.page).toBe(1)
  })

  it('setPage grava a página e remove da URL na página 1', () => {
    const { result } = setup()
    act(() => result.current.t.setPage(4))
    expect(result.current.loc.search).toBe('?page=4')
    act(() => result.current.t.setPage(1))
    expect(result.current.loc.search).toBe('')
  })

  it('setSort: coluna nova → asc; mesma → alterna; volta ao padrão limpa a URL; sempre reseta a página', () => {
    const { result } = setup('/?page=3')
    act(() => result.current.t.setSort('nome'))
    expect(result.current.loc.search).toBe('?sort=nome&direction=asc')
    act(() => result.current.t.setSort('nome'))
    expect(result.current.loc.search).toBe('?sort=nome&direction=desc')
    act(() => result.current.t.setSort('data')) // data/asc ≠ padrão (data/desc)
    expect(result.current.loc.search).toBe('?sort=data&direction=asc')
    act(() => result.current.t.setSort('data')) // data/desc = padrão
    expect(result.current.loc.search).toBe('')
  })

  it('update aplica filtro e ordenação numa única chamada e reseta a página', () => {
    const { result } = setup('/?page=5&tipo=ENTRADA')
    act(() => result.current.t.update({ busca: 'papel', tipo: null }))
    expect(new URLSearchParams(result.current.loc.search).toString()).toBe('busca=papel')
  })

  it('update com keepPage preserva a página', () => {
    const { result } = setup('/?page=5')
    act(() => result.current.t.update({ busca: 'x' }, { keepPage: true }))
    expect(new URLSearchParams(result.current.loc.search).get('page')).toBe('5')
  })
})

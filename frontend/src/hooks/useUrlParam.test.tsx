import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { useUrlParam } from './useUrlParam'

function setup(inicial = '/') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[inicial]}>{children}</MemoryRouter>
  )
  return renderHook(
    () => ({
      param: useUrlParam('dias', '30'),
      location: useLocation(),
    }),
    { wrapper }
  )
}

describe('useUrlParam', () => {
  it('usa o padrão quando a URL não tem o parâmetro', () => {
    const { result } = setup('/')
    expect(result.current.param[0]).toBe('30')
  })

  it('lê o valor da URL', () => {
    const { result } = setup('/?dias=90')
    expect(result.current.param[0]).toBe('90')
  })

  it('grava na URL valores diferentes do padrão', () => {
    const { result } = setup('/')
    act(() => result.current.param[1]('7'))
    expect(result.current.param[0]).toBe('7')
    expect(result.current.location.search).toBe('?dias=7')
  })

  it('remove da URL ao voltar ao padrão ou ficar vazio', () => {
    const { result } = setup('/?dias=7')
    act(() => result.current.param[1]('30'))
    expect(result.current.location.search).toBe('')
    act(() => result.current.param[1]('7'))
    act(() => result.current.param[1](''))
    expect(result.current.location.search).toBe('')
  })

  it('aceita função atualizadora', () => {
    const { result } = setup('/?dias=7')
    act(() => result.current.param[1]((atual) => String(Number(atual) + 1)))
    expect(result.current.param[0]).toBe('8')
  })

  it('preserva os outros parâmetros', () => {
    const { result } = setup('/?busca=papel')
    act(() => result.current.param[1]('15'))
    expect(result.current.location.search).toBe('?busca=papel&dias=15')
  })
})

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMediaQuery } from './useMediaQuery'

afterEach(() => {
  // @ts-expect-error volta ao ambiente padrão do jsdom (sem matchMedia)
  delete window.matchMedia
})

describe('useMediaQuery', () => {
  it('sem matchMedia devolve o valor padrão (desktop)', () => {
    expect(renderHook(() => useMediaQuery('(min-width: 768px)')).result.current).toBe(true)
    expect(renderHook(() => useMediaQuery('(min-width: 768px)', false)).result.current).toBe(false)
  })

  it('lê o valor atual e reage a mudanças da media query', () => {
    let aviso: () => void = () => {}
    let matches = false
    window.matchMedia = vi.fn(() => ({
      get matches() {
        return matches
      },
      addEventListener: (_: string, cb: () => void) => {
        aviso = cb
      },
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia

    const { result } = renderHook(() => useMediaQuery('(min-width: 768px)'))
    expect(result.current).toBe(false)
    matches = true
    act(() => aviso())
    expect(result.current).toBe(true)
  })
})

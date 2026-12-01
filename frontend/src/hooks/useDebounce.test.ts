import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDebounce } from './useDebounce'

describe('useDebounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('retorna o valor inicial imediatamente', () => {
    const { result } = renderHook(() => useDebounce('a', 350))
    expect(result.current).toBe('a')
  })

  it('só atualiza depois do atraso', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 350), {
      initialProps: { v: 'a' },
    })
    rerender({ v: 'ab' })
    act(() => vi.advanceTimersByTime(349))
    expect(result.current).toBe('a')
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe('ab')
  })

  it('reinicia o contador a cada mudança (só o último valor vale)', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 350), {
      initialProps: { v: 'a' },
    })
    rerender({ v: 'ab' })
    act(() => vi.advanceTimersByTime(300))
    rerender({ v: 'abc' })
    act(() => vi.advanceTimersByTime(300))
    expect(result.current).toBe('a')
    act(() => vi.advanceTimersByTime(50))
    expect(result.current).toBe('abc')
  })

  it('usa 350ms por padrão', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounce(v), { initialProps: { v: 1 } })
    rerender({ v: 2 })
    act(() => vi.advanceTimersByTime(349))
    expect(result.current).toBe(1)
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(2)
  })
})

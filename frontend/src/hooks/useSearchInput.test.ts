import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSearchInput } from './useSearchInput'

describe('useSearchInput', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('começa com o valor inicial (vindo da URL)', () => {
    const { result } = renderHook(() => useSearchInput('papel', () => {}))
    expect(result.current.value).toBe('papel')
    expect(result.current.debounced).toBe('papel')
  })

  it('atualiza o campo e chama onCommit imediatamente; o valor da consulta espera o debounce', () => {
    const onCommit = vi.fn()
    const { result } = renderHook(() => useSearchInput('', onCommit))
    act(() => result.current.onChange('tin'))
    expect(result.current.value).toBe('tin')
    expect(onCommit).toHaveBeenCalledWith('tin')
    expect(result.current.debounced).toBe('')
    act(() => vi.advanceTimersByTime(350))
    expect(result.current.debounced).toBe('tin')
  })

  it('set altera só o campo, sem chamar onCommit', () => {
    const onCommit = vi.fn()
    const { result } = renderHook(() => useSearchInput('abc', onCommit))
    act(() => result.current.set(''))
    expect(result.current.value).toBe('')
    expect(onCommit).not.toHaveBeenCalled()
  })
})

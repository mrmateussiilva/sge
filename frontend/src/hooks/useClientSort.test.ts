import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useClientSort } from './useClientSort'

interface Linha {
  nome: string | null
  valor: number
}

const rows: Linha[] = [
  { nome: 'banana', valor: 10 },
  { nome: 'Árvore', valor: 2 },
  { nome: null, valor: 5 },
  { nome: 'cereja', valor: 100 },
]
const acessores = { nome: (r: Linha) => r.nome, valor: (r: Linha) => r.valor }
const nomes = (l: Linha[]) => l.map((r) => r.nome)

describe('useClientSort', () => {
  it('sem ordenação inicial mantém a ordem original', () => {
    const { result } = renderHook(() => useClientSort(rows, acessores))
    expect(result.current.sorted).toEqual(rows)
  })

  it('ordena texto em pt-BR ignorando acento/caixa e deixa vazios no fim', () => {
    const { result } = renderHook(() => useClientSort(rows, acessores, { key: 'nome' }))
    expect(nomes(result.current.sorted)).toEqual(['Árvore', 'banana', 'cereja', null])
  })

  it('mantém vazios no fim também em ordem decrescente', () => {
    const { result } = renderHook(() => useClientSort(rows, acessores, { key: 'nome', direction: 'desc' }))
    expect(nomes(result.current.sorted)).toEqual(['cereja', 'banana', 'Árvore', null])
  })

  it('ordena números numericamente (100 depois de 10)', () => {
    const { result } = renderHook(() => useClientSort(rows, acessores, { key: 'valor' }))
    expect(result.current.sorted.map((r) => r.valor)).toEqual([2, 5, 10, 100])
  })

  it('toggleSort: nova coluna asc; mesma coluna inverte', () => {
    const { result } = renderHook(() => useClientSort(rows, acessores))
    act(() => result.current.toggleSort('valor'))
    expect(result.current.sort).toBe('valor')
    expect(result.current.direction).toBe('asc')
    act(() => result.current.toggleSort('valor'))
    expect(result.current.direction).toBe('desc')
    expect(result.current.sorted.map((r) => r.valor)).toEqual([100, 10, 5, 2])
    act(() => result.current.toggleSort('nome'))
    expect(result.current.sort).toBe('nome')
    expect(result.current.direction).toBe('asc')
  })

  it('não altera o array original', () => {
    const copia = [...rows]
    renderHook(() => useClientSort(rows, acessores, { key: 'valor' }))
    expect(rows).toEqual(copia)
  })
})

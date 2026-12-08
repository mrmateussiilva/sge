import { describe, expect, it } from 'vitest'

import { campoCSV } from './csv'

describe('campoCSV', () => {
  it('envolve em aspas e duplica aspas internas', () => {
    expect(campoCSV('Papel "A4"')).toBe('"Papel ""A4"""')
  })

  it.each(['=HYPERLINK("x")', '+cmd', '-cmd', '@SUM(A1)', '\tcmd', '\rcmd'])(
    'neutraliza %j com apóstrofo',
    (perigoso) => {
      expect(campoCSV(perigoso)).toBe(`"'${perigoso.replace(/"/g, '""')}"`)
    },
  )

  it('trata vazio, nulo e número', () => {
    expect(campoCSV(null)).toBe('""')
    expect(campoCSV(undefined)).toBe('""')
    expect(campoCSV(42)).toBe('"42"')
  })

  it('não mexe em texto comum', () => {
    expect(campoCSV('Fornecedor Ltda')).toBe('"Fornecedor Ltda"')
  })
})

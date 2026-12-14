import type { NotaOmie } from '@/types'
import { toast } from 'sonner'
import { campoCSV } from '@/lib/csv'

export const fornecedor = (n: NotaOmie) =>
  n.fornecedor_nome || n.fornecedor_razao || 'Fornecedor não identificado'
export const situacao = (n: NotaOmie) =>
  n.ja_importada ? 'Importada' : n.itens?.length && n.id_receb ? 'Pendente' : 'Incompleta'
export const dataOrdenavel = (d: string) => d?.split('/').reverse().join('') || ''
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const reais = (v: number) => moeda.format(v ?? 0)
export function formatarCNPJ(cnpj: string): string {
  if (!cnpj) return ''
  const limpo = cnpj.replace(/\D/g, '')
  if (limpo.length === 14) {
    return limpo.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  }
  return cnpj
}

export function exportarCSV(notas: NotaOmie[]) {
  if (notas.length === 0) {
    toast.error('Nenhuma nota disponível para exportar.')
    return
  }

  const cabecalho = [
    'Número NF-e',
    'Série',
    'Data Emissão',
    'Fornecedor',
    'Razão Social',
    'CNPJ',
    'Valor Total (R$)',
    'Etapa Omie',
    'Situação no SGE',
    'Chave de Acesso',
  ].join(';')

  const linhas = notas.map((n) =>
    [
      campoCSV(n.numero_nfe),
      campoCSV(n.serie),
      campoCSV(n.data_emissao),
      campoCSV(n.fornecedor_nome),
      campoCSV(n.fornecedor_razao),
      campoCSV(n.fornecedor_cnpj),
      // Valor monetário é número gerado aqui (pode ser negativo): não recebe apóstrofo.
      `"${(n.valor_total || 0).toFixed(2).replace('.', ',')}"`,
      campoCSV(n.etapa),
      campoCSV(situacao(n)),
      campoCSV(n.chave_nfe),
    ].join(';'),
  )

  const conteudoCSV = '\uFEFF' + [cabecalho, ...linhas].join('\r\n')
  const blob = new Blob([conteudoCSV], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `notas_fornecedores_omie_${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  toast.success('Exportação CSV gerada com sucesso!')
}

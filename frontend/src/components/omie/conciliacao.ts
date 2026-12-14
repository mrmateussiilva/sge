import type { NotaOmie, ProdutoCompacto, DeParaResponse } from '@/types'
export interface ItemFormState {
  idx: number
  selecionado: boolean
  acao: 'vincular' | 'criar'
  // Dados Omie originais
  descricao_omie: string
  codigo_omie: string
  unidade_omie: string
  // Valores a importar
  quantidade: string
  valor_unitario: number
  fator_conversao: string
  atualizar_custo: boolean
  // Se vincular
  produto_id: number | null
  produto_busca: string
  sugestao_automatica: boolean
  de_para_reconhecido: boolean
  // Se criar
  novo_descricao: string
  novo_tipo_produto: string
  novo_unidade_medida: string
  novo_estoque_minimo: string
  novo_categoria_id?: string
}

function adivinharTipoProduto(descricao: string): string {
  const d = (descricao || '').toUpperCase()
  if (
    d.includes('TECIDO') ||
    d.includes('MALHA') ||
    d.includes('DRY FIT') ||
    d.includes('TACTEL') ||
    d.includes('OXFORD') ||
    d.includes('HELANCA')
  ) {
    return 'TECIDO'
  }
  if (d.includes('PAPEL') || d.includes('BOBINA') || d.includes('SUBLIMATICO')) {
    return 'PAPEL'
  }
  if (
    d.includes('TINTA') ||
    d.includes('SOLVENTE') ||
    d.includes('SUBLIMACAO') ||
    d.includes('CYAN') ||
    d.includes('MAGENTA') ||
    d.includes('YELLOW') ||
    d.includes('BLACK')
  ) {
    return 'TINTA'
  }
  if (
    d.includes('ELASTICO') ||
    d.includes('ZIPER') ||
    d.includes('LINHA') ||
    d.includes('FIO') ||
    d.includes('BOTAO')
  ) {
    return 'AVIAMENTO'
  }
  return 'OUTRO'
}

function adivinharUnidade(unidade: string, tipo: string): string {
  const u = (unidade || '').trim().toUpperCase()
  if (u === 'ML' || u === 'G') return u
  if (['M', 'MT', 'METRO', 'METROS'].includes(u)) return 'M'
  if (['L', 'LT', 'LITRO', 'LITROS'].includes(u)) return 'L'
  if (['KG', 'KILO', 'QUILO'].includes(u)) return 'KG'
  if (['RL', 'ROLO', 'ROLOS'].includes(u)) return 'RL'
  if (['CX', 'CAIXA'].includes(u)) return 'CX'
  if (['PC', 'PECA', 'PÇ'].includes(u)) return 'PC'
  if (['UN', 'UND', 'UNIDADE'].includes(u)) return 'UN'
  if (tipo === 'TECIDO' || tipo === 'PAPEL') return 'M'
  if (tipo === 'TINTA') return 'L'
  return 'UN'
}

export function prepararItens(
  nota: NotaOmie,
  produtosCadastrados: ProdutoCompacto[],
  deParaData?: DeParaResponse,
): ItemFormState[] {
  const mapaDePara = deParaData?.mapa || {}

  return (nota.itens || []).map((it, idx) => {
    const descLimpa = (it.descricao || '').trim()
    const codLimpo = (it.codigo_produto || '').trim()
    const descLower = descLimpa.toLowerCase()
    const codLower = codLimpo.toLowerCase()

    let matchEncontrado: { id: number; descricao: string } | null = null
    let deParaReconhecido = false

    // 1. Tenta De-Para persistido com prioridade máxima
    const deParaPorCod = codLower ? mapaDePara[`cod:${codLower}`] : null
    const deParaPorDesc = descLower ? mapaDePara[`desc:${descLower}`] : null
    const deParaMatch = deParaPorCod || deParaPorDesc

    if (deParaMatch) {
      matchEncontrado = { id: deParaMatch.produto_id, descricao: deParaMatch.produto_descricao }
      deParaReconhecido = true
    } else if (produtosCadastrados.length > 0) {
      // 2. Busca por trecho de código se houver no cadastro
      if (codLower) {
        matchEncontrado =
          produtosCadastrados.find((p) => p.descricao.toLowerCase().includes(codLower)) || null
      }
      // 3. Busca por descrição contida ou igual
      if (!matchEncontrado && descLower) {
        matchEncontrado =
          produtosCadastrados.find((p) => {
            const pDesc = p.descricao.toLowerCase()
            return pDesc === descLower || pDesc.includes(descLower) || descLower.includes(pDesc)
          }) || null
      }
      // 4. Busca por palavras-chave principais (ex: 'dry fit branco')
      if (!matchEncontrado && descLower) {
        const palavras = descLower.split(/\s+/).filter((w) => w.length > 3)
        if (palavras.length >= 2) {
          matchEncontrado =
            produtosCadastrados.find((p) => {
              const pDesc = p.descricao.toLowerCase()
              const matches = palavras.filter((w) => pDesc.includes(w))
              return matches.length >= 2
            }) || null
        }
      }
    }

    const tipoSugerido = adivinharTipoProduto(descLimpa)
    const unidadeSugerida = adivinharUnidade(it.unidade, tipoSugerido)

    return {
      idx,
      selecionado: true,
      acao: 'vincular',
      descricao_omie: descLimpa,
      codigo_omie: codLimpo,
      unidade_omie: it.unidade || 'UN',
      quantidade: String(it.quantidade ?? ''),
      valor_unitario: it.preco_unitario || 0,
      fator_conversao: String(deParaMatch?.fator_conversao || 1),
      atualizar_custo: true,
      produto_id: matchEncontrado ? matchEncontrado.id : null,
      produto_busca: '',
      sugestao_automatica: Boolean(matchEncontrado),
      de_para_reconhecido: deParaReconhecido,
      novo_descricao: descLimpa,
      novo_tipo_produto: tipoSugerido,
      novo_unidade_medida: unidadeSugerida,
      novo_estoque_minimo: '',
      novo_categoria_id: '',
    }
  })
}

export function entrada(i: ItemFormState) {
  return Number(i.quantidade) * Number(i.fator_conversao)
}
export function pendencia(i: ItemFormState, opcoes: import('@/types').OpcoesProduto) {
  if (!(Number(i.quantidade) > 0)) return 'Informe a quantidade'
  if (!(Number(i.fator_conversao) > 0)) return 'Informe o fator'
  if (!Number.isFinite(entrada(i)) || entrada(i) <= 0.005) return 'Confira a quantidade convertida'
  if (i.acao === 'criar') return i.novo_descricao.trim() ? '' : 'Informe o nome'
  if (!opcoes.produtos?.some((p) => p.id === i.produto_id)) return 'Escolha o produto'
  if (i.sugestao_automatica && !i.de_para_reconhecido) return 'Confira a sugestão'
  return ''
}

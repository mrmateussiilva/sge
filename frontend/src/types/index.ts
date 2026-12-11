export interface Usuario {
  id: number
  username: string
  email: string
  nome_completo: string
  is_superuser: boolean
  grupos: string[]
  perfil: string
  permissoes: {
    operacional: boolean
    gestao: boolean
    admin: boolean
  }
}

export interface Alertas {
  estoque_baixo: number
  estoque_zerado: number
  ordens_pendentes: number
}

export interface MeResponse {
  ok: boolean
  user: Usuario
  alertas: Alertas
  app: {
    versao: string
    nome: string
  }
}

export interface ProdutoItem {
  id: number
  descricao: string
  quantidade: number
  quantidade_formatada: string
  estoque_minimo: number
  status_estoque: 'NORMAL' | 'BAIXO' | 'ZERADO'
  tipo_produto: string
  tipo_label: string
  fornecedor: string | null
  preco_custo: number | null
  preco_venda: number | null
  preco_custo_formatado: string
  preco_venda_formatado: string
  margem: number | null
  metros_por_rolo: number
  litros_por_vidro: number
  embalagens_estimadas: number
  tipo_tinta: string
  cor_tinta: string
  unidade_simbolo: string
}

export interface TabProduto {
  key: string
  label: string
  icon?: string
  cor?: string | null
  active: boolean
  count: number
  critical: boolean
}

export interface Paginacao {
  pagina_atual: number
  total_paginas: number
  total_itens: number
  tem_proxima: boolean
  tem_anterior: boolean
  itens_por_pagina: number
}

export interface ResumoProdutos {
  total_itens: number
  valor_custo: number
  valor_custo_formatado: string
  sem_custo: number
  baixos: number
  zerados: number
}

export interface ProdutosResponse {
  ok: boolean
  itens: ProdutoItem[]
  paginacao: Paginacao
  resumo: ResumoProdutos
  abas: TabProduto[]
  filtros_aplicados: Record<string, string>
}

export interface MovimentacaoItem {
  id: number
  produto_id: number
  produto_descricao: string
  produto_unidade: string
  tipo: 'ENTRADA' | 'SAIDA'
  tipo_display: string
  motivo: string
  motivo_display: string
  quantidade: number
  quantidade_formatada: string
  usuario: string
  data: string
  data_formatada: string
  observacao: string
}

export interface OrdemCompraItem {
  id: number
  fornecedor: { id: number; nome: string } | null
  status: 'PENDENTE' | 'APROVADA' | 'RECEBIDA' | 'CANCELADA'
  status_display: string
  data_criacao: string
  data_criacao_formatada: string
  observacao: string
  total_itens: number
  valor_total: number
  valor_total_formatado: string
}

export interface CategoriaItem {
  id: number
  nome: string
  descricao: string
  cor: string
  total_produtos: number
}

export interface FornecedorItem {
  id: number
  nome: string
  cnpj: string
  email: string
  telefone: string
  observacao: string
  prazo_entrega_dias: number
  total_produtos: number
}

export interface DashboardResumo {
  total_itens: number
  estoque_zerado: number
  estoque_baixo: number
  valor_total: number
  valor_total_formatado: string
  produtos_sem_custo: number
  calculo_completo: boolean
}

export interface DashboardResponse {
  ok: boolean
  resumo: DashboardResumo
  itens_criticos: Array<{
    id: number
    descricao: string
    fornecedor: string
    quantidade: number
    quantidade_formatada: string
    estoque_minimo: number | null
    estoque_minimo_formatado?: string
    status_estoque: string
    unidade_simbolo: string
  }>
  ultimas_movimentacoes: MovimentacaoItem[]
  ultimos_logs: Array<{
    id: number
    data: string
    data_formatada: string
    usuario: string
    acao: string
    descricao: string
    modelo: string
    objeto_id: number | null
  }>
}

export interface ProdutoCompacto {
  id: number
  descricao: string
  unidade_medida: string
  tipo_produto: string
  quantidade_formatada: string
  quantidade?: number
  preco_custo: number | null
}

export interface OpcoesProduto {
  ok: boolean
  tipos_produto: Array<{ value: string; label: string }>
  unidades_medida: Array<{ value: string; label: string }>
  tipos_tinta: Array<{ value: string; label: string }>
  cores_tinta: Array<{ value: string; label: string }>
  fornecedores: Array<{ id: number; nome: string }>
  categorias: Array<{ id: number; nome: string; cor: string }>
  produtos?: ProdutoCompacto[]
}

export * from './omie'


// ── Usuários ────────────────────────────────────────────────────────────────
export interface UsuarioItem {
  id: number
  username: string
  email: string
  is_active: boolean
  is_superuser: boolean
  perfil: string
  grupo_id: number | null
}

export interface PerfilItem {
  id: number
  nome: string
  interno: string
}

export interface UsuariosResponse {
  ok: boolean
  usuarios: UsuarioItem[]
  perfis: PerfilItem[]
}

// ── Fechamentos ─────────────────────────────────────────────────────────────
export interface FechamentoListItem {
  id: number
  data_fechamento: string
  data_fechamento_formatada: string
  usuario: string
  data_inicio: string
  data_fim: string
  periodo_formatado: string
  observacao: string
  total_itens: number
  valor_total: number
  valor_total_formatado: string
  produtos_sem_custo: number
  calculo_completo: boolean
}

export interface PeriodoSugerido {
  data_inicio: string
  data_fim: string
  periodo_formatado: string
}

export interface FechamentosResponse {
  ok: boolean
  itens: FechamentoListItem[]
  periodo_sugerido: PeriodoSugerido
}

// ── Logs de auditoria ───────────────────────────────────────────────────────
export interface LogItem {
  id: number
  data: string
  data_formatada: string
  usuario: string
  acao: string
  descricao: string
  modelo: string
  objeto_id: number | null
}

export interface LogsResponse {
  ok: boolean
  itens: LogItem[]
  paginacao: {
    pagina_atual: number
    total_paginas: number
    total_itens: number
    tem_proxima: boolean
    tem_anterior: boolean
    itens_por_pagina: number
  }
  acoes_disponiveis: { value: string; label: string }[]
  filtros_aplicados: { busca: string; acao: string }
}

// ── Relatório de movimentações ──────────────────────────────────────────────
export interface TotalPorUnidade {
  codigo: string
  simbolo: string
  /** Decimal serializado como string pelo Django (ex.: "123.50") */
  quantidade: string | number
}

export interface ProdutoAfetado {
  produto_id: number
  nome: string
  entradas: number
  entradas_formatadas: string
  saidas: number
  saidas_formatadas: string
  saldo: number
  saldo_formatado: string
}

export interface RelatorioResponse {
  ok: boolean
  periodo: { data_inicio: string; data_fim: string }
  totais_entradas: TotalPorUnidade[]
  totais_saidas: TotalPorUnidade[]
  total_movimentacoes: number
  produtos_afetados: ProdutoAfetado[]
}

// ── Detalhe de ordem de compra ──────────────────────────────────────────────
export interface OrdemDetalheItem {
  id: number
  produto_id: number
  produto_descricao: string
  produto_unidade: string
  produto_quantidade_formatada: string
  produto_preco_custo: number | null
  quantidade: number
  preco_unitario: number
  preco_unitario_formatado: string
  subtotal: number
  subtotal_formatado: string
}

export interface OrdemDetalhe {
  id: number
  fornecedor: { id: number; nome: string } | null
  status: string
  status_display: string
  data_criacao: string
  data_criacao_formatada: string
  observacao: string
  total_itens: number
  valor_total: number
  valor_total_formatado: string
}

export interface OrdemDetalheResponse {
  ok: boolean
  ordem: OrdemDetalhe
  itens: OrdemDetalheItem[]
}

// ── Detalhe de fechamento ───────────────────────────────────────────────────
export interface FechamentoDetalheItem {
  id: number
  descricao: string
  tipo: string
  categoria: string
  fornecedor: string
  unidade: string
  quantidade: number
  preco_custo: number | null
  preco_custo_formatado: string
  preco_venda: number | null
  preco_venda_formatado: string
  valor_custo: number | null
  valor_custo_formatado: string
  valor_venda: number | null
  valor_venda_formatado: string
}

export interface FechamentoDetalhe extends FechamentoListItem {
  valor_total_venda: number
  valor_total_venda_formatado: string
}

export interface FechamentoDetalheResponse {
  ok: boolean
  fechamento: FechamentoDetalhe
  itens: FechamentoDetalheItem[]
}

// ── Detalhe de produto ──────────────────────────────────────────────────────
export interface MovimentacaoProdutoItem {
  id: number
  tipo: string
  tipo_display: string
  motivo: string
  motivo_display: string
  quantidade: number
  quantidade_formatada: string
  usuario: string
  data: string
  data_formatada: string
  observacao: string
}

export interface HistoricoPrecoItem {
  id: number
  data: string
  data_formatada: string
  usuario: string
  preco_custo_antigo: number | null
  preco_custo_novo: number | null
  preco_venda_antigo: number | null
  preco_venda_novo: number | null
  preco_custo_antigo_formatado: string
  preco_custo_novo_formatado: string
  preco_venda_antigo_formatado: string
  preco_venda_novo_formatado: string
}

/** Produto como serializado no endpoint de detalhe (fornecedor/categoria são objetos). */
export interface ProdutoDetalhado extends Omit<ProdutoItem, 'fornecedor'> {
  unidade_medida: string
  unidade_nome: string
  lucro: number | null
  fornecedor: { id: number; nome: string } | null
  categoria: { id: number; nome: string; cor: string } | null
}

// ── Notificações (log de envios) ────────────────────────────────────────────
export interface NotificacaoLog {
  id: number
  event: string
  event_id: string
  severity: string
  audience: string
  sucesso: boolean
  payload: unknown
  http_status: number | null
  erro: string
  created_at: string
}

export interface NotificacaoLogsResponse {
  ok: boolean
  itens: NotificacaoLog[]
  paginacao: Paginacao
}

export interface SugestaoItem {
  produto_id: number
  descricao: string
  unidade: string
  saldo: number
  minimo: number
  quantidade_sugerida: number
  embalagens: string
  motivo?: 'consumo' | 'minimo'
  confianca?: '' | 'alta' | 'media' | 'baixa'
  preco_unitario: number
  total: number
}

export interface SugestaoFornecedor {
  fornecedor_id: number | null
  fornecedor: string
  total: number
  total_formatado: string
  itens: SugestaoItem[]
}

export interface ConsumoRecebido {
  id: number
  referencia: string
  criado_em: string
  criado_em_formatado: string
  itens: { produto_id: number; produto: string; quantidade: number; quantidade_formatada: string }[]
}

export type StatusConsumo = 'urgente' | 'comprar' | 'ok'
export interface RupturaPrevista {
  dias: number | null
  dias_cedo: number | null
  dias_tarde: number | null
  data: string | null
  data_cedo: string | null
  data_tarde: string | null
  limite_pedido: string | null
  /** > 0: o pedido já devia ter sido feito há esse número de dias. */
  atraso_dias: number
  tendencia_pct_semana: number
  /** Totais semanais, do mais antigo ao mais recente. */
  semanas: number[]
}

export type ConfiancaConsumo = 'alta' | 'media' | 'baixa'

export interface ConsumoMaterialItem {
  produto_id: number
  descricao: string
  categoria: string
  unidade: string
  saldo: number
  consumo: Record<'1' | '6' | '12', number>
  media_diaria: number
  cobertura_dias: number | null
  em_ordem: number
  comprar: number
  embalagens: string
  status: StatusConsumo
  confianca: ConfiancaConsumo
  divergencia: '' | 'alta' | 'queda'
  prazo_dias: number
  ruptura: RupturaPrevista | null
  minimo: number | null
  minimo_sugerido: number | null
}

export interface ConsumoMaterialResponse {
  ok: boolean
  gerado_em: string
  dados_desde: string | null
  janela_dias: number
  historico_curto: boolean
  dias_cobertura: number
  periodos: Array<{ meses: 1 | 6 | 12; completo: boolean }>
  totais: Array<{ unidade: string; consumo: Record<'1' | '6' | '12', number> }>
  produtos: ConsumoMaterialItem[]
  resumo: { urgentes: number; a_comprar: number; pedido_atrasado: number; consumo_anormal: number }
}

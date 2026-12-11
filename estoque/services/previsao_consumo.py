"""Previsão de consumo diário por produto, robusta a picos e atenta à recência.

Base dos cálculos de cobertura e de sugestão de compra. Tudo em ``Decimal``.

Regras:
- série diária = soma das saídas de consumo por dia local, com zeros nos dias sem saída;
- picos: dias acima do percentil ``PERCENTIL_PICO`` dos dias com saída são limitados a ele
  (só com ao menos ``MIN_DIAS_PARA_APARAR`` dias com saída; antes disso não há como saber o que é pico);
- recência: média dos últimos ``JANELA_RECENTE_DIAS`` e média do restante da janela são
  combinadas com ``PESO_RECENTE`` / ``1 - PESO_RECENTE``. Consumo uniforme dá a média simples.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from .consumo_material import saidas_de_consumo

JANELA_PADRAO_DIAS = 90
JANELA_RECENTE_DIAS = 30
PESO_RECENTE = Decimal('0.5')
PERCENTIL_PICO = Decimal('0.95')
MIN_DIAS_PARA_APARAR = 8
# Confiança: histórico (dias) e nº de dias com saída.
ALTA_DIAS, ALTA_SAIDAS = 60, 8
MEDIA_DIAS, MEDIA_SAIDAS = 30, 3
# Divergência: consumo recente comparado ao restante da janela.
DIVERGENCIA_FATOR = Decimal('3')

ZERO = Decimal('0')
MILESIMO = Decimal('0.001')


@dataclass(frozen=True)
class Previsao:
    media_diaria: Decimal        # robusta (aparada + recência)
    media_simples: Decimal       # total / dias da janela, sem ajustes
    media_recente: Decimal
    dias_com_saida: int
    janela_dias: int
    confianca: str               # alta | media | baixa
    divergencia: str             # '' | 'alta' | 'queda'


def _percentil(valores_ordenados, p):
    """Percentil por posição mais próxima (sem interpolar: o resultado é um dia real)."""
    indice = min(len(valores_ordenados) - 1, int((p * len(valores_ordenados)).to_integral_value('ROUND_CEILING')) - 1)
    return valores_ordenados[max(0, indice)]


def aparar_picos(valores):
    """Limita cada dia ao percentil de pico dos dias com saída. Sem dados suficientes, não altera."""
    positivos = sorted(v for v in valores if v > 0)
    if len(positivos) < MIN_DIAS_PARA_APARAR:
        return list(valores)
    teto = _percentil(positivos, PERCENTIL_PICO)
    return [min(v, teto) for v in valores]


def classificar_confianca(janela_dias, dias_com_saida):
    if janela_dias >= ALTA_DIAS and dias_com_saida >= ALTA_SAIDAS:
        return 'alta'
    if janela_dias >= MEDIA_DIAS and dias_com_saida >= MEDIA_SAIDAS:
        return 'media'
    return 'baixa'


def prever(serie_por_dia, janela_dias, hoje):
    """Previsão a partir de ``{data: quantidade}`` já filtrada à janela."""
    janela_dias = max(1, janela_dias)
    # índice 0 = hoje, 1 = ontem ... janela_dias-1
    valores = [Decimal(str(serie_por_dia.get(hoje - timedelta(days=i), 0))) for i in range(janela_dias)]
    aparados = aparar_picos(valores)

    n_recente = min(JANELA_RECENTE_DIAS, janela_dias)
    recente = aparados[:n_recente]
    antigo = aparados[n_recente:]
    media_recente = sum(recente, ZERO) / len(recente)
    if antigo:
        media_antiga = sum(antigo, ZERO) / len(antigo)
        media = PESO_RECENTE * media_recente + (1 - PESO_RECENTE) * media_antiga
    else:
        media_antiga, media = None, media_recente

    dias_com_saida = sum(1 for v in valores if v > 0)
    divergencia = ''
    if media_antiga is not None and dias_com_saida >= MEDIA_SAIDAS:
        if media_recente > media_antiga * DIVERGENCIA_FATOR and media_recente > 0:
            divergencia = 'alta'
        elif media_antiga > 0 and media_recente == 0:
            divergencia = 'queda'

    return Previsao(
        media_diaria=media.quantize(MILESIMO),
        media_simples=(sum(valores, ZERO) / janela_dias).quantize(MILESIMO),
        media_recente=media_recente.quantize(MILESIMO),
        dias_com_saida=dias_com_saida,
        janela_dias=janela_dias,
        confianca=classificar_confianca(janela_dias, dias_com_saida),
        divergencia=divergencia,
    )


def janela_historico(agora=None, maxima=JANELA_PADRAO_DIAS):
    """``(primeira_movimentacao, dias_de_historico, janela)``: a janela encolhe se o histórico é curto."""
    from django.db.models import Min

    from ..models import Movimentacao

    agora = agora or timezone.now()
    primeira = Movimentacao.objects.aggregate(p=Min('data'))['p']
    dias = (agora - primeira).days if primeira else 0
    return primeira, dias, max(1, min(maxima, dias))


def series_por_produto(janela_dias, agora=None, produto_ids=None):
    """Saídas de consumo por dia local: ``{produto_id: {data: quantidade}}``."""
    agora = agora or timezone.now()
    corte = agora - timedelta(days=janela_dias)
    consulta = saidas_de_consumo().filter(data__gte=corte)
    if produto_ids is not None:
        consulta = consulta.filter(produto_id__in=produto_ids)
    series = defaultdict(lambda: defaultdict(Decimal))
    for produto_id, data, quantidade in consulta.values_list('produto_id', 'data', 'quantidade'):
        series[produto_id][timezone.localtime(data).date()] += quantidade
    return series


def valores_diarios(serie, dias, hoje):
    """Consumo de cada um dos últimos ``dias`` dias, de hoje para trás."""
    return [Decimal(str(serie.get(hoje - timedelta(days=i), 0))) for i in range(dias)]


def prever_todos(janela_dias, agora=None, produto_ids=None):
    """Previsão de cada produto com consumo na janela: ``{produto_id: Previsao}``."""
    agora = agora or timezone.now()
    hoje = timezone.localtime(agora).date()
    series = series_por_produto(janela_dias, agora, produto_ids)
    return {pid: prever(serie, janela_dias, hoje) for pid, serie in series.items()}

"""Predição de ruptura de estoque (estatística leve, sem dependências novas).

Parte do consumo diário robusto de ``previsao_consumo`` (média aparada e ponderada pela recência)
e acrescenta o que a média simples não enxerga:

- **sazonalidade semanal**: fator por dia da semana (encolhido 50% em direção a 1, para não
  exagerar com pouco histórico), só com ``MIN_SEMANAS_SAZONAL`` semanas e dias com saída suficientes;
- **tendência**: inclinação da regressão linear dos totais semanais (≥ ``MIN_SEMANAS_TENDENCIA``
  semanas), limitada a ±``TENDENCIA_MAX_SEMANA`` por semana e amortecida (cresce até
  ``TENDENCIA_SEMANAS_AMORTECIDA`` semanas e depois fica constante);
- **intervalo**: a dispersão dos totais semanais gera um cenário otimista e um pessimista
  (sem histórico para medir, assume ±25%);
- **ruptura**: simula dia a dia o saldo até zerar (horizonte de ``HORIZONTE_DIAS``) e devolve a
  data central e o intervalo; ``limite_pedido`` = data de ruptura − prazo de entrega;
- **anomalia**: total dos últimos 7 dias contra as semanas anteriores (≥ ``Z_ANOMALIA`` desvios
  e pelo menos 50% de diferença).

Quantidades em ``Decimal``. Nada aqui grava dados.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

HORIZONTE_DIAS = 180
SEMANAS_MAX = 8
MIN_SEMANAS_TENDENCIA = 6
MIN_SEMANAS_SAZONAL = 4
MIN_DIAS_SAIDA_SAZONAL = 15
MIN_SEMANAS_ANOMALIA = 4
TENDENCIA_MAX_SEMANA = Decimal('0.20')
TENDENCIA_SEMANAS_AMORTECIDA = 4
INCERTEZA_SEM_HISTORICO = Decimal('0.25')
Z_ANOMALIA = Decimal('2')
FATOR_ANOMALIA = Decimal('0.5')   # diferença mínima (50%) além do z-score

ZERO = Decimal('0')
UM = Decimal('1')
DECIMO = Decimal('0.1')
CENTESIMO = Decimal('0.01')


@dataclass(frozen=True)
class Ruptura:
    dias: Decimal | None              # cenário central (None = não zera dentro do horizonte)
    dias_cedo: Decimal | None         # cenário pessimista (consumo maior)
    dias_tarde: Decimal | None        # cenário otimista (consumo menor)
    data: date | None
    data_cedo: date | None
    data_tarde: date | None
    limite_pedido: date | None        # data da ruptura − prazo de entrega
    atraso_dias: int                  # > 0: o pedido já devia ter sido feito
    tendencia_pct_semana: Decimal     # 0 sem histórico suficiente
    anomalia: str                     # '' | 'alta' | 'baixa'
    semanas: tuple                    # totais semanais, do mais antigo ao mais recente


def totais_semanais(valores, maximo=SEMANAS_MAX):
    """``valores`` do dia mais recente para o mais antigo. Devolve os totais, do mais antigo ao mais recente."""
    n = min(maximo, len(valores) // 7)
    return [sum(valores[7 * j:7 * j + 7], ZERO) for j in reversed(range(n))]


def _media(valores):
    return sum(valores, ZERO) / len(valores)


def _desvio(valores):
    media = _media(valores)
    return (sum(((v - media) ** 2 for v in valores), ZERO) / len(valores)).sqrt()


def fatores_dia_da_semana(valores_recentes_primeiro, hoje):
    """Fator de consumo por dia da semana (``weekday()`` 0=segunda), média 1. Sem dados suficientes, tudo 1."""
    neutro = [UM] * 7
    n = len(valores_recentes_primeiro)
    if n < 7 * MIN_SEMANAS_SAZONAL:
        return neutro
    if sum(1 for v in valores_recentes_primeiro if v > 0) < MIN_DIAS_SAIDA_SAZONAL:
        return neutro
    geral = _media(valores_recentes_primeiro)
    if geral <= 0:
        return neutro
    soma, qtd = [ZERO] * 7, [0] * 7
    for i, v in enumerate(valores_recentes_primeiro):
        dia = (hoje - timedelta(days=i)).weekday()
        soma[dia] += v
        qtd[dia] += 1
    bruto = [(soma[d] / qtd[d]) / geral if qtd[d] else UM for d in range(7)]
    encolhido = [Decimal('0.5') + Decimal('0.5') * f for f in bruto]
    escala = _media(encolhido)
    return [f / escala for f in encolhido]


def tendencia_relativa(semanas):
    """Variação relativa por semana (regressão linear), limitada; 0 se faltar histórico."""
    if len(semanas) < MIN_SEMANAS_TENDENCIA:
        return ZERO
    y = semanas[-SEMANAS_MAX:]
    n = len(y)
    media_y = _media(y)
    if media_y <= 0:
        return ZERO
    media_x = Decimal(n - 1) / 2
    denominador = sum(((Decimal(i) - media_x) ** 2 for i in range(n)), ZERO)
    inclinacao = sum(((Decimal(i) - media_x) * (v - media_y) for i, v in enumerate(y)), ZERO) / denominador
    relativa = inclinacao / media_y
    return max(-TENDENCIA_MAX_SEMANA, min(TENDENCIA_MAX_SEMANA, relativa))


def classificar_anomalia(semanas):
    """'alta'/'baixa' quando a última semana foge do padrão das anteriores."""
    if len(semanas) < MIN_SEMANAS_ANOMALIA:
        return ''
    ultima, anteriores = semanas[-1], semanas[:-1]
    media = _media(anteriores)
    desvio = _desvio(anteriores)
    if media <= 0 or desvio <= 0:
        return ''
    z = (ultima - media) / desvio
    if z >= Z_ANOMALIA and ultima > media * (UM + FATOR_ANOMALIA):
        return 'alta'
    if z <= -Z_ANOMALIA and ultima < media * (UM - FATOR_ANOMALIA):
        return 'baixa'
    return ''


def _simular(saldo, taxa, fatores, tendencia, hoje):
    """Dias até o saldo zerar com ``taxa`` diária (None se não zera no horizonte)."""
    if taxa <= 0:
        return None
    restante = saldo
    for k in range(1, HORIZONTE_DIAS + 1):
        crescimento = max(ZERO, UM + tendencia * min(Decimal(k) / 7, Decimal(TENDENCIA_SEMANAS_AMORTECIDA)))
        consumo_dia = taxa * fatores[(hoje + timedelta(days=k - 1)).weekday()] * crescimento
        if consumo_dia <= 0:
            continue
        if restante <= consumo_dia:
            return (Decimal(k - 1) + restante / consumo_dia).quantize(DECIMO)
        restante -= consumo_dia
    return None


def _data(hoje, dias):
    return None if dias is None else hoje + timedelta(days=int(dias))


def prever_ruptura(valores_recentes_primeiro, saldo, media_diaria, prazo_dias, hoje):
    """Previsão de ruptura. ``valores_recentes_primeiro``: consumo de cada dia, de hoje para trás."""
    valores = list(valores_recentes_primeiro)
    semanas = totais_semanais(valores)
    tendencia = tendencia_relativa(semanas)
    fatores = fatores_dia_da_semana(valores, hoje)
    anomalia = classificar_anomalia(semanas)

    if len(semanas) >= MIN_SEMANAS_ANOMALIA:
        incerteza = _desvio(semanas) / 7
    else:
        incerteza = media_diaria * INCERTEZA_SEM_HISTORICO

    if saldo <= 0 or media_diaria <= 0:
        central = cedo = tarde = Decimal('0.0') if saldo <= 0 and media_diaria > 0 else None
    else:
        central = _simular(saldo, media_diaria, fatores, tendencia, hoje)
        cedo = _simular(saldo, media_diaria + incerteza, fatores, tendencia, hoje)
        tarde = _simular(saldo, max(media_diaria - incerteza, ZERO), fatores, tendencia, hoje)

    data = _data(hoje, central)
    limite = None if data is None else data - timedelta(days=prazo_dias)
    return Ruptura(
        dias=central, dias_cedo=cedo, dias_tarde=tarde,
        data=data, data_cedo=_data(hoje, cedo), data_tarde=_data(hoje, tarde),
        limite_pedido=limite,
        atraso_dias=(hoje - limite).days if limite is not None else 0,
        tendencia_pct_semana=(tendencia * 100).quantize(DECIMO) if len(semanas) >= MIN_SEMANAS_TENDENCIA else ZERO,
        anomalia=anomalia,
        semanas=tuple(s.quantize(CENTESIMO) for s in semanas),
    )


"""Consumo de material (saídas) nos últimos 1/6/12 meses e quanto comprar para ficar 30 dias à frente.

Tudo vem das movimentações, em quantidade (sem valores em R$). Não depende de fornecedor.
"""
import calendar
from dataclasses import dataclass
from datetime import timedelta
from decimal import ROUND_CEILING, Decimal

from django.conf import settings
from django.db.models import Q, Sum
from django.utils import timezone

from ..models import ItemOrdemCompra, Movimentacao, Produto
from .sugestao_compra import STATUS_ORDEM_ABERTA
from .units import UNIDADES, unidade_base_codigo

PERIODOS_MESES = (1, 6, 12)
JANELA_MEDIA_DIAS = 90   # consumo médio por dia = últimos 90 dias (ou o histórico que existir)
HISTORICO_MINIMO_DIAS = 30  # com menos que isso, a média é pouco confiável
DIAS_COBERTURA = 30      # "um mês à frente"
DIAS_URGENTE = 7         # cobertura menor que isso = urgente

ZERO = Decimal('0.00')

# Saídas que NÃO são uso de material: acertos de inventário. Registros antigos de ajuste de saldo
# (edição do produto, carga inicial, importação CSV) foram gravados sem motivo; o texto os identifica.
PREFIXOS_AJUSTE_LEGADO = ('Ajuste de saldo', 'Estoque inicial')


def saidas_de_consumo():
    """Saídas que contam como consumo de material."""
    legado = Q()
    for prefixo in PREFIXOS_AJUSTE_LEGADO:
        legado |= Q(observacao__startswith=prefixo)
    return (
        Movimentacao.objects
        .filter(tipo='SAIDA')
        .exclude(motivo='AJUSTE')
        .exclude(Q(motivo='') & legado)
    )


def subtrair_meses(momento, meses):
    """Mesmo dia/hora de ``meses`` atrás (ajusta para o último dia do mês quando preciso)."""
    indice = momento.year * 12 + (momento.month - 1) - meses
    ano, mes = divmod(indice, 12)
    mes += 1
    dia = min(momento.day, calendar.monthrange(ano, mes)[1])
    return momento.replace(year=ano, month=mes, day=dia)


@dataclass
class ProdutoConsumo:
    produto: Produto
    consumo: dict          # {meses: Decimal}
    media_diaria: Decimal
    em_ordem: Decimal
    comprar: Decimal
    embalagens: str
    cobertura_dias: Decimal | None
    status: str            # urgente | comprar | ok
    confianca: str = 'baixa'    # alta | media | baixa (qualidade do histórico)
    divergencia: str = ''       # '' | alta | queda (consumo recente fora do padrão)
    prazo_dias: int = DIAS_URGENTE  # prazo de entrega do fornecedor (limite de urgência)
    minimo_sugerido: Decimal | None = None  # consumo diário × (prazo + segurança)
    ruptura: object = None                  # predicao.Ruptura (data prevista, intervalo, tendência)


def _status(cobertura, comprar, prazo=DIAS_URGENTE):
    if cobertura is not None and cobertura < prazo:
        return 'urgente'
    return 'comprar' if comprar > 0 else 'ok'


def minimo_sugerido(media_diaria, prazo_dias):
    """Ponto de pedido: consumo durante o prazo de entrega mais os dias de segurança."""
    if media_diaria <= 0:
        return None
    dias = prazo_dias + settings.STOCK_SAFETY_DAYS
    return (media_diaria * dias).quantize(Decimal('0.01'), rounding=ROUND_CEILING)


def necessidade_de_compra(produto, media, pedido):
    from .reposicao import necessidade_de_compra as _n  # import tardio (evita ciclo)
    return _n(produto, media, pedido)


def calcular(agora=None):
    """Monta o relatório completo. Devolve um dict pronto para virar JSON."""
    agora = agora or timezone.now()
    cortes = {m: subtrair_meses(agora, m) for m in PERIODOS_MESES}

    from .previsao_consumo import janela_historico  # import tardio: previsao_consumo importa este módulo
    primeira, dias_historico, janela = janela_historico(agora, JANELA_MEDIA_DIAS)
    corte_janela = agora - timedelta(days=janela)

    agregados = {
        f'm{m}': Sum('quantidade', filter=Q(data__gte=corte)) for m, corte in cortes.items()
    }
    agregados['janela'] = Sum('quantidade', filter=Q(data__gte=corte_janela))
    linhas = (
        saidas_de_consumo()
        .filter(data__gte=cortes[max(PERIODOS_MESES)])
        .values('produto_id')
        .annotate(**agregados)
    )
    por_produto = {linha['produto_id']: linha for linha in linhas}

    # imports tardios: estes módulos importam este (saidas_de_consumo, subtrair_meses)
    from .predicao import HORIZONTE_DIAS, prever_ruptura
    from .previsao_consumo import prever, series_por_produto, valores_diarios
    hoje = timezone.localtime(agora).date()
    dias_serie = max(janela, min(HORIZONTE_DIAS, dias_historico))
    series = series_por_produto(dias_serie, agora, list(por_produto))

    em_ordem = {
        linha['produto_id']: linha['total'] or ZERO
        for linha in (
            ItemOrdemCompra.objects
            .filter(ordem__status__in=STATUS_ORDEM_ABERTA, produto_id__in=por_produto)
            .values('produto_id')
            .annotate(total=Sum('quantidade'))
        )
    }

    itens = []
    totais = {}
    for produto in Produto.objects.filter(pk__in=por_produto).select_related('categoria', 'fornecedor'):
        linha = por_produto[produto.pk]
        consumo = {m: Decimal(str(linha[f'm{m}'] or 0)).quantize(ZERO) for m in PERIODOS_MESES}
        # Consumo só fora da janela de previsão (entre ~90 dias e 12 meses atrás): sem previsão, média zero.
        serie = series.get(produto.pk, {})
        previsao = prever(serie, janela, hoje)
        media = previsao.media_diaria
        prazo = produto.fornecedor.prazo_entrega_dias if produto.fornecedor else DIAS_URGENTE
        pedido = Decimal(str(em_ordem.get(produto.pk, 0))).quantize(ZERO)
        saldo = produto.quantidade_base

        comprar, embalagens = ZERO, ''
        cobertura = None
        if media > 0:
            cobertura = (saldo / media).quantize(Decimal('0.1'))
            comprar, embalagens, _ = necessidade_de_compra(produto, media, pedido)

        ruptura = prever_ruptura(valores_diarios(serie, dias_serie, hoje), saldo, media, prazo, hoje)
        # A ruptura prevista (sazonalidade e tendência) é mais fiel que saldo ÷ média; sem ela, a cobertura simples.
        dias_para_acabar = ruptura.dias if ruptura.dias is not None else cobertura
        itens.append(ProdutoConsumo(
            produto, consumo, media, pedido, comprar, embalagens, cobertura,
            _status(dias_para_acabar, comprar, prazo), previsao.confianca,
            ruptura.anomalia or previsao.divergencia, prazo,
            minimo_sugerido(media, prazo), ruptura,
        ))

        codigo = unidade_base_codigo(produto)
        acumulado = totais.setdefault(codigo, {m: ZERO for m in PERIODOS_MESES})
        for m in PERIODOS_MESES:
            acumulado[m] += consumo[m]

    ordem_status = {'urgente': 0, 'comprar': 1, 'ok': 2}
    itens.sort(key=lambda i: (ordem_status[i.status], -i.consumo[6], i.produto.descricao.lower()))

    return {
        'gerado_em': agora,
        'dados_desde': primeira,
        'janela_dias': janela,
        'historico_curto': dias_historico < HISTORICO_MINIMO_DIAS,
        'dias_cobertura': DIAS_COBERTURA,
        'periodos': [
            {'meses': m, 'completo': bool(primeira and primeira <= cortes[m])} for m in PERIODOS_MESES
        ],
        'produtos': itens,
        'totais': totais,
    }


def simbolo_unidade(codigo):
    return UNIDADES.get(codigo, UNIDADES['OUTRO']).simbolo

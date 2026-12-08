"""Consumo de material (saídas) nos últimos 1/6/12 meses e quanto comprar para ficar 30 dias à frente.

Tudo vem das movimentações, em quantidade (sem valores em R$). Não depende de fornecedor.
"""
import calendar
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from django.db.models import Min, Q, Sum
from django.utils import timezone

from ..models import ItemOrdemCompra, Movimentacao, Produto
from .sugestao_compra import STATUS_ORDEM_ABERTA, arredondar_para_embalagem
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


def _status(cobertura, comprar):
    if cobertura is not None and cobertura < DIAS_URGENTE:
        return 'urgente'
    return 'comprar' if comprar > 0 else 'ok'


def calcular(agora=None):
    """Monta o relatório completo. Devolve um dict pronto para virar JSON."""
    agora = agora or timezone.now()
    cortes = {m: subtrair_meses(agora, m) for m in PERIODOS_MESES}

    primeira = Movimentacao.objects.aggregate(p=Min('data'))['p']
    dias_historico = (agora - primeira).days if primeira else 0
    janela = max(1, min(JANELA_MEDIA_DIAS, dias_historico))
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
    for produto in Produto.objects.filter(pk__in=por_produto).select_related('categoria'):
        linha = por_produto[produto.pk]
        consumo = {m: Decimal(str(linha[f'm{m}'] or 0)).quantize(ZERO) for m in PERIODOS_MESES}
        media = (Decimal(str(linha['janela'] or 0)) / janela).quantize(Decimal('0.001'))
        pedido = Decimal(str(em_ordem.get(produto.pk, 0))).quantize(ZERO)
        saldo = produto.quantidade_base

        comprar, embalagens = ZERO, ''
        cobertura = None
        if media > 0:
            cobertura = (saldo / media).quantize(Decimal('0.1'))
            falta = media * DIAS_COBERTURA - saldo - pedido
            if falta > 0:
                comprar, embalagens = arredondar_para_embalagem(produto, falta)

        itens.append(ProdutoConsumo(
            produto, consumo, media, pedido, comprar, embalagens, cobertura, _status(cobertura, comprar),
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

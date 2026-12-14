"""Consumo de material (saídas) nos últimos 1/6/12 meses e quanto comprar para ficar 30 dias à frente.

Tudo vem das movimentações, em quantidade (sem valores em R$). Não depende de fornecedor.
"""
import calendar
from dataclasses import dataclass, replace
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from ..models import Movimentacao, Produto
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


def calcular(agora=None):
    """Monta o relatório completo. Devolve um dict pronto para virar JSON."""
    agora = agora or timezone.now()
    cortes = {m: subtrair_meses(agora, m) for m in PERIODOS_MESES}

    from .previsao_consumo import janela_historico  # import tardio: previsao_consumo importa este módulo
    primeira, dias_historico, janela = janela_historico(agora, JANELA_MEDIA_DIAS)

    agregados = {
        f'm{m}': Sum('quantidade', filter=Q(data__gte=corte)) for m, corte in cortes.items()
    }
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
    dias_serie = max(90, min(HORIZONTE_DIAS, dias_historico))
    series = series_por_produto(dias_serie, agora, list(por_produto))

    from .planejamento import planejar
    produtos = list(Produto.objects.filter(pk__in=por_produto).select_related('categoria', 'fornecedor'))
    planos = planejar(agora, produtos, series=series)

    itens = []
    totais = {}
    for produto in produtos:
        linha = por_produto[produto.pk]
        consumo = {m: Decimal(str(linha[f'm{m}'] or 0)).quantize(ZERO) for m in PERIODOS_MESES}
        # Consumo só fora da janela de previsão (entre ~90 dias e 12 meses atrás): sem previsão, média zero.
        serie = series.get(produto.pk, {})
        previsao = prever(serie, janela, hoje)
        plano = planos[produto.pk]
        media = plano['media'].quantize(Decimal('.001'))
        prazo, pedido = plano['prazo'], plano['aberto']
        comprar, embalagens = plano['comprar'], plano['embalagens']
        cobertura = Decimal(plano['cobertura']) if plano['cobertura'] is not None else None
        ruptura = prever_ruptura(valores_diarios(serie, dias_serie, hoje), plano['livre'], media, prazo, hoje)
        limite = plano['limite']
        if plano['confirmado'] or ruptura.data != plano['ruptura']:
            ruptura = replace(ruptura, dias_cedo=None, dias_tarde=None, data_cedo=None, data_tarde=None)
        ruptura = replace(ruptura, dias=cobertura, data=plano['ruptura'], limite_pedido=limite,
                          atraso_dias=(hoje-limite).days if limite else 0)
        status = 'urgente' if plano['risco'] else 'comprar' if comprar else 'ok'
        itens.append(ProdutoConsumo(
            produto, consumo, media, pedido, comprar, embalagens, cobertura,
            status, plano['confianca'],
            ruptura.anomalia or previsao.divergencia, prazo,
            plano['calculado'] or None, ruptura,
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

"""Sugestão automática de compra para produtos com estoque baixo ou zerado."""
from dataclasses import dataclass, field
from decimal import Decimal, ROUND_CEILING

from django.db.models import Q

from ..models import ItemOrdemCompra, Produto
from .estoque_status import filtro_baixo, filtro_zerado

CENTAVO = Decimal('0.01')
STATUS_ORDEM_ABERTA = ('PENDENTE', 'APROVADA')


@dataclass
class ItemSugerido:
    produto_id: int
    descricao: str
    unidade: str
    saldo: Decimal
    minimo: Decimal
    quantidade: Decimal
    preco_unitario: Decimal
    embalagens: str = ''
    motivo: str = 'minimo'        # consumo | minimo (qual alvo definiu a quantidade)
    confianca: str = ''           # qualidade do histórico de consumo ('' = sem histórico)

    @property
    def total(self):
        return (self.quantidade * self.preco_unitario).quantize(CENTAVO)


@dataclass
class SugestaoFornecedor:
    fornecedor_id: int | None
    fornecedor_nome: str
    itens: list[ItemSugerido] = field(default_factory=list)

    @property
    def total(self):
        return sum((i.total for i in self.itens), Decimal('0.00'))


def _multiplo_embalagem(produto):
    if produto.metros_por_rolo:
        return produto.metros_por_rolo, 'rolo(s)'
    if produto.litros_por_vidro:
        return produto.litros_por_vidro, 'vidro(s)'
    return None, ''


def quantidade_sugerida(produto, fator=None, media_diaria=None):
    """Quanto comprar para voltar ao estoque-alvo, arredondado para embalagens fechadas.

    Alvo = maior entre estoque mínimo × fator (padrão: ``STOCK_TARGET_MULTIPLIER``) e, quando há
    ``media_diaria``, consumo de 30 dias (regra única em ``reposicao``).
    Retorna ``(quantidade, texto_embalagens)``; quantidade 0 se não há o que repor.
    """
    from .reposicao import necessidade_de_compra

    quantidade, embalagens, _ = necessidade_de_compra(produto, media_diaria, fator=fator)
    return quantidade, embalagens


def arredondar_para_embalagem(produto, quantidade):
    """Arredonda para cima até a embalagem fechada (rolo/vidro), se o produto tiver uma.

    Retorna ``(quantidade, texto_embalagens)``.
    """
    multiplo, rotulo = _multiplo_embalagem(produto)
    if multiplo:
        n = (quantidade / multiplo).to_integral_value(rounding=ROUND_CEILING)
        return (n * multiplo).quantize(CENTAVO), f'{n} {rotulo}'
    return quantidade.quantize(CENTAVO, rounding=ROUND_CEILING), ''


def produtos_para_repor():
    """Produtos baixos/zerados com mínimo definido e sem ordem de compra em aberto."""
    em_ordem = ItemOrdemCompra.objects.filter(
        ordem__status__in=STATUS_ORDEM_ABERTA,
    ).values('produto_id')
    return (
        Produto.objects
        .filter(Q(filtro_baixo()) | (filtro_zerado() & Q(estoque_minimo__gt=0)))
        .exclude(pk__in=em_ordem)
        .select_related('fornecedor')
        .order_by('descricao')
    )


def gerar_sugestoes(produtos=None):
    """Agrupa a sugestão de compra por fornecedor."""
    from .previsao_consumo import janela_historico, prever_todos
    from .reposicao import necessidade_de_compra

    produtos = list(produtos_para_repor() if produtos is None else produtos)
    _, _, janela = janela_historico()
    previsoes = prever_todos(janela, produto_ids=[p.pk for p in produtos])
    grupos: dict[int | None, SugestaoFornecedor] = {}
    for produto in produtos:
        previsao = previsoes.get(produto.pk)
        qtd, embalagens, motivo = necessidade_de_compra(produto, previsao.media_diaria if previsao else None)
        if qtd <= 0:
            continue
        fornecedor = produto.fornecedor
        chave = fornecedor.pk if fornecedor else None
        grupo = grupos.setdefault(
            chave,
            SugestaoFornecedor(chave, fornecedor.nome if fornecedor else 'Sem fornecedor'),
        )
        grupo.itens.append(ItemSugerido(
            produto_id=produto.pk,
            descricao=produto.descricao,
            unidade=produto.unidade_base_codigo,
            saldo=produto.quantidade_base,
            minimo=produto.estoque_minimo,
            quantidade=qtd,
            preco_unitario=produto.preco_custo or Decimal('0.00'),
            embalagens=embalagens,
            motivo=motivo,
            confianca=previsao.confianca if previsao else '',
        ))
    return sorted(grupos.values(), key=lambda g: (g.fornecedor_id is None, g.fornecedor_nome.lower()))

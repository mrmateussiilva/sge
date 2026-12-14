"""Lembretes periódicos de estoque baixo, enquanto o produto não for reposto."""
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from notifications.events import notify_stock_reminder, registrar_alerta_enviado
from notifications.models import StockAlertState

from ..models import Produto
from .estoque_status import BAIXO, ZERADO, classificar_estoque, filtro_baixo, filtro_zerado
from .sugestao_compra import gerar_sugestoes
from .units import formatar_quantidade


def _num(valor):
    return float(Decimal(str(valor)))


PREVISTO = 'PREVISTO'  # ainda acima do mínimo, mas acaba antes de a reposição chegar


def produtos_previstos(excluir_ids=()):
    """Materiais no ponto de pedido ou em risco mesmo com ordens abertas.

    Devolve ``[(produto, cobertura_dias, prazo_dias, ruptura)]`` — só os já fora do alerta por mínimo.
    """
    from .consumo_material import calcular

    return [
        (i.produto, i.cobertura_dias, i.prazo_dias, i.ruptura)
        for i in calcular()['produtos']
        if i.status in ('urgente', 'comprar') and i.cobertura_dias is not None and i.produto.pk not in excluir_ids
        and i.produto.quantidade_base > 0
    ]


def produtos_em_alerta():
    """Produtos zerados ou abaixo do mínimo, com o status de cada um."""
    qs = (
        Produto.objects
        .filter(filtro_baixo() | (filtro_zerado() & Q(estoque_minimo__gt=0)))
        .select_related('fornecedor')
        .order_by('descricao')
    )
    return [(p, classificar_estoque(p).codigo) for p in qs]


def montar_mensagem(alertas, sugestoes, previstos=()):
    linhas = ['⚠️ *Estoque baixo*', '']
    zerados = [p for p, st in alertas if st == ZERADO]
    baixos = [p for p, st in alertas if st == BAIXO]
    for titulo, lista in (('🔴 Zerados', zerados), ('🟠 Abaixo do mínimo', baixos)):
        if not lista:
            continue
        linhas.append(f'*{titulo}*')
        for p in lista:
            unidade = p.unidade_base_codigo
            linhas.append(
                f'• {p.descricao}: {formatar_quantidade(p.quantidade_base, unidade)} '
                f'(mín. {formatar_quantidade(p.estoque_minimo, unidade)})'
            )
        linhas.append('')
    if previstos:
        urgentes = [x for x in previstos if x[1] <= x[2]]
        planejar = [x for x in previstos if x[1] > x[2]]
        if urgentes:
            linhas.append('*⏳ Vão acabar antes da reposição*')
        sugeridos = {i.produto_id for grupo in sugestoes for i in grupo.itens}
        for p, cobertura, prazo, ruptura in urgentes:
            detalhe = f'dura ~{int(cobertura)} dias; entrega em {prazo}'
            if ruptura is not None and ruptura.data:
                detalhe = f'acaba ~{ruptura.data:%d/%m}'
                if ruptura.data_cedo and ruptura.data_tarde and ruptura.data_cedo != ruptura.data_tarde:
                    detalhe += f' (entre {ruptura.data_cedo:%d/%m} e {ruptura.data_tarde:%d/%m})'
                if ruptura.atraso_dias > 0:
                    detalhe += f'; pedido atrasado {ruptura.atraso_dias} dia(s)'
                elif ruptura.limite_pedido:
                    detalhe += f'; pedir até {ruptura.limite_pedido:%d/%m}'
            if p.pk not in sugeridos:
                detalhe += '. Confira as ordens abertas antes de comprar'
            linhas.append(
                f'• {p.descricao}: {formatar_quantidade(p.quantidade_base, p.unidade_base_codigo)} ({detalhe})'
            )
        if planejar:
            linhas.append('*Ponto de pedido atingido*')
            for p, cobertura, prazo, _ in planejar:
                linhas.append(f'• {p.descricao}: cobertura de {int(cobertura)} dias, entrega em {prazo} dias')
        linhas.append('')
    if sugestoes:
        linhas.append('🛒 *Sugestão de compra*')
        for grupo in sugestoes:
            linhas.append(f'_{grupo.fornecedor_nome}_')
            for i in grupo.itens:
                extra = f' ({i.embalagens})' if i.embalagens else ''
                linhas.append(f'• {i.descricao}: {formatar_quantidade(i.quantidade, i.unidade)}{extra}')
        linhas.append('')
    return '\n'.join(linhas).strip()


def enviar_lembretes(horas=None, dry_run=False, agora=None):
    """Envia um lembrete consolidado com os produtos cujo último aviso passou de ``horas``.

    Também limpa o controle de produtos já repostos. Devolve um resumo (dict).
    """
    horas = settings.STOCK_REMINDER_HOURS if horas is None else horas
    agora = agora or timezone.now()
    limite = agora - timedelta(hours=horas)

    alertas = produtos_em_alerta()
    ids_minimo = {p.pk for p, _ in alertas}
    previstos_todos = produtos_previstos(ids_minimo)
    alertas = alertas + [(p, PREVISTO) for p, _, _, _ in previstos_todos]
    cobertura_de = {p.pk: (c, prazo, r) for p, c, prazo, r in previstos_todos}
    ids_em_alerta = {p.pk for p, _ in alertas}
    if not dry_run:
        StockAlertState.objects.exclude(product_id__in=ids_em_alerta).delete()

    ultimos = dict(StockAlertState.objects.values_list('product_id', 'last_sent_at'))
    devidos = [(p, st) for p, st in alertas if ultimos.get(p.pk) is None or ultimos[p.pk] <= limite]
    resumo = {'em_alerta': len(alertas), 'devidos': len(devidos), 'enviado': False}
    if not devidos:
        return resumo

    sugestoes = gerar_sugestoes([p for p, _ in devidos])
    previstos = [(p, *cobertura_de[p.pk]) for p, st in devidos if st == PREVISTO]
    mensagem = montar_mensagem([(p, st) for p, st in devidos if st != PREVISTO], sugestoes, previstos)
    resumo['mensagem'] = mensagem
    if dry_run:
        return resumo

    itens = [
        {
            'product_id': p.pk, 'product': p.descricao, 'status': st,
            'current_stock': _num(p.quantidade_base), 'minimum_stock': _num(p.estoque_minimo or 0),
            'unit': p.unidade_base_codigo,
            'supplier': p.fornecedor.nome if p.fornecedor else '',
            **({
                'days_left': _num(cobertura_de[p.pk][0]), 'lead_time_days': cobertura_de[p.pk][1],
                'predicted_date': cobertura_de[p.pk][2].data.isoformat() if cobertura_de[p.pk][2].data else None,
                'order_by': cobertura_de[p.pk][2].limite_pedido.isoformat() if cobertura_de[p.pk][2].limite_pedido else None,
            } if st == PREVISTO else {}),
        }
        for p, st in devidos
    ]
    sugestoes_json = [
        {
            'fornecedor_id': g.fornecedor_id, 'fornecedor': g.fornecedor_nome,
            'total': _num(g.total),
            'itens': [
                {
                    'product_id': i.produto_id, 'product': i.descricao, 'unit': i.unidade,
                    'quantity': _num(i.quantidade), 'unit_price': _num(i.preco_unitario),
                    'packages': i.embalagens,
                }
                for i in g.itens
            ],
        }
        for g in sugestoes
    ]
    if notify_stock_reminder(mensagem=mensagem, itens=itens, sugestoes=sugestoes_json):
        for status in (ZERADO, BAIXO, PREVISTO):
            registrar_alerta_enviado([p.pk for p, st in devidos if st == status], status)
        resumo['enviado'] = True
    return resumo

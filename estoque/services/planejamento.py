"""Decisão única por material, sem efeitos sobre saldos ou ordens."""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal, ROUND_CEILING

from django.conf import settings
from django.db.models import Min, Max
from django.utils import timezone

from ..models import ItemOrdemCompra, Movimentacao, Produto
from .consumo_material import saidas_de_consumo, simbolo_unidade
from .modelos_demanda import ZERO, comparar, margem, media, perfil, semanas, total
from .previsao_consumo import classificar_confianca, series_por_produto, valores_diarios
from .sugestao_compra import STATUS_ORDEM_ABERTA, arredondar_para_embalagem


def teto(x):
    return x.quantize(Decimal('.01'), rounding=ROUND_CEILING)


def classificar_abc(itens):
    grupos = defaultdict(list)
    for item in itens:
        grupos[item['produto'].unidade_base_codigo].append(item)
    for grupo in grupos.values():
        volume = sum(i['volume'] for i in grupo)
        acumulado = ZERO
        anterior = None
        for i in sorted(grupo, key=lambda i: -i['volume']):
            if i['volume'] != anterior:
                classe = (
                    'A'
                    if acumulado < volume * Decimal('.8')
                    else 'B'
                    if acumulado < volume * Decimal('.95')
                    else 'C'
                )
            i['classe'] = (classe if i['volume'] else '?') + i['xyz']
            anterior = i['volume']
            acumulado += anterior


def decidir(p, xs, ordens, hoje, ultima):
    prazo = p.fornecedor.prazo_entrega_dias if p.fornecedor else 7
    minimo = p.estoque_minimo or ZERO
    reservado, lote = p.reservado or ZERO, p.lote_minimo or ZERO
    livre = p.quantidade_base - reservado
    xyz, cv = perfil(xs)
    dias_saida = sum(x > 0 for x in xs)
    if dias_saida == 1:
        modelo, ciclo, erros, wape, n = 'Média inicial', (media(xs),) * 7, {}, None, 0
    elif dias_saida:
        modelo, ciclo, erros, wape, n = comparar(xs)
    else:
        modelo, ciclo, erros, wape, n = 'Sem consumo recente', (ZERO,) * 7, {}, None, 0
    taxa = media(ciclo)
    demanda = total(ciclo, prazo)
    seguranca = teto(margem(xs, prazo, demanda, taxa * settings.STOCK_SAFETY_DAYS))
    calculado = teto(demanda + seguranca)
    ponto = max(minimo, calculado)
    alvo_min = teto(minimo * settings.STOCK_TARGET_MULTIPLIER)
    alvo = max(alvo_min, teto(total(ciclo, 30)), teto(calculado + total(ciclo, 7)))
    pendente = confirmado = sem_data = ZERO
    chegadas = defaultdict(Decimal)
    for o in ordens:
        data = o['entrega']
        if o['status'] == 'PENDENTE':
            pendente += o['quantidade']
        elif data is None or data < hoje:
            sem_data += o['quantidade']
        else:
            confirmado += o['quantidade']
            chegadas[(data - hoje).days] += o['quantidade']
    # Testa o saldo antes de cada entrega. Uma chegada posterior à falta não apaga o risco.
    saldo = livre
    fim = None
    for dia in range(366 if taxa or saldo <= 0 else 0):
        saldo += chegadas.get(dia, ZERO)
        if saldo <= 0:
            fim = dia
            break
        saldo -= ciclo[dia % 7]
        if saldo <= 0:
            fim = dia + 1
            break
    em_prazo = sum((q for d, q in chegadas.items() if d <= prazo), ZERO)
    projetado = livre + em_prazo
    aberto = confirmado + sem_data + pendente
    falta = alvo - livre - aberto
    risco = fim is not None and fim <= prazo and (taxa > 0 or minimo > 0)
    comprar, embalagens = ZERO, ''
    parado = not dias_saida and (ultima is not None or len(xs) >= 90)
    if parado:
        acao, motivo = 'Revisar', 'Sem giro nos últimos 90 dias. Verifique falta de estoque ou sazonalidade.'
    elif not taxa and not minimo:
        acao, motivo = 'Revisar', 'Sem consumo ou mínimo para estimar a compra.'
    elif projetado <= ponto or risco:
        if falta > 0:
            comprar, embalagens = arredondar_para_embalagem(p, max(lote, falta))
            acao = 'Urgente' if risco else 'Comprar'
            motivo = 'Risco de falta até a entrega.' if risco else 'Saldo no ponto de pedido ou abaixo dele.'
        else:
            acao, motivo = 'Conferir ordem', 'Confira aprovação e prazo antes de comprar novamente.'
    elif livre > alvo and alvo > 0:
        acao, motivo = 'Excesso', 'Saldo livre acima da meta. Segure novas compras.'
    else:
        acao, motivo = 'Manter', 'Saldo projetado acima do ponto de pedido.'
    if comprar > Decimal('99999999.99'):
        acao, motivo = 'Revisar', 'Quantidade acima do limite por item. Verifique consumo, lote e prazo.'
        comprar, embalagens = ZERO, ''
    return dict(
        produto=p,
        id=p.pk,
        descricao=p.descricao,
        unidade=simbolo_unidade(p.unidade_base_codigo),
        fornecedor=p.fornecedor.nome if p.fornecedor else 'Sem fornecedor',
        prazo=prazo,
        volume=sum(xs, ZERO),
        xyz=xyz,
        cv=cv,
        dias=len(xs),
        frequencia=dias_saida,
        ultima=ultima,
        modelo=modelo,
        erros=erros,
        wape=wape,
        amostras=n,
        confianca=classificar_confianca(len(xs), dias_saida),
        media=taxa,
        historico=semanas(xs),
        projecoes={d: total(ciclo, d) for d in (7, 15, 30, 60, 90)},
        fisico=p.quantidade_base,
        reservado=reservado,
        lote=lote,
        livre=livre,
        ordens=ordens,
        aberto=aberto,
        pendente=pendente,
        confirmado=confirmado,
        incerto=sem_data,
        em_prazo=em_prazo,
        projetado=projetado,
        seguranca=seguranca,
        ponto=ponto,
        minimo=minimo,
        calculado=calculado,
        alvo=alvo,
        base='minimo' if alvo_min >= alvo else 'consumo',
        ruptura=hoje + timedelta(days=fim) if fim is not None else None,
        limite=hoje + timedelta(days=fim - prazo) if fim is not None else None,
        cobertura=fim,
        risco=risco,
        comprar=comprar,
        embalagens=embalagens,
        acao=acao,
        motivo=motivo,
    )


def planejar(agora=None, produtos=None, series=None):
    agora = agora or timezone.now()
    hoje = timezone.localdate(agora)
    if produtos is None:
        produtos = Produto.objects.select_related('fornecedor').order_by('descricao')
    if series is None:
        series = series_por_produto(90, agora)
    primeira = dict(
        Movimentacao.objects.values('produto_id')
        .annotate(inicio=Min('data'))
        .values_list('produto_id', 'inicio')
    )
    ultima = dict(
        saidas_de_consumo().values('produto_id').annotate(fim=Max('data')).values_list('produto_id', 'fim')
    )
    ordens = defaultdict(list)
    for item in ItemOrdemCompra.objects.filter(ordem__status__in=STATUS_ORDEM_ABERTA).select_related('ordem'):
        ordens[item.produto_id].append(
            dict(
                id=item.ordem_id,
                status=item.ordem.status,
                entrega=item.ordem.entrega_prevista,
                quantidade=item.quantidade,
            )
        )
    itens = {}
    for p in produtos:
        dias = max(1, min(90, (agora - primeira[p.pk]).days)) if p.pk in primeira else 1
        if p.pk in ultima and (hoje - timezone.localdate(ultima[p.pk])).days < 90:
            dias = max(dias, (hoje - timezone.localdate(ultima[p.pk])).days + 1)
        xs = tuple(reversed(valores_diarios(series.get(p.pk, {}), dias, hoje)))
        data = timezone.localdate(ultima[p.pk]) if p.pk in ultima else None
        itens[p.pk] = decidir(p, xs, ordens[p.pk], hoje, data)
    classificar_abc(itens.values())
    return itens

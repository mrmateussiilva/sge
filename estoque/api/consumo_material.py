"""Relatório de consumo de material (1/6/12 meses) e sugestão de compra para 30 dias."""
from decimal import Decimal

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.http import require_GET, require_POST
from django.utils import timezone

from ..log_utils import log_acao
from ..models import Produto
from ..services.consumo_material import PERIODOS_MESES, calcular, simbolo_unidade
from ..services.units import unidade_base_codigo
from ..views.helpers import PERFIS_OPERACIONAIS, exigir_perfil, json_erro, json_ok


def _data(valor):
    return valor.isoformat() if valor else None


def _ruptura(r):
    if r is None:
        return None
    return {
        'dias': _num(r.dias),
        'dias_cedo': _num(r.dias_cedo),
        'dias_tarde': _num(r.dias_tarde),
        'data': _data(r.data),
        'data_cedo': _data(r.data_cedo),
        'data_tarde': _data(r.data_tarde),
        'limite_pedido': _data(r.limite_pedido),
        'atraso_dias': r.atraso_dias,
        'tendencia_pct_semana': float(r.tendencia_pct_semana),
        'semanas': [float(v) for v in r.semanas],
    }


def _num(valor):
    return None if valor is None else float(valor)


@login_required
@require_GET
def consumo_material_api(request):
    dados = calcular()
    produtos = []
    for item in dados['produtos']:
        produto = item.produto
        codigo = unidade_base_codigo(produto)
        produtos.append({
            'produto_id': produto.pk,
            'descricao': produto.descricao,
            'categoria': produto.categoria.nome if produto.categoria else '',
            'unidade': simbolo_unidade(codigo),
            'saldo': float(produto.quantidade_base),
            'consumo': {str(m): float(item.consumo[m]) for m in PERIODOS_MESES},
            'media_diaria': float(item.media_diaria),
            'cobertura_dias': _num(item.cobertura_dias),
            'em_ordem': float(item.em_ordem),
            'comprar': float(item.comprar),
            'embalagens': item.embalagens,
            'status': item.status,
            'confianca': item.confianca,
            'divergencia': item.divergencia,
            'prazo_dias': item.prazo_dias,
            'ruptura': _ruptura(item.ruptura),
            'minimo': _num(produto.estoque_minimo),
            'minimo_sugerido': _num(item.minimo_sugerido),
        })
    totais = [
        {
            'unidade': simbolo_unidade(codigo),
            'consumo': {str(m): float(valores[m]) for m in PERIODOS_MESES},
        }
        for codigo, valores in sorted(dados['totais'].items())
    ]
    dados_desde = dados['dados_desde']
    return json_ok(
        gerado_em=dados['gerado_em'].isoformat(),
        dados_desde=timezone.localtime(dados_desde).date().isoformat() if dados_desde else None,
        janela_dias=dados['janela_dias'],
        historico_curto=dados['historico_curto'],
        dias_cobertura=dados['dias_cobertura'],
        periodos=dados['periodos'],
        totais=totais,
        produtos=produtos,
        resumo={
            'urgentes': sum(1 for p in produtos if p['status'] == 'urgente'),
            'a_comprar': sum(1 for p in produtos if p['comprar'] > 0),
            'pedido_atrasado': sum(1 for p in produtos if p['comprar'] > 0 and (p['ruptura'] or {}).get('atraso_dias', 0) > 0),
            'consumo_anormal': sum(1 for p in produtos if p['divergencia'] == 'alta'),
        },
    )


@login_required
@require_POST
def aplicar_minimo_sugerido_api(request, id):
    """Grava o mínimo sugerido (consumo × prazo + segurança) como estoque mínimo do produto."""
    perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if perm_error:
        return perm_error
    with transaction.atomic():
        produto = get_object_or_404(Produto.objects.select_for_update(), pk=id)
        item = next((i for i in calcular()['produtos'] if i.produto.pk == produto.pk), None)
        if item is None or item.minimo_sugerido is None:
            return json_erro('Sem histórico de consumo para sugerir um mínimo.', status=409, codigo='SEM_SUGESTAO')
        if item.minimo_sugerido > Decimal('99999999.99'):
            return json_erro('O mínimo sugerido excede o limite do cadastro.')
        anterior = produto.estoque_minimo
        produto.estoque_minimo = item.minimo_sugerido
        produto.save(update_fields=['estoque_minimo'])
    log_acao(
        request.user, 'EDITAR',
        f'Aplicou o mínimo sugerido em "{produto.descricao}": {anterior} → {produto.estoque_minimo}',
        'Produto', produto.pk,
    )
    return json_ok(minimo=float(produto.estoque_minimo))

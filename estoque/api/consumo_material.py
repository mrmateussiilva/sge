"""Relatório de consumo de material (1/6/12 meses) e sugestão de compra para 30 dias."""
from django.contrib.auth.decorators import login_required
from django.views.decorators.http import require_GET
from django.utils import timezone

from ..services.consumo_material import PERIODOS_MESES, calcular, simbolo_unidade
from ..services.units import unidade_base_codigo
from ..views.helpers import json_ok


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
            'a_comprar': sum(1 for p in produtos if p['status'] in ('urgente', 'comprar')),
        },
    )

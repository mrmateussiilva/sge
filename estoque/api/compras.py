"""Sugestão de compra para produtos com estoque baixo, e criação da ordem a partir dela."""
import json

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from ..log_utils import log_acao
from ..models import Fornecedor, ItemOrdemCompra, OrdemCompra
from ..services.sugestao_compra import gerar_sugestoes
from ..services.units import dinheiro_br
from ..views.helpers import PERFIS_OPERACIONAIS, exigir_perfil, json_erro, json_ok


def _serializar_grupo(grupo):
    return {
        'fornecedor_id': grupo.fornecedor_id,
        'fornecedor': grupo.fornecedor_nome,
        'total': float(grupo.total),
        'total_formatado': dinheiro_br(grupo.total),
        'itens': [
            {
                'produto_id': i.produto_id,
                'descricao': i.descricao,
                'unidade': i.unidade,
                'saldo': float(i.saldo),
                'minimo': float(i.minimo),
                'quantidade_sugerida': float(i.quantidade),
                'embalagens': i.embalagens,
                'motivo': i.motivo,
                'confianca': i.confianca,
                'preco_unitario': float(i.preco_unitario),
                'total': float(i.total),
            }
            for i in grupo.itens
        ],
    }


@login_required
@require_GET
def sugestoes_compra_api(request):
    grupos = gerar_sugestoes()
    return json_ok(sugestoes=[_serializar_grupo(g) for g in grupos])


@login_required
@require_POST
def criar_ordem_sugerida_api(request):
    """Cria uma ordem de compra PENDENTE com a sugestão atual de um fornecedor."""
    perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if perm_error:
        return perm_error
    try:
        fornecedor_id = int(json.loads(request.body or '{}').get('fornecedor_id'))
    except (ValueError, TypeError, AttributeError):
        return json_erro('Informe "fornecedor_id". Produtos sem fornecedor exigem a ordem manual.')
    fornecedor = Fornecedor.objects.filter(pk=fornecedor_id).first()
    if not fornecedor:
        return json_erro('Fornecedor não encontrado.', status=404, codigo='NAO_ENCONTRADO')

    with transaction.atomic():
        # Recalcula dentro da transação: já exclui produtos que ganharam ordem em aberto.
        grupo = next((g for g in gerar_sugestoes() if g.fornecedor_id == fornecedor_id), None)
        if not grupo:
            return json_erro('Não há sugestão de compra para este fornecedor.', status=409, codigo='SEM_SUGESTAO')
        ordem = OrdemCompra.objects.create(
            fornecedor=fornecedor,
            observacao='Gerada automaticamente a partir da sugestão de compra (estoque baixo).',
        )
        ItemOrdemCompra.objects.bulk_create([
            ItemOrdemCompra(
                ordem=ordem, produto_id=i.produto_id, quantidade=i.quantidade, preco_unitario=i.preco_unitario,
            )
            for i in grupo.itens
        ])
    log_acao(request.user, 'CRIAR', f'Criou ordem de compra #{ordem.id} a partir da sugestão de estoque baixo',
             'OrdemCompra', ordem.id)
    return JsonResponse({'ok': True, 'id': ordem.id, 'itens': len(grupo.itens)}, status=201)

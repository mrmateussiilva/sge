import json
from datetime import date
from decimal import Decimal

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.http import require_GET, require_POST

from ..log_utils import log_acao
from ..models import Produto, OrdemCompra
from ..services.planejamento import planejar
from ..services.precisao import ultimos_resultados
from ..services.sugestao_compra import STATUS_ORDEM_ABERTA
from ..views.helpers import PERFIS_OPERACIONAIS, exigir_perfil, json_erro, json_ok


def serializar(valor):
    if isinstance(valor, Decimal):
        return float(round(valor, 4))
    if isinstance(valor, dict):
        return {k: serializar(v) for k, v in valor.items() if k != 'produto'}
    if isinstance(valor, list):
        return [serializar(v) for v in valor]
    return valor


@login_required
@require_GET
def painel(request):
    resultados = ultimos_resultados()
    itens = [dict(p, resultados=resultados[p['id']]) for p in planejar().values()]
    return json_ok(itens=serializar(itens))


@login_required
@require_POST
def configurar(request, id):
    erro = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if erro:
        return erro
    try:
        dados = json.loads(request.body)
        if not isinstance(dados, dict):
            raise ValueError
        with transaction.atomic():
            p = get_object_or_404(Produto.objects.select_for_update(), pk=id)
            campos = ['reservado', 'lote_minimo']
            for nome in campos:
                valor = dados[nome]
                if not isinstance(valor, (str, int)) or isinstance(valor, bool):
                    raise ValueError
                q = Produto._meta.get_field(nome).clean(valor, p)
                if q is None or q < 0:
                    raise ValueError
                setattr(p, nome, q)
            entregas = dados.get('entregas', {})
            if not isinstance(entregas, dict):
                raise ValueError
            for chave, valor in entregas.items():
                if not chave.isdecimal() or len(chave) > 18:
                    raise ValueError
                ordem = (
                    OrdemCompra.objects.select_for_update()
                    .filter(pk=int(chave), itens__produto=p, status__in=STATUS_ORDEM_ABERTA)
                    .first()
                )
                if not ordem:
                    raise ValueError
                ordem.entrega_prevista = date.fromisoformat(valor) if valor != '' else None
                ordem.save(update_fields=['entrega_prevista'])
                log_acao(
                    request.user,
                    'EDITAR',
                    f'Entrega prevista: {valor or "sem data"}',
                    'OrdemCompra',
                    ordem.pk,
                )
            p.save(update_fields=campos)
            log_acao(
                request.user,
                'EDITAR',
                f'Reserva: {p.reservado}, lote mínimo: {p.lote_minimo}',
                'Produto',
                p.pk,
            )
    except (ValidationError, KeyError, ValueError, TypeError):
        return json_erro('Confira as quantidades, as datas e se as ordens continuam abertas.')
    return json_ok()

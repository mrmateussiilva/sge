"""Baixa automática de estoque por consumo/produção, informada por um sistema externo.

Autenticação por token compartilhado (``CONSUMO_API_TOKEN``), não por sessão: quem chama
é outra máquina. O envio é idempotente por ``referencia``.
"""
import hashlib
import hmac
import json
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.contrib.auth.decorators import login_required
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST

from ..models import ConsumoExterno, Movimentacao, Produto
from ..services.units import formatar_quantidade

MAX_ITENS = 200


def _erro(mensagem, status=400, codigo='VALIDACAO', **extra):
    return JsonResponse({'ok': False, 'erro': mensagem, 'codigo': codigo, **extra}, status=status)


def _token_valido(request):
    esperado = getattr(settings, 'CONSUMO_API_TOKEN', '')
    if not esperado:
        return None  # desativado
    auth = request.headers.get('Authorization', '')
    recebido = auth[7:].strip() if auth.lower().startswith('bearer ') else request.headers.get('X-Consumo-Token', '')
    return hmac.compare_digest(recebido.encode(), esperado.encode())


def _validar_itens(bruto):
    if not isinstance(bruto, list) or not bruto:
        raise ValidationError('Informe ao menos um item em "itens".')
    if len(bruto) > MAX_ITENS:
        raise ValidationError(f'No máximo {MAX_ITENS} itens por envio.')
    somados: dict[int, Decimal] = {}
    for item in bruto:
        if not isinstance(item, dict):
            raise ValidationError('Cada item deve ser um objeto com produto_id e quantidade.')
        try:
            produto_id = int(item.get('produto_id'))
            quantidade = Decimal(str(item.get('quantidade')))
        except (TypeError, ValueError, InvalidOperation):
            raise ValidationError('Item com produto_id ou quantidade inválidos.')
        if not quantidade.is_finite() or quantidade <= 0:
            raise ValidationError('Quantidade deve ser maior que zero em todos os itens.')
        somados[produto_id] = somados.get(produto_id, Decimal('0')) + quantidade
    return somados


def _checar_token(request):
    """Resposta de erro (503/401) se o token não passar; ``None`` se estiver autorizado."""
    autorizado = _token_valido(request)
    if autorizado is None:
        return _erro('Baixa automática desativada (CONSUMO_API_TOKEN não configurado).', 503, 'DESATIVADO')
    if not autorizado:
        return _erro('Token inválido.', 401, 'NAO_AUTORIZADO')
    return None


def _texto_decimal(valor):
    if valor is None:
        return None
    texto = format(Decimal(valor).normalize(), 'f')
    return texto


@csrf_exempt
@require_GET
def listar_produtos_consumo_api(request):
    """Lista somente leitura de produtos para o sistema externo montar o vínculo com o SGE.

    Mesma autenticação por token da baixa (``CONSUMO_API_TOKEN``). Saldo e mínimo vêm na
    unidade base do produto (a mesma usada na baixa). O SGE ainda não tem código interno
    nem flag de ativo no produto: ``codigo`` vai ``null`` e ``ativo`` sempre ``true``.
    """
    erro = _checar_token(request)
    if erro:
        return erro

    produtos = Produto.objects.all().order_by('descricao', 'pk')
    termo = request.GET.get('q', '').strip()
    if termo:
        filtro = Q(descricao__icontains=termo)
        if termo.isdigit():
            filtro |= Q(pk=int(termo))
        produtos = produtos.filter(filtro)

    return JsonResponse({'ok': True, 'produtos': [{
        'id': p.pk,
        'nome': p.descricao,
        'codigo': None,
        'unidade': p.unidade_base_codigo,
        'saldo': _texto_decimal(p.quantidade_base),
        'estoque_minimo': _texto_decimal(p.estoque_minimo),
        'ativo': True,
    } for p in produtos]})


@csrf_exempt
@require_POST
def registrar_consumo_api(request):
    erro = _checar_token(request)
    if erro:
        return erro

    try:
        corpo = json.loads(request.body)
        if not isinstance(corpo, dict):
            raise ValueError
    except ValueError:
        return _erro('Corpo deve ser um JSON válido.')

    referencia = str(corpo.get('referencia') or '').strip()
    if not referencia or len(referencia) > 100:
        return _erro('Informe "referencia" (até 100 caracteres) para evitar baixa em duplicidade.')
    try:
        somados = _validar_itens(corpo.get('itens'))
    except ValidationError as exc:
        return _erro('; '.join(exc.messages))

    observacao = str(corpo.get('observacao') or '').strip()
    texto_obs = f'Consumo automático: {referencia}' + (f' - {observacao}' if observacao else '')
    assinatura = hashlib.sha256(
        json.dumps(sorted((k, str(v)) for k, v in somados.items())).encode()
    ).hexdigest()

    def _ja_registrado(consumo):
        if consumo.payload_hash != assinatura:
            return _erro(
                'Esta referência já foi registrada com itens diferentes.', 409, 'REFERENCIA_DUPLICADA',
            )
        return JsonResponse({
            'ok': True, 'duplicado': True, 'referencia': referencia,
            'movimentacao_ids': consumo.movimentacao_ids,
        })

    existente = ConsumoExterno.objects.filter(referencia=referencia).first()
    if existente:
        return _ja_registrado(existente)

    try:
        with transaction.atomic():
            produtos = {p.pk: p for p in Produto.objects.filter(pk__in=somados)}
            ausentes = sorted(set(somados) - set(produtos))
            if ausentes:
                return _erro(f'Produtos não encontrados: {ausentes}.', 404, 'PRODUTO_NAO_ENCONTRADO')

            movs = []
            for produto_id in sorted(somados):
                mov = Movimentacao(
                    produto=produtos[produto_id], usuario=None, tipo='SAIDA', motivo='PRODUCAO',
                    quantidade=somados[produto_id], observacao=texto_obs[:255],
                )
                try:
                    mov.save()
                except ValidationError as exc:
                    # Desfaz o lote inteiro: ou baixa tudo, ou nada.
                    transaction.set_rollback(True)
                    return _erro(
                        f'{produtos[produto_id].descricao}: {"; ".join(exc.messages)}',
                        422, 'SALDO_INSUFICIENTE', produto_id=produto_id,
                    )
                movs.append(mov.pk)
            ConsumoExterno.objects.create(
                referencia=referencia, payload_hash=assinatura, movimentacao_ids=movs,
            )
    except IntegrityError:
        # Duas chamadas simultâneas com a mesma referência: a outra venceu.
        concorrente = ConsumoExterno.objects.filter(referencia=referencia).first()
        if concorrente:
            return _ja_registrado(concorrente)
        raise

    return JsonResponse({
        'ok': True, 'duplicado': False, 'referencia': referencia, 'movimentacao_ids': movs,
    }, status=201)


@login_required
@require_GET
def historico_consumo_api(request):
    """Últimas baixas automáticas recebidas (para acompanhamento na tela de reposição)."""
    consumos = list(ConsumoExterno.objects.all()[:50])
    ids = [i for c in consumos for i in c.movimentacao_ids]
    movs = {m.pk: m for m in Movimentacao.objects.filter(pk__in=ids).select_related('produto')}
    itens = []
    for c in consumos:
        linhas = []
        for mid in c.movimentacao_ids:
            m = movs.get(mid)
            if not m:
                continue
            linhas.append({
                'produto_id': m.produto_id,
                'produto': m.produto.descricao,
                'quantidade': float(m.quantidade),
                'quantidade_formatada': formatar_quantidade(m.quantidade, m.produto.unidade_base_codigo),
            })
        itens.append({
            'id': c.pk,
            'referencia': c.referencia,
            'criado_em': c.criado_em.isoformat(),
            'criado_em_formatado': timezone.localtime(c.criado_em).strftime('%d/%m/%Y %H:%M'),
            'itens': linhas,
        })
    return JsonResponse({'ok': True, 'consumos': itens})

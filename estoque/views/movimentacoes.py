import json
from decimal import Decimal, InvalidOperation
from functools import partial

from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.db import transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404, render

from ..log_utils import log_acao
from ..models import Movimentacao, Produto
from .helpers import PERFIS_OPERACIONAIS, exigir_perfil, json_erro, json_ok, produto_operacional_json, requisicao_htmx


@login_required
def info_produto_movimentacao(request):
    produto_id = request.GET.get('produto_id')
    if not produto_id:
        response = HttpResponse('')
        response['Cache-Control'] = 'no-store'
        return response
    try:
        produto = Produto.objects.select_related('fornecedor').get(id=produto_id)
        response = render(request, 'estoque/movimentacao/_produto_info.html', {'produto': produto})
        response['Cache-Control'] = 'no-store'
        return response
    except Produto.DoesNotExist:
        response = HttpResponse('')
        response['Cache-Control'] = 'no-store'
        return response


@login_required
def registrar_movimentacao(request):
    if request.method == 'POST':
        perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
        if perm_error:
            return perm_error
        is_json = (request.content_type == 'application/json')
        is_htmx = requisicao_htmx(request)
        try:
            if is_json:
                data = json.loads(request.body)
            else:
                data = request.POST

            produto_id = data.get('produto_id')
            tipo = data.get('tipo')
            quantidade_raw = data.get('quantidade')
            observacao = data.get('observacao', '')
            motivo = (data.get('motivo') or '').strip().upper()
            motivos_validos = dict(Movimentacao.MOTIVO_CHOICES)
            if motivo and motivo not in motivos_validos:
                motivo = 'OUTRO'

            if not produto_id or not tipo or not quantidade_raw:
                err_msg = 'Campos obrigatórios ausentes.'
                if is_json: return json_erro(err_msg)
                return HttpResponse(err_msg, status=400)

            produto = Produto.objects.get(id=produto_id)
            quantidade = Decimal(str(quantidade_raw))

            if quantidade <= 0:
                err_msg = 'Quantidade deve ser maior que zero.'
                if is_json: return json_erro(err_msg)
                return HttpResponse(err_msg, status=400)

            if tipo == 'SAIDA' and produto.quantidade_base < quantidade:
                err_msg = 'Saldo insuficiente para esta saída.'
                if is_json: return json_erro(err_msg, codigo='SALDO_INSUFICIENTE')
                return HttpResponse(err_msg, status=400)

            Movimentacao.objects.create(
                produto=produto,
                usuario=request.user,
                tipo=tipo,
                motivo=motivo,
                quantidade=quantidade,
                observacao=observacao,
            )
            produto.refresh_from_db()
            motivo_desc = f" ({dict(Movimentacao.MOTIVO_CHOICES).get(motivo)})" if motivo else ""
            log_acao(request.user, tipo, f'{tipo}{motivo_desc} de {quantidade} {produto.unidade_simbolo} de {produto.descricao}', 'Movimentacao')

            if is_json:
                return json_ok(
                    mensagem='Movimentação registrada com sucesso.',
                    saldo_atual=produto.quantidade_formatada,
                    status_estoque=produto.status_estoque,
                )

            if is_htmx:
                movimentacoes_qs = Movimentacao.objects.select_related('produto', 'usuario').order_by('-data')
                paginator = Paginator(movimentacoes_qs, 25)
                page_obj = paginator.get_page(1)
                response = render(request, 'estoque/movimentacao/_historico_tabela.html', {
                    'page_obj': page_obj,
                    'movimentacoes': page_obj,
                })
                response['HX-Trigger'] = 'estoqueAtualizado'
                return response

        except (json.JSONDecodeError, KeyError, InvalidOperation, TypeError, ValueError):
            err_msg = 'Dados ou quantidade inválida.'
            if is_json: return json_erro(err_msg)
            return HttpResponse(err_msg, status=400)
        except Produto.DoesNotExist:
            err_msg = 'Produto não encontrado.'
            if is_json: return json_erro(err_msg, status=404)
            return HttpResponse(err_msg, status=404)
        except ValidationError as e:
            err_msg = '; '.join(e.messages)
            if is_json: return json_erro(err_msg, codigo='SALDO_INSUFICIENTE')
            return HttpResponse(err_msg, status=400)

    lista_produtos_qs = Produto.objects.select_related('fornecedor').all().order_by('descricao')
    produtos = [produto_operacional_json(p) for p in lista_produtos_qs]
    movimentacoes_qs = Movimentacao.objects.select_related('produto', 'usuario').order_by('-data')
    paginator = Paginator(movimentacoes_qs, 25)
    page_number = request.GET.get('page', 1)
    page_obj = paginator.get_page(page_number)

    motivos_saida = [
        ('PRODUCAO', 'Uso em Produção / Consumo'),
        ('AVARIA', 'Avaria / Defeito / Perda'),
        ('VENCIMENTO', 'Vencimento / Descarte'),
        ('AJUSTE', 'Ajuste de Inventário'),
        ('OUTRO', 'Outro'),
    ]
    motivos_entrada = [
        ('COMPRA', 'Compra / Reposição'),
        ('DEVOLUCAO', 'Devolução'),
        ('AJUSTE', 'Ajuste de Inventário'),
        ('OUTRO', 'Outro'),
    ]

    context = {
        'produtos': produtos,
        'lista_produtos_qs': lista_produtos_qs,
        'page_obj': page_obj,
        'movimentacoes': page_obj,
        'motivos_saida': motivos_saida,
        'motivos_entrada': motivos_entrada,
    }

    if requisicao_htmx(request):
        return render(request, 'estoque/movimentacao/_historico_tabela.html', context)

    return render(request, 'estoque/movimentacao.html', context)


@login_required
def excluir_movimentacao(request, id):
    if request.method != 'POST':
        return json_erro('Exclusão deve usar POST.', status=405)
    if not request.user.is_superuser:
        if requisicao_htmx(request):
            return HttpResponse('Permissão negada.', status=403)
        return json_erro('Permissão negada.', status=403, codigo='PERMISSAO_NEGADA')

    mov = get_object_or_404(Movimentacao, id=id)
    if request.method == 'POST':
        with transaction.atomic():
            produto = Produto.objects.select_for_update().get(pk=mov.produto.pk)
            saldo_anterior = produto.quantidade_base
            if mov.tipo == 'ENTRADA':
                if produto.quantidade_base < mov.quantidade:
                    msg = 'Não é possível excluir: o saldo atual é menor que a entrada e ficaria negativo.'
                    if requisicao_htmx(request):
                        return HttpResponse(msg, status=400)
                    return json_erro(msg, codigo='SALDO_INSUFICIENTE')
                produto.quantidade_base -= mov.quantidade
            else:
                produto.quantidade_base += mov.quantidade
            produto.save(update_fields=['quantidade_base'])
            mov._permitir_exclusao_interna = True
            descricao = f'{mov.get_tipo_display()} de {mov.quantidade} de {mov.produto.descricao}'
            mov.delete()
            from notifications.events import notify_stock_threshold_crossed

            transaction.on_commit(partial(
                notify_stock_threshold_crossed,
                product_id=produto.pk,
                product=produto.descricao,
                previous_stock=saldo_anterior,
                current_stock=produto.quantidade_base,
                minimum_stock=produto.estoque_minimo,
                unit=produto.unidade_base_codigo,
            ))
        log_acao(request.user, 'EXCLUIR', f'Excluiu movimentacao: {descricao}', 'Movimentacao', id)

        if requisicao_htmx(request):
            movimentacoes_qs = Movimentacao.objects.select_related('produto', 'usuario').order_by('-data')
            paginator = Paginator(movimentacoes_qs, 25)
            page_obj = paginator.get_page(1)
            response = render(request, 'estoque/movimentacao/_historico_tabela.html', {
                'page_obj': page_obj,
                'movimentacoes': page_obj,
            })
            response['HX-Trigger'] = 'estoqueAtualizado'
            return response

        return json_ok(mensagem='Movimentação excluída e saldo recalculado com sucesso.', nova_quantidade=produto.quantidade_formatada)
    return json_erro('Exclusão deve usar POST.', status=405)

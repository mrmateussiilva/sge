import csv
import json
import logging
from decimal import Decimal, InvalidOperation
from io import StringIO

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, ExpressionWrapper, F, Q, Sum
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from ..log_utils import log_acao
from ..models import Categoria, Fornecedor, HistoricoPreco, ItemOrdemCompra, Movimentacao, Produto
from ..services.estoque_status import filtro_baixo, filtro_zerado
from ..services.units import decimal_br, dinheiro_br
from .helpers import (
    decimal_ou_none,
    exigir_admin_json,
    exigir_perfil,
    json_erro,
    ordenar_queryset,
    json_ok,
    neutralizar_formulas,
    PERFIS_OPERACIONAIS,
    requisicao_htmx,
    texto_seguro_csv,
)

logger = logging.getLogger(__name__)

CSV_MAX_BYTES = 5 * 1024 * 1024
CSV_MAX_LINHAS = 5000

PRODUTO_TABS = [
    {'key': 'PAPEL', 'label': 'Papel', 'icon': 'bi-file-earmark-text'},
    {'key': 'TECIDO', 'label': 'Tecido', 'icon': 'bi-grid-3x3-gap'},
    {'key': 'TINTA', 'label': 'Tinta', 'icon': 'bi-droplet-half'},
    {'key': 'AVIAMENTO', 'label': 'Aviamentos', 'icon': 'bi-tools'},
    {'key': 'OUTRO', 'label': 'Outros', 'icon': 'bi-three-dots'},
]


def produtos_querystring(request, **updates):
    params = request.GET.copy()
    params.pop('page', None)
    for key, value in updates.items():
        if value in (None, ''):
            params.pop(key, None)
        else:
            params[key] = value
    query = params.urlencode()
    return f'?{query}' if query else ''


CAMPOS_ORDENACAO_PRODUTOS = {
    'descricao': 'descricao',
    'fornecedor': 'fornecedor__nome',
    'categoria': 'categoria__nome',
    'metros_por_rolo': 'metros_por_rolo',
    'quantidade': 'quantidade_base',
    'preco_custo': 'preco_custo',
    'preco_venda': 'preco_venda',
    'tipo': 'tipo_produto',
}


def ordenar_produtos(produtos, sort, direction):
    # Compatível com o comportamento anterior: sort desconhecido ordena por descrição (nunca desc por padrão).
    campos = CAMPOS_ORDENACAO_PRODUTOS
    if sort not in campos:
        sort = 'descricao'
    return ordenar_queryset(produtos, sort, direction, campos, ('descricao', 'id'))


def resumo_produtos(produtos):
    valor_estoque = ExpressionWrapper(
        F('quantidade_base') * F('preco_custo'),
        output_field=Produto._meta.get_field('preco_custo'),
    )
    resumo = produtos.aggregate(
        total_itens=Count('id'),
        valor_custo=Sum(valor_estoque),
        sem_custo=Count('id', filter=Q(quantidade_base__gt=0, preco_custo__isnull=True)),
        baixos=Count('id', filter=filtro_baixo()),
        zerados=Count('id', filter=filtro_zerado()),
    )
    return {
        'total_itens': resumo['total_itens'] or 0,
        'valor_custo_formatado': dinheiro_br(resumo['valor_custo'] or Decimal('0')),
        'sem_custo': resumo['sem_custo'] or 0,
        'baixos': resumo['baixos'] or 0,
        'zerados': resumo['zerados'] or 0,
    }


def unidade_label_aba(aba, produtos):
    if aba in ('PAPEL', 'TECIDO'):
        return 'metros'
    if aba == 'TINTA':
        return 'litros'
    primeiro = produtos.first() if hasattr(produtos, 'first') else (produtos[0] if produtos else None)
    return primeiro.unidade_simbolo if primeiro and primeiro.unidade_simbolo else 'unidades'


def decimal_form_value(value):
    return decimal_br(value) if value is not None else ''


def produto_form_data(produto=None, data=None):
    if data is not None:
        return {
            'tipo_produto': data.get('tipo_produto', ''),
            'unidade_medida': data.get('unidade_medida', 'UN'),
            'descricao': data.get('descricao', ''),
            'fornecedor_id': data.get('fornecedor_id', ''),
            'categoria_id': data.get('categoria_id', ''),
            'quantidade_base': data.get('quantidade_base', ''),
            'preco_custo': data.get('preco_custo', ''),
            'preco_venda': data.get('preco_venda', ''),
            'estoque_minimo': data.get('estoque_minimo', ''),
            'metros_por_rolo': data.get('metros_por_rolo', ''),
            'tipo_tinta': data.get('tipo_tinta', 'N/A'),
            'cor_tinta': data.get('cor_tinta', 'INCOLOR'),
            'litros_por_vidro': data.get('litros_por_vidro', ''),
        }

    if produto is None:
        return {
            'tipo_produto': '',
            'unidade_medida': 'UN',
            'descricao': '',
            'fornecedor_id': '',
            'categoria_id': '',
            'quantidade_base': '',
            'preco_custo': '',
            'preco_venda': '',
            'estoque_minimo': '',
            'metros_por_rolo': '',
            'tipo_tinta': 'N/A',
            'cor_tinta': 'INCOLOR',
            'litros_por_vidro': '',
        }

    return {
        'tipo_produto': produto.tipo_produto,
        'unidade_medida': produto.unidade_medida or 'UN',
        'descricao': produto.descricao,
        'fornecedor_id': str(produto.fornecedor_id or ''),
        'categoria_id': str(produto.categoria_id or ''),
        'quantidade_base': decimal_form_value(produto.quantidade_base),
        'preco_custo': decimal_form_value(produto.preco_custo),
        'preco_venda': decimal_form_value(produto.preco_venda),
        'estoque_minimo': decimal_form_value(produto.estoque_minimo),
        'metros_por_rolo': decimal_form_value(produto.metros_por_rolo),
        'tipo_tinta': produto.tipo_tinta,
        'cor_tinta': produto.cor_tinta,
        'litros_por_vidro': decimal_form_value(produto.litros_por_vidro),
    }


def produto_form_context(produto=None, data=None):
    fornecedores = [
        {'id': fornecedor.id, 'id_str': str(fornecedor.id), 'nome': fornecedor.nome}
        for fornecedor in Fornecedor.objects.all()
    ]
    categorias = [
        {'id': categoria.id, 'id_str': str(categoria.id), 'nome': categoria.nome}
        for categoria in Categoria.objects.all()
    ]
    return {
        'produto': produto,
        'form_data': produto_form_data(produto, data),
        'tipo_produto_choices': Produto.TIPO_PRODUTO_CHOICES,
        'unidade_medida_choices': Produto.UNIDADE_MEDIDA_CHOICES,
        'tipo_tinta_choices': Produto.TIPO_TINTA_CHOICES,
        'cor_tinta_choices': Produto.COR_CHOICES,
        'fornecedores': fornecedores,
        'categorias': categorias,
    }


def registrar_ajuste_saldo(produto, usuario, nova_quantidade, observacao):
    nova_quantidade = Decimal(str(nova_quantidade))
    if nova_quantidade < 0:
        raise ValidationError('Quantidade não pode ser negativa.')
    diferenca = nova_quantidade - produto.quantidade_base
    if diferenca == 0:
        return None
    return Movimentacao.objects.create(
        produto=produto,
        usuario=usuario,
        tipo='ENTRADA' if diferenca > 0 else 'SAIDA',
        motivo='AJUSTE',  # ajuste de saldo não é consumo de material
        quantidade=abs(diferenca),
        observacao=observacao,
    )


@login_required
def lista_produtos(request):
    busca = (request.GET.get('busca') or request.GET.get('q') or '').strip()
    filtro_raw = (request.GET.get('filtro') or request.GET.get('estoque') or '').strip().upper()
    filtro_estoque = {
        'BAIXO': 'BAIXO',
        'ZERADO': 'ZERADO',
        'OK': 'OK',
        'NORMAL': 'OK',
        'TODOS': '',
    }.get(filtro_raw, '')
    fornecedor_selecionado = (request.GET.get('fornecedor') or '').strip()
    categoria_selecionada = (request.GET.get('categoria') or '').strip()
    aba = (request.GET.get('aba') or 'PAPEL').strip().upper()
    abas_validas = {tab['key'] for tab in PRODUTO_TABS}
    if aba not in abas_validas:
        aba = 'PAPEL'

    sort = (request.GET.get('sort') or 'descricao').strip()
    if sort not in {'descricao', 'fornecedor', 'categoria', 'metros_por_rolo', 'quantidade', 'preco_custo'}:
        sort = 'descricao'
    direction = 'desc' if request.GET.get('dir') == 'desc' else 'asc'

    qs = Produto.objects.select_related('fornecedor', 'categoria').all()
    if busca:
        qs = qs.filter(Q(descricao__icontains=busca) | Q(fornecedor__nome__icontains=busca))
    if filtro_estoque == 'ZERADO':
        qs = qs.filter(filtro_zerado())
    elif filtro_estoque == 'BAIXO':
        qs = qs.filter(filtro_baixo())
    elif filtro_estoque == 'OK':
        qs = qs.exclude(filtro_zerado()).exclude(filtro_baixo())
    if fornecedor_selecionado == 'SEM_FORNECEDOR':
        qs = qs.filter(fornecedor__isnull=True)
    elif fornecedor_selecionado:
        qs = qs.filter(fornecedor__nome=fornecedor_selecionado)
    if categoria_selecionada:
        qs = qs.filter(categoria__nome=categoria_selecionada)

    tipos_filtrados = set(qs.values_list('tipo_produto', flat=True).distinct())
    if (busca or filtro_estoque or fornecedor_selecionado or categoria_selecionada) and aba not in tipos_filtrados:
        primeira_aba = next((tab['key'] for tab in PRODUTO_TABS if tab['key'] in tipos_filtrados), None)
        if primeira_aba:
            aba = primeira_aba

    produtos_aba = ordenar_produtos(qs.filter(tipo_produto=aba), sort, direction)
    paginator = Paginator(produtos_aba, 25)
    page_obj = paginator.get_page(request.GET.get('page', 1))

    contagens = {
        row['tipo_produto']: row
        for row in qs.values('tipo_produto').annotate(
            count=Count('id'),
            critical=Count('id', filter=Q(quantidade_base__lte=0) | filtro_baixo()),
        )
    }
    tabs = []
    for tab in PRODUTO_TABS:
        dados_tab = contagens.get(tab['key'], {})
        tabs.append({
            **tab,
            'active': tab['key'] == aba,
            'count': dados_tab.get('count', 0),
            'critical': dados_tab.get('critical', 0) > 0,
            'querystring': produtos_querystring(request, aba=tab['key']),
        })

    sort_links = {}
    sort_icons = {}
    for campo in ('descricao', 'categoria', 'fornecedor', 'metros_por_rolo', 'quantidade', 'preco_custo'):
        proxima_direcao = 'desc' if sort == campo and direction == 'asc' else 'asc'
        sort_links[campo] = produtos_querystring(request, sort=campo, dir=proxima_direcao)
        if sort != campo:
            sort_icons[campo] = 'bi-arrow-down-up opacity-25 ms-1'
        elif campo in ('descricao', 'categoria', 'fornecedor'):
            sort_icons[campo] = 'bi-sort-alpha-down text-primary ms-1' if direction == 'asc' else 'bi-sort-alpha-down-alt text-primary ms-1'
        else:
            sort_icons[campo] = 'bi-sort-numeric-down text-primary ms-1' if direction == 'asc' else 'bi-sort-numeric-down-alt text-primary ms-1'

    fornecedores_unicos = list(
        Fornecedor.objects.filter(produto__isnull=False)
        .values_list('nome', flat=True).distinct().order_by('nome')
    )
    categorias_unicas = list(
        Categoria.objects.filter(produtos__isnull=False)
        .values_list('nome', flat=True).distinct().order_by('nome')
    )
    extra_params = request.GET.copy()
    extra_params.pop('page', None)
    extra_params = f'&{extra_params.urlencode()}' if extra_params else ''

    context = {
        'page_obj': page_obj,
        'produtos': page_obj,
        'total_produtos': Produto.objects.count(),
        'total_filtrado': qs.count(),
        'busca': busca,
        'filtro_estoque': filtro_estoque,
        'fornecedor_selecionado': fornecedor_selecionado,
        'fornecedores_unicos': fornecedores_unicos,
        'categoria_selecionada': categoria_selecionada,
        'categorias_unicas': categorias_unicas,
        'tabs': tabs,
        'aba_ativa': aba,
        'resumo_aba': resumo_produtos(qs.filter(tipo_produto=aba)),
        'unidade_label': unidade_label_aba(aba, produtos_aba),
        'colspan_atual': 10 if aba == 'TINTA' else 8 if aba in ('PAPEL', 'TECIDO') else 6,
        'sort': sort,
        'direction': direction,
        'sort_links': sort_links,
        'sort_icons': sort_icons,
        'extra_params': extra_params,
        'tem_filtros_ativos': bool(busca or filtro_estoque or fornecedor_selecionado or categoria_selecionada),
        'limpar_busca_url': produtos_querystring(request, busca=None, q=None),
    }
    if requisicao_htmx(request):
        return render(request, 'estoque/produtos/_lista_resultados.html', context)
    return render(request, 'estoque/lista.html', context)


@login_required
def atualiza_estoque(request):
    if request.method == 'POST':
        perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
        if perm_error:
            return perm_error
        try:
            if request.content_type == 'application/json':
                data = json.loads(request.body)
            else:
                data = request.POST

            produto_id = data.get('id')
            variacao = Decimal(str(data.get('variacao', 0)))
            produto = Produto.objects.get(id=produto_id)

            if variacao != 0:
                tipo = 'ENTRADA' if variacao > 0 else 'SAIDA'
                quantidade = abs(variacao)
                with transaction.atomic():
                    Movimentacao.objects.create(
                        produto=produto,
                        usuario=request.user,
                        tipo=tipo,
                        quantidade=quantidade,
                        observacao='Ajuste rápido de estoque',
                    )
                produto.refresh_from_db()

            if request.headers.get('HX-Request'):
                response = render(request, 'estoque/produtos/_quantidade_cell.html', {'p': produto})
                response['HX-Trigger'] = 'estoqueAtualizado'
                return response

            return json_ok(
                nova_quantidade=float(produto.quantidade_base),
                nova_quantidade_formatada=produto.quantidade_formatada,
                status_estoque=produto.status_estoque,
            )
        except (InvalidOperation, TypeError, ValueError):
            if request.headers.get('HX-Request'):
                return HttpResponse('Quantidade inválida.', status=400)
            return json_erro('Quantidade inválida.')
        except Produto.DoesNotExist:
            if request.headers.get('HX-Request'):
                return HttpResponse('Produto não encontrado.', status=404)
            return json_erro('Produto não encontrado.', status=404)
        except ValidationError as e:
            msg = '; '.join(e.messages)
            if request.headers.get('HX-Request'):
                return HttpResponse(msg, status=400)
            return json_erro(msg, codigo='SALDO_INSUFICIENTE')
    return json_erro('Método não permitido.', status=405)


@login_required
def inline_edit_estoque(request, id):
    produto = get_object_or_404(Produto, pk=id)

    if request.GET.get('cancel'):
        return render(request, 'estoque/produtos/_quantidade_cell.html', {'p': produto})

    if request.method == 'POST':
        perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
        if perm_error:
            return perm_error
        try:
            nova_qtd = Decimal(str(request.POST.get('quantidade_base', produto.quantidade_base)))
            variacao = nova_qtd - produto.quantidade_base
            if variacao != 0:
                tipo = 'ENTRADA' if variacao > 0 else 'SAIDA'
                with transaction.atomic():
                    Movimentacao.objects.create(
                        produto=produto,
                        usuario=request.user,
                        tipo=tipo,
                        quantidade=abs(variacao),
                        observacao='Edição inline de quantidade',
                    )
                produto.refresh_from_db()
            response = render(request, 'estoque/produtos/_quantidade_cell.html', {'p': produto})
            response['HX-Trigger'] = 'estoqueAtualizado'
            return response
        except (InvalidOperation, TypeError, ValueError):
            return HttpResponse('Quantidade inválida.', status=400)
        except ValidationError as e:
            return HttpResponse('; '.join(e.messages), status=400)

    return render(request, 'estoque/produtos/_inline_edit_form.html', {'p': produto})


@login_required
def exportar_csv(request):
    response = HttpResponse(content_type='text/csv')
    response['Content-Disposition'] = 'attachment; filename="relatorio_estoque.csv"'

    writer = csv.writer(response)
    writer.writerow(['Descricao', 'Tipo', 'Fornecedor', 'Unidade Base', 'Quantidade', 'Preco Custo', 'Preco Venda', 'Estoque Minimo'])
    produtos = Produto.objects.select_related('fornecedor').all()
    for p in produtos:
        writer.writerow([
            texto_seguro_csv(p.descricao),
            p.get_tipo_produto_display(),
            texto_seguro_csv(p.fornecedor.nome) if p.fornecedor else '',
            p.unidade_simbolo,
            p.quantidade_formatada,
            p.preco_custo if p.preco_custo is not None else '',
            p.preco_venda if p.preco_venda is not None else '',
            p.estoque_minimo if p.estoque_minimo is not None else '',
        ])
    return response


@login_required
def cadastrar_produto(request):
    perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if perm_error:
        return perm_error
    if request.method == 'POST':
        is_json = request.content_type.startswith('application/json')
        try:
            data = json.loads(request.body) if is_json else request.POST
            if not data.get('tipo_produto') or not data.get('descricao'):
                raise ValidationError('Tipo de insumo e descrição são obrigatórios.')
            quantidade_inicial = decimal_ou_none(data.get('quantidade_base')) or Decimal('0')
            if quantidade_inicial < 0:
                raise ValidationError('Quantidade não pode ser negativa.')
            with transaction.atomic():
                produto = Produto(
                    tipo_produto=data['tipo_produto'],
                    descricao=data['descricao'],
                    fornecedor_id=data.get('fornecedor_id') or None,
                    quantidade_base=Decimal('0'),
                    preco_custo=decimal_ou_none(data.get('preco_custo')),
                    preco_venda=decimal_ou_none(data.get('preco_venda')),
                    estoque_minimo=decimal_ou_none(data.get('estoque_minimo')),
                    metros_por_rolo=decimal_ou_none(data.get('metros_por_rolo')),
                    tipo_tinta=data.get('tipo_tinta', 'N/A'),
                    cor_tinta=data.get('cor_tinta', 'INCOLOR'),
                    litros_por_vidro=decimal_ou_none(data.get('litros_por_vidro')),
                    unidade_medida=data.get('unidade_medida', 'UN'),
                    categoria_id=data.get('categoria_id') or None,
                )
                produto.full_clean()
                produto.save()
                registrar_ajuste_saldo(
                    produto,
                    request.user,
                    quantidade_inicial,
                    'Estoque inicial do cadastro do produto',
                )
                produto.refresh_from_db()
                log_acao(request.user, 'CRIAR', f'Cadastrou produto {produto.descricao}', 'Produto', produto.id)
            if is_json:
                return JsonResponse({'ok': True, 'id': produto.id})
            messages.success(request, 'Produto cadastrado com sucesso.')
            return redirect('detalhe_produto', id=produto.id)
        except (json.JSONDecodeError, KeyError, InvalidOperation, TypeError, ValueError):
            if is_json:
                return json_erro('Dados inválidos.')
            messages.error(request, 'Dados inválidos.')
            return render(request, 'estoque/cadastrar_produto.html', produto_form_context(data=request.POST), status=400)
        except ValidationError as exc:
            if is_json:
                return json_erro('; '.join(exc.messages))
            messages.error(request, '; '.join(exc.messages))
            return render(request, 'estoque/cadastrar_produto.html', produto_form_context(data=request.POST), status=400)
    return render(request, 'estoque/cadastrar_produto.html', produto_form_context())


@login_required
def editar_produto(request, id):
    perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if perm_error:
        return perm_error
    produto = get_object_or_404(Produto, id=id)
    if request.method == 'POST':
        is_json = request.content_type.startswith('application/json')
        try:
            data = json.loads(request.body) if is_json else request.POST
            if not data.get('tipo_produto') or not data.get('descricao'):
                raise ValidationError('Tipo de insumo e descrição são obrigatórios.')
            with transaction.atomic():
                produto = Produto.objects.select_for_update().get(pk=produto.pk)
                quantidade_informada = decimal_ou_none(data.get('quantidade_base'))
                nova_quantidade = produto.quantidade_base if quantidade_informada is None else quantidade_informada
                old_preco_custo = produto.preco_custo
                old_preco_venda = produto.preco_venda
                produto.tipo_produto = data['tipo_produto']
                produto.descricao = data['descricao']
                produto.fornecedor_id = data.get('fornecedor_id') or None
                produto.preco_custo = decimal_ou_none(data.get('preco_custo'))
                produto.preco_venda = decimal_ou_none(data.get('preco_venda'))
                produto.estoque_minimo = decimal_ou_none(data.get('estoque_minimo'))
                produto.metros_por_rolo = decimal_ou_none(data.get('metros_por_rolo'))
                produto.tipo_tinta = data.get('tipo_tinta', 'N/A')
                produto.cor_tinta = data.get('cor_tinta', 'INCOLOR')
                produto.litros_por_vidro = decimal_ou_none(data.get('litros_por_vidro'))
                produto.unidade_medida = data.get('unidade_medida', 'UN')
                produto.categoria_id = data.get('categoria_id') or None
                produto.full_clean()
                preco_custo_mudou = old_preco_custo != produto.preco_custo
                preco_venda_mudou = old_preco_venda != produto.preco_venda
                produto._historico_ja_salvo = True
                produto.save()
                registrar_ajuste_saldo(
                    produto,
                    request.user,
                    nova_quantidade,
                    'Ajuste de saldo na edição do produto',
                )
                produto.refresh_from_db()
                if preco_custo_mudou or preco_venda_mudou:
                    HistoricoPreco.objects.create(
                        produto=produto,
                        preco_custo_antigo=old_preco_custo if preco_custo_mudou else None,
                        preco_custo_novo=produto.preco_custo if preco_custo_mudou else None,
                        preco_venda_antigo=old_preco_venda if preco_venda_mudou else None,
                        preco_venda_novo=produto.preco_venda if preco_venda_mudou else None,
                        usuario=request.user,
                    )
                log_acao(request.user, 'EDITAR', f'Editou produto {produto.descricao}', 'Produto', produto.id)
            if is_json:
                return JsonResponse({'ok': True})
            messages.success(request, 'Produto atualizado com sucesso.')
            return redirect('detalhe_produto', id=produto.id)
        except (json.JSONDecodeError, KeyError, InvalidOperation, TypeError, ValueError):
            if is_json:
                return json_erro('Dados inválidos.')
            messages.error(request, 'Dados inválidos.')
            return render(request, 'estoque/editar_produto.html', produto_form_context(produto, request.POST), status=400)
        except ValidationError as exc:
            if is_json:
                return json_erro('; '.join(exc.messages))
            messages.error(request, '; '.join(exc.messages))
            return render(request, 'estoque/editar_produto.html', produto_form_context(produto, request.POST), status=400)
    return render(request, 'estoque/editar_produto.html', produto_form_context(produto))


@login_required
def excluir_produto(request, id):
    produto = get_object_or_404(Produto, id=id)
    if request.method == 'POST':
        perm_error = exigir_admin_json(request)
        if perm_error:
            return perm_error
        if produto.movimentacoes.exists():
            return json_erro('O produto não pode ser excluído porque possui movimentações vinculadas.', codigo='VINCULO_IMPEDITIVO')
        if ItemOrdemCompra.objects.filter(produto=produto).exists():
            return json_erro('O produto não pode ser excluído porque possui ordens de compra vinculadas.', codigo='VINCULO_IMPEDITIVO')
        descricao = produto.descricao
        produto.delete()
        log_acao(request.user, 'EXCLUIR', f'Excluiu produto {descricao}', 'Produto', id)
        return json_ok(mensagem='Produto excluído com sucesso.')
    return json_erro('Exclusão deve usar POST.', status=405)


@login_required
def detalhe_produto(request, id):
    produto = get_object_or_404(Produto, id=id)
    movimentacoes = Movimentacao.objects.filter(produto=produto).select_related('produto').order_by('-data')
    historico_precos = HistoricoPreco.objects.filter(produto=produto)[:20]
    lucro = (produto.preco_venda - produto.preco_custo) if produto.preco_venda is not None and produto.preco_custo is not None else None
    margem = (lucro / produto.preco_custo * 100) if lucro is not None and produto.preco_custo and produto.preco_custo > 0 else None
    return render(request, 'estoque/detalhe.html', {
        'produto': produto,
        'movimentacoes': movimentacoes,
        'historico_precos': historico_precos,
        'lucro': round(lucro, 2) if lucro is not None else None,
        'margem': round(margem, 1) if margem is not None else None,
    })


@login_required
def etiqueta_produto(request, id):
    produto = get_object_or_404(Produto, id=id)
    return render(request, 'estoque/etiqueta.html', {'produto': produto})


@login_required
def template_csv_produtos(request):
    response = HttpResponse(content_type='text/csv')
    response['Content-Disposition'] = 'attachment; filename="modelo_importacao_produtos.csv"'
    writer = csv.writer(response)
    writer.writerow([
        'descricao', 'tipo_produto', 'unidade_medida', 'quantidade_base',
        'estoque_minimo', 'preco_custo', 'preco_venda', 'fornecedor_nome',
        'categoria_nome', 'metros_por_rolo', 'tipo_tinta', 'cor_tinta', 'litros_por_vidro'
    ])
    writer.writerow([
        'Exemplo Papel Sublimático', 'PAPEL', 'M', '100',
        '20', '15.50', '25.00', 'Fornecedor A',
        'Papéis', '100', '', '', ''
    ])
    return response


def parse_decimal(val, default=None):
    if not val or not str(val).strip():
        return default
    try:
        return Decimal(str(val).strip().replace(',', '.'))
    except (InvalidOperation, ValueError):
        return default


def parse_decimal_zero(val):
    res = parse_decimal(val, default=Decimal('0'))
    return res if res is not None else Decimal('0')


@login_required
def importar_csv_produtos(request):
    perm_error = exigir_perfil(request, PERFIS_OPERACIONAIS)
    if perm_error:
        return perm_error
    if request.method != 'POST':
        return json_erro('Método não permitido.', status=405)
    
    if 'arquivo' not in request.FILES:
        return json_erro('Nenhum arquivo enviado.')

    file = request.FILES['arquivo']
    if not file.name.lower().endswith('.csv'):
        return json_erro('Formato inválido. O arquivo deve ser um .csv')
    if file.size > CSV_MAX_BYTES:
        return json_erro(f'Arquivo muito grande. O limite é {CSV_MAX_BYTES // (1024 * 1024)} MB.')

    try:
        decoded = file.read().decode('utf-8-sig')
    except UnicodeDecodeError:
        return json_erro('Não foi possível ler o arquivo. Salve o CSV em UTF-8.')

    try:
        io_string = StringIO(decoded)
        reader = csv.DictReader(io_string)
        cache_fornecedores = {}
        cache_categorias = {}

        novos = 0
        atualizados = 0

        with transaction.atomic():
            for linha, row in enumerate(reader, start=2):
                if linha - 1 > CSV_MAX_LINHAS:
                    raise ValueError(f'O arquivo excede o limite de {CSV_MAX_LINHAS} linhas.')
                desc = (row.get('descricao') or '').strip()
                if not desc:
                    continue

                forn_nome = row.get('fornecedor_nome', '').strip()
                fornecedor = None
                if forn_nome:
                    if forn_nome not in cache_fornecedores:
                        cache_fornecedores[forn_nome], _ = Fornecedor.objects.get_or_create(nome=forn_nome)
                    fornecedor = cache_fornecedores[forn_nome]

                cat_nome = row.get('categoria_nome', '').strip()
                categoria = None
                if cat_nome:
                    if cat_nome not in cache_categorias:
                        cache_categorias[cat_nome], _ = Categoria.objects.get_or_create(nome=cat_nome)
                    categoria = cache_categorias[cat_nome]

                tipo_prod = row.get('tipo_produto', '').strip().upper()
                if tipo_prod not in ['PAPEL', 'TECIDO', 'TINTA', 'AVIAMENTO', 'OUTRO']:
                    tipo_prod = 'OUTRO'

                unid = row.get('unidade_medida', '').strip().upper()
                if not unid:
                    unid = 'UN'

                qtd = parse_decimal_zero(row.get('quantidade_base'))
                minimo = parse_decimal(row.get('estoque_minimo'))
                custo = parse_decimal(row.get('preco_custo'))
                venda = parse_decimal(row.get('preco_venda'))
                metros_rolo = parse_decimal(row.get('metros_por_rolo'))
                litros_vidro = parse_decimal(row.get('litros_por_vidro'))
                
                tipo_tinta = row.get('tipo_tinta', '').strip().upper() or 'N/A'
                cor_tinta = row.get('cor_tinta', '').strip().upper() or 'INCOLOR'

                prod = Produto.objects.select_for_update().filter(descricao=desc).first()
                created = prod is None
                if created:
                    prod = Produto.objects.create(
                        descricao=desc,
                        tipo_produto=tipo_prod,
                        unidade_medida=unid,
                        quantidade_base=Decimal('0'),
                        estoque_minimo=minimo,
                        preco_custo=custo,
                        preco_venda=venda,
                        fornecedor=fornecedor,
                        categoria=categoria,
                        metros_por_rolo=metros_rolo,
                        tipo_tinta=tipo_tinta,
                        cor_tinta=cor_tinta,
                        litros_por_vidro=litros_vidro,
                    )
                else:
                    prod.tipo_produto = tipo_prod
                    prod.unidade_medida = unid
                    prod.estoque_minimo = minimo
                    prod.preco_custo = custo
                    prod.preco_venda = venda
                    prod.fornecedor = fornecedor
                    prod.categoria = categoria
                    prod.metros_por_rolo = metros_rolo
                    prod.tipo_tinta = tipo_tinta
                    prod.cor_tinta = cor_tinta
                    prod.litros_por_vidro = litros_vidro
                    prod.save()

                registrar_ajuste_saldo(
                    prod,
                    request.user,
                    qtd,
                    'Ajuste de saldo via importação CSV de produtos',
                )

                if created:
                    novos += 1
                else:
                    atualizados += 1

        log_acao(request.user, 'IMPORTAR', f'Importou CSV de produtos: {novos} novos, {atualizados} atualizados', 'Produto')
        return json_ok(mensagem=f'Importação concluída! {novos} produto(s) criado(s), {atualizados} atualizado(s).')

    except (ValueError, ValidationError, InvalidOperation) as e:
        return json_erro(f'Erro ao processar arquivo: {e}')
    except Exception:
        logger.exception('Erro ao importar CSV de produtos')
        return json_erro('Erro ao processar arquivo. Nenhuma alteração foi gravada.', status=500, codigo='ERRO_INTERNO')


@login_required
def exportar_atual_xlsx(request):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Produtos"

    thin_border = Border(
        left=Side(style='thin', color='D3D3D3'),
        right=Side(style='thin', color='D3D3D3'),
        top=Side(style='thin', color='D3D3D3'),
        bottom=Side(style='thin', color='D3D3D3')
    )
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

    headers = [
        "ID", "Descrição", "Tipo de Produto", "Categoria", "Fornecedor",
        "Qtd Base (Saldo)", "Unidade", "Qtd Formatada", "Estoque Mínimo",
        "Status Estoque", "Preço Custo (R$)", "Preço Venda (R$)",
        "Lucro Unit. (R$)", "Margem (%)", "Valor Total Custo (R$)",
        "Metros/Rolo", "Rolos Est.", "Tipo Tinta", "Cor Tinta", "Litros/Vidro", "Garrafas Est."
    ]
    ws.append(headers)

    for col_num in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_num)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    produtos = Produto.objects.select_related('fornecedor', 'categoria').all().order_by('descricao')

    for row_idx, p in enumerate(produtos, start=2):
        lucro = p.lucro
        margem = p.margem_lucro
        val_total = (p.quantidade_base * p.preco_custo) if p.preco_custo is not None else 0

        row = [
            p.id,
            p.descricao,
            p.get_tipo_produto_display(),
            p.categoria.nome if p.categoria else "-",
            p.fornecedor.nome if p.fornecedor else "-",
            float(p.quantidade_base),
            p.unidade_simbolo,
            p.quantidade_formatada,
            float(p.estoque_minimo) if p.estoque_minimo is not None else "-",
            p.status_estoque,
            float(p.preco_custo) if p.preco_custo is not None else None,
            float(p.preco_venda) if p.preco_venda is not None else None,
            float(lucro) if lucro is not None else None,
            float(margem) if margem is not None else None,
            float(val_total) if p.preco_custo is not None else None,
            float(p.metros_por_rolo) if p.metros_por_rolo else "-",
            p.quantidade_rolos_estimada if p.metros_por_rolo else "-",
            p.get_tipo_tinta_display() if p.tipo_produto == 'TINTA' else "-",
            p.get_cor_tinta_display() if p.tipo_produto == 'TINTA' else "-",
            float(p.litros_por_vidro) if p.litros_por_vidro else "-",
            p.quantidade_vidros_estimada if p.litros_por_vidro else "-",
        ]
        ws.append(row)

        for col_num in range(1, len(headers) + 1):
            c = ws.cell(row=row_idx, column=col_num)
            c.border = thin_border
            if col_num in [11, 12, 13, 15]:
                c.number_format = 'R$ #,##0.00'
            elif col_num == 14:
                c.number_format = '0.0"%"'
            elif col_num == 6:
                c.number_format = '#,##0.00'

    # Nenhuma fórmula legítima nesta planilha: tudo que parecer fórmula é texto digitado.
    neutralizar_formulas(ws, range(1, len(headers) + 1), linha_inicial=2)

    for col in ws.columns:
        max_len = max(len(str(cell.value or '')) for cell in col)
        col_letter = get_column_letter(col[0].column)
        ws.column_dimensions[col_letter].width = max(max_len + 3, 12)

    response = HttpResponse(
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    response["Content-Disposition"] = 'attachment; filename="produtos_estoque.xlsx"'
    wb.save(response)
    return response


@login_required
def busca_rapida(request):
    q = request.GET.get('q', '').strip()
    if not q or len(q) < 2:
        return JsonResponse({'resultados': []})

    produtos = Produto.objects.filter(
        Q(descricao__icontains=q) |
        Q(fornecedor__nome__icontains=q)
    ).select_related('fornecedor')[:10]

    resultados = []
    for p in produtos:
        resultados.append({
            'id': p.id,
            'descricao': p.descricao,
            'fornecedor': p.fornecedor.nome if p.fornecedor else 'Sem fornecedor',
            'quantidade': p.quantidade_formatada,
            'tipo_produto': p.get_tipo_produto_display(),
        })

    return JsonResponse({'resultados': resultados})

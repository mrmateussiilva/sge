from datetime import date
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.http import HttpResponse, JsonResponse

from ..models import FechamentoMensal, Produto
from ..services.estoque_status import filtro_baixo, filtro_zerado
from ..services.estoque_valuation import calcular_valor_estoque
from ..services.fechamentos import validar_periodo
from ..services.units import dinheiro_br, embalagens_estimadas, formatar_quantidade, unidade_info


def decimal_ou_none(value):
    if value in (None, ''):
        return None
    if isinstance(value, Decimal):
        return value
    texto = str(value).strip()
    if ',' in texto:
        texto = texto.replace('.', '').replace(',', '.')
    return Decimal(texto)


def data_iso(value, nome_campo):
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        raise ValidationError(f'{nome_campo} inválida. Use o formato AAAA-MM-DD.')


PREFIXOS_DE_FORMULA = ('=', '+', '-', '@', '\t', '\r')


def texto_seguro_csv(valor):
    """Evita injeção de fórmula em CSV: o Excel executa células que começam com = + - @.

    Só mexe em texto livre (nomes, descrições). Números não passam por aqui.
    """
    if isinstance(valor, str) and valor.startswith(PREFIXOS_DE_FORMULA):
        return "'" + valor
    return valor


def neutralizar_formulas(ws, colunas, linha_inicial=1, linha_final=None):
    """Marca como texto as células das colunas dadas que o openpyxl trataria como fórmula.

    O openpyxl transforma qualquer string iniciada por "=" em fórmula. Em colunas de texto
    livre (descrição, fornecedor...) isso deixa um nome como ``=HYPERLINK(...)`` executar
    ao abrir a planilha. Forçar o tipo para texto mantém o valor exibido intacto.
    """
    linha_final = linha_final or ws.max_row
    for linha in range(linha_inicial, linha_final + 1):
        for coluna in colunas:
            celula = ws.cell(row=linha, column=coluna)
            if celula.data_type == 'f':
                celula.data_type = 's'


PERFIS_NEGOCIO = {
    'Admin': 'Administrador',
    'Gestor': 'Gestor de estoque',
    'Operador': 'Operador',
    'Leitura': 'Somente leitura',
    'Visualizador': 'Somente leitura',
}

PERFIS_OPERACIONAIS = {'Admin', 'Gestor', 'Operador'}
PERFIS_GESTAO = {'Admin', 'Gestor'}


def usuario_tem_perfil(usuario, perfis):
    """Retorna se o usuário possui um perfil de negócio autorizado."""
    if not usuario or not usuario.is_authenticated:
        return False
    if usuario.is_superuser:
        return True
    return usuario.groups.filter(name__in=perfis).exists()


def exigir_perfil(request, perfis):
    """Protege mutações sem depender da camada visual ou de HTMX."""
    if usuario_tem_perfil(request.user, perfis):
        return None
    if request.content_type.startswith('application/json'):
        return json_erro('Permissão negada.', status=403, codigo='PERMISSAO_NEGADA')
    return HttpResponse('Permissão negada.', status=403)


def parametros_ordenacao(request):
    """Lê `sort` e `direction` (aceita `dir` por compatibilidade) da query string."""
    sort = (request.GET.get('sort') or '').strip()
    bruto = request.GET.get('direction') or request.GET.get('dir') or ''
    direction = 'desc' if bruto.strip().lower() == 'desc' else 'asc'
    return sort, direction


def ordenar_queryset(qs, sort, direction, campos, padrao):
    """Ordena `qs` por um campo da whitelist `campos` ({chave_publica: campo_orm}).

    - `sort` fora da whitelist (ou vazio) usa `padrao` (tupla de expressões de order_by), sem erro.
    - Desempate por `id` na mesma direção, para a paginação ser estável.
    - O valor de `sort` nunca chega ao ORM: só o campo mapeado, evitando ordenar por campos arbitrários.
    """
    campo = campos.get(sort)
    if campo is None:
        return qs.order_by(*padrao)
    prefixo = '-' if direction == 'desc' else ''
    return qs.order_by(f'{prefixo}{campo}', f'{prefixo}id')


def json_ok(**kwargs):
    return JsonResponse({'ok': True, **kwargs})


def json_erro(mensagem, status=400, codigo='VALIDACAO'):
    return JsonResponse({'ok': False, 'erro': mensagem, 'codigo': codigo}, status=status)


def requisicao_htmx(request):
    """Retorna True apenas para requisições HTMX de partial — exclui navegação
    via hx-boost, que envia HX-Request mas também HX-Boosted e deve receber
    a página completa com layout."""
    return (
        request.headers.get('HX-Request') == 'true'
        and not request.headers.get('HX-Boosted')
    )


def usuario_pode_alterar(request):
    return request.user.is_superuser


def exigir_admin_json(request):
    if not usuario_pode_alterar(request):
        return json_erro('Permissão negada.', status=403, codigo='PERMISSAO_NEGADA')
    return None


def produto_operacional_json(produto):
    minimo = produto.estoque_minimo
    return {
        'id': produto.id,
        'descricao': produto.descricao,
        'fornecedor': produto.fornecedor.nome if produto.fornecedor else '',
        'quantidade': float(produto.quantidade_base),
        'quantidade_formatada': produto.quantidade_formatada,
        'estoque_minimo': float(minimo) if minimo is not None else None,
        'estoque_minimo_formatado': formatar_quantidade(minimo, produto.unidade_base_codigo) if minimo is not None else 'Sem mínimo configurado',
        'unidade_codigo': produto.unidade_base_codigo,
        'unidade_simbolo': produto.unidade_simbolo,
        'unidade_nome': unidade_info(produto).plural,
        'status_estoque': produto.status_estoque,
    }


def produto_lista_vue_json(produto):
    custo = produto.preco_custo
    venda = produto.preco_venda
    lucro = (venda - custo) if venda is not None and custo is not None else None
    margem = (lucro / custo * 100) if lucro is not None and custo and custo > 0 else None
    unidade = unidade_info(produto)
    return {
        'id': produto.id,
        'descricao': produto.descricao,
        'quantidade': float(produto.quantidade_base),
        'quantidade_formatada': produto.quantidade_formatada,
        'estoque_minimo': float(produto.estoque_minimo) if produto.estoque_minimo is not None else 0,
        'status_estoque': produto.status_estoque,
        'tipo_produto': produto.tipo_produto,
        'tipo_label': produto.get_tipo_produto_display(),
        'fornecedor': produto.fornecedor.nome if produto.fornecedor else None,
        'preco_custo': float(custo) if custo is not None else None,
        'preco_venda': float(venda) if venda is not None else None,
        'preco_custo_formatado': dinheiro_br(custo) if custo is not None else 'Não cadastrado',
        'preco_venda_formatado': dinheiro_br(venda) if venda is not None else 'Não cadastrado',
        'margem': float(round(margem, 1)) if margem is not None else None,
        'metros_por_rolo': float(produto.metros_por_rolo) if produto.metros_por_rolo else 0,
        'litros_por_vidro': float(produto.litros_por_vidro) if produto.litros_por_vidro else 0,
        'embalagens_estimadas': float(embalagens_estimadas(produto)),
        'tipo_tinta': produto.tipo_tinta,
        'cor_tinta': produto.cor_tinta,
        'unidade_simbolo': unidade.simbolo,
    }


def resumo_fechamento(data_inicio, data_fim):
    validar_periodo(data_inicio, data_fim)
    produtos = list(Produto.objects.select_related('fornecedor').all())
    valuation = calcular_valor_estoque(produtos)
    sem_fornecedor = sum(1 for p in produtos if not p.fornecedor_id)
    return {
        'data_inicio': data_inicio.isoformat(),
        'data_fim': data_fim.isoformat(),
        'periodo_formatado': f'{data_inicio:%d/%m/%Y} a {data_fim:%d/%m/%Y}',
        'total_produtos': len(produtos),
        'produtos_zerados': Produto.objects.filter(filtro_zerado()).count(),
        'produtos_baixos': Produto.objects.filter(filtro_baixo()).count(),
        'produtos_sem_custo': valuation.produtos_sem_custo,
        'produtos_sem_fornecedor': sem_fornecedor,
        'valor_conhecido': float(valuation.valor_conhecido),
        'valor_conhecido_formatado': dinheiro_br(valuation.valor_conhecido),
        'calculo_completo': valuation.calculo_completo,
        'duplicado': FechamentoMensal.objects.filter(
            data_inicio=data_inicio,
            data_fim=data_fim,
        ).exists(),
    }

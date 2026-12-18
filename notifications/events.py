from decimal import Decimal
import logging

from django.conf import settings
from django.utils import timezone

from .client import NotificationClient
from .models import NotificationEventConfig, StockAlertState


STOCK_LOW = 'stock.low'
STOCK_ZERO = 'stock.zero'
STOCK_REMINDER = 'stock.reminder'
NFE_RECEIVED = 'nfe.received'
SOURCE_SGE = 'sge'

logger = logging.getLogger(__name__)


def _to_decimal(value):
    if value is None:
        return None
    return Decimal(str(value))


def _to_payload_number(value):
    if value is None:
        return None
    return float(Decimal(str(value)))


def determine_stock_event(previous_stock, current_stock, minimum_stock=None):
    previous_stock = _to_decimal(previous_stock)
    current_stock = _to_decimal(current_stock)
    minimum_stock = _to_decimal(minimum_stock)

    if previous_stock > 0 and current_stock <= 0:
        return STOCK_ZERO

    if minimum_stock is None:
        return None

    if previous_stock > minimum_stock and current_stock <= minimum_stock:
        return STOCK_LOW

    return None


def get_event_config(event):
    try:
        return NotificationEventConfig.objects.get(event=event)
    except NotificationEventConfig.DoesNotExist:
        logger.warning(
            'Configuracao de evento de notificacao nao encontrada.',
            extra={'event': event},
        )
        return None


def _enviar_a_todos(config, *, event, severity, data):
    """Envia na hora uma mensagem por destinatário do evento; True se ao menos uma foi entregue.

    Cada destinatário tem o seu próprio registro no log, então a falha de um não esconde o sucesso dos outros.
    """
    resultados = [
        NotificationClient.send(
            event=event,
            source=SOURCE_SGE,
            audience=audience,
            severity=severity,
            data=data,
        )
        for audience in config.lista_audiences()
    ]
    return any(resultados)


def _contexto_produto(product_id):
    """Fornecedor e link do produto para enriquecer a mensagem (vazio se não houver)."""
    from estoque.models import Produto

    contexto = {}
    produto = Produto.objects.select_related('fornecedor').filter(pk=product_id).first()
    if produto is not None and produto.fornecedor_id:
        contexto['supplier'] = produto.fornecedor.nome
    base = (getattr(settings, 'SGE_PUBLIC_URL', '') or '').rstrip('/')
    if base:
        contexto['product_url'] = f'{base}/app/produtos/{product_id}'
    return contexto


def notify_stock_threshold_crossed(
    *,
    product_id,
    product,
    previous_stock,
    current_stock,
    minimum_stock,
    unit,
    moved_by=None,
    movement_type=None,
    movement_quantity=None,
):
    event = determine_stock_event(previous_stock, current_stock, minimum_stock)
    if event is None:
        return False

    config = get_event_config(event)
    if config is None or not config.enabled:
        return False

    data = {
        'product_id': product_id,
        'product': product,
        'current_stock': _to_payload_number(current_stock),
        'unit': unit,
    }
    # Mínimo sempre vai junto (o n8n mostra o quanto falta); contexto extra é opcional e o fluxo
    # antigo do n8n continua funcionando sem ele.
    data['minimum_stock'] = _to_payload_number(minimum_stock)
    try:
        data.update(_contexto_produto(product_id))
    except Exception:
        logger.exception('Falha ao montar o contexto do produto para a notificação.')
    if moved_by:
        data['moved_by'] = str(moved_by)
    if movement_type:
        data['movement'] = {'type': movement_type, 'quantity': _to_payload_number(movement_quantity)}

    severity_map = {
        STOCK_LOW:  'warning',
        STOCK_ZERO: 'critical',
    }

    # Uma mensagem por destinatário, só gravada na fila: quem envia é o worker, então a tela
    # de movimentação não espera o webhook. Se a entrega falhar de vez, o cliente libera o
    # controle abaixo e o lembrete periódico avisa de novo.
    enfileirado = False
    for audience in config.lista_audiences():
        enfileirado |= NotificationClient.enfileirar(
            event=event,
            source=SOURCE_SGE,
            audience=audience,
            severity=severity_map.get(event, 'info'),
            data=data,
        )
    if enfileirado:
        # Evita que o lembrete periódico repita este aviso logo em seguida.
        registrar_alerta_enviado(
            [product_id], 'ZERADO' if event == STOCK_ZERO else 'BAIXO',
        )
    return enfileirado


def registrar_alerta_enviado(product_ids, status):
    agora = timezone.now()
    for product_id in product_ids:
        StockAlertState.objects.update_or_create(
            product_id=product_id,
            defaults={'status': status, 'last_sent_at': agora},
        )


def notify_stock_reminder(*, mensagem, itens, sugestoes):
    """Envia um único lembrete consolidado de estoque baixo, com sugestão de compra.

    ``itens`` e ``sugestoes`` são listas de dicts simples (JSON). ``mensagem`` é o texto
    pronto em pt-BR para o fluxo do WhatsApp usar direto. Retorna True se enviado.
    """
    config = get_event_config(STOCK_REMINDER)
    if config is None or not config.enabled:
        return False
    return _enviar_a_todos(
        config,
        event=STOCK_REMINDER,
        severity='warning',
        data={'mensagem': mensagem, 'itens': itens, 'sugestoes': sugestoes},
    )


def notify_nfe_received(
    *,
    numero_nfe: str,
    fornecedor_nome: str,
    valor_total: float | Decimal,
    chave_nfe: str = '',
):
    """
    Notifica destinatários configurados sobre uma nova NF-e de fornecedor recebida via Omie/SEFAZ.
    """
    config = get_event_config(NFE_RECEIVED)
    if config is None or not config.enabled:
        return False

    data = {
        'numero_nfe': str(numero_nfe or ''),
        'fornecedor': str(fornecedor_nome or ''),
        'valor_total': _to_payload_number(valor_total),
        'chave_nfe': str(chave_nfe or ''),
    }

    return _enviar_a_todos(config, event=NFE_RECEIVED, severity='info', data=data)


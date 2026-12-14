import json
import logging
import socket
import urllib.error
import urllib.request
import uuid
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from notifications.models import NotificationLog, NotificationRecipient, StockAlertState
from notifications.telefone import normalizar_telefone

logger = logging.getLogger(__name__)

# Eventos que não entram na fila de reenvio: o lembrete periódico (`lembrar_estoque_baixo`) já
# reenvia o que não foi entregue, e o teste do sistema não deve se repetir sozinho.
EVENTOS_SEM_FILA = frozenset({'stock.reminder', 'teste_sistema'})

# Alertas de estoque saem pela fila (outbox): a requisição só grava a mensagem e o worker envia.
# Como perdem o sentido depois de o estoque ser reposto, valem por menos tempo e são conferidos
# contra o saldo atual antes de cada envio.
EVENTOS_ALERTA_ESTOQUE = frozenset({'stock.low', 'stock.zero'})
IDADE_MAXIMA_ALERTA_ESTOQUE = timedelta(hours=2)

# Espera antes de cada reenvio: depois da 1ª falha 5 min, depois 15 min, 1 h e 4 h.
ESPERAS_REENVIO = (timedelta(minutes=5), timedelta(minutes=15), timedelta(hours=1), timedelta(hours=4))
MAX_TENTATIVAS = 1 + len(ESPERAS_REENVIO)
# Eventos mais velhos que isto não são mais reenviados.
IDADE_MAXIMA = timedelta(hours=24)


def idade_maxima(evento):
    return IDADE_MAXIMA_ALERTA_ESTOQUE if evento in EVENTOS_ALERTA_ESTOQUE else IDADE_MAXIMA

# Erros de cliente que não adianta repetir (payload ou rota errados). 401/403 ficam de fora
# de propósito: costumam ser token trocado/mal configurado e podem ser corrigidos a tempo.
STATUS_NAO_REPETIVEIS = frozenset({400, 404, 405, 410, 413, 422})


def _repetivel(status):
    """Sem resposta (rede/timeout) ou status que pode se resolver sozinho."""
    return status is None or status not in STATUS_NAO_REPETIVEIS


def proxima_tentativa(tentativas_feitas, agora=None):
    """Quando tentar de novo depois de ``tentativas_feitas`` falhas; None se esgotou."""
    if tentativas_feitas >= MAX_TENTATIVAS:
        return None
    return (agora or timezone.now()) + ESPERAS_REENVIO[tentativas_feitas - 1]


def dados_destinatario(audience):
    """Cadastro do destinatário da chave: ``(recipient, ativo)``.

    ``recipient`` é ``{'nome', 'telefone'}`` (telefone só com dígitos, com DDI) ou None quando a chave
    não está cadastrada (formato antigo: o n8n resolve o número pela chave).
    """
    cadastro = NotificationRecipient.objects.filter(audience_key=audience).first()
    if cadastro is None:
        return None, True
    try:
        telefone = normalizar_telefone(cadastro.telefone)
    except ValueError:
        telefone = ''.join(c for c in cadastro.telefone if c.isdigit())
    return {'nome': cadastro.nome, 'telefone': telefone}, cadastro.ativo


def _registrar_inativo(event, event_id, severity, audience):
    NotificationLog.objects.create(
        event=event,
        event_id=event_id,
        severity=severity,
        audience=audience,
        sucesso=False,
        erro='Destinatário inativo: mensagem não enviada.',
        tentativas=0,
        proxima_tentativa_em=None,
    )


class NotificationClient:
    timeout = 3

    @classmethod
    def _post(cls, webhook_url, token, payload):
        """Envia o payload ao webhook. Retorna ``(ok, http_status, erro)``; nunca levanta."""
        event = payload.get('event')
        event_id = payload.get('event_id')
        request = urllib.request.Request(
            webhook_url,
            data=json.dumps(payload).encode('utf-8'),
            method='POST',
            headers={
                'Content-Type': 'application/json',
                'X-Notify-Token': token,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=cls.timeout) as response:
                if 200 <= response.status < 300:
                    return True, response.status, ''
                logger.warning(
                    'Falha ao enviar evento de notificacao: status HTTP inesperado.',
                    extra={'event': event, 'event_id': event_id, 'status': response.status},
                )
                return False, response.status, 'Status HTTP inesperado'
        except urllib.error.HTTPError as exc:
            try:
                response_body = exc.read(300).decode('utf-8', errors='replace')
            except Exception:
                response_body = ''
            logger.warning(
                'Falha ao enviar evento de notificacao: erro HTTP status=%s event=%s event_id=%s body=%s',
                exc.code,
                event,
                event_id,
                response_body,
            )
            return False, exc.code, response_body
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            logger.warning(
                'Falha ao enviar evento de notificacao.',
                extra={'event': event, 'event_id': event_id, 'error': exc.__class__.__name__},
            )
            return False, None, str(exc)

    @classmethod
    def send(cls, *, event, audience, data, severity='info', source='sge'):
        webhook_url = getattr(settings, 'NOTIFICATION_WEBHOOK_URL', '')
        token = getattr(settings, 'NOTIFICATION_TOKEN', '')
        event_id = str(uuid.uuid4())

        recipient, ativo = dados_destinatario(audience)
        if not ativo:
            _registrar_inativo(event, event_id, severity, audience)
            return False

        if not webhook_url or not token:
            logger.debug(
                'Notificacao nao enviada: webhook ou token nao configurado.',
                extra={'event': event, 'event_id': event_id},
            )
            NotificationLog.objects.create(
                event=event,
                event_id=event_id,
                severity=severity,
                audience=audience,
                sucesso=False,
                erro='Webhook ou token não configurado'
            )
            return False

        payload = {
            'event_id': event_id,
            'event': event,
            'source': source,
            'audience': audience,
            'severity': severity,
            'occurred_at': timezone.now().isoformat(),
            'recipient': recipient,
            'data': data,
        }
        ok, status, erro = cls._post(webhook_url, token, payload)
        proxima = None
        if not ok and event not in EVENTOS_SEM_FILA and _repetivel(status):
            proxima = proxima_tentativa(1)
        NotificationLog.objects.create(
            event=event,
            event_id=event_id,
            severity=severity,
            audience=audience,
            sucesso=ok,
            payload=payload,
            http_status=status,
            erro=erro,
            tentativas=1,
            proxima_tentativa_em=proxima,
        )
        return ok

    @classmethod
    def enfileirar(cls, *, event, audience, data, severity='info', source='sge'):
        """Grava a mensagem na fila e retorna na hora, sem falar com o webhook.

        Quem envia é o worker (``reenviar_notificacoes``), com as mesmas esperas e limites do
        reenvio. Assim uma tela de estoque nunca espera o n8n, e uma falha não perde o alerta.
        """
        event_id = str(uuid.uuid4())
        agora = timezone.now()
        recipient, ativo = dados_destinatario(audience)
        if not ativo:
            _registrar_inativo(event, event_id, severity, audience)
            return False
        payload = {
            'event_id': event_id,
            'event': event,
            'source': source,
            'audience': audience,
            'severity': severity,
            'occurred_at': agora.isoformat(),
            'recipient': recipient,
            'data': data,
        }
        NotificationLog.objects.create(
            event=event,
            event_id=event_id,
            severity=severity,
            audience=audience,
            sucesso=False,
            payload=payload,
            erro='Na fila para envio',
            tentativas=0,
            proxima_tentativa_em=agora,
        )
        return True

    @classmethod
    def resend(cls, log, agora=None):
        """Reenvia o mesmo payload (mesmo ``event_id``) de um log pendente.

        Retorna ``'enviado'``, ``'falhou'`` (volta para a fila) ou ``'descartado'``
        (esgotou tentativas, expirou, deixou de ser repetível ou está sem configuração).
        """
        agora = agora or timezone.now()
        webhook_url = getattr(settings, 'NOTIFICATION_WEBHOOK_URL', '')
        token = getattr(settings, 'NOTIFICATION_TOKEN', '')

        if log.created_at < agora - idade_maxima(log.event):
            return cls._encerrar(log, 'Expirado: evento antigo demais para reenviar.', liberar_lembrete=True)
        if cls._alerta_obsoleto(log):
            return cls._encerrar(log, 'Estoque já reposto: alerta não é mais necessário.')
        if not webhook_url or not token:
            # Sem configuração não há o que tentar; mantém na fila para quando for corrigida.
            log.proxima_tentativa_em = proxima_tentativa(log.tentativas, agora) or agora + ESPERAS_REENVIO[-1]
            log.erro = 'Webhook ou token não configurado'
            log.save(update_fields=['proxima_tentativa_em', 'erro'])
            return 'falhou'

        ok, status, erro = cls._post(webhook_url, token, log.payload)
        log.tentativas += 1
        log.http_status = status
        if ok:
            log.sucesso = True
            log.erro = ''
            log.proxima_tentativa_em = None
            log.save(update_fields=['tentativas', 'http_status', 'sucesso', 'erro', 'proxima_tentativa_em'])
            return 'enviado'

        log.erro = erro
        proxima = proxima_tentativa(log.tentativas, agora) if _repetivel(status) else None
        log.proxima_tentativa_em = proxima
        log.save(update_fields=['tentativas', 'http_status', 'erro', 'proxima_tentativa_em'])
        if not proxima:
            cls._liberar_lembrete(log)
        return 'falhou' if proxima else 'descartado'

    @classmethod
    def _encerrar(cls, log, motivo, liberar_lembrete=False):
        log.erro = motivo
        log.proxima_tentativa_em = None
        log.save(update_fields=['erro', 'proxima_tentativa_em'])
        if liberar_lembrete:
            cls._liberar_lembrete(log)
        return 'descartado'

    @staticmethod
    def _produto_do_alerta(log):
        data = (log.payload or {}).get('data') or {}
        return data.get('product_id')

    @classmethod
    def _liberar_lembrete(cls, log):
        """Alerta de estoque que não foi entregue: apaga o controle para o lembrete periódico tentar de novo."""
        if log.event not in EVENTOS_ALERTA_ESTOQUE:
            return
        produto_id = cls._produto_do_alerta(log)
        if produto_id:
            StockAlertState.objects.filter(product_id=produto_id).delete()

    @classmethod
    def _alerta_obsoleto(cls, log):
        """True se o produto já foi reposto desde que o alerta foi gravado."""
        if log.event not in EVENTOS_ALERTA_ESTOQUE:
            return False
        produto_id = cls._produto_do_alerta(log)
        if not produto_id:
            return False  # sem produto identificado (ex.: payload de teste): envia como está
        from estoque.models import Produto  # import tardio: estoque também importa notifications

        produto = Produto.objects.filter(pk=produto_id).only('quantidade_base', 'estoque_minimo').first()
        if produto is None:
            return True
        if log.event == 'stock.zero':
            return produto.quantidade_base > 0
        return produto.quantidade_base > (produto.estoque_minimo or 0)

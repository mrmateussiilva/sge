import json
import logging
import socket
import urllib.error
import urllib.request
import uuid
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from notifications.models import NotificationLog

logger = logging.getLogger(__name__)

# Eventos de estoque não entram na fila de reenvio: o lembrete periódico
# (`lembrar_estoque_baixo`) já reenvia o que não foi entregue, e repetir um alerta
# antigo depois de o estoque ser reposto geraria mensagem desatualizada ou duplicada.
EVENTOS_SEM_FILA = frozenset({'stock.low', 'stock.zero', 'stock.reminder', 'teste_sistema'})

# Espera antes de cada reenvio: depois da 1ª falha 5 min, depois 15 min, 1 h e 4 h.
ESPERAS_REENVIO = (timedelta(minutes=5), timedelta(minutes=15), timedelta(hours=1), timedelta(hours=4))
MAX_TENTATIVAS = 1 + len(ESPERAS_REENVIO)
# Eventos mais velhos que isto não são mais reenviados.
IDADE_MAXIMA = timedelta(hours=24)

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
    def resend(cls, log, agora=None):
        """Reenvia o mesmo payload (mesmo ``event_id``) de um log pendente.

        Retorna ``'enviado'``, ``'falhou'`` (volta para a fila) ou ``'descartado'``
        (esgotou tentativas, expirou, deixou de ser repetível ou está sem configuração).
        """
        agora = agora or timezone.now()
        webhook_url = getattr(settings, 'NOTIFICATION_WEBHOOK_URL', '')
        token = getattr(settings, 'NOTIFICATION_TOKEN', '')

        if log.created_at < agora - IDADE_MAXIMA:
            return cls._encerrar(log, 'Expirado: evento antigo demais para reenviar.')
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
        return 'falhou' if proxima else 'descartado'

    @staticmethod
    def _encerrar(log, motivo):
        log.erro = motivo
        log.proxima_tentativa_em = None
        log.save(update_fields=['erro', 'proxima_tentativa_em'])
        return 'descartado'

from django.db import models


class NotificationEventConfig(models.Model):
    event = models.CharField(max_length=100, unique=True)
    description = models.CharField(max_length=200)
    enabled = models.BooleanField(default=True)
    audience = models.CharField(max_length=100)
    # Várias chaves de roteamento por evento: uma mensagem por destinatário. Vazio = usa só ``audience``
    # (configurações antigas). Ao gravar pela API, ``audience`` recebe a primeira chave da lista.
    audiences = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['event']
        verbose_name = 'configuração de evento de notificação'
        verbose_name_plural = 'configurações de eventos de notificação'

    def lista_audiences(self):
        """Chaves de roteamento que recebem este evento, sem repetição e na ordem configurada."""
        chaves = []
        for chave in (self.audiences or [self.audience]):
            chave = str(chave or '').strip()
            if chave and chave not in chaves:
                chaves.append(chave)
        return chaves

    def __str__(self):
        return f'{self.event} - {self.description}'


class NotificationRecipient(models.Model):
    nome = models.CharField(max_length=150)
    telefone = models.CharField(max_length=20)
    audience_key = models.CharField(max_length=100, unique=True)
    ativo = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['nome']
        verbose_name = 'destinatário de notificação'
        verbose_name_plural = 'destinatários de notificações'

    def __str__(self):
        return f'{self.nome} ({self.audience_key})'


class NotificationLog(models.Model):
    event = models.CharField(max_length=100)
    event_id = models.UUIDField()
    severity = models.CharField(max_length=50)
    audience = models.CharField(max_length=100)
    sucesso = models.BooleanField()
    payload = models.JSONField(blank=True, null=True)
    http_status = models.IntegerField(blank=True, null=True)
    erro = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # Fila de reenvio: número de tentativas já feitas e quando tentar de novo (None = fora da fila).
    tentativas = models.PositiveSmallIntegerField(default=1)
    proxima_tentativa_em = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['proxima_tentativa_em'], name='notiflog_proxima_idx'),
        ]
        verbose_name = 'log de notificação'
        verbose_name_plural = 'logs de notificações'

    def __str__(self):
        return f'{self.event} -> {self.audience} (Sucesso: {self.sucesso})'


class StockAlertState(models.Model):
    """Controla quando o último alerta de estoque baixo/zerado foi enviado por produto.

    Existe uma linha enquanto o produto permanece abaixo do mínimo; ela é removida
    quando o saldo é reposto. Serve de base para os lembretes periódicos.
    """

    product_id = models.IntegerField(unique=True)
    status = models.CharField(max_length=20)
    last_sent_at = models.DateTimeField()

    class Meta:
        verbose_name = 'estado de alerta de estoque'
        verbose_name_plural = 'estados de alertas de estoque'

    def __str__(self):
        return f'Produto {self.product_id} ({self.status})'

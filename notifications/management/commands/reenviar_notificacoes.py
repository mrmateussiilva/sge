from django.core.management.base import BaseCommand
from django.db.models import Q
from django.utils import timezone

from notifications.client import NotificationClient
from notifications.models import NotificationLog


class Command(BaseCommand):
    help = (
        'Reenvia ao webhook as notificações que falharam por motivo transitório '
        '(rede, timeout, 5xx), com espera crescente entre as tentativas. '
        'Agende para rodar a cada poucos minutos.'
    )

    def add_arguments(self, parser):
        parser.add_argument('--limite', type=int, default=100, help='Máximo de reenvios por execução (padrão: 100).')

    def handle(self, *args, **options):
        agora = timezone.now()
        pendentes = list(
            NotificationLog.objects
            .filter(sucesso=False, proxima_tentativa_em__isnull=False, proxima_tentativa_em__lte=agora)
            .filter(~Q(payload=None))
            .order_by('proxima_tentativa_em')[: options['limite']]
        )
        resumo = {'enviado': 0, 'falhou': 0, 'descartado': 0}
        for log in pendentes:
            resumo[NotificationClient.resend(log, agora=agora)] += 1
        self.stdout.write(
            f"Pendentes: {len(pendentes)} | enviados: {resumo['enviado']} | "
            f"vão tentar de novo: {resumo['falhou']} | descartados: {resumo['descartado']}"
        )

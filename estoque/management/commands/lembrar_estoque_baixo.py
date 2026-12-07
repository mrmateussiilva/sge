from django.core.management.base import BaseCommand

from estoque.services.lembrete_estoque import enviar_lembretes


class Command(BaseCommand):
    help = (
        'Envia no WhatsApp (via webhook) um lembrete de produtos com estoque baixo ou zerado '
        'que ainda não foram repostos, com sugestão de compra por fornecedor. '
        'Agende para rodar periodicamente (ex.: a cada hora).'
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--horas', type=int, default=None,
            help='Intervalo mínimo entre avisos do mesmo produto (padrão: STOCK_REMINDER_HOURS).',
        )
        parser.add_argument('--dry-run', action='store_true', help='Mostra a mensagem sem enviar nem gravar nada.')

    def handle(self, *args, **options):
        resumo = enviar_lembretes(horas=options['horas'], dry_run=options['dry_run'])
        if options['dry_run'] and resumo.get('mensagem'):
            self.stdout.write(resumo['mensagem'] + '\n')
        status = 'enviado' if resumo['enviado'] else ('simulado' if options['dry_run'] and resumo['devidos'] else 'nada a enviar' if not resumo['devidos'] else 'NÃO enviado (veja o log de notificações)')
        self.stdout.write(f"Em alerta: {resumo['em_alerta']} | com lembrete devido: {resumo['devidos']} | {status}")

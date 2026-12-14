from django.core.management.base import BaseCommand

from estoque.services.precisao import acompanhar


class Command(BaseCommand):
    help = 'Registra previsões semanais e calcula o consumo observado das semanas encerradas.'

    def handle(self, *args, **options):
        acompanhar()

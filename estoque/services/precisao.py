"""Uma amostra por semana, excluindo o dia corrente do consumo avaliado."""

from datetime import timedelta
from collections import defaultdict

from django.db.models import Sum
from django.utils import timezone

from ..models import PrevisaoSemanal
from .consumo_material import saidas_de_consumo
from .planejamento import planejar


def acompanhar():
    hoje = timezone.localdate()
    inicios = (
        PrevisaoSemanal.objects.filter(realizado=None, inicio__lte=hoje - timedelta(days=7))
        .values_list('inicio', flat=True)
        .distinct()
    )
    for inicio in list(inicios):
        consumo = dict(
            saidas_de_consumo()
            .filter(data__date__gte=inicio, data__date__lt=inicio + timedelta(days=7))
            .values('produto_id')
            .annotate(q=Sum('quantidade'))
            .values_list('produto_id', 'q')
        )
        amostras = list(PrevisaoSemanal.objects.filter(inicio=inicio, realizado=None))
        for a in amostras:
            a.realizado = consumo.get(a.produto_id, 0)
        PrevisaoSemanal.objects.bulk_update(amostras, ['realizado'])
    # Congelar aos domingos para avaliar segunda a domingo sem sobreposição.
    amanha = hoje + timedelta(days=1)
    if hoje.weekday() == 6 and not PrevisaoSemanal.objects.filter(inicio=amanha).exists():
        PrevisaoSemanal.objects.bulk_create(
            [
                PrevisaoSemanal(
                    produto_id=p['id'],
                    inicio=amanha,
                    unidade=p['unidade'],
                    quantidade=p['projecoes'][7],
                    modelo=p['modelo'],
                )
                for p in planejar().values()
                if p['frequencia']
            ],
            ignore_conflicts=True,
        )


def ultimos_resultados():
    historico = defaultdict(list)
    for a in PrevisaoSemanal.objects.filter(
        realizado__isnull=False, inicio__gte=timezone.localdate() - timedelta(weeks=9)
    ).order_by('-inicio'):
        historico[a.produto_id].append(
            dict(
                inicio=a.inicio,
                previsto=a.quantidade,
                real=a.realizado,
                erro=abs(a.realizado - a.quantidade),
                modelo=a.modelo,
                unidade=a.unidade,
            )
        )
    return historico

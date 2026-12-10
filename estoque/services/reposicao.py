"""Regra única de reposição: quanto comprar de um produto.

Usada pela sugestão por estoque baixo (``sugestao_compra``) e pelo relatório de consumo
(``consumo_material``), para os dois nunca sugerirem quantidades conflitantes.

    alvo = max(consumo diário × DIAS_COBERTURA, estoque mínimo × STOCK_TARGET_MULTIPLIER)
    comprar = alvo − saldo − ordens em aberto   (arredondado para rolo/vidro fechado)
"""
from decimal import Decimal

from django.conf import settings

from .sugestao_compra import arredondar_para_embalagem

ZERO = Decimal('0.00')
DIAS_COBERTURA = 30  # um mês à frente


def alvo_de_estoque(produto, media_diaria=None, fator=None):
    """``(alvo, motivo)``: o maior entre o alvo por consumo e o alvo por estoque mínimo."""
    alvo_consumo = (media_diaria or Decimal('0')) * DIAS_COBERTURA
    minimo = produto.estoque_minimo
    alvo_minimo = Decimal('0')
    if minimo is not None and minimo > 0:
        alvo_minimo = minimo * Decimal(str(fator if fator is not None else settings.STOCK_TARGET_MULTIPLIER))
    if alvo_consumo >= alvo_minimo and alvo_consumo > 0:
        return alvo_consumo, 'consumo'
    return alvo_minimo, 'minimo'


def necessidade_de_compra(produto, media_diaria=None, em_ordem=ZERO, fator=None):
    """``(quantidade, texto_embalagens, motivo)``; quantidade 0 se não há o que repor."""
    alvo, motivo = alvo_de_estoque(produto, media_diaria, fator)
    falta = alvo - produto.quantidade_base - em_ordem
    if alvo <= 0 or falta <= 0:
        return ZERO, '', motivo
    quantidade, embalagens = arredondar_para_embalagem(produto, falta)
    return quantidade, embalagens, motivo

import re


def normalizar_telefone(valor):
    """Só dígitos, com DDI 55 quando vier um número brasileiro sem ele (DDD + 8/9 dígitos).

    Levanta ValueError se o número não parecer um telefone (10 a 15 dígitos).
    """
    digitos = re.sub(r'\D', '', str(valor or ''))
    digitos = digitos.lstrip('0') if digitos.startswith('0') and len(digitos) > 11 else digitos
    if len(digitos) in (10, 11):
        digitos = '55' + digitos
    if not 10 <= len(digitos) <= 15:
        raise ValueError('Telefone inválido. Use DDD + número, por exemplo 11 91234-5678.')
    return digitos

"""Previsões em unidade base. Séries em ordem cronológica, com zeros."""

from decimal import Decimal as D
from functools import lru_cache

ZERO = D(0)
ALFA = D('0.2')


def media(xs):
    return sum(xs, ZERO) / len(xs) if xs else ZERO


def desvio(xs):
    m = media(xs)
    return media([(x - m) ** 2 for x in xs]).sqrt()


def semanas(xs):
    return [sum(xs[i : i + 7]) for i in range(len(xs) % 7, len(xs), 7)]


def perfil(xs):
    totais = semanas(xs)
    if len(totais) < 4 or not sum(totais):
        return '?', None
    cv = desvio(totais) / media(totais)
    return ('X' if cv <= D('.5') else 'Y' if cv <= 1 else 'Z'), cv


def intermitente(xs):
    return sum(x > 0 for x in xs) * 2 < len(xs)


def candidatos(xs):
    """Cada modelo devolve um ciclo de sete dias a partir do dia seguinte."""
    recentes = xs[-28:]
    ponderada = sum(i * x for i, x in enumerate(recentes, 1)) / sum(range(1, len(recentes) + 1))
    nivel = xs[0]
    for x in xs[1:]:
        nivel += ALFA * (x - nivel)
    taxas = {'Média ponderada': ponderada, 'Exponencial': nivel}
    if intermitente(xs) and sum(x > 0 for x in xs) >= 2:
        primeiro = next(i for i, x in enumerate(xs) if x)
        tamanho, intervalo = xs[primeiro], D(primeiro + 1)
        prob = 1 / intervalo
        ultimo = primeiro
        for i in range(primeiro + 1, len(xs)):
            prob += ALFA * (int(xs[i] > 0) - prob)
            if xs[i]:
                tamanho += ALFA * (xs[i] - tamanho)
                intervalo += ALFA * (i - ultimo - intervalo)
                ultimo = i
        taxas['Croston'] = tamanho / intervalo
        taxas['Croston SBA'] = (1 - ALFA / 2) * tamanho / intervalo
        taxas['TSB'] = tamanho * prob
    modelos = {nome: (v,) * 7 for nome, v in taxas.items()}
    if len(xs) >= 28 and not intermitente(xs):
        # Holt-Winters aditivo com tendência amortecida para não extrapolar indefinidamente.
        nivel = media(xs[:7])
        tendencia = (media(xs[7:14]) - nivel) / 7
        sazonal = [x - nivel for x in xs[:7]]
        phi = D('.85')
        for i, x in enumerate(xs[7:]):
            j = i % 7
            anterior = nivel
            nivel = ALFA * (x - sazonal[j]) + (1 - ALFA) * (anterior + phi * tendencia)
            tendencia = D('.1') * (nivel - anterior) + D('.9') * phi * tendencia
            sazonal[j] += ALFA * (x - nivel - sazonal[j])
        modelos['Holt-Winters'] = tuple(
            max(ZERO, nivel + tendencia * phi * (1 - phi**k) / (1 - phi) + sazonal[(len(xs) + k - 1) % 7])
            for k in range(1, 8)
        )
    return modelos


def total(ciclo, dias):
    n, resto = divmod(dias, 7)
    return n * sum(ciclo) + sum(ciclo[:resto], ZERO)


@lru_cache(maxsize=2048)
def comparar(xs):
    """Origens móveis sem vazamento. Só competem modelos disponíveis em todas as origens."""
    modelos = candidatos(xs)
    padrao = 'Croston SBA' if 'Croston SBA' in modelos else 'Média ponderada'
    erros = dict.fromkeys(modelos, ZERO)
    observado = ZERO
    n = min(4, max(0, (len(xs) - 28) // 7))
    if n < 2:
        return padrao, modelos[padrao], {}, None, 0
    for i in range(len(xs) - 7 * n, len(xs), 7):
        real = sum(xs[i : i + 7])
        observado += real
        antes = candidatos(xs[:i])
        erros = {k: v + abs(sum(antes[k]) - real) for k, v in erros.items() if k in antes}
    if not observado:
        return padrao, modelos[padrao], {}, None, 0
    melhor = min(erros, key=lambda k: (erros[k], k != padrao))
    return melhor, modelos[melhor], {k: v / n for k, v in erros.items()}, erros[melhor] * 100 / observado, n


def margem(xs, prazo, demanda, piso):
    if prazo and intermitente(xs) and len(xs) >= max(28, prazo * 2):
        janelas = sorted(sum(xs[i : i + prazo]) for i in range(len(xs) - prazo + 1))
        return max(piso, janelas[(95 * len(janelas) - 1) // 100] - demanda)
    return max(piso, D('1.645') * desvio(xs) * D(prazo).sqrt())

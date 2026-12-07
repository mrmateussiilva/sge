"""Testes de resiliência: novas tentativas da Omie (com relógio simulado) e /health/ com banco."""
import json
import urllib.error
from io import BytesIO
from unittest.mock import MagicMock, patch

from django.db import OperationalError
from django.test import TestCase, override_settings
from django.urls import reverse

from .services.omie_client import OmieAPIError, OmieClient


def resposta_ok(corpo=None, bruto=None):
    resp = MagicMock()
    resp.read.return_value = bruto if bruto is not None else json.dumps(corpo if corpo is not None else {'ok': 1}).encode()
    resp.headers.get.return_value = ''
    ctx = MagicMock()
    ctx.__enter__.return_value = resp
    return ctx


def erro_http(codigo, corpo=b'', headers=None):
    return urllib.error.HTTPError('https://omie.test', codigo, 'erro', headers or {}, BytesIO(corpo))


class Relogio:
    """Relógio falso: sleep avança o tempo sem esperar de verdade."""

    def __init__(self):
        self.agora = 0.0
        self.esperas = []

    def monotonic(self):
        return self.agora

    def sleep(self, segundos):
        self.esperas.append(segundos)
        self.agora += segundos


@override_settings(OMIE_HTTP_RETRIES=3, OMIE_HTTP_TIMEOUT=30, OMIE_HTTP_DEADLINE=60)
class OmieRetryTests(TestCase):
    def setUp(self):
        self.relogio = Relogio()
        for alvo, falso in (
            ('estoque.services.omie_client.time.monotonic', self.relogio.monotonic),
            ('estoque.services.omie_client.time.sleep', self.relogio.sleep),
        ):
            patcher = patch(alvo, side_effect=falso)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.client_omie = OmieClient(app_key='k', app_secret='s')

    def chamar(self, *respostas):
        with patch('estoque.services.omie_client.urllib.request.urlopen', side_effect=list(respostas)) as urlopen:
            try:
                resultado = self.client_omie._chamar('produtos/x/', 'Metodo', {})
            except OmieAPIError as exc:
                resultado = exc
        return resultado, urlopen

    def test_repete_503_e_depois_funciona(self):
        resultado, urlopen = self.chamar(erro_http(503), resposta_ok({'valor': 7}))
        self.assertEqual(resultado, {'valor': 7})
        self.assertEqual(urlopen.call_count, 2)
        self.assertEqual(self.relogio.esperas, [0.5])

    def test_repete_502_504_e_429(self):
        for codigo in (502, 504, 429):
            with self.subTest(codigo=codigo):
                resultado, urlopen = self.chamar(erro_http(codigo), resposta_ok())
                self.assertEqual(resultado, {'ok': 1})
                self.assertEqual(urlopen.call_count, 2)

    def test_respeita_retry_after(self):
        self.chamar(erro_http(429, headers={'Retry-After': '2'}), resposta_ok())
        self.assertEqual(self.relogio.esperas, [2.0])

    def test_retry_after_enorme_e_limitado(self):
        self.chamar(erro_http(429, headers={'Retry-After': '999'}), resposta_ok())
        self.assertEqual(self.relogio.esperas, [OmieClient.ESPERA_MAXIMA])

    def test_erro_de_negocio_http_500_com_faultcode_nao_repete(self):
        corpo = json.dumps({'faultcode': 'SOAP-ENV:Client-102', 'faultstring': 'Credencial inválida'}).encode()
        resultado, urlopen = self.chamar(erro_http(500, corpo))
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(resultado.codigo, 'SOAP-ENV:Client-102')
        self.assertFalse(resultado.repetivel)
        self.assertEqual(urlopen.call_count, 1)

    def test_http_500_sem_json_e_tratado_como_transitorio(self):
        resultado, urlopen = self.chamar(erro_http(500, b'<html>Bad gateway</html>'), resposta_ok())
        self.assertEqual(resultado, {'ok': 1})
        self.assertEqual(urlopen.call_count, 2)

    def test_erros_4xx_nao_repetem(self):
        for codigo in (400, 401, 403, 404):
            with self.subTest(codigo=codigo):
                resultado, urlopen = self.chamar(erro_http(codigo, b'nao'))
                self.assertIsInstance(resultado, OmieAPIError)
                self.assertEqual(resultado.codigo, str(codigo))
                self.assertEqual(urlopen.call_count, 1)

    def test_falha_de_rede_e_repetida(self):
        resultado, urlopen = self.chamar(urllib.error.URLError('sem rede'), TimeoutError(), resposta_ok())
        self.assertEqual(resultado, {'ok': 1})
        self.assertEqual(urlopen.call_count, 3)
        self.assertEqual(self.relogio.esperas, [0.5, 1.0])

    def test_json_invalido_e_repetido(self):
        resultado, urlopen = self.chamar(resposta_ok(bruto=b'<html>proxy</html>'), resposta_ok({'ok': 2}))
        self.assertEqual(resultado, {'ok': 2})
        self.assertEqual(urlopen.call_count, 2)

    def test_json_invalido_sempre_vira_erro_claro_apos_esgotar(self):
        resultado, urlopen = self.chamar(*[resposta_ok(bruto=b'lixo') for _ in range(3)])
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(resultado.codigo, 'RESPOSTA_INVALIDA')
        self.assertEqual(urlopen.call_count, 3)

    def test_gzip_corrompido_nao_escapa_como_excecao_crua(self):
        resp = MagicMock()
        resp.read.return_value = b'nao-e-gzip'
        resp.headers.get.return_value = 'deflate'
        ctx = MagicMock()
        ctx.__enter__.return_value = resp
        resultado, _ = self.chamar(ctx, ctx, ctx)
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(resultado.codigo, 'RESPOSTA_INVALIDA')

    def test_esgotadas_as_tentativas_levanta_o_ultimo_erro(self):
        resultado, urlopen = self.chamar(erro_http(503), erro_http(503), erro_http(503))
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(resultado.codigo, '503')
        self.assertEqual(urlopen.call_count, 3)

    @override_settings(OMIE_HTTP_DEADLINE=1.2)
    def test_prazo_total_impede_nova_espera_que_estouraria(self):
        # 1ª espera (0,5s) cabe; a 2ª (1,0s) passaria de 1,2s e é abandonada.
        resultado, urlopen = self.chamar(erro_http(503), erro_http(503), resposta_ok())
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(urlopen.call_count, 2)
        self.assertEqual(self.relogio.esperas, [0.5])

    @override_settings(OMIE_HTTP_DEADLINE=10, OMIE_HTTP_TIMEOUT=30)
    def test_timeout_de_cada_tentativa_nao_passa_do_prazo_restante(self):
        _, urlopen = self.chamar(resposta_ok())
        self.assertLessEqual(urlopen.call_args.kwargs['timeout'], 10)

    @override_settings(OMIE_HTTP_RETRIES=1)
    def test_com_uma_tentativa_nao_repete(self):
        resultado, urlopen = self.chamar(erro_http(503), resposta_ok())
        self.assertIsInstance(resultado, OmieAPIError)
        self.assertEqual(urlopen.call_count, 1)

    def test_user_agent_usa_a_versao_atual(self):
        from django.conf import settings

        _, urlopen = self.chamar(resposta_ok())
        requisicao = urlopen.call_args.args[0]
        self.assertIn(f'SGE/{settings.APP_VERSION}', requisicao.get_header('User-agent'))


class HealthCheckTests(TestCase):
    def test_ok_quando_o_banco_responde(self):
        resp = self.client.get(reverse('health_check'), HTTP_HOST='127.0.0.1:8000')
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()['ok'])

    def test_503_quando_o_banco_falha(self):
        with patch('core.views.connection') as conexao:
            conexao.cursor.side_effect = OperationalError('database is locked')
            with self.assertLogs('core.views', level='ERROR'):
                resp = self.client.get(reverse('health_check'), HTTP_HOST='127.0.0.1:8000')
        self.assertEqual(resp.status_code, 503)
        corpo = resp.json()
        self.assertFalse(corpo['ok'])
        self.assertNotIn('locked', json.dumps(corpo))  # não vaza detalhe interno

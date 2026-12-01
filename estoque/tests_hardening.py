import json
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth.models import Group, User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.exceptions import ValidationError
from django.test import TestCase, override_settings
from django.urls import reverse

from estoque.models import Movimentacao, Produto
from estoque.services.omie_client import OmieAPIError, OmieClient


def _csv(conteudo, nome='produtos.csv'):
    return SimpleUploadedFile(nome, conteudo.encode('utf-8'), content_type='text/csv')


class ImportarCsvProdutosTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='op', password='senha-forte-123')
        self.user.groups.add(Group.objects.get_or_create(name='Operador')[0])
        self.url = reverse('api_v1:produtos_importar_csv')

    def test_importa_e_reaproveita_fornecedor_e_categoria(self):
        self.client.force_login(self.user)
        csv_txt = (
            'descricao,tipo_produto,unidade_medida,quantidade_base,fornecedor_nome,categoria_nome\n'
            'Papel A,PAPEL,M,10,Forn X,Cat X\n'
            'Papel B,PAPEL,M,5,Forn X,Cat X\n'
        )
        resp = self.client.post(self.url, {'arquivo': _csv(csv_txt, 'PRODUTOS.CSV')})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(Produto.objects.count(), 2)
        self.assertEqual(Produto.objects.get(descricao='Papel A').quantidade_base, Decimal('10.00'))
        from estoque.models import Categoria, Fornecedor
        self.assertEqual(Fornecedor.objects.filter(nome='Forn X').count(), 1)
        self.assertEqual(Categoria.objects.filter(nome='Cat X').count(), 1)

    def test_rejeita_arquivo_grande(self):
        self.client.force_login(self.user)
        with patch('estoque.views.produtos.CSV_MAX_BYTES', 10):
            resp = self.client.post(self.url, {'arquivo': _csv('descricao\n' + 'x' * 50)})
        self.assertEqual(resp.status_code, 400)
        self.assertIn('muito grande', resp.json()['erro'])

    def test_rejeita_excesso_de_linhas_sem_gravar_nada(self):
        self.client.force_login(self.user)
        csv_txt = 'descricao,quantidade_base\nP1,1\nP2,1\nP3,1\n'
        with patch('estoque.views.produtos.CSV_MAX_LINHAS', 2):
            resp = self.client.post(self.url, {'arquivo': _csv(csv_txt)})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(Produto.objects.count(), 0)

    def test_visualizador_nao_importa(self):
        outro = User.objects.create_user(username='vis', password='senha-forte-123')
        self.client.force_login(outro)
        resp = self.client.post(self.url, {'arquivo': _csv('descricao\nP1\n')})
        self.assertEqual(resp.status_code, 403)


class CriarUsuarioTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(username='adm', password='senha-forte-123')
        self.url = reverse('api_v1:usuarios_criar')

    def _criar(self, **kw):
        return self.client.post(self.url, json.dumps(kw), content_type='application/json')

    def test_senha_fraca_e_recusada(self):
        self.client.force_login(self.admin)
        resp = self._criar(username='novo', password='123')
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(User.objects.filter(username='novo').exists())

    def test_nao_superusuario_nao_cria_usuario_nem_escala_privilegio(self):
        gestor = User.objects.create_user(username='gestor', password='senha-forte-123')
        gestor.groups.add(Group.objects.get_or_create(name='Gestor')[0])
        self.client.force_login(gestor)
        resp = self._criar(username='x', password='senha-forte-123', is_superuser=True)
        self.assertEqual(resp.status_code, 403)
        self.assertFalse(User.objects.filter(username='x').exists())


class LoginThrottleTests(TestCase):
    def setUp(self):
        cache.clear()
        User.objects.create_user(username='alvo', password='senha-correta-123')

    def test_bloqueia_apos_tentativas_falhas(self):
        url = reverse('login')
        for _ in range(5):
            r = self.client.post(url, {'username': 'alvo', 'password': 'errada'})
            self.assertEqual(r.status_code, 200)
        r = self.client.post(url, {'username': 'alvo', 'password': 'senha-correta-123'})
        self.assertEqual(r.status_code, 429)

    def test_login_correto_zera_contador(self):
        url = reverse('login')
        self.client.post(url, {'username': 'alvo', 'password': 'errada'})
        r = self.client.post(url, {'username': 'alvo', 'password': 'senha-correta-123'})
        self.assertEqual(r.status_code, 302)


class OmieClientRetryTests(TestCase):
    def setUp(self):
        self.client_omie = OmieClient(app_key='k', app_secret='s')

    @patch('estoque.services.omie_client.time.sleep')
    def test_repete_em_falha_de_rede_e_sucede(self, _sleep):
        with patch.object(OmieClient, '_chamar_uma_vez', side_effect=[
            OmieAPIError('NETWORK', 'timeout'), {'ok': 1},
        ]) as m:
            self.assertEqual(self.client_omie._chamar('x/', 'M', {}), {'ok': 1})
        self.assertEqual(m.call_count, 2)

    @patch('estoque.services.omie_client.time.sleep')
    def test_nao_repete_erro_da_api(self, _sleep):
        with patch.object(OmieClient, '_chamar_uma_vez', side_effect=OmieAPIError('SOAP-ENV:Server', 'chave inválida')) as m:
            with self.assertRaises(OmieAPIError):
                self.client_omie._chamar('x/', 'M', {})
        self.assertEqual(m.call_count, 1)

    @override_settings(OMIE_HTTP_RETRIES=2)
    @patch('estoque.services.omie_client.time.sleep')
    def test_esgota_tentativas(self, _sleep):
        with patch.object(OmieClient, '_chamar_uma_vez', side_effect=OmieAPIError('NETWORK', 'down')) as m:
            with self.assertRaises(OmieAPIError):
                self.client_omie._chamar('x/', 'M', {})
        self.assertEqual(m.call_count, 2)


class SaidaSemSaldoTests(TestCase):
    def test_saida_maior_que_saldo_e_recusada(self):
        user = User.objects.create_user(username='u', password='senha-forte-123')
        prod = Produto.objects.create(
            descricao='P', tipo_produto='PAPEL', unidade_medida='M', quantidade_base=Decimal('5.00'),
        )
        with self.assertRaises(ValidationError):
            Movimentacao.objects.create(
                produto=prod, usuario=user, tipo='SAIDA', motivo='USO', quantidade=Decimal('6'),
            )
        prod.refresh_from_db()
        self.assertEqual(prod.quantidade_base, Decimal('5.00'))


class HealthCheckTests(TestCase):
    def test_health_responde_para_loopback_mesmo_com_allowed_hosts_so_do_dominio(self):
        from django.conf import settings
        # healthchecks (Docker/CI) chamam http://127.0.0.1:PORT/health/
        self.assertIn('127.0.0.1', settings.ALLOWED_HOSTS)
        self.assertIn('localhost', settings.ALLOWED_HOSTS)
        resp = self.client.get(reverse('health_check'), HTTP_HOST='127.0.0.1:8000')
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()['ok'])

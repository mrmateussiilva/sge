"""Permissões: ação em massa de produtos, teste de notificação e telefones dos destinatários."""
import json
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth.models import Group, User
from django.test import Client, TestCase
from django.urls import reverse

from notifications.models import NotificationRecipient

from .models import Categoria, Produto


class PermissoesBase(TestCase):
    def setUp(self):
        self.client = Client()
        self.admin = User.objects.create_superuser('adm', password='x')
        self.admin_grupo = self._usuario('adm_grupo', 'Admin')
        self.gestor = self._usuario('gestor', 'Gestor')
        self.operador = self._usuario('operador', 'Operador')
        self.leitor = self._usuario('leitor', 'Leitura')
        self.visualizador = self._usuario('visualizador', 'Visualizador')
        self.sem_grupo = User.objects.create_user('sem_grupo', password='x')

    def _usuario(self, nome, grupo):
        u = User.objects.create_user(nome, password='x')
        u.groups.add(Group.objects.get_or_create(name=grupo)[0])
        return u

    def post_json(self, url, corpo):
        return self.client.post(url, json.dumps(corpo), content_type='application/json')


class AcaoEmMassaPermissaoTests(PermissoesBase):
    def setUp(self):
        super().setUp()
        self.url = reverse('api_v1:produtos_acao_em_massa')
        self.categoria = Categoria.objects.create(nome='Categoria de Teste S1', cor='#123456')
        self.produto = Produto.objects.create(descricao='Item', quantidade_base=Decimal('1'))

    def corpo(self):
        return {'ids': [self.produto.pk], 'acao': 'alterar_categoria', 'categoria_id': self.categoria.pk}

    def test_perfis_de_leitura_nao_alteram_nada(self):
        for usuario in (self.leitor, self.visualizador, self.sem_grupo):
            with self.subTest(usuario=usuario.username):
                self.client.force_login(usuario)
                r = self.post_json(self.url, self.corpo())
                self.assertEqual(r.status_code, 403)
                self.assertEqual(r.json()['codigo'], 'PERMISSAO_NEGADA')
        self.produto.refresh_from_db()
        self.assertIsNone(self.produto.categoria)

    def test_perfis_operacionais_alteram(self):
        for usuario in (self.operador, self.gestor, self.admin_grupo, self.admin):
            with self.subTest(usuario=usuario.username):
                Produto.objects.filter(pk=self.produto.pk).update(categoria=None)
                self.client.force_login(usuario)
                self.assertEqual(self.post_json(self.url, self.corpo()).status_code, 200)
                self.produto.refresh_from_db()
                self.assertEqual(self.produto.categoria, self.categoria)

    def test_anonimo_vai_para_o_login(self):
        self.assertEqual(self.post_json(self.url, self.corpo()).status_code, 302)


class TesteNotificacaoPermissaoTests(PermissoesBase):
    ENVIAR = 'estoque.api.notificacoes.NotificationClient.send'

    def setUp(self):
        super().setUp()
        self.url = reverse('api_v1:notificacoes_teste')

    def test_so_admin_dispara_o_teste(self):
        for usuario in (self.leitor, self.operador, self.gestor, self.sem_grupo):
            with self.subTest(usuario=usuario.username):
                self.client.force_login(usuario)
                with patch(self.ENVIAR, return_value=True) as enviar:
                    r = self.post_json(self.url, {'audience': 'admin', 'message': 'oi'})
                self.assertEqual(r.status_code, 403)
                enviar.assert_not_called()

    def test_admin_dispara_com_o_texto_digitado(self):
        # A tela envia "message"; antes o texto era ignorado (só "mensagem" era lido).
        for usuario in (self.admin, self.admin_grupo):
            with self.subTest(usuario=usuario.username):
                self.client.force_login(usuario)
                with patch(self.ENVIAR, return_value=True) as enviar:
                    r = self.post_json(self.url, {'audience': 'purchasing', 'message': 'Teste do Fulano'})
                self.assertEqual(r.status_code, 200)
                kwargs = enviar.call_args.kwargs
                self.assertEqual(kwargs['audience'], 'purchasing')
                self.assertEqual(kwargs['data']['mensagem'], 'Teste do Fulano')
                self.assertEqual(kwargs['data']['usuario'], usuario.username)

    def test_mensagem_tem_prioridade_e_texto_longo_e_cortado(self):
        self.client.force_login(self.admin)
        with patch(self.ENVIAR, return_value=True) as enviar:
            self.post_json(self.url, {'mensagem': 'A', 'message': 'B'})
            self.assertEqual(enviar.call_args.kwargs['data']['mensagem'], 'A')
            self.post_json(self.url, {'message': 'x' * 5000})
            self.assertEqual(len(enviar.call_args.kwargs['data']['mensagem']), 500)

    def test_sem_texto_usa_o_padrao_e_falha_do_webhook_vira_500(self):
        self.client.force_login(self.admin)
        with patch(self.ENVIAR, return_value=False) as enviar:
            r = self.post_json(self.url, {})
        self.assertEqual(r.status_code, 500)
        self.assertIn('teste de notificação', enviar.call_args.kwargs['data']['mensagem'])


class TelefonesDosDestinatariosTests(PermissoesBase):
    def setUp(self):
        super().setUp()
        NotificationRecipient.objects.create(nome='Compras', telefone='5511999990000', audience_key='compras-s3')

    def test_lista_de_destinatarios_so_para_admin(self):
        url = reverse('api_v1:notificacoes_destinatarios')
        for usuario in (self.leitor, self.operador, self.gestor):
            with self.subTest(usuario=usuario.username):
                self.client.force_login(usuario)
                r = self.client.get(url)
                self.assertEqual(r.status_code, 403)
                self.assertNotIn('5511999990000', r.content.decode())
        self.client.force_login(self.admin_grupo)
        r = self.client.get(url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['itens'][0]['telefone'], '5511999990000')

    def test_configuracoes_escondem_telefones_de_quem_nao_e_admin(self):
        url = reverse('api_v1:notificacoes_configuracoes')
        self.client.force_login(self.operador)
        r = self.client.get(url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['destinatarios'], [])
        self.assertTrue(r.json()['eventos'])  # eventos continuam visíveis
        self.assertNotIn('5511999990000', r.content.decode())

        self.client.force_login(self.admin)
        self.assertEqual(self.client.get(url).json()['destinatarios'][0]['telefone'], '5511999990000')

    def test_historico_continua_visivel_para_qualquer_logado(self):
        # A tela mostra o histórico a não-admins de propósito; não pode quebrar.
        self.client.force_login(self.leitor)
        self.assertEqual(self.client.get(reverse('api_v1:notificacoes_logs')).status_code, 200)

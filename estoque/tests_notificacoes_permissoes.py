"""Painel de notificações: quem pode criar/editar/excluir destinatários e mexer nos eventos."""
import json

from django.contrib.auth.models import Group, User
from django.test import Client, TestCase
from django.urls import reverse

from notifications.models import NotificationEventConfig, NotificationRecipient

NOVO = {'nome': 'Compras', 'telefone': '5511999990000', 'audience_key': 'compras-teste'}


class PermissoesNotificacoesTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.superuser = User.objects.create_superuser('super', password='x')
        self.admin_grupo = User.objects.create_user('admin_grupo', password='x')
        self.admin_grupo.groups.add(Group.objects.get_or_create(name='Admin')[0])
        self.gestor = User.objects.create_user('gestor', password='x')
        self.gestor.groups.add(Group.objects.get_or_create(name='Gestor')[0])
        self.operador = User.objects.create_user('operador', password='x')
        self.operador.groups.add(Group.objects.get_or_create(name='Operador')[0])
        self.sem_grupo = User.objects.create_user('sem_grupo', password='x')
        self.url_lista = reverse('api_v1:notificacoes_destinatarios')

    def post(self, corpo=NOVO):
        return self.client.post(self.url_lista, json.dumps(corpo), content_type='application/json')

    def test_superusuario_cria_destinatario(self):
        self.client.force_login(self.superuser)
        r = self.post()
        self.assertEqual(r.status_code, 201)
        self.assertEqual(NotificationRecipient.objects.get(pk=r.json()['id']).audience_key, 'compras-teste')

    def test_grupo_admin_cria_destinatario(self):
        # Admin por grupo (não superusuário) também vale, como em /api/v1/me/.
        self.client.force_login(self.admin_grupo)
        self.assertEqual(self.post().status_code, 201)

    def test_outros_perfis_nao_criam(self):
        for usuario in (self.gestor, self.operador, self.sem_grupo):
            with self.subTest(usuario=usuario.username):
                self.client.force_login(usuario)
                self.assertEqual(self.post().status_code, 403)
        self.assertEqual(NotificationRecipient.objects.count(), 0)

    def test_anonimo_vai_para_o_login(self):
        self.assertEqual(self.post().status_code, 302)

    def test_dados_incompletos_dao_400_para_admin(self):
        self.client.force_login(self.superuser)
        self.assertEqual(self.post({'nome': 'Sem telefone'}).status_code, 400)

    def test_chave_repetida_avisa_com_mensagem_clara(self):
        # Antes devolvia 400 genérico ("Não foi possível concluir a operação").
        self.client.force_login(self.superuser)
        self.assertEqual(self.post().status_code, 201)
        r = self.post()
        self.assertEqual(r.status_code, 409)
        self.assertIn('Já existe um destinatário', r.json()['erro'])
        self.assertEqual(NotificationRecipient.objects.count(), 1)

    def test_editar_para_chave_de_outro_avisa_com_mensagem_clara(self):
        self.client.force_login(self.superuser)
        NotificationRecipient.objects.create(**NOVO)
        outro = NotificationRecipient.objects.create(nome='Outro', telefone='+5511888888888', audience_key='outra-chave')
        url = reverse('api_v1:notificacoes_destinatario_detalhe', kwargs={'destinatario_id': outro.id})
        r = self.client.patch(url, json.dumps({'audience_key': NOVO['audience_key']}), content_type='application/json')
        self.assertEqual(r.status_code, 409)
        self.assertIn('Já existe um destinatário', r.json()['erro'])

    def test_so_admin_lista_destinatarios(self):
        # Telefones são dado pessoal: operador não vê (antes qualquer logado via).
        NotificationRecipient.objects.create(**NOVO)
        self.client.force_login(self.operador)
        self.assertEqual(self.client.get(self.url_lista).status_code, 403)
        self.client.force_login(self.superuser)
        self.assertEqual(len(self.client.get(self.url_lista).json()['itens']), 1)

    def test_admin_edita_e_exclui_e_operador_nao(self):
        dest = NotificationRecipient.objects.create(**NOVO)
        url = reverse('api_v1:notificacoes_destinatario_detalhe', kwargs={'destinatario_id': dest.id})
        self.client.force_login(self.operador)
        self.assertEqual(self.client.patch(url, json.dumps({'nome': 'X'}), content_type='application/json').status_code, 403)
        self.assertEqual(self.client.delete(url).status_code, 403)
        dest.refresh_from_db()
        self.assertEqual(dest.nome, 'Compras')

        self.client.force_login(self.superuser)
        r = self.client.patch(url, json.dumps({'nome': 'Compras 2', 'ativo': False}), content_type='application/json')
        self.assertEqual(r.status_code, 200)
        dest.refresh_from_db()
        self.assertEqual((dest.nome, dest.ativo), ('Compras 2', False))
        self.assertEqual(self.client.delete(url).status_code, 200)
        self.assertFalse(NotificationRecipient.objects.filter(pk=dest.pk).exists())

    def test_destinatario_inexistente_da_404_para_admin(self):
        self.client.force_login(self.superuser)
        url = reverse('api_v1:notificacoes_destinatario_detalhe', kwargs={'destinatario_id': 99999})
        self.assertEqual(self.client.delete(url).status_code, 404)

    def test_ativar_e_desativar_evento_exige_admin(self):
        evento = NotificationEventConfig.objects.get(event='stock.low')
        url = reverse('api_v1:notificacoes_eventos_toggle', kwargs={'event_name': 'stock.low'})
        corpo = json.dumps({'enabled': False})
        self.client.force_login(self.gestor)
        self.assertEqual(self.client.post(url, corpo, content_type='application/json').status_code, 403)
        evento.refresh_from_db()
        self.assertTrue(evento.enabled)

        self.client.force_login(self.admin_grupo)
        self.assertEqual(self.client.post(url, corpo, content_type='application/json').status_code, 200)
        evento.refresh_from_db()
        self.assertFalse(evento.enabled)


class DestinatariosDoEventoTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.admin = User.objects.create_superuser('super2', password='x')
        self.client.force_login(self.admin)
        self.url = reverse('api_v1:notificacoes_eventos_toggle', kwargs={'event_name': 'stock.low'})

    def toggle(self, corpo):
        return self.client.post(self.url, json.dumps(corpo), content_type='application/json')

    def test_grava_varios_destinatarios_sem_repetir(self):
        r = self.toggle({'audiences': ['compras', 'diretoria', 'compras', ' ']})
        self.assertEqual(r.status_code, 200)
        ev = NotificationEventConfig.objects.get(event='stock.low')
        self.assertEqual(ev.audiences, ['compras', 'diretoria'])
        self.assertEqual(ev.audience, 'compras')  # campo antigo = primeira chave
        self.assertEqual(ev.lista_audiences(), ['compras', 'diretoria'])

    def test_lista_vazia_ou_malformada_da_400(self):
        for corpo in ({'audiences': []}, {'audiences': ['  ']}, {'audiences': 'compras'}, {'audiences': [1]}):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.toggle(corpo).status_code, 400)
        self.assertEqual(NotificationEventConfig.objects.get(event='stock.low').audiences, [])

    def test_formato_antigo_de_uma_chave_continua_funcionando(self):
        self.assertEqual(self.toggle({'audience': 'compras'}).status_code, 200)
        ev = NotificationEventConfig.objects.get(event='stock.low')
        self.assertEqual(ev.lista_audiences(), ['compras'])

    def test_ligar_e_desligar_nao_mexe_nos_destinatarios(self):
        self.toggle({'audiences': ['a', 'b']})
        self.toggle({'enabled': False})
        ev = NotificationEventConfig.objects.get(event='stock.low')
        self.assertFalse(ev.enabled)
        self.assertEqual(ev.lista_audiences(), ['a', 'b'])

    def test_configuracoes_devolvem_a_lista(self):
        self.toggle({'audiences': ['a', 'b']})
        itens = self.client.get(reverse('api_v1:notificacoes_configuracoes')).json()['eventos']
        low = next(e for e in itens if e['event'] == 'stock.low')
        self.assertEqual(low['audiences'], ['a', 'b'])
        zero = next(e for e in itens if e['event'] == 'stock.zero')
        self.assertEqual(zero['audiences'], [zero['audience']])  # evento antigo: cai na chave única

    def test_so_admin_altera_destinatarios_do_evento(self):
        operador = User.objects.create_user('op2', password='x')
        operador.groups.add(Group.objects.get_or_create(name='Operador')[0])
        self.client.force_login(operador)
        self.assertEqual(self.toggle({'audiences': ['x']}).status_code, 403)

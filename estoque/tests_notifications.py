from decimal import Decimal
from io import BytesIO
from unittest.mock import patch

from django.contrib.admin.sites import AdminSite
from django.contrib.auth.models import User
from django.db import transaction
from django.test import RequestFactory, SimpleTestCase, TestCase, override_settings

from notifications.client import NotificationClient
from notifications.events import STOCK_LOW, STOCK_ZERO, determine_stock_event
from notifications.admin import NotificationEventConfigAdmin
from notifications.models import NotificationEventConfig, NotificationLog

from .models import Movimentacao, Produto
from .views.movimentacoes import excluir_movimentacao


class NotificationClientTests(TestCase):
    @override_settings(
        NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/webhook',
        NOTIFICATION_TOKEN='token-de-teste',
    )
    @patch('notifications.client.urllib.request.urlopen')
    def test_erro_http_registra_status_e_nao_quebra(self, urlopen):
        urlopen.side_effect = __import__('urllib.error').error.HTTPError(
            url='https://n8n.example.test/webhook',
            code=401,
            msg='Unauthorized',
            hdrs=None,
            fp=BytesIO(b'token invalido'),
        )

        with self.assertLogs('notifications.client', level='WARNING') as logs:
            result = NotificationClient.send(
                event='stock.low',
                source='sge',
                audience='purchasing',
                data={'product_id': 0},
            )

        self.assertFalse(result)
        self.assertIn('status=401', logs.output[0])
        self.assertIn('body=token invalido', logs.output[0])


class StockNotificationEventTests(TestCase):
    def test_cruzamento_do_minimo_retorna_stock_low(self):
        event = determine_stock_event(
            previous_stock=Decimal('60'),
            current_stock=Decimal('48'),
            minimum_stock=Decimal('50'),
        )

        self.assertEqual(event, STOCK_LOW)

    def test_continuar_abaixo_do_minimo_nao_retorna_evento(self):
        event = determine_stock_event(
            previous_stock=Decimal('48'),
            current_stock=Decimal('45'),
            minimum_stock=Decimal('50'),
        )

        self.assertIsNone(event)

    def test_zerar_estoque_retorna_stock_zero(self):
        event = determine_stock_event(
            previous_stock=Decimal('10'),
            current_stock=Decimal('0'),
            minimum_stock=Decimal('20'),
        )

        self.assertEqual(event, STOCK_ZERO)

    def test_saldo_negativo_conceitual_retorna_stock_zero(self):
        event = determine_stock_event(
            previous_stock=Decimal('10'),
            current_stock=Decimal('-5'),
            minimum_stock=Decimal('20'),
        )

        self.assertEqual(event, STOCK_ZERO)

    def test_estoque_ja_zerado_nao_retorna_evento(self):
        event = determine_stock_event(
            previous_stock=Decimal('0'),
            current_stock=Decimal('0'),
            minimum_stock=Decimal('20'),
        )

        self.assertIsNone(event)

    def test_stock_zero_tem_precedencia_sobre_stock_low(self):
        event = determine_stock_event(
            previous_stock=Decimal('10'),
            current_stock=Decimal('0'),
            minimum_stock=Decimal('20'),
        )

        self.assertEqual(event, STOCK_ZERO)
        self.assertNotEqual(event, STOCK_LOW)


class MovimentacaoStockNotificationTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='notify-user', password='password123')
        self.admin_user = User.objects.create_superuser(
            username='notify-admin',
            email='notify-admin@example.com',
            password='password123',
        )

    def criar_produto(self, *, quantidade='60.00', minimo='50.00', tipo='OUTRO', unidade='UN'):
        return Produto.objects.create(
            descricao='Produto Notificacao',
            tipo_produto=tipo,
            unidade_medida=unidade,
            quantidade_base=Decimal(quantidade),
            estoque_minimo=Decimal(minimo) if minimo is not None else None,
        )

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_stock_low_ativo_envia_com_audience_configurado(self, send):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00', tipo='PAPEL')
        NotificationEventConfig.objects.filter(event='stock.low').update(audience='compras')

        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=produto,
                usuario=self.user,
                tipo='SAIDA',
                quantidade=Decimal('12.00'),
            )

        send.assert_called_once_with(
            event='stock.low',
            source='sge',
            audience='compras',
            severity='warning',
            data={
                'product_id': produto.pk,
                'product': 'Produto Notificacao',
                'current_stock': 48.0,
                'unit': 'M',
                'minimum_stock': 50.0,
                'moved_by': 'notify-user',
                'movement': {'type': 'SAIDA', 'quantity': 12.0},
            },
        )

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_stock_low_desativado_nao_envia(self, send):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00')
        NotificationEventConfig.objects.filter(event='stock.low').update(enabled=False)

        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=produto,
                usuario=self.user,
                tipo='SAIDA',
                quantidade=Decimal('12.00'),
            )

        send.assert_not_called()

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_continuar_abaixo_do_minimo_nao_registra_novamente(self, send):
        produto = self.criar_produto(quantidade='48.00', minimo='50.00')

        with patch('notifications.events.get_event_config') as get_config:
            with self.captureOnCommitCallbacks(execute=True):
                Movimentacao.objects.create(
                    produto=produto,
                    usuario=self.user,
                    tipo='SAIDA',
                    quantidade=Decimal('3.00'),
                )

        send.assert_not_called()
        get_config.assert_not_called()

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_configuracao_inexistente_nao_envia_e_nao_quebra(self, send):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00')
        NotificationEventConfig.objects.filter(event='stock.low').delete()

        with self.assertLogs('notifications.events', level='WARNING'):
            with self.captureOnCommitCallbacks(execute=True):
                Movimentacao.objects.create(
                    produto=produto,
                    usuario=self.user,
                    tipo='SAIDA',
                    quantidade=Decimal('12.00'),
                )

        produto.refresh_from_db()
        self.assertEqual(produto.quantidade_base, Decimal('48.00'))
        send.assert_not_called()

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_zerar_registra_stock_zero(self, send):
        produto = self.criar_produto(quantidade='10.00', minimo='20.00')

        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=produto,
                usuario=self.user,
                tipo='SAIDA',
                quantidade=Decimal('10.00'),
            )

        send.assert_called_once_with(
            event='stock.zero',
            source='sge',
            audience='purchasing',
            severity='critical',
            data={
                'product_id': produto.pk,
                'product': 'Produto Notificacao',
                'current_stock': 0.0,
                'unit': 'UN',
                'minimum_stock': 20.0,
                'moved_by': 'notify-user',
                'movement': {'type': 'SAIDA', 'quantity': 10.0},
            },
        )

    @override_settings(
        NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/webhook',
        NOTIFICATION_TOKEN='token-de-teste',
    )
    @patch('notifications.client.urllib.request.urlopen')
    def test_movimentacao_nao_espera_o_webhook_e_grava_o_alerta_na_fila(self, urlopen):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00')

        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=produto,
                usuario=self.user,
                tipo='SAIDA',
                quantidade=Decimal('12.00'),
            )

        urlopen.assert_not_called()  # nenhuma chamada HTTP dentro da requisição
        produto.refresh_from_db()
        self.assertEqual(produto.quantidade_base, Decimal('48.00'))
        log = NotificationLog.objects.get()
        self.assertEqual((log.event, log.sucesso, log.tentativas), ('stock.low', False, 0))
        self.assertIsNotNone(log.proxima_tentativa_em)

    def test_varios_destinatarios_geram_uma_mensagem_para_cada(self):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00')
        NotificationEventConfig.objects.filter(event='stock.low').update(
            audience='compras', audiences=['compras', 'diretoria', 'compras'],
        )

        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=produto, usuario=self.user, tipo='SAIDA', quantidade=Decimal('12.00'),
            )

        logs = NotificationLog.objects.filter(event='stock.low')
        self.assertCountEqual([l.audience for l in logs], ['compras', 'diretoria'])
        self.assertEqual(len({l.event_id for l in logs}), 2)  # cada destinatário com o seu event_id

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_rollback_nao_executa_envio(self, send):
        produto = self.criar_produto(quantidade='60.00', minimo='50.00')

        with self.captureOnCommitCallbacks(execute=True):
            with self.assertRaises(RuntimeError):
                with transaction.atomic():
                    Movimentacao.objects.create(
                        produto=produto,
                        usuario=self.user,
                        tipo='SAIDA',
                        quantidade=Decimal('12.00'),
                    )
                    raise RuntimeError('rollback intencional')

        send.assert_not_called()
        produto.refresh_from_db()
        self.assertEqual(produto.quantidade_base, Decimal('60.00'))

    @patch('notifications.events.NotificationClient.enfileirar', return_value=True)
    def test_exclusao_de_movimentacao_usa_mesma_logica_de_notificacao(self, send):
        produto = self.criar_produto(quantidade='40.00', minimo='50.00')
        mov = Movimentacao.objects.create(
            produto=produto,
            usuario=self.user,
            tipo='ENTRADA',
            quantidade=Decimal('30.00'),
        )
        produto.refresh_from_db()
        self.assertEqual(produto.quantidade_base, Decimal('70.00'))

        request = RequestFactory().post(f'/movimentacao/{mov.pk}/excluir/')
        request.user = self.admin_user

        with self.captureOnCommitCallbacks(execute=True):
            response = excluir_movimentacao(request, mov.pk)

        self.assertEqual(response.status_code, 200)
        send.assert_called_once()
        self.assertEqual(send.call_args.kwargs['event'], 'stock.low')


class NotificationAdminActionTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_superuser(
            username='admin-notify',
            email='admin@example.com',
            password='password123',
        )
        self.request = RequestFactory().post('/admin/notifications/notificationeventconfig/')
        self.request.user = self.user
        self.model_admin = NotificationEventConfigAdmin(NotificationEventConfig, AdminSite())

    @patch('notifications.admin.NotificationClient.send', return_value=True)
    @patch.object(NotificationEventConfigAdmin, 'message_user')
    def test_admin_action_envia_payload_de_teste_stock_low(self, message_user, send):
        config = NotificationEventConfig.objects.get(event='stock.low')
        config.enabled = False
        config.audience = 'compras'
        config.save()

        self.model_admin.send_test_notification(self.request, NotificationEventConfig.objects.filter(pk=config.pk))

        send.assert_called_once_with(
            event='stock.low',
            source='sge',
            audience='compras',
            data={
                'product_id': 0,
                'product': 'Produto de teste',
                'current_stock': 10,
                'minimum_stock': 20,
                'unit': 'un',
            },
        )
        message_user.assert_called()

    @patch('notifications.admin.NotificationClient.send', return_value=True)
    @patch.object(NotificationEventConfigAdmin, 'message_user')
    def test_admin_action_envia_payload_de_teste_stock_zero(self, message_user, send):
        config = NotificationEventConfig.objects.get(event='stock.zero')
        config.audience = 'compras'
        config.save()

        self.model_admin.send_test_notification(self.request, NotificationEventConfig.objects.filter(pk=config.pk))

        send.assert_called_once_with(
            event='stock.zero',
            source='sge',
            audience='compras',
            data={
                'product_id': 0,
                'product': 'Produto de teste',
                'current_stock': 0,
                'unit': 'un',
            },
        )
        message_user.assert_called()


class DestinatarioNoPayloadTests(TestCase):
    URL = '/api/v1/notificacoes/destinatarios/'

    def _admin(self):
        user = User.objects.create_superuser('adm', 'a@a.com', 'x')
        self.client.force_login(user)

    def _cadastrar(self, **extra):
        from notifications.models import NotificationRecipient
        dados = {'nome': 'Joana', 'telefone': '5511912345678', 'audience_key': 'joana'}
        dados.update(extra)
        return NotificationRecipient.objects.create(**dados)

    def test_enfileirar_inclui_nome_e_telefone_do_cadastro(self):
        self._cadastrar(telefone='(11) 91234-5678')
        NotificationClient.enfileirar(event='stock.low', audience='joana', data={})
        log = NotificationLog.objects.get()
        self.assertEqual(log.payload['recipient'], {'nome': 'Joana', 'telefone': '5511912345678'})
        self.assertEqual(log.payload['audience'], 'joana')

    def test_chave_sem_cadastro_continua_sendo_enviada_sem_recipient(self):
        NotificationClient.enfileirar(event='stock.low', audience='antiga', data={})
        log = NotificationLog.objects.get()
        self.assertIsNone(log.payload['recipient'])
        self.assertIsNotNone(log.proxima_tentativa_em)

    def test_destinatario_inativo_nao_e_enviado_e_log_diz_o_motivo(self):
        self._cadastrar(ativo=False)
        with patch('notifications.client.urllib.request.urlopen') as urlopen:
            enviado = NotificationClient.send(event='stock.low', audience='joana', data={})
            fila = NotificationClient.enfileirar(event='stock.low', audience='joana', data={})
        urlopen.assert_not_called()
        self.assertFalse(enviado)
        self.assertFalse(fila)
        logs = NotificationLog.objects.all()
        self.assertEqual(logs.count(), 2)
        for log in logs:
            self.assertIn('inativo', log.erro)
            self.assertIsNone(log.proxima_tentativa_em)

    def test_cadastro_normaliza_telefone(self):
        self._admin()
        resposta = self.client.post(
            self.URL,
            data='{"nome":"Ana","telefone":"11 91234-5678","audience_key":"ana"}',
            content_type='application/json',
        )
        self.assertEqual(resposta.status_code, 201)
        self.assertEqual(resposta.json()['telefone'], '5511912345678')

    def test_cadastro_recusa_telefone_invalido(self):
        self._admin()
        resposta = self.client.post(
            self.URL,
            data='{"nome":"Ana","telefone":"123","audience_key":"ana"}',
            content_type='application/json',
        )
        self.assertEqual(resposta.status_code, 400)
        self.assertIn('Telefone inválido', resposta.json()['erro'])

    def test_edicao_recusa_telefone_invalido(self):
        self._admin()
        dest = self._cadastrar()
        resposta = self.client.patch(
            f'{self.URL}{dest.id}/', data='{"telefone":"abc"}', content_type='application/json'
        )
        self.assertEqual(resposta.status_code, 400)


class ContextoDaMensagemTests(TestCase):
    """O aviso de estoque leva fornecedor, link, quem movimentou e o mínimo, para o n8n montar a mensagem."""

    def setUp(self):
        from .models import Fornecedor
        self.fornecedor = Fornecedor.objects.create(nome='Tintas Sul')
        self.produto = Produto.objects.create(
            descricao='Tinta Branca', quantidade_base=Decimal('6'), estoque_minimo=Decimal('5'),
            fornecedor=self.fornecedor,
        )
        self.usuario = User.objects.create_user('joana', first_name='Joana', password='x')

    @override_settings(SGE_PUBLIC_URL='https://sge.exemplo.com/')
    def test_estoque_baixo_leva_contexto(self):
        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=self.produto, tipo='SAIDA', quantidade=Decimal('2'), usuario=self.usuario,
            )
        log = NotificationLog.objects.get(event='stock.low', audience='purchasing')
        dados = log.payload['data']
        self.assertEqual(dados['supplier'], 'Tintas Sul')
        self.assertEqual(dados['minimum_stock'], 5.0)
        self.assertEqual(dados['product_url'], f'https://sge.exemplo.com/app/produtos/{self.produto.pk}')
        self.assertEqual(dados['moved_by'], 'Joana')
        self.assertEqual(dados['movement'], {'type': 'SAIDA', 'quantity': 2.0})

    @override_settings(SGE_PUBLIC_URL='')
    def test_sem_url_publica_nao_manda_link(self):
        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(produto=self.produto, tipo='SAIDA', quantidade=Decimal('2'))
        dados = NotificationLog.objects.filter(event='stock.low').first().payload['data']
        self.assertNotIn('product_url', dados)
        self.assertNotIn('moved_by', dados)

    def test_estoque_zerado_tambem_leva_contexto(self):
        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(
                produto=self.produto, tipo='SAIDA', quantidade=Decimal('6'), usuario=self.usuario,
            )
        dados = NotificationLog.objects.filter(event='stock.zero').first().payload['data']
        self.assertEqual(dados['supplier'], 'Tintas Sul')
        self.assertEqual(dados['moved_by'], 'Joana')

    def test_migracao_remove_evento_legado(self):
        from importlib import import_module
        from django.apps import apps
        NotificationEventConfig.objects.create(event='estoque.low', description='x', audience='admin')
        import_module('notifications.migrations.0007_remove_evento_estoque_low_legado').remover_evento_legado(apps, None)
        self.assertFalse(NotificationEventConfig.objects.filter(event='estoque.low').exists())
        self.assertTrue(NotificationEventConfig.objects.filter(event='stock.low').exists())

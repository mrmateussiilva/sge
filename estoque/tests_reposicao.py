"""Testes: alerta/lembrete de estoque baixo, sugestão de compra e baixa automática por consumo."""
import json
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth.models import Group, User
from django.core.management import call_command
from django.test import Client, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from notifications.client import NotificationClient
from notifications.models import NotificationEventConfig, StockAlertState

from .models import ConsumoExterno, Fornecedor, ItemOrdemCompra, Movimentacao, OrdemCompra, Produto
from .services.lembrete_estoque import enviar_lembretes
from .services.sugestao_compra import gerar_sugestoes, quantidade_sugerida


def criar_produto(descricao='Item', saldo='5', minimo='10', **kwargs):
    return Produto.objects.create(
        descricao=descricao,
        quantidade_base=Decimal(saldo),
        estoque_minimo=Decimal(minimo) if minimo is not None else None,
        **kwargs,
    )


class TokenNotificacaoTests(TestCase):
    @override_settings(NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/hook', NOTIFICATION_TOKEN='')
    @patch('notifications.client.urllib.request.urlopen')
    def test_sem_token_configurado_nao_envia(self, urlopen):
        # Antes havia um token fixo no código; agora só o .env vale.
        enviado = NotificationClient.send(event='stock.low', audience='purchasing', data={})
        self.assertFalse(enviado)
        urlopen.assert_not_called()

    @override_settings(NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/hook', NOTIFICATION_TOKEN='do-env')
    @patch('notifications.client.urllib.request.urlopen')
    def test_usa_token_do_ambiente(self, urlopen):
        urlopen.return_value.__enter__.return_value.status = 200
        self.assertTrue(NotificationClient.send(event='stock.low', audience='purchasing', data={}))
        self.assertEqual(urlopen.call_args.args[0].get_header('X-notify-token'), 'do-env')


class SugestaoCompraTests(TestCase):
    def setUp(self):
        self.forn_a = Fornecedor.objects.create(nome='Alfa')
        self.forn_b = Fornecedor.objects.create(nome='Beta')

    def test_repoe_ate_o_dobro_do_minimo(self):
        p = criar_produto(saldo='4', minimo='10')
        qtd, emb = quantidade_sugerida(p)
        self.assertEqual(qtd, Decimal('16.00'))  # alvo 20 - saldo 4
        self.assertEqual(emb, '')

    def test_arredonda_para_rolos_fechados(self):
        p = criar_produto(saldo='30', minimo='100', tipo_produto='TECIDO', metros_por_rolo=Decimal('50'))
        qtd, emb = quantidade_sugerida(p)
        self.assertEqual(qtd, Decimal('200.00'))  # falta 170 -> 4 rolos de 50
        self.assertEqual(emb, '4 rolo(s)')

    def test_sem_minimo_nao_sugere(self):
        self.assertEqual(quantidade_sugerida(criar_produto(minimo=None))[0], Decimal('0.00'))

    def test_produto_normal_nao_entra_e_agrupa_por_fornecedor(self):
        criar_produto('Baixo A', '5', '10', fornecedor=self.forn_a)
        criar_produto('Zerado A', '0', '10', fornecedor=self.forn_a)
        criar_produto('Baixo B', '1', '10', fornecedor=self.forn_b)
        criar_produto('Normal', '50', '10', fornecedor=self.forn_a)
        criar_produto('Sem fornecedor', '2', '10')
        grupos = gerar_sugestoes()
        self.assertEqual([g.fornecedor_nome for g in grupos], ['Alfa', 'Beta', 'Sem fornecedor'])
        self.assertEqual(sorted(i.descricao for i in grupos[0].itens), ['Baixo A', 'Zerado A'])

    def test_ignora_produto_que_ja_tem_ordem_em_aberto(self):
        p = criar_produto('Já pedido', '1', '10', fornecedor=self.forn_a)
        ordem = OrdemCompra.objects.create(fornecedor=self.forn_a, status='PENDENTE')
        ItemOrdemCompra.objects.create(ordem=ordem, produto=p, quantidade=Decimal('20'), preco_unitario=Decimal('1'))
        self.assertEqual(gerar_sugestoes(), [])
        ordem.status = 'RECEBIDA'
        ordem.save()
        self.assertEqual(len(gerar_sugestoes()), 1)


class ApiSugestaoTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.forn = Fornecedor.objects.create(nome='Alfa')
        self.p = criar_produto('Tinta', '2', '10', fornecedor=self.forn, preco_custo=Decimal('7.50'))
        self.operador = User.objects.create_user('op', password='x')
        self.operador.groups.add(Group.objects.get_or_create(name='Operador')[0])
        self.leitor = User.objects.create_user('leitor', password='x')
        self.leitor.groups.add(Group.objects.get_or_create(name='Leitura')[0])

    def test_exige_login(self):
        self.assertEqual(self.client.get(reverse('api_v1:ordens_sugestoes')).status_code, 302)

    def test_lista_sugestoes(self):
        self.client.force_login(self.leitor)
        dados = self.client.get(reverse('api_v1:ordens_sugestoes')).json()
        item = dados['sugestoes'][0]['itens'][0]
        self.assertEqual(item['produto_id'], self.p.pk)
        self.assertEqual(item['quantidade_sugerida'], 18.0)

    def test_leitura_nao_cria_ordem(self):
        self.client.force_login(self.leitor)
        r = self.client.post(reverse('api_v1:ordens_sugestoes_criar'), json.dumps({'fornecedor_id': self.forn.pk}),
                             content_type='application/json')
        self.assertEqual(r.status_code, 403)
        self.assertEqual(OrdemCompra.objects.count(), 0)

    def test_operador_cria_ordem_pendente_e_nao_duplica(self):
        self.client.force_login(self.operador)
        url = reverse('api_v1:ordens_sugestoes_criar')
        body = json.dumps({'fornecedor_id': self.forn.pk})
        r = self.client.post(url, body, content_type='application/json')
        self.assertEqual(r.status_code, 201)
        ordem = OrdemCompra.objects.get(pk=r.json()['id'])
        self.assertEqual(ordem.status, 'PENDENTE')
        item = ordem.itens.get()
        self.assertEqual((item.produto_id, item.quantidade, item.preco_unitario),
                         (self.p.pk, Decimal('18.00'), Decimal('7.50')))
        # segunda chamada: o produto já está em ordem aberta
        r2 = self.client.post(url, body, content_type='application/json')
        self.assertEqual(r2.status_code, 409)
        self.assertEqual(OrdemCompra.objects.count(), 1)


@override_settings(NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/hook', NOTIFICATION_TOKEN='t')
class LembreteEstoqueTests(TestCase):
    def setUp(self):
        self.forn = Fornecedor.objects.create(nome='Alfa')
        self.baixo = criar_produto('Tinta Cyan', '5', '10', fornecedor=self.forn, tipo_produto='TINTA',
                                   litros_por_vidro=Decimal('1'))
        self.normal = criar_produto('Papel', '99', '10')

    def test_evento_seed_existe(self):
        self.assertTrue(NotificationEventConfig.objects.get(event='stock.reminder').enabled)

    @patch('estoque.services.lembrete_estoque.notify_stock_reminder', return_value=True)
    def test_envia_e_nao_repete_dentro_do_intervalo(self, notify):
        r1 = enviar_lembretes(horas=24)
        self.assertTrue(r1['enviado'])
        kwargs = notify.call_args.kwargs
        self.assertIn('Tinta Cyan', kwargs['mensagem'])
        self.assertNotIn('Papel', kwargs['mensagem'])
        self.assertEqual(kwargs['itens'][0]['status'], 'BAIXO')
        self.assertEqual(kwargs['sugestoes'][0]['fornecedor'], 'Alfa')

        r2 = enviar_lembretes(horas=24)
        self.assertEqual(r2['devidos'], 0)
        self.assertEqual(notify.call_count, 1)

    @patch('estoque.services.lembrete_estoque.notify_stock_reminder', return_value=True)
    def test_repete_depois_do_intervalo_enquanto_estiver_baixo(self, notify):
        enviar_lembretes(horas=24)
        StockAlertState.objects.update(last_sent_at=timezone.now() - timedelta(hours=25))
        self.assertTrue(enviar_lembretes(horas=24)['enviado'])
        self.assertEqual(notify.call_count, 2)

    @patch('estoque.services.lembrete_estoque.notify_stock_reminder', return_value=True)
    def test_para_de_lembrar_quando_repoe(self, notify):
        enviar_lembretes(horas=24)
        Movimentacao.objects.create(produto=self.baixo, tipo='ENTRADA', quantidade=Decimal('50'))
        resumo = enviar_lembretes(horas=0)
        self.assertEqual(resumo['em_alerta'], 0)
        self.assertEqual(StockAlertState.objects.count(), 0)
        self.assertEqual(notify.call_count, 1)

    @patch('estoque.services.lembrete_estoque.notify_stock_reminder', return_value=False)
    def test_falha_no_envio_nao_marca_como_avisado(self, notify):
        self.assertFalse(enviar_lembretes(horas=24)['enviado'])
        self.assertEqual(StockAlertState.objects.count(), 0)
        enviar_lembretes(horas=24)
        self.assertEqual(notify.call_count, 2)  # tenta de novo na próxima rodada

    @patch('estoque.services.lembrete_estoque.notify_stock_reminder', return_value=True)
    def test_dry_run_nao_envia_nem_grava(self, notify):
        resumo = enviar_lembretes(horas=24, dry_run=True)
        self.assertIn('Tinta Cyan', resumo['mensagem'])
        notify.assert_not_called()
        self.assertEqual(StockAlertState.objects.count(), 0)

    @patch('notifications.client.urllib.request.urlopen')
    def test_alerta_imediato_registra_estado_para_nao_duplicar_lembrete(self, urlopen):
        urlopen.return_value.__enter__.return_value.status = 200
        produto = criar_produto('Linha', '20', '10')
        with self.captureOnCommitCallbacks(execute=True):
            Movimentacao.objects.create(produto=produto, tipo='SAIDA', quantidade=Decimal('15'))
        self.assertEqual(StockAlertState.objects.get(product_id=produto.pk).status, 'BAIXO')

    @patch('notifications.client.urllib.request.urlopen')
    def test_comando_envia_payload_com_mensagem(self, urlopen):
        urlopen.return_value.__enter__.return_value.status = 200
        call_command('lembrar_estoque_baixo', horas=24, stdout=__import__('io').StringIO())
        corpo = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(corpo['event'], 'stock.reminder')
        self.assertIn('Tinta Cyan', corpo['data']['mensagem'])
        self.assertIn('Sugestão de compra', corpo['data']['mensagem'])


@override_settings(CONSUMO_API_TOKEN='segredo-consumo')
class ConsumoAutomaticoTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.url = reverse('api_v1:consumo_registrar')
        self.a = criar_produto('Tinta', '100', '10')
        self.b = criar_produto('Papel', '50', '10')

    def enviar(self, corpo, token='segredo-consumo'):
        headers = {'HTTP_AUTHORIZATION': f'Bearer {token}'} if token is not None else {}
        return self.client.post(self.url, json.dumps(corpo), content_type='application/json', **headers)

    def corpo(self, **extra):
        return {'referencia': 'OP-1', 'itens': [
            {'produto_id': self.a.pk, 'quantidade': '12.5'},
            {'produto_id': self.b.pk, 'quantidade': 3},
        ], **extra}

    @override_settings(CONSUMO_API_TOKEN='')
    def test_desativado_sem_token_configurado(self):
        self.assertEqual(self.enviar(self.corpo(), token='qualquer').status_code, 503)

    def test_token_invalido_ou_ausente(self):
        self.assertEqual(self.enviar(self.corpo(), token='errado').status_code, 401)
        self.assertEqual(self.enviar(self.corpo(), token=None).status_code, 401)
        self.assertEqual(Movimentacao.objects.count(), 0)

    def test_header_alternativo_x_consumo_token(self):
        r = self.client.post(self.url, json.dumps(self.corpo()), content_type='application/json',
                             HTTP_X_CONSUMO_TOKEN='segredo-consumo')
        self.assertEqual(r.status_code, 201)

    def test_get_nao_permitido(self):
        self.assertEqual(self.client.get(self.url).status_code, 405)

    def test_baixa_o_estoque_e_registra_movimentacoes(self):
        r = self.enviar(self.corpo(observacao='lote 7'))
        self.assertEqual(r.status_code, 201)
        self.a.refresh_from_db()
        self.b.refresh_from_db()
        self.assertEqual(self.a.quantidade_base, Decimal('87.50'))
        self.assertEqual(self.b.quantidade_base, Decimal('47.00'))
        mov = Movimentacao.objects.get(produto=self.a)
        self.assertEqual((mov.tipo, mov.motivo), ('SAIDA', 'PRODUCAO'))
        self.assertIn('OP-1', mov.observacao)
        self.assertIn('lote 7', mov.observacao)

    def test_reenvio_da_mesma_referencia_nao_baixa_duas_vezes(self):
        self.enviar(self.corpo())
        r = self.enviar(self.corpo())
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()['duplicado'])
        self.a.refresh_from_db()
        self.assertEqual(self.a.quantidade_base, Decimal('87.50'))
        self.assertEqual(Movimentacao.objects.count(), 2)

    def test_mesma_referencia_com_itens_diferentes_da_conflito(self):
        self.enviar(self.corpo())
        r = self.enviar({'referencia': 'OP-1', 'itens': [{'produto_id': self.a.pk, 'quantidade': 1}]})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(Movimentacao.objects.count(), 2)

    def test_saldo_insuficiente_desfaz_o_lote_inteiro(self):
        corpo = {'referencia': 'OP-2', 'itens': [
            {'produto_id': self.a.pk, 'quantidade': 10},
            {'produto_id': self.b.pk, 'quantidade': 999},
        ]}
        r = self.enviar(corpo)
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()['codigo'], 'SALDO_INSUFICIENTE')
        self.a.refresh_from_db()
        self.assertEqual(self.a.quantidade_base, Decimal('100.00'))
        self.assertEqual(Movimentacao.objects.count(), 0)
        self.assertFalse(ConsumoExterno.objects.filter(referencia='OP-2').exists())
        # depois de corrigir, a mesma referência pode ser enviada
        corpo['itens'][1]['quantidade'] = 1
        self.assertEqual(self.enviar(corpo).status_code, 201)

    def test_produto_inexistente(self):
        r = self.enviar({'referencia': 'OP-3', 'itens': [{'produto_id': 99999, 'quantidade': 1}]})
        self.assertEqual(r.status_code, 404)
        self.assertEqual(Movimentacao.objects.count(), 0)

    def test_validacoes(self):
        casos = [
            {'itens': [{'produto_id': self.a.pk, 'quantidade': 1}]},                      # sem referencia
            {'referencia': 'X'},                                                           # sem itens
            {'referencia': 'X', 'itens': []},
            {'referencia': 'X', 'itens': [{'produto_id': self.a.pk, 'quantidade': 0}]},   # zero
            {'referencia': 'X', 'itens': [{'produto_id': self.a.pk, 'quantidade': -2}]},  # negativa
            {'referencia': 'X', 'itens': [{'produto_id': self.a.pk, 'quantidade': 'abc'}]},
            {'referencia': 'X', 'itens': [{'produto_id': self.a.pk, 'quantidade': 'NaN'}]},
            {'referencia': 'X', 'itens': ['lixo']},
        ]
        for corpo in casos:
            with self.subTest(corpo=corpo):
                self.assertEqual(self.enviar(corpo).status_code, 400)
        self.assertEqual(Movimentacao.objects.count(), 0)

    def test_soma_itens_repetidos_do_mesmo_produto(self):
        r = self.enviar({'referencia': 'OP-4', 'itens': [
            {'produto_id': self.a.pk, 'quantidade': 10}, {'produto_id': self.a.pk, 'quantidade': 5},
        ]})
        self.assertEqual(r.status_code, 201)
        self.a.refresh_from_db()
        self.assertEqual(self.a.quantidade_base, Decimal('85.00'))

    @override_settings(NOTIFICATION_WEBHOOK_URL='https://n8n.example.test/hook', NOTIFICATION_TOKEN='t')
    @patch('notifications.client.urllib.request.urlopen')
    def test_consumo_que_cruza_o_minimo_dispara_alerta_de_whatsapp(self, urlopen):
        urlopen.return_value.__enter__.return_value.status = 200
        with self.captureOnCommitCallbacks(execute=True):
            r = self.enviar({'referencia': 'OP-5', 'itens': [{'produto_id': self.a.pk, 'quantidade': 95}]})
        self.assertEqual(r.status_code, 201)
        urlopen.assert_not_called()  # a requisição só grava o alerta na fila
        # o worker (comando de reenvio) é quem entrega ao webhook
        from django.core.management import call_command
        from io import StringIO
        call_command('reenviar_notificacoes', stdout=StringIO())
        corpo = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(corpo['event'], 'stock.low')


class HistoricoConsumoApiTests(TestCase):
    def test_exige_login_e_lista_baixas_recebidas(self):
        produto = criar_produto('Tinta', '100', '10', tipo_produto='TINTA')
        with override_settings(CONSUMO_API_TOKEN='tok'):
            Client().post(reverse('api_v1:consumo_registrar'),
                          json.dumps({'referencia': 'OP-7', 'itens': [{'produto_id': produto.pk, 'quantidade': 4}]}),
                          content_type='application/json', HTTP_AUTHORIZATION='Bearer tok')
        url = reverse('api_v1:consumo_historico')
        self.assertEqual(Client().get(url).status_code, 302)
        c = Client()
        c.force_login(User.objects.create_user('u', password='x'))
        dados = c.get(url).json()
        self.assertEqual(dados['consumos'][0]['referencia'], 'OP-7')
        self.assertEqual(dados['consumos'][0]['itens'][0]['produto'], 'Tinta')
        self.assertEqual(dados['consumos'][0]['itens'][0]['quantidade'], 4.0)


@override_settings(CONSUMO_API_TOKEN='segredo-consumo')
class ConsumoProdutosApiTests(TestCase):
    def setUp(self):
        self.url = reverse('api_v1:consumo_produtos')
        self.tinta = criar_produto('Tinta Preta', '120.5', '20', tipo_produto='TINTA')
        self.papel = criar_produto('Papel Sublimático', '50', '10', tipo_produto='PAPEL')

    def test_lista_com_bearer_ordenada_por_nome(self):
        r = Client().get(self.url, HTTP_AUTHORIZATION='Bearer segredo-consumo')
        self.assertEqual(r.status_code, 200)
        dados = r.json()
        self.assertTrue(dados['ok'])
        self.assertEqual([p['nome'] for p in dados['produtos']], ['Papel Sublimático', 'Tinta Preta'])
        tinta = dados['produtos'][1]
        self.assertEqual(tinta, {
            'id': self.tinta.pk, 'nome': 'Tinta Preta', 'codigo': None, 'unidade': 'L',
            'saldo': '120.5', 'estoque_minimo': '20', 'ativo': True,
        })
        self.assertEqual(dados['produtos'][0]['unidade'], 'M')

    def test_lista_com_header_x_consumo_token(self):
        r = Client().get(self.url, HTTP_X_CONSUMO_TOKEN='segredo-consumo')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.json()['produtos']), 2)

    def test_filtro_q_ignora_maiusculas(self):
        r = Client().get(self.url, {'q': 'tinta'}, HTTP_AUTHORIZATION='Bearer segredo-consumo')
        self.assertEqual([p['id'] for p in r.json()['produtos']], [self.tinta.pk])
        r = Client().get(self.url, {'q': str(self.papel.pk)}, HTTP_AUTHORIZATION='Bearer segredo-consumo')
        self.assertIn(self.papel.pk, [p['id'] for p in r.json()['produtos']])

    def test_sem_token_ou_token_errado_da_401(self):
        for headers in ({}, {'HTTP_AUTHORIZATION': 'Bearer errado'}, {'HTTP_X_CONSUMO_TOKEN': 'errado'}):
            r = Client().get(self.url, **headers)
            self.assertEqual(r.status_code, 401)
            self.assertEqual(r.json()['codigo'], 'NAO_AUTORIZADO')
            self.assertFalse(r.json()['ok'])

    def test_sem_token_configurado_da_503(self):
        with override_settings(CONSUMO_API_TOKEN=''):
            r = Client().get(self.url, HTTP_AUTHORIZATION='Bearer qualquer')
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()['codigo'], 'DESATIVADO')

    def test_somente_leitura_e_sem_csrf(self):
        c = Client(enforce_csrf_checks=True)
        r = c.post(self.url, '{}', content_type='application/json', HTTP_AUTHORIZATION='Bearer segredo-consumo')
        self.assertEqual(r.status_code, 405)

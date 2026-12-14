from datetime import timedelta
from decimal import Decimal as D
from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import TestCase, SimpleTestCase
from django.utils import timezone

from .models import ItemOrdemCompra, LogAcao, OrdemCompra, PrevisaoSemanal
from .services.modelos_demanda import candidatos, comparar, perfil, total
from .services.planejamento import planejar
from .services.precisao import acompanhar
from .services.sugestao_compra import gerar_sugestoes
from .tests_consumo_material import consumo_diario, entrada_antiga, produto, saida


class SeriesTests(SimpleTestCase):
    def test_regular(self):
        xs = (D(2),) * 90
        _, ciclo, erros, wape, n = comparar(xs)
        self.assertEqual((total(ciclo, 30), wape, n), (60, 0, 4))
        self.assertIn('Holt-Winters', erros)
        self.assertEqual(perfil(xs)[0], 'X')

    def test_intermitente(self):
        xs = (D(9), D(0), D(0)) * 28
        modelos = candidatos(xs)
        self.assertLess(modelos['Croston SBA'][0], modelos['Croston'][0])
        self.assertLess(candidatos(xs + (D(0),) * 14)['TSB'][0], modelos['TSB'][0])
        self.assertIn('Croston', comparar(xs)[2])

    def test_erro_fora_da_amostra(self):
        xs = (D(1),) * 35 + (D(3),) * 7
        self.assertEqual(comparar(xs)[2]['Média ponderada'], 7)
        self.assertIsNone(comparar(xs[:30])[3])


class PlanejamentoTests(TestCase):
    def setUp(self):
        self.p = produto(saldo='8')
        entrada_antiga(self.p, 120)
        consumo_diario(self.p)
        self.url = '/api/v1/inteligencia-compras/'
        self.user = User.objects.create_user('operador', is_superuser=True)

    def ordem(self, q, dias=None, status='APROVADA'):
        data = timezone.localdate() + timedelta(days=dias) if dias is not None else None
        o = OrdemCompra.objects.create(status=status, entrega_prevista=data)
        ItemOrdemCompra.objects.create(ordem=o, produto=self.p, quantidade=D(q), preco_unitario=D(1))
        return o

    def test_abc_por_unidade(self):
        outro = produto('Outra', tipo='TINTA')
        saida(outro, '1', 1)
        pequeno = produto('Pequeno')
        saida(pequeno, '1', 1)
        planos = planejar()
        self.assertEqual(planos[self.p.pk]['classe'], 'AX')
        self.assertEqual(planos[outro.pk]['classe'], 'A?')
        self.assertEqual(planos[pequeno.pk]['classe'], 'C?')

    def test_pendente_parcial(self):
        self.ordem(4, 1, 'PENDENTE')
        plano = planejar()[self.p.pk]
        self.assertEqual(plano['projetado'], 8)
        self.assertEqual(plano['comprar'], 18)
        self.assertEqual(gerar_sugestoes()[0].itens[0].quantidade, 18)

    def test_aprovada_a_tempo(self):
        self.ordem(5, 3)
        plano = planejar()[self.p.pk]
        self.assertEqual((plano['projetado'], plano['comprar'], plano['cobertura']), (13, 0, 13))

    def test_nao_duplica_ordem_tardia(self):
        self.ordem(30, 14)
        self.p.reservado = D(6)
        self.p.save()
        plano = planejar()[self.p.pk]
        self.assertEqual((plano['acao'], plano['cobertura'], plano['comprar']), ('Conferir ordem', 2, 0))
        self.assertTrue(plano['risco'])

    def test_sem_data_ou_atrasada(self):
        self.ordem(3)
        self.ordem(4, -1)
        plano = planejar()[self.p.pk]
        self.assertEqual((plano['incerto'], plano['comprar'], plano['projetado']), (7, 15, 8))

    def test_sem_giro(self):
        p = produto('Parado', saldo='0', estoque_minimo=D(10))
        saida(p, '1', 120)
        plano = planejar()[p.pk]
        self.assertEqual((plano['acao'], plano['comprar']), ('Revisar', 0))

    def test_api_e_auditoria(self):
        self.assertEqual(self.client.get(self.url).status_code, 302)
        url = self.url + str(self.p.pk) + '/'
        o = self.ordem(1)
        dados = dict(reservado='3', lote_minimo='40', entregas={str(o.pk): '2030-01-01'})
        self.client.force_login(User.objects.create_user('leitor'))
        self.assertEqual(self.client.post(url, dados, content_type='application/json').status_code, 403)
        self.client.force_login(self.user)
        self.assertEqual(self.client.post(url, dados, content_type='application/json').status_code, 200)
        self.assertEqual(LogAcao.objects.filter(usuario=self.user).count(), 2)
        p = self.client.get(self.url).json()['itens'][0]
        self.assertEqual((p['fisico'], p['livre'], p['comprar']), (8, 5, 40))
        self.assertEqual(p['ordens'][0]['entrega'], '2030-01-01')

    def test_rejeita_ordem_alheia_e_valores_invalidos(self):
        self.client.force_login(self.user)
        url = self.url + str(self.p.pk) + '/'
        for campos in [dict(reservado='-1'), dict(lote_minimo='0.001'), dict(entregas={'999': '2027-01-01'})]:
            dados = {'reservado': '1', 'lote_minimo': '1', **campos}
            self.assertEqual(self.client.post(url, dados, content_type='application/json').status_code, 400)
        self.p.refresh_from_db()
        self.assertIsNone(self.p.reservado)

    def test_avaliacao_congelada(self):
        hoje = timezone.localdate()
        domingo = hoje - timedelta(days=hoje.weekday() + 8)
        with patch('estoque.services.precisao.timezone.localdate', return_value=domingo):
            acompanhar()
            acompanhar()
        self.assertEqual(PrevisaoSemanal.objects.count(), 1)
        acompanhar()
        self.assertEqual(PrevisaoSemanal.objects.get().realizado, 7)

    def test_lembrete_no_ponto_de_pedido(self):
        from .services.lembrete_estoque import enviar_lembretes

        msg = enviar_lembretes(dry_run=True)['mensagem']
        self.assertIn('Ponto de pedido atingido', msg)
        self.assertNotIn('Vão acabar antes', msg)

    def test_lote_antes_da_embalagem(self):
        self.p.lote_minimo = D(46)
        self.p.metros_por_rolo = D(20)
        self.p.save()
        self.assertEqual(planejar()[self.p.pk]['comprar'], 60)

    def test_ajuste_nao_entra(self):
        saida(self.p, '1200', 1, motivo='AJUSTE')
        self.assertEqual(planejar()[self.p.pk]['volume'], 90)

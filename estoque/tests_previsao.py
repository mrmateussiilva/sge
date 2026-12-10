"""Previsão de consumo robusta: picos, recência, confiança e divergência."""
from datetime import date, timedelta
from decimal import Decimal

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from .models import Produto
from .services.previsao_consumo import aparar_picos, classificar_confianca, prever, prever_todos
from .tests_consumo_material import saida

HOJE = date(2026, 12, 10)


def serie(**dias):
    return {HOJE - timedelta(days=int(k[1:])): Decimal(v) for k, v in dias.items()}


class AparaPicosTests(SimpleTestCase):
    def test_poucos_dias_nao_altera(self):
        valores = [Decimal(x) for x in (1, 1, 1, 100)]
        self.assertEqual(aparar_picos(valores), valores)

    def test_pico_isolado_e_limitado(self):
        valores = [Decimal(1)] * 19 + [Decimal(500)]
        resultado = aparar_picos(valores)
        self.assertEqual(max(resultado), Decimal(1))


class PreverTests(SimpleTestCase):
    def test_consumo_uniforme_igual_a_media_simples(self):
        s = {HOJE - timedelta(days=i): Decimal(2) for i in range(90)}
        p = prever(s, 90, HOJE)
        self.assertEqual(p.media_diaria, Decimal('2.000'))
        self.assertEqual(p.media_simples, Decimal('2.000'))
        self.assertEqual(p.confianca, 'alta')
        self.assertEqual(p.divergencia, '')

    def test_pico_isolado_nao_distorce(self):
        s = {HOJE - timedelta(days=i): Decimal(1) for i in range(0, 90, 3)}  # 30 dias com saída
        s[HOJE - timedelta(days=45)] = Decimal(900)
        p = prever(s, 90, HOJE)
        self.assertLess(p.media_diaria, Decimal('1'))
        self.assertGreater(p.media_simples, Decimal('10'))

    def test_recencia_pesa_mais(self):
        s = {HOJE - timedelta(days=i): Decimal(6) for i in range(30)}  # só o último mês
        p = prever(s, 90, HOJE)
        # recente = 6/dia, antigo = 0 -> 0,5*6 = 3
        self.assertEqual(p.media_diaria, Decimal('3.000'))

    def test_historico_curto_confianca_baixa(self):
        p = prever(serie(d0='5', d3='5'), 10, HOJE)
        self.assertEqual(p.confianca, 'baixa')
        self.assertEqual(p.media_diaria, Decimal('1.000'))

    def test_divergencia_alta_e_queda(self):
        alta = {HOJE - timedelta(days=i): Decimal(10) for i in range(10)}
        alta.update({HOJE - timedelta(days=i): Decimal(1) for i in range(31, 90, 6)})
        self.assertEqual(prever(alta, 90, HOJE).divergencia, 'alta')
        queda = {HOJE - timedelta(days=i): Decimal(2) for i in range(31, 90, 5)}
        self.assertEqual(prever(queda, 90, HOJE).divergencia, 'queda')

    def test_sem_saidas_media_zero(self):
        self.assertEqual(prever({}, 90, HOJE).media_diaria, Decimal('0.000'))


class ConfiancaTests(SimpleTestCase):
    def test_faixas(self):
        self.assertEqual(classificar_confianca(90, 10), 'alta')
        self.assertEqual(classificar_confianca(45, 4), 'media')
        self.assertEqual(classificar_confianca(90, 2), 'baixa')
        self.assertEqual(classificar_confianca(10, 10), 'baixa')


class ProverTodosTests(TestCase):
    def test_agrupa_por_produto_e_ignora_ajuste(self):
        a = Produto.objects.create(descricao='A', tipo_produto='PAPEL', quantidade_base=Decimal('50'))
        for dias in range(0, 30):
            saida(a, '2', dias)
        saida(a, '999', 5, motivo='AJUSTE')
        previsoes = prever_todos(30)
        self.assertEqual(previsoes[a.pk].media_diaria, Decimal('2.000'))
        self.assertEqual(previsoes[a.pk].dias_com_saida, 30)


class ReposicaoUnificadaTests(TestCase):
    """A sugestão por estoque baixo e a do consumo usam a mesma regra."""

    def _produto(self, saldo, minimo, **kw):
        return Produto.objects.create(
            descricao='Tinta', tipo_produto='TINTA', quantidade_base=Decimal(saldo),
            estoque_minimo=Decimal(minimo), **kw,
        )

    def test_alvo_por_consumo_vence_quando_maior(self):
        from .services.consumo_material import calcular
        from .services.sugestao_compra import gerar_sugestoes
        from .tests_consumo_material import consumo_diario, entrada_antiga

        p = self._produto('5', '10')
        entrada_antiga(p, 200)
        consumo_diario(p, '2')  # 2/dia → alvo 60; mínimo×2 = 20
        item = gerar_sugestoes()[0].itens[0]
        self.assertEqual(item.quantidade, Decimal('55.00'))   # 60 − 5
        self.assertEqual(item.motivo, 'consumo')
        self.assertEqual(item.confianca, 'alta')
        relatorio = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(relatorio.comprar, item.quantidade)

    def test_sem_historico_usa_o_minimo(self):
        from .services.sugestao_compra import gerar_sugestoes

        self._produto('5', '10')
        item = gerar_sugestoes()[0].itens[0]
        self.assertEqual(item.quantidade, Decimal('15.00'))   # 10×2 − 5
        self.assertEqual(item.motivo, 'minimo')

    def test_alvo_por_minimo_vence_quando_consumo_e_baixo(self):
        from .services.consumo_material import calcular
        from .tests_consumo_material import consumo_diario, entrada_antiga

        p = self._produto('5', '40')
        entrada_antiga(p, 200)
        consumo_diario(p, '0.5')  # alvo 15; mínimo×2 = 80
        relatorio = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(relatorio.comprar, Decimal('75.00'))

    def test_ordem_aberta_abate_na_sugestao_do_consumo(self):
        from .models import ItemOrdemCompra, OrdemCompra
        from .services.consumo_material import calcular
        from .tests_consumo_material import consumo_diario, entrada_antiga

        p = self._produto('5', '10')
        entrada_antiga(p, 200)
        consumo_diario(p, '2')
        ordem = OrdemCompra.objects.create(status='PENDENTE')
        ItemOrdemCompra.objects.create(ordem=ordem, produto=p, quantidade=Decimal('55'), preco_unitario=Decimal('0'))
        relatorio = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(relatorio.comprar, Decimal('0.00'))


class AlertaPrevistoETaxasTests(TestCase):
    def _cenario(self, saldo='30', minimo='5', prazo=7):
        from .models import Fornecedor
        from .tests_consumo_material import consumo_diario, entrada_antiga

        f = Fornecedor.objects.create(nome='Forn', prazo_entrega_dias=prazo)
        p = Produto.objects.create(
            descricao='Papel', tipo_produto='PAPEL', quantidade_base=Decimal(saldo),
            estoque_minimo=Decimal(minimo), fornecedor=f,
        )
        entrada_antiga(p, 200)
        consumo_diario(p, '5')  # 5 m/dia → 30 m duram 6 dias < prazo 7
        return p

    def test_urgencia_usa_prazo_do_fornecedor(self):
        from .services.consumo_material import calcular

        p = self._cenario(saldo='30', prazo=7)
        item = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(item.status, 'urgente')
        p.fornecedor.prazo_entrega_dias = 3
        p.fornecedor.save()
        item = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertNotEqual(item.status, 'urgente')

    def test_minimo_sugerido(self):
        from .services.consumo_material import calcular

        p = self._cenario(prazo=7)
        item = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(item.minimo_sugerido, Decimal('50.00'))  # 5 × (7 + 3 de segurança)

    def test_lembrete_inclui_previsto_acima_do_minimo(self):
        from .services.lembrete_estoque import enviar_lembretes

        self._cenario()
        resumo = enviar_lembretes(dry_run=True)
        self.assertEqual(resumo['devidos'], 1)
        self.assertIn('Vão acabar antes da reposição', resumo['mensagem'])

    def test_aplicar_minimo_sugerido(self):
        from django.contrib.auth.models import Group, User
        from django.urls import reverse

        p = self._cenario()
        url = reverse('api_v1:produtos_minimo_sugerido', args=[p.pk])
        leitor = User.objects.create_user('leitor', password='x')
        leitor.groups.add(Group.objects.get_or_create(name='Leitura')[0])
        self.client.force_login(leitor)
        self.assertEqual(self.client.post(url, content_type='application/json').status_code, 403)
        gestor = User.objects.create_user('gestor', password='x')
        gestor.groups.add(Group.objects.get_or_create(name='Gestor')[0])
        self.client.force_login(gestor)
        r = self.client.post(url, content_type='application/json')
        self.assertEqual(r.status_code, 200)
        p.refresh_from_db()
        self.assertEqual(p.estoque_minimo, Decimal('50.00'))
        from .models import LogAcao
        self.assertTrue(LogAcao.objects.filter(modelo='Produto', objeto_id=p.pk).exists())


class FornecedorPrazoApiTests(TestCase):
    def test_salvar_e_listar_prazo(self):
        import json

        from django.contrib.auth.models import Group, User
        from django.urls import reverse

        from .models import Fornecedor

        u = User.objects.create_user('gestor2', password='x')
        u.groups.add(Group.objects.get_or_create(name='Gestor')[0])
        self.client.force_login(u)
        r = self.client.post(
            reverse('api_v1:fornecedores_salvar'),
            data=json.dumps({'nome': 'ACME', 'prazo_entrega_dias': 12}),
            content_type='application/json',
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(Fornecedor.objects.get(nome='ACME').prazo_entrega_dias, 12)
        itens = self.client.get(reverse('api_v1:fornecedores_lista')).json()['itens']
        self.assertEqual(itens[0]['prazo_entrega_dias'], 12)


class ConsumoAntigoTests(TestCase):
    def test_produto_so_com_consumo_fora_da_janela_de_90_dias_nao_quebra(self):
        """Regressão (500 em produção): consumo só entre 90 dias e 12 meses atrás não tem previsão."""
        from .services.consumo_material import calcular
        from .tests_consumo_material import entrada_antiga, saida

        p = Produto.objects.create(descricao='Antigo', tipo_produto='PAPEL', quantidade_base=Decimal('10'))
        entrada_antiga(p, 300)
        saida(p, '5', 200)
        item = next(i for i in calcular()['produtos'] if i.produto.pk == p.pk)
        self.assertEqual(item.media_diaria, Decimal('0.000'))
        self.assertEqual(item.consumo[12], Decimal('5.00'))
        self.assertIsNone(item.cobertura_dias)

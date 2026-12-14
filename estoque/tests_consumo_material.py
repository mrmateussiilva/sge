"""Consumo de material em 1/6/12 meses e sugestão de compra para ficar 30 dias à frente."""
from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse
from django.utils import timezone

from .models import ItemOrdemCompra, Movimentacao, OrdemCompra, Produto
from .services.consumo_material import calcular, subtrair_meses
from .views.produtos import registrar_ajuste_saldo

SP = ZoneInfo('America/Sao_Paulo')


def produto(descricao='Papel', saldo='100', tipo='PAPEL', **kwargs):
    return Produto.objects.create(
        descricao=descricao, tipo_produto=tipo, quantidade_base=Decimal(saldo), **kwargs
    )


def saida(prod, quantidade, dias_atras, motivo='PRODUCAO', observacao=''):
    """Cria uma saída e a recua no tempo (o campo data é automático)."""
    # Cria direto no banco para não mexer no saldo do produto durante a montagem do cenário.
    mov = Movimentacao.objects.bulk_create([
        Movimentacao(produto=prod, tipo='SAIDA', motivo=motivo, quantidade=Decimal(quantidade), observacao=observacao)
    ])[0]
    Movimentacao.objects.filter(pk=mov.pk).update(data=timezone.now() - timedelta(days=dias_atras))
    return mov


def consumo_diario(prod, por_dia='1', dias=90):
    """Uma saída por dia nos últimos ``dias`` dias (consumo uniforme: a previsão dá a média exata)."""
    agora = timezone.now()
    movs = Movimentacao.objects.bulk_create([
        Movimentacao(produto=prod, tipo='SAIDA', motivo='PRODUCAO', quantidade=Decimal(por_dia))
        for _ in range(dias)
    ])
    for i, mov in enumerate(movs):
        Movimentacao.objects.filter(pk=mov.pk).update(data=agora - timedelta(days=i, hours=1))


def entrada_antiga(prod, dias_atras):
    """Entrada antiga: define desde quando existe histórico."""
    mov = Movimentacao.objects.bulk_create([
        Movimentacao(produto=prod, tipo='ENTRADA', motivo='COMPRA', quantidade=Decimal('1'))
    ])[0]
    Movimentacao.objects.filter(pk=mov.pk).update(data=timezone.now() - timedelta(days=dias_atras))


class SubtrairMesesTests(TestCase):
    def test_meses_simples_e_virada_de_ano(self):
        base = datetime(2026, 3, 15, 10, 0, tzinfo=SP)
        self.assertEqual(subtrair_meses(base, 1), datetime(2026, 2, 15, 10, 0, tzinfo=SP))
        self.assertEqual(subtrair_meses(base, 6), datetime(2025, 9, 15, 10, 0, tzinfo=SP))
        self.assertEqual(subtrair_meses(base, 12), datetime(2025, 3, 15, 10, 0, tzinfo=SP))

    def test_dia_que_nao_existe_no_mes_anterior(self):
        self.assertEqual(
            subtrair_meses(datetime(2026, 3, 31, tzinfo=SP), 1), datetime(2026, 2, 28, tzinfo=SP)
        )
        self.assertEqual(
            subtrair_meses(datetime(2024, 3, 31, tzinfo=SP), 1), datetime(2024, 2, 29, tzinfo=SP)
        )


class ConsumoPorPeriodoTests(TestCase):
    def setUp(self):
        self.prod = produto('Papel Sublimático', saldo='500')
        entrada_antiga(self.prod, 400)  # histórico de mais de 12 meses

    def item(self):
        return next(i for i in calcular()['produtos'] if i.produto.pk == self.prod.pk)

    def test_soma_por_periodo_sem_dupla_contagem(self):
        saida(self.prod, '10', 5)      # dentro de 1, 6 e 12 meses
        saida(self.prod, '20', 60)     # dentro de 6 e 12
        saida(self.prod, '40', 250)    # só 12
        saida(self.prod, '80', 380)    # fora de todos (mais de 12 meses)
        consumo = self.item().consumo
        self.assertEqual(consumo[1], Decimal('10'))
        self.assertEqual(consumo[6], Decimal('30'))
        self.assertEqual(consumo[12], Decimal('70'))

    def test_entradas_nao_contam_como_consumo(self):
        saida(self.prod, '5', 3)
        Movimentacao.objects.create(produto=self.prod, tipo='ENTRADA', motivo='COMPRA', quantidade=Decimal('999'))
        self.assertEqual(self.item().consumo[1], Decimal('5'))

    def test_ajuste_de_inventario_nao_conta(self):
        saida(self.prod, '7', 3, motivo='PRODUCAO')
        saida(self.prod, '300', 3, motivo='AJUSTE')
        # Registros antigos de ajuste de saldo não tinham motivo.
        saida(self.prod, '300', 3, motivo='', observacao='Ajuste de saldo na edição do produto')
        saida(self.prod, '300', 3, motivo='', observacao='Ajuste de saldo via importação CSV de produtos')
        self.assertEqual(self.item().consumo[1], Decimal('7'))

    def test_saida_manual_sem_motivo_conta_como_consumo(self):
        saida(self.prod, '4', 3, motivo='', observacao='retirada na bancada')
        saida(self.prod, '2', 3, motivo='AVARIA')
        self.assertEqual(self.item().consumo[1], Decimal('6'))

    def test_ajuste_de_saldo_novo_e_gravado_como_ajuste(self):
        p = produto('Tecido', saldo='50', tipo='TECIDO')
        user = User.objects.create_user('u', password='x')
        registrar_ajuste_saldo(p, user, Decimal('20'), 'Ajuste de saldo na edição do produto')
        self.assertEqual(Movimentacao.objects.get(produto=p).motivo, 'AJUSTE')
        self.assertNotIn(p.pk, [i.produto.pk for i in calcular()['produtos']])

    def test_produto_sem_consumo_nao_aparece(self):
        outro = produto('Parado')
        self.assertNotIn(outro.pk, [i.produto.pk for i in calcular()['produtos']])


class HistoricoDisponivelTests(TestCase):
    def test_avisa_quando_o_historico_nao_cobre_o_periodo(self):
        p = produto()
        entrada_antiga(p, 100)
        saida(p, '10', 10)
        dados = calcular()
        completo = {x['meses']: x['completo'] for x in dados['periodos']}
        self.assertEqual(completo, {1: True, 6: False, 12: False})
        self.assertFalse(dados['historico_curto'])

    def test_historico_curto(self):
        p = produto()
        entrada_antiga(p, 10)
        saida(p, '10', 5)
        self.assertTrue(calcular()['historico_curto'])

    def test_sem_nenhuma_movimentacao(self):
        dados = calcular()
        self.assertEqual(dados['produtos'], [])
        self.assertIsNone(dados['dados_desde'])


class SugestaoDeComprarTests(TestCase):
    def setUp(self):
        self.prod = produto('Tinta', saldo='20', tipo='TINTA')
        entrada_antiga(self.prod, 200)

    def item(self):
        return next(i for i in calcular()['produtos'] if i.produto.pk == self.prod.pk)

    def test_media_usa_os_ultimos_90_dias_e_meta_de_30_dias(self):
        consumo_diario(self.prod)      # entra na janela de 90 dias
        saida(self.prod, '500', 120)    # fora da janela
        item = self.item()
        self.assertEqual(item.media_diaria, Decimal('1.000'))   # 90 / 90
        # Saldo 20 acima do ponto de pedido 10, mesmo abaixo do alvo 30.
        self.assertEqual(item.comprar, Decimal('0.00'))
        self.assertEqual(item.cobertura_dias, Decimal('20.0'))
        self.assertEqual(item.status, 'ok')

    def test_saldo_suficiente_nao_sugere_compra(self):
        Produto.objects.filter(pk=self.prod.pk).update(quantidade_base=Decimal('60'))
        consumo_diario(self.prod)
        item = self.item()
        self.assertEqual(item.comprar, Decimal('0.00'))
        self.assertEqual(item.status, 'ok')

    def test_cobertura_menor_que_7_dias_e_urgente(self):
        Produto.objects.filter(pk=self.prod.pk).update(quantidade_base=Decimal('3'))
        consumo_diario(self.prod)
        self.assertEqual(self.item().status, 'urgente')

    def test_ordem_aberta_abate_a_sugestao(self):
        Produto.objects.filter(pk=self.prod.pk).update(quantidade_base=Decimal("10"))
        consumo_diario(self.prod)
        ordem = OrdemCompra.objects.create(status='PENDENTE')
        ItemOrdemCompra.objects.create(ordem=ordem, produto=self.prod, quantidade=Decimal('20'), preco_unitario=Decimal('0'))
        item = self.item()
        self.assertEqual(item.em_ordem, Decimal('20.00'))
        self.assertEqual(item.comprar, Decimal('0.00'))

    def test_ordem_cancelada_ou_recebida_nao_abate(self):
        Produto.objects.filter(pk=self.prod.pk).update(quantidade_base=Decimal("10"))
        consumo_diario(self.prod)
        for status in ('CANCELADA', 'RECEBIDA'):
            ordem = OrdemCompra.objects.create(status=status)
            ItemOrdemCompra.objects.create(ordem=ordem, produto=self.prod, quantidade=Decimal('20'), preco_unitario=Decimal('0'))
        self.assertEqual(self.item().comprar, Decimal('20.00'))

    def test_arredonda_para_rolo_fechado(self):
        rolo = produto('Papel rolo', saldo='0', tipo='PAPEL', metros_por_rolo=Decimal('50'))
        entrada_antiga(rolo, 200)
        consumo_diario(rolo)  # 1 m/dia → meta 30 m → 1 rolo de 50 m
        item = next(i for i in calcular()['produtos'] if i.produto.pk == rolo.pk)
        self.assertEqual(item.comprar, Decimal('50.00'))
        self.assertIn('1', item.embalagens)

    def test_historico_curto_divide_pelos_dias_que_existem(self):
        Movimentacao.objects.all().delete()
        entrada_antiga(self.prod, 10)
        saida(self.prod, '20', 5)
        item = self.item()
        self.assertEqual(item.media_diaria, Decimal('2.000'))   # 20 / 10 dias, não / 90

    def test_totais_agrupados_por_unidade(self):
        papel = produto('Papel', saldo='10', tipo='PAPEL')
        tecido = produto('Tecido', saldo='10', tipo='TECIDO')
        entrada_antiga(papel, 200)
        saida(papel, '5', 3)
        saida(tecido, '7', 3)
        saida(self.prod, '2', 3)  # tinta, em litros
        totais = calcular()['totais']
        self.assertEqual(totais['M'][1], Decimal('12'))   # papel + tecido, ambos em metros
        self.assertEqual(totais['L'][1], Decimal('2'))


class ConsumoMaterialApiTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.url = reverse('api_v1:consumo_material')
        self.prod = produto('Papel', saldo='10')
        entrada_antiga(self.prod, 200)
        consumo_diario(self.prod)

    def test_exige_login(self):
        self.assertEqual(self.client.get(self.url).status_code, 302)

    def test_estrutura_da_resposta(self):
        self.client.force_login(User.objects.create_user('leitor', password='x'))
        r = self.client.get(self.url)
        self.assertEqual(r.status_code, 200)
        corpo = r.json()
        self.assertTrue(corpo['ok'])
        self.assertEqual(corpo['dias_cobertura'], 30)
        item = corpo['produtos'][0]
        self.assertEqual(item['descricao'], 'Papel')
        self.assertEqual(item['unidade'], 'm')
        self.assertEqual(set(item['consumo']), {'1', '6', '12'})
        self.assertEqual(item['comprar'], 20.0)  # meta 30 m - saldo 10
        self.assertEqual(corpo['resumo']['a_comprar'], 1)
        self.assertEqual(corpo['totais'][0]['unidade'], 'm')

    def test_perfil_de_leitura_pode_ver(self):
        from django.contrib.auth.models import Group
        u = User.objects.create_user('leitura', password='x')
        u.groups.add(Group.objects.get_or_create(name='Leitura')[0])
        self.client.force_login(u)
        self.assertEqual(self.client.get(self.url).status_code, 200)

    def test_rota_da_tela_e_servida_pelo_spa(self):
        # Não depende do build do frontend (inexistente no CI): só confere que
        # a rota é entregue pela view do SPA.
        from django.urls import resolve
        from core.views import spa_view
        self.assertIs(resolve('/consumo-material').func, spa_view)

    def test_metodo_post_nao_permitido(self):
        self.client.force_login(User.objects.create_user('x', password='x'))
        self.assertEqual(self.client.post(self.url).status_code, 405)

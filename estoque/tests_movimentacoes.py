from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse

from estoque.models import Movimentacao, Produto

User = get_user_model()


class ExcluirMovimentacaoTestCase(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(username='admin', password='senha-forte-123')
        self.comum = User.objects.create_user(username='comum', password='senha-forte-123')
        self.produto = Produto.objects.create(
            descricao='PAPEL MOV', tipo_produto='PAPEL', unidade_medida='M',
            quantidade_base=Decimal('0.00'),
        )

    def _url(self, mov_id):
        return reverse('api_v1:movimentacoes_excluir', kwargs={'id': mov_id})

    def _mov(self, tipo, qtd, motivo):
        return Movimentacao.objects.create(
            produto=self.produto, usuario=self.admin, tipo=tipo, motivo=motivo,
            quantidade=Decimal(qtd),
        )

    def test_nao_superusuario_recebe_403_mesmo_para_id_inexistente(self):
        self.client.force_login(self.comum)
        self.assertEqual(self.client.post(self._url(999999)).status_code, 403)

    def test_excluir_entrada_com_saldo_insuficiente_e_recusado(self):
        entrada = self._mov('ENTRADA', '10', 'COMPRA')
        self._mov('SAIDA', '8', 'USO')  # saldo atual = 2
        self.client.force_login(self.admin)

        resp = self.client.post(self._url(entrada.id))

        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()['codigo'], 'SALDO_INSUFICIENTE')
        self.produto.refresh_from_db()
        self.assertEqual(self.produto.quantidade_base, Decimal('2.00'))
        self.assertTrue(Movimentacao.objects.filter(pk=entrada.pk).exists())

    def test_excluir_entrada_com_saldo_suficiente_reverte_saldo(self):
        entrada = self._mov('ENTRADA', '10', 'COMPRA')
        self.client.force_login(self.admin)

        resp = self.client.post(self._url(entrada.id))

        self.assertEqual(resp.status_code, 200)
        self.produto.refresh_from_db()
        self.assertEqual(self.produto.quantidade_base, Decimal('0.00'))
        self.assertFalse(Movimentacao.objects.filter(pk=entrada.pk).exists())

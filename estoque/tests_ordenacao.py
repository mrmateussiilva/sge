from decimal import Decimal

from django.contrib.auth.models import User
from django.test import TestCase
from django.urls import reverse

from estoque.models import ItemOrdemCompra, LogAcao, Movimentacao, OrdemCompra, Fornecedor, Produto
from estoque.views.helpers import ordenar_queryset


class OrdenarQuerysetTests(TestCase):
    def setUp(self):
        for nome in ('b', 'a', 'c'):
            Fornecedor.objects.create(nome=nome)

    def _nomes(self, **kw):
        qs = ordenar_queryset(Fornecedor.objects.all(), padrao=('-id',), campos={'nome': 'nome'}, **kw)
        return list(qs.values_list('nome', flat=True))

    def test_asc_e_desc(self):
        self.assertEqual(self._nomes(sort='nome', direction='asc'), ['a', 'b', 'c'])
        self.assertEqual(self._nomes(sort='nome', direction='desc'), ['c', 'b', 'a'])

    def test_campo_fora_da_whitelist_usa_padrao_sem_erro(self):
        # nunca repassa o valor ao ORM: 'password' ou lookups inexistentes caem no padrão
        self.assertEqual(self._nomes(sort='password', direction='asc'), ['c', 'a', 'b'])
        self.assertEqual(self._nomes(sort='nome__injecao', direction='asc'), ['c', 'a', 'b'])
        self.assertEqual(self._nomes(sort='', direction='asc'), ['c', 'a', 'b'])


class OrdenacaoApiBase(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='u1', password='senha-forte-123')
        self.outro = User.objects.create_user(username='zz', password='senha-forte-123')
        self.client.force_login(self.user)
        self.prod = Produto.objects.create(
            descricao='Papel', tipo_produto='PAPEL', unidade_medida='M', quantidade_base=Decimal('1000.00'),
        )

    def _get(self, nome, **params):
        resp = self.client.get(reverse(f'api_v1:{nome}'), params)
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()


class MovimentacoesOrdenacaoTests(OrdenacaoApiBase):
    def setUp(self):
        super().setUp()
        for qtd, usuario in (('30', self.user), ('10', self.outro), ('20', self.user)):
            Movimentacao.objects.create(
                produto=self.prod, usuario=usuario, tipo='ENTRADA', motivo='COMPRA', quantidade=Decimal(qtd),
            )

    def qtds(self, **params):
        return [i['quantidade'] for i in self._get('movimentacoes_lista', **params)['itens']]

    def test_padrao_e_mais_recente_primeiro(self):
        self.assertEqual(self.qtds(), [20.0, 10.0, 30.0])

    def test_ordena_por_quantidade_nas_duas_direcoes(self):
        self.assertEqual(self.qtds(sort='quantidade', direction='asc'), [10.0, 20.0, 30.0])
        self.assertEqual(self.qtds(sort='quantidade', direction='desc'), [30.0, 20.0, 10.0])

    def test_aceita_dir_como_alias_de_direction(self):
        self.assertEqual(self.qtds(sort='quantidade', dir='desc'), [30.0, 20.0, 10.0])

    def test_ordena_por_usuario(self):
        itens = self._get('movimentacoes_lista', sort='usuario', direction='desc')['itens']
        self.assertEqual(itens[0]['usuario'], 'zz')

    def test_sort_invalido_cai_no_padrao_sem_erro(self):
        self.assertEqual(self.qtds(sort='usuario__password'), [20.0, 10.0, 30.0])
        self.assertEqual(self.qtds(sort='; DROP TABLE'), [20.0, 10.0, 30.0])

    def test_paginacao_estavel_com_empate(self):
        # 6 movimentações com a mesma quantidade: nenhuma repete nem some entre páginas
        for _ in range(3):
            Movimentacao.objects.create(
                produto=self.prod, usuario=self.user, tipo='SAIDA', motivo='USO', quantidade=Decimal('5'),
            )
        vistos = []
        for pagina in (1, 2):
            itens = self._get('movimentacoes_lista', sort='tipo', direction='asc', page=pagina, page_size=3)['itens']
            vistos += [i['id'] for i in itens]
        self.assertEqual(len(vistos), len(set(vistos)))
        self.assertEqual(len(vistos), 6)


class OrdensOrdenacaoTests(OrdenacaoApiBase):
    def setUp(self):
        super().setUp()
        self.fa = Fornecedor.objects.create(nome='Alfa')
        self.fz = Fornecedor.objects.create(nome='Zeta')
        # (fornecedor, [(qtd, preco)]): valores 50, 300, 10 | itens 1, 2, 1
        for forn, itens in ((self.fa, [(5, 10)]), (self.fz, [(10, 20), (10, 10)]), (None, [(1, 10)])):
            ordem = OrdemCompra.objects.create(fornecedor=forn)
            for qtd, preco in itens:
                ItemOrdemCompra.objects.create(
                    ordem=ordem, produto=self.prod, quantidade=Decimal(qtd), preco_unitario=Decimal(preco),
                )

    def valores(self, **params):
        return [i['valor_total'] for i in self._get('ordens_lista', **params)['itens']]

    def test_padrao_e_mais_recente_primeiro(self):
        self.assertEqual(self.valores(), [10.0, 300.0, 50.0])

    def test_ordena_por_valor_calculado(self):
        self.assertEqual(self.valores(sort='valor', direction='asc'), [10.0, 50.0, 300.0])
        self.assertEqual(self.valores(sort='valor', direction='desc'), [300.0, 50.0, 10.0])

    def test_ordena_por_quantidade_de_itens(self):
        itens = self._get('ordens_lista', sort='itens', direction='desc')['itens']
        self.assertEqual(itens[0]['total_itens'], 2)

    def test_ordena_por_fornecedor_sem_erro_com_ordem_sem_fornecedor(self):
        itens = self._get('ordens_lista', sort='fornecedor', direction='asc')['itens']
        self.assertEqual(len(itens), 3)
        nomes = [(i['fornecedor'] or {}).get('nome') for i in itens]
        self.assertIn('Alfa', nomes)
        self.assertLess(nomes.index('Alfa'), nomes.index('Zeta'))

    def test_valor_nao_duplica_ordens(self):
        # o join com os itens não pode multiplicar linhas
        self.assertEqual(self._get('ordens_lista', sort='valor')['paginacao']['total_itens'], 3)


class LogsOrdenacaoTests(OrdenacaoApiBase):
    def test_ordena_por_usuario_e_ignora_campo_invalido(self):
        LogAcao.objects.create(usuario=self.user, acao='CRIAR', descricao='a')
        LogAcao.objects.create(usuario=self.outro, acao='EDITAR', descricao='b')
        itens = self._get('logs', sort='usuario', direction='desc')['itens']
        self.assertEqual([i['usuario'] for i in itens], ['zz', 'u1'])
        itens = self._get('logs', sort='usuario__password')['itens']
        self.assertEqual([i['descricao'] for i in itens], ['b', 'a'])  # padrão: mais recente primeiro


class ProdutosOrdenacaoTests(OrdenacaoApiBase):
    def setUp(self):
        super().setUp()
        for desc, qtd in (('B', '5'), ('A', '50'), ('C', '20')):
            Produto.objects.create(descricao=desc, tipo_produto='OUTRO', unidade_medida='UN', quantidade_base=Decimal(qtd))

    def descricoes(self, **params):
        return [i['descricao'] for i in self._get('produtos_lista', aba='OUTRO', **params)['itens']]

    def test_padrao_por_descricao(self):
        self.assertEqual(self.descricoes(), ['A', 'B', 'C'])

    def test_quantidade_com_direction_e_com_dir(self):
        self.assertEqual(self.descricoes(sort='quantidade', direction='desc'), ['A', 'C', 'B'])
        self.assertEqual(self.descricoes(sort='quantidade', dir='desc'), ['A', 'C', 'B'])

    def test_sort_invalido_usa_descricao(self):
        self.assertEqual(self.descricoes(sort='nao_existe', direction='desc'), ['C', 'B', 'A'])

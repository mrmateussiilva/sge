"""Testes de confiabilidade: fila de reenvio do webhook, backup, sync_omie e fechamento mensal."""
import json
import re
import sqlite3
import tarfile
import tempfile
import urllib.error
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from io import BytesIO, StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo
import os

import openpyxl
from django.contrib.auth.models import Group, User
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from notifications.client import MAX_TENTATIVAS, NotificationClient
from notifications.models import NotificationLog

from .models import (
    Categoria, ConfiguracaoOmie, FechamentoMensal, Fornecedor, ImportacaoNFe, ItemFechamento, LogAcao, Produto,
)
from .services.fechamentos import criar_fechamento_periodo
from .services.omie_client import OmieAPIError, OmieConfigError

WEBHOOK = {'NOTIFICATION_WEBHOOK_URL': 'https://n8n.example.test/hook', 'NOTIFICATION_TOKEN': 'tok'}


def erro_http(codigo, corpo=b'falhou'):
    return urllib.error.HTTPError('https://n8n.example.test/hook', codigo, 'erro', {}, BytesIO(corpo))


def resposta(status=200):
    ctx = MagicMock()
    ctx.__enter__.return_value.status = status
    return ctx


# ── Fila de reenvio do webhook ──────────────────────────────────────────────

@override_settings(**WEBHOOK)
class FilaReenvioTests(TestCase):
    URLOPEN = 'notifications.client.urllib.request.urlopen'

    def enviar(self, efeito, event='nfe.received'):
        with patch(self.URLOPEN, side_effect=[efeito]):
            NotificationClient.send(event=event, audience='purchasing', data={'numero_nfe': '10'})
        return NotificationLog.objects.latest('created_at')

    def test_falha_transitoria_entra_na_fila_com_espera_de_5_minutos(self):
        antes = timezone.now()
        log = self.enviar(erro_http(503))
        self.assertFalse(log.sucesso)
        self.assertEqual(log.tentativas, 1)
        self.assertGreaterEqual(log.proxima_tentativa_em, antes + timedelta(minutes=5))
        self.assertLess(log.proxima_tentativa_em, timezone.now() + timedelta(minutes=5, seconds=5))

    def test_timeout_e_erro_de_rede_entram_na_fila(self):
        self.assertIsNotNone(self.enviar(urllib.error.URLError('sem rede')).proxima_tentativa_em)
        self.assertIsNotNone(self.enviar(TimeoutError()).proxima_tentativa_em)

    def test_token_recusado_entra_na_fila_pois_pode_ser_corrigido(self):
        self.assertIsNotNone(self.enviar(erro_http(401)).proxima_tentativa_em)

    def test_erro_de_payload_nao_entra_na_fila(self):
        for codigo in (400, 404, 422):
            with self.subTest(codigo=codigo):
                self.assertIsNone(self.enviar(erro_http(codigo)).proxima_tentativa_em)

    def test_sucesso_nao_entra_na_fila(self):
        log = self.enviar(resposta(200))
        self.assertTrue(log.sucesso)
        self.assertIsNone(log.proxima_tentativa_em)

    def test_lembrete_e_teste_ficam_fora_da_fila(self):
        # O lembrete periódico já se repete sozinho; reenviar o antigo geraria duplicidade.
        for evento in ('stock.reminder', 'teste_sistema'):
            with self.subTest(evento=evento):
                self.assertIsNone(self.enviar(erro_http(503), event=evento).proxima_tentativa_em)

    def test_alertas_de_estoque_entram_na_fila_se_o_envio_direto_falhar(self):
        for evento in ('stock.low', 'stock.zero'):
            with self.subTest(evento=evento):
                self.assertIsNotNone(self.enviar(erro_http(503), event=evento).proxima_tentativa_em)

    @override_settings(NOTIFICATION_WEBHOOK_URL='', NOTIFICATION_TOKEN='')
    def test_sem_configuracao_nao_entra_na_fila(self):
        NotificationClient.send(event='nfe.received', audience='purchasing', data={})
        self.assertIsNone(NotificationLog.objects.get().proxima_tentativa_em)

    def test_reenvio_com_sucesso_usa_o_mesmo_event_id(self):
        log = self.enviar(erro_http(503))
        with patch(self.URLOPEN, return_value=resposta(200)) as urlopen:
            resultado = NotificationClient.resend(log)
        self.assertEqual(resultado, 'enviado')
        corpo = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(corpo['event_id'], str(log.event_id))
        log.refresh_from_db()
        self.assertTrue(log.sucesso)
        self.assertEqual((log.tentativas, log.erro), (2, ''))
        self.assertIsNone(log.proxima_tentativa_em)

    def test_nova_falha_volta_para_a_fila_com_espera_maior(self):
        log = self.enviar(erro_http(503))
        agora = timezone.now()
        with patch(self.URLOPEN, side_effect=erro_http(502)):
            resultado = NotificationClient.resend(log, agora=agora)
        self.assertEqual(resultado, 'falhou')
        log.refresh_from_db()
        self.assertEqual(log.tentativas, 2)
        self.assertEqual(log.proxima_tentativa_em, agora + timedelta(minutes=15))

    def test_esgotadas_as_tentativas_sai_da_fila(self):
        log = self.enviar(erro_http(503))
        log.tentativas = MAX_TENTATIVAS - 1
        log.save()
        with patch(self.URLOPEN, side_effect=erro_http(503)):
            resultado = NotificationClient.resend(log)
        self.assertEqual(resultado, 'descartado')
        log.refresh_from_db()
        self.assertEqual(log.tentativas, MAX_TENTATIVAS)
        self.assertIsNone(log.proxima_tentativa_em)
        self.assertFalse(log.sucesso)

    def test_erro_nao_repetivel_no_reenvio_descarta(self):
        log = self.enviar(erro_http(503))
        with patch(self.URLOPEN, side_effect=erro_http(400)):
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        log.refresh_from_db()
        self.assertIsNone(log.proxima_tentativa_em)

    def test_evento_antigo_demais_nao_e_reenviado(self):
        log = self.enviar(erro_http(503))
        NotificationLog.objects.filter(pk=log.pk).update(created_at=timezone.now() - timedelta(hours=25))
        log.refresh_from_db()
        with patch(self.URLOPEN) as urlopen:
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        urlopen.assert_not_called()
        log.refresh_from_db()
        self.assertIn('Expirado', log.erro)
        self.assertIsNone(log.proxima_tentativa_em)

    def test_sem_configuracao_no_reenvio_mantem_na_fila_sem_gastar_tentativa(self):
        log = self.enviar(erro_http(503))
        with override_settings(NOTIFICATION_WEBHOOK_URL='', NOTIFICATION_TOKEN=''):
            with patch(self.URLOPEN) as urlopen:
                self.assertEqual(NotificationClient.resend(log), 'falhou')
        urlopen.assert_not_called()
        log.refresh_from_db()
        self.assertEqual(log.tentativas, 1)
        self.assertIsNotNone(log.proxima_tentativa_em)

    def test_comando_reenvia_so_o_que_esta_no_prazo(self):
        devido = self.enviar(erro_http(503))
        NotificationLog.objects.filter(pk=devido.pk).update(proxima_tentativa_em=timezone.now() - timedelta(minutes=1))
        futuro = self.enviar(erro_http(503))  # próxima tentativa em 5 min: ainda não
        ok = self.enviar(resposta(200))
        saida = StringIO()
        with patch(self.URLOPEN, return_value=resposta(200)) as urlopen:
            call_command('reenviar_notificacoes', stdout=saida)
        self.assertEqual(urlopen.call_count, 1)
        self.assertIn('Pendentes: 1', saida.getvalue())
        devido.refresh_from_db()
        futuro.refresh_from_db()
        ok.refresh_from_db()
        self.assertTrue(devido.sucesso)
        self.assertFalse(futuro.sucesso)
        self.assertEqual(ok.tentativas, 1)

    def test_comando_respeita_o_limite(self):
        for _ in range(3):
            log = self.enviar(erro_http(503))
            NotificationLog.objects.filter(pk=log.pk).update(proxima_tentativa_em=timezone.now() - timedelta(minutes=1))
        with patch(self.URLOPEN, return_value=resposta(200)) as urlopen:
            call_command('reenviar_notificacoes', limite=2, stdout=StringIO())
        self.assertEqual(urlopen.call_count, 2)

    def test_comando_sem_pendencias_nao_faz_nada(self):
        saida = StringIO()
        with patch(self.URLOPEN) as urlopen:
            call_command('reenviar_notificacoes', stdout=saida)
        urlopen.assert_not_called()
        self.assertIn('Pendentes: 0', saida.getvalue())


# ── backup_sqlite ───────────────────────────────────────────────────────────

class BackupSqliteTests(SimpleTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.out = self.dir / 'backups'
        self.db = self.dir / 'origem.sqlite3'
        conn = sqlite3.connect(self.db)
        conn.execute('CREATE TABLE produto (id INTEGER PRIMARY KEY, nome TEXT)')
        conn.executemany('INSERT INTO produto (nome) VALUES (?)', [('Tinta',), ('Papel',), ('Tecido',)])
        conn.commit()
        conn.close()

    def rodar(self, **opcoes):
        falso = SimpleNamespace(DATABASES={'default': {'NAME': str(self.db)}}, BASE_DIR=self.dir)
        saida = StringIO()
        with patch('estoque.management.commands.backup_sqlite.settings', falso):
            call_command('backup_sqlite', output_dir=str(self.out), stdout=saida, stderr=StringIO(), **opcoes)
        return saida.getvalue()

    def backups(self):
        return sorted(self.out.glob('sge_backup_*.tar.gz'))

    def linhas_do_backup(self, arquivo):
        with tarfile.open(arquivo) as tar:
            self.assertEqual(tar.getnames(), ['db.sqlite3'])
            tar.extract('db.sqlite3', self.dir / 'restaurado', filter='data')
        conn = sqlite3.connect(self.dir / 'restaurado' / 'db.sqlite3')
        try:
            return [r[0] for r in conn.execute('SELECT nome FROM produto ORDER BY id')]
        finally:
            conn.close()

    def test_gera_tar_gz_restauravel_sem_deixar_temporario(self):
        self.rodar()
        (arquivo,) = self.backups()
        self.assertEqual(self.linhas_do_backup(arquivo), ['Tinta', 'Papel', 'Tecido'])
        self.assertEqual(list(self.out.glob('db_temp_*')), [])

    def test_inclui_dados_que_ainda_estao_so_no_wal(self):
        escritor = sqlite3.connect(self.db)
        escritor.execute('PRAGMA journal_mode=WAL')
        escritor.execute("INSERT INTO produto (nome) VALUES ('Linha')")
        escritor.commit()  # fica no arquivo -wal enquanto a conexão estiver aberta
        try:
            self.assertTrue(Path(f'{self.db}-wal').exists())
            self.rodar()
        finally:
            escritor.close()
        (arquivo,) = self.backups()
        self.assertEqual(self.linhas_do_backup(arquivo)[-1], 'Linha')

    def test_rotacao_mantem_so_os_mais_recentes(self):
        self.out.mkdir()
        agora = datetime.now().timestamp()
        for i in range(4):
            antigo = self.out / f'sge_backup_2020010{i}_000000.tar.gz'
            antigo.write_bytes(b'x')
            os.utime(antigo, (agora - 1000 + i, agora - 1000 + i))
        self.rodar(keep=2)
        nomes = [b.name for b in self.backups()]
        self.assertEqual(len(nomes), 2)
        self.assertIn('sge_backup_20200103_000000.tar.gz', nomes)  # o mais novo dos antigos
        self.assertNotIn('sge_backup_20200100_000000.tar.gz', nomes)

    def test_keep_zero_nao_apaga_nada(self):
        self.out.mkdir()
        for i in range(3):
            (self.out / f'sge_backup_2020010{i}_000000.tar.gz').write_bytes(b'x')
        self.rodar(keep=0)
        self.assertEqual(len(self.backups()), 4)

    def test_banco_inexistente_da_erro_claro(self):
        self.db.unlink()
        with self.assertRaisesMessage(CommandError, 'não encontrado'):
            self.rodar()
        self.assertEqual(self.backups(), [])

    def test_banco_corrompido_nao_deixa_lixo_nem_apaga_backups_antigos(self):
        self.out.mkdir()
        bom = self.out / 'sge_backup_20200101_000000.tar.gz'
        bom.write_bytes(b'backup anterior')
        self.db.write_bytes(b'isto nao e um banco sqlite' * 50)
        with self.assertRaises(sqlite3.DatabaseError):
            self.rodar(keep=1)
        self.assertEqual(self.backups(), [bom])
        self.assertEqual(bom.read_bytes(), b'backup anterior')
        self.assertEqual(list(self.out.glob('db_temp_*')), [])


# ── sync_omie ───────────────────────────────────────────────────────────────

class SyncOmieTests(TestCase):
    CLIENTE = 'estoque.management.commands.sync_omie.OmieClient'
    NOTIFICAR = 'estoque.management.commands.sync_omie.notify_nfe_received'

    def nota(self, id_receb, numero, fornecedor='Forn A'):
        return {'id_receb': id_receb, 'numero_nfe': numero, 'fornecedor_nome': fornecedor,
                'valor_total': 100, 'chave_nfe': f'chave{id_receb}'}

    def rodar(self, notas=None, **opcoes):
        with patch(self.CLIENTE) as cliente, patch(self.NOTIFICAR) as notificar:
            cliente.return_value.listar_recebimentos_fornecedores_periodo.return_value = {'notas': notas or []}
            saida, erro = StringIO(), StringIO()
            call_command('sync_omie', stdout=saida, stderr=erro, **opcoes)
        return SimpleNamespace(cliente=cliente, notificar=notificar, saida=saida.getvalue(), erro=erro.getvalue())

    def test_desativada_na_configuracao_nao_consulta_a_omie(self):
        ConfiguracaoOmie.objects.create(app_key='k', app_secret='s', auto_sync_ativo=False)
        r = self.rodar([self.nota(1, '10')])
        r.cliente.assert_not_called()
        self.assertIn('desativada', r.saida)

    def test_forcar_ignora_a_desativacao(self):
        ConfiguracaoOmie.objects.create(app_key='k', app_secret='s', auto_sync_ativo=False)
        r = self.rodar([self.nota(1, '10')], forcar=True)
        r.cliente.assert_called_once()
        self.assertIn('Sincronização concluída', r.saida)

    def test_sem_configuracao_salva_roda_normalmente(self):
        self.assertIn('Sincronização concluída', self.rodar([]).saida)

    def test_periodo_consultado_respeita_dias(self):
        r = self.rodar([], dias=5)
        kwargs = r.cliente.return_value.listar_recebimentos_fornecedores_periodo.call_args.kwargs
        hoje = datetime.now(ZoneInfo('America/Sao_Paulo')).date()
        self.assertEqual(kwargs['dt_inicio'], (hoje - timedelta(days=5)).strftime('%d/%m/%Y'))
        self.assertEqual(kwargs['dt_fim'], hoje.strftime('%d/%m/%Y'))
        self.assertTrue(kwargs['apenas_fornecedores'])
        self.assertTrue(kwargs['incluir_detalhes'])

    def test_notifica_so_notas_novas_e_ainda_nao_notificadas(self):
        ImportacaoNFe.objects.create(n_cod_nota_ent=1, numero_nfe='10')           # já importada
        NotificationLog.objects.create(                                           # já notificada
            event='nfe.received', event_id=uuid.uuid4(), severity='info', audience='purchasing', sucesso=True,
            payload={'data': {'numero_nfe': '20', 'fornecedor': 'Forn A'}},
        )
        cfg = ConfiguracaoOmie.objects.create(app_key='k', app_secret='s')
        r = self.rodar([self.nota(1, '10'), self.nota(2, '20'), self.nota(3, '30')])
        r.notificar.assert_called_once()
        self.assertEqual(r.notificar.call_args.kwargs['numero_nfe'], '30')
        cfg.refresh_from_db()
        self.assertIsNotNone(cfg.ultimo_sync_em)
        self.assertEqual(cfg.ultimo_sync_status, '3 NF-e consultadas (2 nova(s) pendente(s))')
        self.assertIn('Novas pendentes: 2', r.saida)

    def test_falha_ao_notificar_nao_interrompe_a_sincronizacao(self):
        cfg = ConfiguracaoOmie.objects.create(app_key='k', app_secret='s')
        with patch(self.CLIENTE) as cliente, patch(self.NOTIFICAR, side_effect=RuntimeError('n8n fora')):
            cliente.return_value.listar_recebimentos_fornecedores_periodo.return_value = {'notas': [self.nota(5, '50')]}
            saida = StringIO()
            with self.assertLogs('estoque.management.commands.sync_omie', level='WARNING'):
                call_command('sync_omie', stdout=saida)
        cfg.refresh_from_db()
        self.assertIsNotNone(cfg.ultimo_sync_em)
        self.assertIn('Sincronização concluída', saida.getvalue())

    def _falha(self, excecao):
        cfg = ConfiguracaoOmie.objects.create(app_key='k', app_secret='s')
        saida, erro = StringIO(), StringIO()
        with patch(self.CLIENTE, side_effect=excecao):
            call_command('sync_omie', stdout=saida, stderr=erro)
        cfg.refresh_from_db()
        self.assertIsNone(cfg.ultimo_sync_em)  # falha não marca como sincronizado
        return erro.getvalue()

    def test_credencial_ausente_e_reportada_sem_quebrar(self):
        self.assertIn('Credenciais Omie não configuradas', self._falha(OmieConfigError('sem chave')))

    def test_erro_da_api_e_reportado_com_codigo(self):
        self.assertIn('[SOAP-ENV:Client-102]', self._falha(OmieAPIError('SOAP-ENV:Client-102', 'inválida')))

    def test_erro_inesperado_e_reportado_e_registrado(self):
        with self.assertLogs('estoque.management.commands.sync_omie', level='ERROR'):
            self.assertIn('Falha inesperada', self._falha(RuntimeError('bug')))


# ── Fechamento mensal ───────────────────────────────────────────────────────

class FechamentoServicoTests(TestCase):
    def setUp(self):
        self.usuario = User.objects.create_user('fechador', password='x')
        self.forn = Fornecedor.objects.create(nome='Fornecedor Alfa')
        self.cat = Categoria.objects.create(nome='Categoria de Teste do Fechamento', cor='#112233')
        self.papel = Produto.objects.create(
            descricao='Papel Teste', tipo_produto='PAPEL', quantidade_base=Decimal('40'), estoque_minimo=Decimal('10'),
            preco_custo=Decimal('2.50'), preco_venda=Decimal('4.00'), categoria=self.cat, fornecedor=self.forn,
            metros_por_rolo=Decimal('50'),
        )
        self.solto = Produto.objects.create(descricao='Item Solto', quantidade_base=Decimal('3'))

    def fechar(self, inicio=date(2026, 1, 1), fim=date(2026, 1, 31), **kw):
        return criar_fechamento_periodo(data_inicio=inicio, data_fim=fim, usuario=self.usuario, **kw)

    def test_congela_saldo_precos_e_nomes_de_todos_os_produtos(self):
        f = self.fechar(observacao='Janeiro')
        self.assertEqual(f.itens.count(), 2)
        item = f.itens.get(descricao='Papel Teste')
        self.assertEqual((item.quantidade, item.preco_custo, item.preco_venda),
                         (Decimal('40.00'), Decimal('2.50'), Decimal('4.00')))
        self.assertEqual((item.categoria_nome, item.fornecedor_nome, item.tipo_produto, item.unidade_medida),
                         ('Categoria de Teste do Fechamento', 'Fornecedor Alfa', 'PAPEL', 'M'))
        solto = f.itens.get(descricao='Item Solto')
        self.assertEqual((solto.categoria_nome, solto.fornecedor_nome, solto.preco_custo), ('', '', None))

    def test_snapshot_nao_muda_quando_o_produto_muda_ou_e_excluido(self):
        f = self.fechar()
        self.papel.descricao = 'Papel Renomeado'
        self.papel.quantidade_base = Decimal('1')
        self.papel.preco_custo = Decimal('99')
        self.papel.save()
        self.forn.delete()
        item = f.itens.get(descricao='Papel Teste')
        self.assertEqual((item.quantidade, item.preco_custo, item.fornecedor_nome),
                         (Decimal('40.00'), Decimal('2.50'), 'Fornecedor Alfa'))
        self.papel.delete()
        item.refresh_from_db()
        self.assertIsNone(item.produto)
        self.assertEqual(item.descricao, 'Papel Teste')

    def test_periodo_duplicado_e_recusado(self):
        self.fechar()
        with self.assertRaisesMessage(ValidationError, 'Já existe um fechamento'):
            self.fechar()
        self.assertEqual(FechamentoMensal.objects.count(), 1)

    def test_periodo_invalido_e_recusado(self):
        with self.assertRaises(ValidationError):
            self.fechar(inicio=date(2026, 2, 1), fim=date(2026, 1, 1))
        with self.assertRaises(ValidationError):
            criar_fechamento_periodo(data_inicio=None, data_fim=date(2026, 1, 1), usuario=self.usuario)
        self.assertEqual(FechamentoMensal.objects.count(), 0)

    def test_referencia_mensal_so_para_mes_completo(self):
        self.assertEqual(self.fechar().referencia_mes_ano, '01/2026')
        self.assertIsNone(self.fechar(inicio=date(2026, 2, 1), fim=date(2026, 2, 15)).referencia_mes_ano)

    def test_registra_auditoria(self):
        f = self.fechar()
        log = LogAcao.objects.get(modelo='FechamentoMensal', objeto_id=f.id)
        self.assertEqual((log.usuario, log.acao), (self.usuario, 'CRIAR'))

    def test_falha_no_meio_nao_deixa_fechamento_pela_metade(self):
        with patch('estoque.services.fechamentos.ItemFechamento.objects.bulk_create', side_effect=RuntimeError('disco')):
            with self.assertRaises(RuntimeError):
                self.fechar()
        self.assertEqual(FechamentoMensal.objects.count(), 0)
        self.assertEqual(ItemFechamento.objects.count(), 0)
        self.assertTrue(self.fechar().pk)  # o período continua livre


class FechamentoApiTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.admin = User.objects.create_superuser('admin_f', password='x')
        self.operador = User.objects.create_user('operador_f', password='x')
        self.operador.groups.add(Group.objects.get_or_create(name='Operador')[0])
        self.leitor = User.objects.create_user('leitor_f', password='x')
        self.leitor.groups.add(Group.objects.get_or_create(name='Leitura')[0])
        Produto.objects.create(descricao='Papel Teste', quantidade_base=Decimal('5'), preco_custo=Decimal('2'))

    def realizar(self, corpo, **extra):
        return self.client.post(reverse('api_v1:fechamentos_realizar'),
                                corpo if isinstance(corpo, str) else json.dumps(corpo),
                                content_type='application/json', **extra)

    def periodo(self, **extra):
        return {'data_inicio': '2026-03-01', 'data_fim': '2026-03-31', **extra}

    def test_exige_login(self):
        self.assertEqual(self.realizar(self.periodo()).status_code, 302)

    def test_leitura_nao_realiza_fechamento(self):
        self.client.force_login(self.leitor)
        self.assertEqual(self.realizar(self.periodo()).status_code, 403)
        self.assertEqual(FechamentoMensal.objects.count(), 0)

    def test_operador_realiza_fechamento(self):
        self.client.force_login(self.operador)
        r = self.realizar(self.periodo(observacao='  Março  '))
        self.assertEqual(r.status_code, 200)
        f = FechamentoMensal.objects.get(pk=r.json()['id'])
        self.assertEqual((f.observacao, f.usuario, f.itens.count()), ('Março', self.operador, 1))

    def test_metodo_json_e_datas_invalidos(self):
        self.client.force_login(self.operador)
        self.assertEqual(self.client.get(reverse('api_v1:fechamentos_realizar')).status_code, 405)
        self.assertEqual(self.realizar('{nao-json').status_code, 400)
        r = self.realizar({'data_inicio': '31/03/2026', 'data_fim': '2026-03-31'})
        self.assertEqual((r.status_code, r.json()['codigo']), (400, 'VALIDACAO'))
        r = self.realizar({'data_inicio': '2026-04-01', 'data_fim': '2026-03-01'})
        self.assertEqual((r.status_code, r.json()['codigo']), (400, 'VALIDACAO'))

    def test_periodo_duplicado_devolve_codigo_proprio(self):
        self.client.force_login(self.operador)
        self.realizar(self.periodo())
        r = self.realizar(self.periodo())
        self.assertEqual((r.status_code, r.json()['codigo']), (400, 'FECHAMENTO_DUPLICADO'))
        self.assertEqual(FechamentoMensal.objects.count(), 1)

    def test_revisar_avisa_periodo_duplicado_e_datas_ruins(self):
        self.client.force_login(self.operador)
        url = reverse('api_v1:fechamentos_revisar')
        ok = self.client.get(url, {'data_inicio': '2026-03-01', 'data_fim': '2026-03-31'})
        self.assertTrue(ok.json()['ok'])
        self.assertFalse(ok.json()['resumo']['duplicado'])
        self.realizar(self.periodo())
        dup = self.client.get(url, {'data_inicio': '2026-03-01', 'data_fim': '2026-03-31'})
        self.assertTrue(dup.json()['resumo']['duplicado'])  # a tela usa esta marca para avisar
        ruim = self.client.get(url, {'data_inicio': 'ontem', 'data_fim': '2026-03-31'})
        self.assertEqual(ruim.status_code, 400)

    def test_excluir_exige_admin_post_e_existencia(self):
        self.client.force_login(self.operador)
        self.realizar(self.periodo())
        f = FechamentoMensal.objects.get()
        url = reverse('api_v1:fechamentos_excluir', kwargs={'id': f.id})
        self.assertEqual(self.client.post(url).status_code, 403)
        self.client.force_login(self.admin)
        self.assertEqual(self.client.get(url).status_code, 405)
        self.assertEqual(self.client.post(reverse('api_v1:fechamentos_excluir', kwargs={'id': 99999})).status_code, 404)
        self.assertTrue(FechamentoMensal.objects.filter(pk=f.pk).exists())

    def test_admin_exclui_com_itens_auditoria_e_libera_o_periodo(self):
        self.client.force_login(self.admin)
        self.realizar(self.periodo())
        f = FechamentoMensal.objects.get()
        r = self.client.post(reverse('api_v1:fechamentos_excluir', kwargs={'id': f.id}))
        self.assertEqual(r.status_code, 200)
        self.assertEqual((FechamentoMensal.objects.count(), ItemFechamento.objects.count()), (0, 0))
        self.assertTrue(LogAcao.objects.filter(acao='EXCLUIR', modelo='FechamentoMensal').exists())
        self.assertEqual(self.realizar(self.periodo()).status_code, 200)

    def test_exportar_xlsx_traz_cabecalho_e_itens(self):
        self.client.force_login(self.operador)
        self.realizar(self.periodo())
        f = FechamentoMensal.objects.get()
        r = self.client.get(reverse('api_v1:fechamentos_exportar', kwargs={'id': f.id}))
        self.assertEqual(r.status_code, 200)
        self.assertIn('spreadsheetml', r['Content-Type'])
        ws = openpyxl.load_workbook(BytesIO(r.content)).active
        self.assertIn('Fechamento de Estoque', ws['A1'].value)
        self.assertIn('01/03/2026 a 31/03/2026', ws['A1'].value)
        valores = [c for linha in ws.iter_rows(values_only=True) for c in linha if c is not None]
        self.assertIn('Papel Teste', valores)

    def test_exportar_fechamento_inexistente_da_404(self):
        self.client.force_login(self.operador)
        self.assertEqual(self.client.get(reverse('api_v1:fechamentos_exportar', kwargs={'id': 99999})).status_code, 404)


# ── Alertas de estoque pela fila (outbox) ───────────────────────────────────

@override_settings(**WEBHOOK)
class FilaAlertaEstoqueTests(TestCase):
    URLOPEN = 'notifications.client.urllib.request.urlopen'

    def setUp(self):
        from decimal import Decimal
        from estoque.models import Produto

        self.produto = Produto.objects.create(
            descricao='Papel A', tipo_produto='OUTRO', unidade_medida='UN',
            quantidade_base=Decimal('5'), estoque_minimo=Decimal('10'),
        )

    def enfileirar(self, event='stock.low', produto_id=None, audience='compras'):
        NotificationClient.enfileirar(
            event=event, audience=audience, severity='warning',
            data={'product_id': produto_id or self.produto.pk, 'product': 'Papel A'},
        )
        return NotificationLog.objects.latest('created_at')

    def test_enfileirar_nao_chama_o_webhook_e_fica_pronto_para_o_worker(self):
        with patch(self.URLOPEN) as urlopen:
            log = self.enfileirar()
        urlopen.assert_not_called()
        self.assertEqual((log.sucesso, log.tentativas), (False, 0))
        self.assertLessEqual(log.proxima_tentativa_em, timezone.now())

    def test_worker_envia_o_alerta_enfileirado(self):
        log = self.enfileirar()
        with patch(self.URLOPEN, return_value=resposta(200)):
            self.assertEqual(NotificationClient.resend(log), 'enviado')
        log.refresh_from_db()
        self.assertTrue(log.sucesso)
        self.assertEqual(log.tentativas, 1)
        self.assertIsNone(log.proxima_tentativa_em)

    def test_falha_do_envio_reagenda_em_5_minutos(self):
        log = self.enfileirar()
        antes = timezone.now()
        with patch(self.URLOPEN, side_effect=erro_http(503)):
            self.assertEqual(NotificationClient.resend(log), 'falhou')
        log.refresh_from_db()
        self.assertGreaterEqual(log.proxima_tentativa_em, antes + timedelta(minutes=5))

    def test_estoque_reposto_descarta_o_alerta_sem_enviar(self):
        from decimal import Decimal

        log = self.enfileirar()
        self.produto.quantidade_base = Decimal('50')
        self.produto.save(update_fields=['quantidade_base'])
        with patch(self.URLOPEN) as urlopen:
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        urlopen.assert_not_called()
        log.refresh_from_db()
        self.assertIn('reposto', log.erro)
        self.assertIsNone(log.proxima_tentativa_em)

    def test_zerado_com_saldo_acima_de_zero_nao_vale_mais(self):
        from decimal import Decimal

        log = self.enfileirar(event='stock.zero')
        self.produto.quantidade_base = Decimal('4')
        self.produto.save(update_fields=['quantidade_base'])
        with patch(self.URLOPEN) as urlopen:
            self.assertEqual(NotificationClient.resend(log), 'descartado')  # zero não vale mais
        urlopen.assert_not_called()

    def test_produto_apagado_descarta_o_alerta(self):
        log = self.enfileirar(produto_id=999999)
        with patch(self.URLOPEN) as urlopen:
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        urlopen.assert_not_called()

    def test_alerta_expira_em_2_horas_e_libera_o_lembrete_periodico(self):
        from notifications.models import StockAlertState

        StockAlertState.objects.create(product_id=self.produto.pk, status='BAIXO', last_sent_at=timezone.now())
        log = self.enfileirar()
        NotificationLog.objects.filter(pk=log.pk).update(created_at=timezone.now() - timedelta(hours=3))
        log.refresh_from_db()
        with patch(self.URLOPEN) as urlopen:
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        urlopen.assert_not_called()
        # sem o controle, o próximo lembrete volta a avisar sobre o produto
        self.assertFalse(StockAlertState.objects.filter(product_id=self.produto.pk).exists())

    def test_erro_definitivo_libera_o_lembrete_periodico(self):
        from notifications.models import StockAlertState

        StockAlertState.objects.create(product_id=self.produto.pk, status='BAIXO', last_sent_at=timezone.now())
        log = self.enfileirar()
        with patch(self.URLOPEN, side_effect=erro_http(400)):
            self.assertEqual(NotificationClient.resend(log), 'descartado')
        self.assertFalse(StockAlertState.objects.filter(product_id=self.produto.pk).exists())

    def test_comando_envia_os_alertas_pendentes(self):
        self.enfileirar()
        self.enfileirar(audience='diretoria')
        saida = StringIO()
        with patch(self.URLOPEN, return_value=resposta(200)):
            call_command('reenviar_notificacoes', stdout=saida)
        self.assertEqual(NotificationLog.objects.filter(sucesso=True).count(), 2)
        self.assertIn('enviados: 2', saida.getvalue())

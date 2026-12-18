import calendar
from decimal import Decimal, InvalidOperation
from functools import partial

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models, transaction

from .fields import EncryptedCharField


class Categoria(models.Model):
    nome = models.CharField(max_length=100, unique=True)
    descricao = models.TextField(blank=True, default='')
    cor = models.CharField(max_length=7, default='#6c757d', help_text='Cor em hex, ex: #ff5733')

    class Meta:
        ordering = ['nome']
        verbose_name = 'Categoria'
        verbose_name_plural = 'Categorias'

    def __str__(self):
        return self.nome


class Fornecedor(models.Model):
    nome = models.CharField(max_length=200)
    cnpj = models.CharField(max_length=18, blank=True, default='', verbose_name='CNPJ')
    email = models.EmailField(blank=True, default='')
    telefone = models.CharField(max_length=20, null=True, blank=True)
    observacao = models.TextField(blank=True, default='')
    prazo_entrega_dias = models.PositiveSmallIntegerField(
        default=7,
        verbose_name='Prazo de entrega (dias)',
        help_text='Tempo entre o pedido e a chegada do material; define a urgência da reposição.',
    )

    class Meta:
        ordering = ['nome']

    def __str__(self):
        return self.nome

class Produto(models.Model):
    TIPO_PRODUTO_CHOICES = [
        ('TECIDO', 'Tecido'),
        ('PAPEL', 'Papel'),
        ('TINTA', 'Tinta'),
        ('AVIAMENTO', 'Aviamento'),
        ('OUTRO', 'Outro'),
    ]

    TIPO_TINTA_CHOICES = [
        ('SUBLIMACAO', 'Sublimação'),
        ('SOLVENTE', 'Solvente'),
        ('N/A', 'Não se aplica'),
    ]

    COR_CHOICES = [
        ('CYAN', 'Cyan'),
        ('MAGENTA', 'Magenta'),
        ('YELLOW', 'Yellow'),
        ('BLACK', 'Black (Preto)'),
        ('LIGHT_CYAN', 'Light Cyan'),
        ('LIGHT_MAGENTA', 'Light Magenta'),
        ('BRANCO', 'Branco'),
        ('INCOLOR', 'Incolor/N/A'),
    ]

    UNIDADE_MEDIDA_CHOICES = [
        ('UN', 'Unidade (un)'),
        ('M', 'Metros (m)'),
        ('KG', 'Quilogramas (kg)'),
        ('L', 'Litros (L)'),
        ('RL', 'Rolo (rl)'),
        ('CX', 'Caixa (cx)'),
        ('PC', 'Peça (pc)'),
        ('G', 'Gramas (g)'),
        ('ML', 'Mililitros (ml)'),
        ('OUTRO', 'Outro'),
    ]

    tipo_produto = models.CharField(max_length=20, choices=TIPO_PRODUTO_CHOICES, default='OUTRO')
    unidade_medida = models.CharField(max_length=10, choices=UNIDADE_MEDIDA_CHOICES, default='UN', verbose_name="Unidade de Medida")
    descricao = models.CharField(max_length=255, verbose_name="Descrição do Material")
    categoria = models.ForeignKey(
        'Categoria', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='produtos'
    )
    fornecedor = models.ForeignKey(Fornecedor, on_delete=models.SET_NULL, null=True, blank=True)

    quantidade_base = models.DecimalField(
        max_digits=10, decimal_places=2, default=0.00,
        verbose_name="Quantidade Base (Metros ou Litros)"
    )

    metros_por_rolo = models.DecimalField(
        max_digits=8, decimal_places=2, null=True, blank=True,
        help_text="Se vendido em rolo, quantos metros tem um rolo padrão?"
    )

    tipo_tinta = models.CharField(max_length=20, choices=TIPO_TINTA_CHOICES, default='N/A')
    cor_tinta = models.CharField(max_length=20, choices=COR_CHOICES, default='INCOLOR')
    litros_por_vidro = models.DecimalField(
        max_digits=6, decimal_places=2, null=True, blank=True,
        help_text="Quantos litros vem em um vidro/garrafa padrão?"
    )

    preco_custo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True, default=None)
    preco_venda = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True, default=None)
    estoque_minimo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True, default=None)
    reservado = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    lote_minimo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=['tipo_produto', 'descricao'], name='produto_tipo_desc_idx'),
            models.Index(fields=['quantidade_base', 'estoque_minimo'], name='produto_saldo_min_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantidade_base__gte=0),
                name='produto_quantidade_base_nao_negativa',
            ),
            models.CheckConstraint(
                condition=models.Q(preco_custo__isnull=True) | models.Q(preco_custo__gte=0),
                name='produto_preco_custo_nao_negativo',
            ),
            models.CheckConstraint(
                condition=models.Q(preco_venda__isnull=True) | models.Q(preco_venda__gte=0),
                name='produto_preco_venda_nao_negativo',
            ),
            models.CheckConstraint(
                condition=models.Q(estoque_minimo__isnull=True) | models.Q(estoque_minimo__gte=0),
                name='produto_estoque_minimo_nao_negativo',
            ),
            models.CheckConstraint(
                condition=models.Q(metros_por_rolo__isnull=True) | models.Q(metros_por_rolo__gt=0),
                name='produto_metros_rolo_positivo',
            ),
            models.CheckConstraint(
                condition=models.Q(litros_por_vidro__isnull=True) | models.Q(litros_por_vidro__gt=0),
                name='produto_litros_vidro_positivo',
            ),
        ]

    def __str__(self):
        if self.tipo_produto == 'TINTA':
            return f"Tinta {self.get_tipo_tinta_display()} - {self.get_cor_tinta_display()} ({self.descricao})"
        return f"{self.get_tipo_produto_display()} - {self.descricao}"

    @property
    def quantidade_rolos_estimada(self):
        if self.tipo_produto in ['TECIDO', 'PAPEL'] and self.metros_por_rolo and self.metros_por_rolo > 0:
            return round(self.quantidade_base / self.metros_por_rolo, 2)
        return 0

    @property
    def quantidade_vidros_estimada(self):
        if self.tipo_produto == 'TINTA' and self.litros_por_vidro and self.litros_por_vidro > 0:
            return round(self.quantidade_base / self.litros_por_vidro, 2)
        return 0

    @property
    def unidade_base_codigo(self):
        from .services.units import unidade_base_codigo
        return unidade_base_codigo(self)

    @property
    def unidade_simbolo(self):
        from .services.units import unidade_simbolo
        return unidade_simbolo(self)

    @property
    def quantidade_formatada(self):
        from .services.units import formatar_quantidade_produto
        return formatar_quantidade_produto(self)

    @property
    def status_estoque(self):
        from .services.estoque_status import classificar_estoque
        return classificar_estoque(self).codigo

    @property
    def cor_tinta_hex(self):
        colors = {
            'BLACK': '#111111', 'YELLOW': '#f5c400', 'MAGENTA': '#e0115f',
            'CYAN': '#00b4d8', 'LIGHT_CYAN': '#90e0ef', 'LIGHT_MAGENTA': '#f4a7c3',
            'BRANCO': '#f8f9fa', 'INCOLOR': '#dee2e6',
        }
        return colors.get(self.cor_tinta, '#dee2e6')

    @property
    def lucro(self):
        if self.preco_venda is not None and self.preco_custo is not None:
            return self.preco_venda - self.preco_custo
        return None

    @property
    def margem_lucro(self):
        l = self.lucro
        if l is not None and self.preco_custo and self.preco_custo > 0:
            return round((l / self.preco_custo) * 100, 1)
        return None

    @property
    def porcentagem_estoque_minimo(self):
        if self.estoque_minimo and self.estoque_minimo > 0:
            return min(float(round((self.quantidade_base / self.estoque_minimo) * 100, 1)), 100)
        return 0




class Movimentacao(models.Model):
    TIPO_CHOICES = [
        ('ENTRADA', 'Entrada'),
        ('SAIDA', 'Saída'),
    ]

    MOTIVO_CHOICES = [
        ('PRODUCAO', 'Uso em Produção / Consumo'),
        ('AVARIA', 'Avaria / Defeito / Perda'),
        ('VENCIMENTO', 'Vencimento / Descarte'),
        ('AJUSTE', 'Ajuste de Inventário'),
        ('COMPRA', 'Compra / Reposição'),
        ('DEVOLUCAO', 'Devolução'),
        ('OUTRO', 'Outro'),
    ]

    produto = models.ForeignKey(Produto, on_delete=models.CASCADE, related_name='movimentacoes')
    usuario = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    tipo = models.CharField(max_length=7, choices=TIPO_CHOICES)
    motivo = models.CharField(max_length=20, choices=MOTIVO_CHOICES, blank=True, default='', verbose_name='Motivo')
    quantidade = models.DecimalField(max_digits=10, decimal_places=2)
    data = models.DateTimeField(auto_now_add=True)
    observacao = models.CharField(max_length=255, blank=True, default='')

    class Meta:
        indexes = [
            models.Index(fields=['-data'], name='movimentacao_data_idx'),
            models.Index(fields=['tipo', '-data'], name='movimentacao_tipo_data_idx'),
            models.Index(fields=['produto', '-data'], name='movimentacao_produto_data_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantidade__gt=0),
                name='movimentacao_quantidade_positiva',
            ),
            models.CheckConstraint(
                condition=models.Q(tipo__in=['ENTRADA', 'SAIDA']),
                name='movimentacao_tipo_valido',
            ),
        ]

    def _normalizar_quantidade(self):
        try:
            quantidade = Decimal(str(self.quantidade))
        except (InvalidOperation, TypeError, ValueError):
            raise ValidationError('Quantidade inválida.')

        if not quantidade.is_finite() or quantidade <= 0:
            raise ValidationError('Quantidade deve ser maior que zero.')

        return quantidade

    def clean(self):
        super().clean()
        if self.tipo not in dict(self.TIPO_CHOICES):
            raise ValidationError({'tipo': 'Tipo de movimentação inválido.'})
        self.quantidade = self._normalizar_quantidade()

        if self.pk:
            anterior = type(self).objects.only(
                'produto_id', 'usuario_id', 'tipo', 'quantidade', 'data', 'observacao', 'motivo'
            ).get(pk=self.pk)
            campos_imutaveis = ('produto_id', 'usuario_id', 'tipo', 'quantidade', 'data', 'observacao', 'motivo')
            if any(getattr(anterior, campo) != getattr(self, campo) for campo in campos_imutaveis):
                raise ValidationError('Movimentações são imutáveis; registre um estorno ou uma nova movimentação.')

    def save(self, *args, **kwargs):
        self.quantidade = self._normalizar_quantidade()
        if self.tipo not in dict(self.TIPO_CHOICES):
            raise ValidationError('Tipo de movimentação inválido.')
        if self.pk:
            anterior = type(self).objects.only(
                'produto_id', 'usuario_id', 'tipo', 'quantidade', 'data', 'observacao', 'motivo'
            ).get(pk=self.pk)
            campos_imutaveis = ('produto_id', 'usuario_id', 'tipo', 'quantidade', 'data', 'observacao', 'motivo')
            if any(getattr(anterior, campo) != getattr(self, campo) for campo in campos_imutaveis):
                raise ValidationError('Movimentações são imutáveis; registre um estorno ou uma nova movimentação.')
            super().save(*args, **kwargs)
            return
        if not self.pk:
            with transaction.atomic():
                produto = Produto.objects.select_for_update().get(pk=self.produto.pk)
                saldo_anterior = produto.quantidade_base
                if self.tipo == 'ENTRADA':
                    produto.quantidade_base += self.quantidade
                elif self.tipo == 'SAIDA':
                    if produto.quantidade_base < self.quantidade:
                        raise ValidationError(
                            f'Quantidade indisponível em estoque. '
                            f'Disponível: {produto.quantidade_base}, solicitado: {self.quantidade}'
                        )
                    produto.quantidade_base -= self.quantidade
                produto.save(update_fields=['quantidade_base'])
                self.produto = produto
                super().save(*args, **kwargs)
                from notifications.events import notify_stock_threshold_crossed

                transaction.on_commit(partial(
                    notify_stock_threshold_crossed,
                    product_id=produto.pk,
                    product=produto.descricao,
                    previous_stock=saldo_anterior,
                    current_stock=produto.quantidade_base,
                    minimum_stock=produto.estoque_minimo,
                    unit=produto.unidade_base_codigo,
                    moved_by=(self.usuario.get_full_name() or self.usuario.get_username()) if self.usuario else None,
                    movement_type=self.tipo,
                    movement_quantity=self.quantidade,
                ))
            return

    def delete(self, *args, **kwargs):
        if not getattr(self, '_permitir_exclusao_interna', False):
            raise ValidationError('Movimentações não podem ser excluídas; registre um estorno.')
        return super().delete(*args, **kwargs)

    def __str__(self):
        return f'{self.get_tipo_display()} - {self.produto.descricao} ({self.quantidade})'


class HistoricoPreco(models.Model):
    produto = models.ForeignKey(Produto, on_delete=models.CASCADE, related_name='historico_precos')
    preco_custo_antigo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    preco_custo_novo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    preco_venda_antigo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    preco_venda_novo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    data = models.DateTimeField(auto_now_add=True)
    usuario = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)

    class Meta:
        ordering = ['-data']
        indexes = [
            models.Index(fields=['produto', '-data'], name='histpreco_produto_data_idx'),
        ]

    def __str__(self):
        return f'[{self.data:%d/%m/%Y %H:%M}] {self.produto.descricao}'


class OrdemCompra(models.Model):
    entrega_prevista = models.DateField(null=True, blank=True)
    STATUS_CHOICES = [
        ('PENDENTE', 'Pendente'),
        ('APROVADA', 'Aprovada'),
        ('RECEBIDA', 'Recebida'),
        ('CANCELADA', 'Cancelada'),
    ]

    fornecedor = models.ForeignKey(Fornecedor, on_delete=models.SET_NULL, null=True, blank=True)
    data_criacao = models.DateTimeField(auto_now_add=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDENTE')
    observacao = models.TextField(blank=True, default='')

    class Meta:
        ordering = ['-data_criacao']
        indexes = [
            models.Index(fields=['status', '-data_criacao'], name='ordemcompra_status_data_idx'),
        ]

    def __str__(self):
        return f'Ordem #{self.id} - {self.get_status_display()}'


class ItemOrdemCompra(models.Model):
    ordem = models.ForeignKey(OrdemCompra, on_delete=models.CASCADE, related_name='itens')
    produto = models.ForeignKey(Produto, on_delete=models.CASCADE)
    quantidade = models.DecimalField(max_digits=10, decimal_places=2)
    preco_unitario = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self):
        return f'{self.produto.descricao} x {self.quantidade}'


class LogAcao(models.Model):
    ACAO_CHOICES = [
        ('CRIAR', 'Criação'),
        ('EDITAR', 'Edição'),
        ('EXCLUIR', 'Exclusão'),
        ('ENTRADA', 'Entrada Estoque'),
        ('SAIDA', 'Saída Estoque'),
        ('APROVAR', 'Aprovação'),
        ('CANCELAR', 'Cancelamento'),
        ('RECEBER', 'Recebimento'),
    ]

    usuario = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    acao = models.CharField(max_length=20, choices=ACAO_CHOICES)
    descricao = models.CharField(max_length=500)
    modelo = models.CharField(max_length=50, blank=True, default='')
    objeto_id = models.PositiveIntegerField(null=True, blank=True)
    data = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=['-data'], name='logacao_data_idx'),
            models.Index(fields=['acao', '-data'], name='logacao_acao_data_idx'),
        ]
        ordering = ['-data']

    def __str__(self):
        return f'[{self.data:%d/%m/%Y %H:%M}] {self.usuario} - {self.acao}: {self.descricao[:50]}'


class FechamentoMensal(models.Model):
    data_fechamento = models.DateTimeField(auto_now_add=True)
    usuario = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    data_inicio = models.DateField()
    data_fim = models.DateField()
    referencia_mes_ano = models.CharField(
        max_length=7,
        unique=True,
        null=True,
        blank=True,
        help_text='Referência legada MM/AAAA, preenchida para períodos mensais completos.',
    )
    observacao = models.TextField(blank=True, default='')

    class Meta:
        ordering = ['-data_fechamento']
        constraints = [
            models.UniqueConstraint(
                fields=['data_inicio', 'data_fim'],
                name='fechamento_periodo_unico',
            ),
            models.CheckConstraint(
                condition=models.Q(data_fim__gte=models.F('data_inicio')),
                name='fechamento_periodo_datas_validas',
            ),
        ]

    def clean(self):
        super().clean()
        if self.data_inicio and self.data_fim and self.data_inicio > self.data_fim:
            raise ValidationError({'data_fim': 'A data final deve ser igual ou posterior à data inicial.'})

    def save(self, *args, **kwargs):
        if self.data_inicio and self.data_fim and self.data_inicio > self.data_fim:
            raise ValidationError('A data final deve ser igual ou posterior à data inicial.')
        if self.data_inicio and self.data_fim:
            ultimo_dia = calendar.monthrange(self.data_inicio.year, self.data_inicio.month)[1]
            periodo_mensal_completo = (
                self.data_inicio.day == 1
                and self.data_fim.year == self.data_inicio.year
                and self.data_fim.month == self.data_inicio.month
                and self.data_fim.day == ultimo_dia
            )
            if periodo_mensal_completo:
                self.referencia_mes_ano = self.data_inicio.strftime('%m/%Y')
            else:
                self.referencia_mes_ano = None
        super().save(*args, **kwargs)

    @property
    def periodo_formatado(self):
        return f'{self.data_inicio:%d/%m/%Y} a {self.data_fim:%d/%m/%Y}'

    def __str__(self):
        return f'Fechamento {self.periodo_formatado}'


class ItemFechamento(models.Model):
    fechamento = models.ForeignKey(FechamentoMensal, on_delete=models.CASCADE, related_name='itens')
    produto = models.ForeignKey(Produto, on_delete=models.SET_NULL, null=True, blank=True)
    descricao = models.CharField(max_length=255)
    tipo_produto = models.CharField(max_length=20, choices=Produto.TIPO_PRODUTO_CHOICES, blank=True, default='')
    unidade_medida = models.CharField(max_length=10, choices=Produto.UNIDADE_MEDIDA_CHOICES, blank=True, default='')
    categoria_nome = models.CharField(max_length=100, blank=True, default='')
    fornecedor_nome = models.CharField(max_length=200, blank=True, default='')
    quantidade = models.DecimalField(max_digits=10, decimal_places=2)
    preco_custo = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    preco_venda = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    def __str__(self):
        return f'{self.descricao} ({self.quantidade})'


class ImportacaoNFe(models.Model):
    """
    Controle de idempotência para importação de Notas de Entrada do Omie.

    Garante que uma nota não seja importada mais de uma vez.
    O campo `n_cod_nota_ent` corresponde ao ID interno do Omie (nCodNotaEnt).
    """

    n_cod_nota_ent = models.BigIntegerField(
        unique=True,
        verbose_name='ID da Nota no Omie',
        help_text='Corresponde ao campo nCodNotaEnt retornado pela API do Omie.',
    )
    cod_int_nota_ent = models.CharField(
        max_length=60, blank=True, default='',
        verbose_name='Código de Integração',
    )
    numero_nfe = models.CharField(max_length=20, blank=True, default='', verbose_name='Número NF-e')
    fornecedor_nome = models.CharField(max_length=200, blank=True, default='', verbose_name='Fornecedor')
    data_importacao = models.DateTimeField(auto_now_add=True, verbose_name='Data da Importação')
    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        verbose_name='Importado por',
    )
    ordem_compra = models.ForeignKey(
        'OrdemCompra',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='importacoes_nfe',
        verbose_name='Ordem de Compra Vinculada',
    )
    observacao = models.CharField(max_length=500, blank=True, default='')

    class Meta:
        ordering = ['-data_importacao']
        verbose_name = 'Importação de NF-e'
        verbose_name_plural = 'Importações de NF-e'

    def __str__(self):
        return f'NF-e Omie #{self.n_cod_nota_ent} — {self.fornecedor_nome} ({self.data_importacao:%d/%m/%Y})'


class ConfiguracaoOmie(models.Model):
    """
    Guarda as credenciais da API Omie (App Key e App Secret) configuradas via interface
    e o controle de sincronização automática em segundo plano.
    """

    app_key = models.CharField(max_length=100, blank=True, default='', verbose_name='App Key Omie')
    app_secret = EncryptedCharField(max_length=255, blank=True, default='', verbose_name='App Secret Omie')
    auto_sync_ativo = models.BooleanField(
        default=True,
        verbose_name='Sincronização Automática Ativa',
        help_text='Ativa rotina em segundo plano para consultar novas notas fiscais na Omie.',
    )
    ultimo_sync_em = models.DateTimeField(
        null=True, blank=True, verbose_name='Última Sincronização em'
    )
    ultimo_sync_status = models.CharField(
        max_length=255, blank=True, default='', verbose_name='Status do Último Sync'
    )
    atualizado_em = models.DateTimeField(auto_now=True, verbose_name='Atualizado em')
    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        verbose_name='Atualizado por',
    )

    class Meta:
        verbose_name = 'Configuração Omie'
        verbose_name_plural = 'Configurações Omie'

    def __str__(self):
        return f'Configuração Omie (App Key: {self.app_key[:6]}...)'


class DeParaOmie(models.Model):
    """
    Memória de De-Para entre itens de fornecedores no Omie e Produtos no SGE.
    Permite auto-vincular compras futuras pelo CNPJ do fornecedor e código/descrição do item.
    """

    fornecedor_cnpj = models.CharField(max_length=18, db_index=True, verbose_name='CNPJ do Fornecedor')
    fornecedor_nome = models.CharField(max_length=200, blank=True, default='', verbose_name='Nome do Fornecedor')
    codigo_produto_fornecedor = models.CharField(
        max_length=100, blank=True, default='', db_index=True, verbose_name='Código no Fornecedor'
    )
    descricao_produto_fornecedor = models.CharField(
        max_length=300, db_index=True, verbose_name='Descrição no Fornecedor'
    )
    produto = models.ForeignKey(
        Produto, on_delete=models.CASCADE, related_name='depara_omie', verbose_name='Produto no SGE'
    )
    fator_conversao = models.DecimalField(
        max_digits=10,
        decimal_places=4,
        default=Decimal('1.0000'),
        verbose_name='Fator de Conversão',
        help_text='Multiplicador para converter a unidade da NF-e para a unidade do estoque (ex: 1 CX com 10 UN = fator 10)',
    )
    criado_em = models.DateTimeField(auto_now_add=True, verbose_name='Criado em')
    atualizado_em = models.DateTimeField(auto_now=True, verbose_name='Atualizado em')

    class Meta:
        verbose_name = 'De-Para Omie'
        verbose_name_plural = 'De-Para Omie'
        indexes = [
            models.Index(fields=['fornecedor_cnpj', 'codigo_produto_fornecedor'], name='depara_cnpj_cod_idx'),
            models.Index(fields=['fornecedor_cnpj', 'descricao_produto_fornecedor'], name='depara_cnpj_desc_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['fornecedor_cnpj', 'codigo_produto_fornecedor', 'descricao_produto_fornecedor'],
                name='depara_cnpj_item_unico',
            )
        ]

    def __str__(self):
        return f'{self.fornecedor_nome or self.fornecedor_cnpj} -> {self.produto.descricao}'


class ConsumoExterno(models.Model):
    """Lote de consumo/produção recebido de um sistema externo (baixa automática).

    ``referencia`` (ex.: número da ordem de produção) torna o envio idempotente:
    reenviar a mesma referência não baixa o estoque duas vezes.
    """

    referencia = models.CharField(max_length=100, unique=True)
    payload_hash = models.CharField(max_length=64)
    movimentacao_ids = models.JSONField(default=list)
    criado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-criado_em']
        verbose_name = 'consumo externo'
        verbose_name_plural = 'consumos externos'

    def __str__(self):
        return f'Consumo {self.referencia}'


class PrevisaoSemanal(models.Model):
    """Previsão congelada antes do primeiro dia avaliado."""
    produto = models.ForeignKey(Produto, on_delete=models.CASCADE)
    inicio = models.DateField(db_index=True)
    modelo = models.CharField(max_length=48)
    unidade = models.CharField(max_length=16)
    quantidade = models.DecimalField(max_digits=20, decimal_places=4)
    realizado = models.DecimalField(max_digits=20, decimal_places=4, null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['produto', 'inicio'], name='previsao_produto_inicio')
        ]

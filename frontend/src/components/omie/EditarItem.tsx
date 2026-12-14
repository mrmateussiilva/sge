import type { OpcoesProduto } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { NumberInput } from '@/components/ui/number-input'
import { reais } from './notas'
import { entrada, type ItemFormState } from './conciliacao'

export function EditarItem({
  item: i,
  opcoes,
  alterar,
}: {
  item: ItemFormState
  opcoes: OpcoesProduto
  alterar: (p: Partial<ItemFormState>) => void
}) {
  const criar = i.acao === 'criar'
  const produto = opcoes.produtos?.find((p) => p.id === i.produto_id)
  const unidade = criar ? i.novo_unidade_medida : produto?.unidade_medida
  const fator = Number(i.fator_conversao)
  return (
    <div className="space-y-3 border-t bg-muted/25 p-3 text-xs font-medium">
      <div className="flex gap-1">
        {(['vincular', 'criar'] as const).map((acao) => (
          <Button
            key={acao}
            size="sm"
            variant={i.acao === acao ? 'default' : 'outline'}
            aria-pressed={i.acao === acao}
            onClick={() => alterar({ acao })}
          >
            {acao === 'criar' ? 'Novo produto' : 'Usar cadastro'}
          </Button>
        ))}
      </div>
      {criar ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="col-span-2">
            Nome no estoque
            <Input
              value={i.novo_descricao}
              onChange={(e) => alterar({ novo_descricao: e.target.value })}
            />
          </label>
          <label>
            Tipo
            <Select
              value={i.novo_tipo_produto}
              onChange={(e) => alterar({ novo_tipo_produto: e.target.value })}
            >
              {opcoes.tipos_produto.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Categoria
            <Select
              value={i.novo_categoria_id}
              onChange={(e) => alterar({ novo_categoria_id: e.target.value })}
            >
              <option value="">Sem categoria</option>
              {opcoes.categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Unidade no estoque
            <Select
              value={i.novo_unidade_medida}
              onChange={(e) => alterar({ novo_unidade_medida: e.target.value })}
            >
              {opcoes.unidades_medida.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Estoque mínimo
            <NumberInput
              value={i.novo_estoque_minimo}
              placeholder="Opcional"
              onValueChange={(v) => alterar({ novo_estoque_minimo: v })}
            />
          </label>
        </div>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            <label>
              Buscar no estoque
              <Input
                placeholder="Nome do produto"
                value={i.produto_busca}
                onChange={(e) => alterar({ produto_busca: e.target.value })}
              />
            </label>
            <label className="sm:col-span-2">
              Produto do estoque
              <Select
                value={produto?.id ?? ''}
                onChange={(e) =>
                  alterar({
                    produto_id: Number(e.target.value) || null,
                    sugestao_automatica: false,
                    de_para_reconhecido: false,
                    produto_busca: '',
                    fator_conversao: '1',
                  })
                }
              >
                <option value="">Escolha o produto</option>
                {opcoes.produtos
                  ?.filter(
                    (p) =>
                      p.id === i.produto_id ||
                      p.descricao.toLowerCase().includes(i.produto_busca.trim().toLowerCase()),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.descricao} · {p.quantidade_formatada}
                    </option>
                  ))}
              </Select>
            </label>
          </div>
          {produto && (
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              Saldo atual {produto.quantidade_formatada}{' '}
              {produto.preco_custo != null && ' · Custo atual ' + reais(produto.preco_custo)}
              {i.sugestao_automatica && !i.de_para_reconhecido && (
                <Button size="sm" onClick={() => alterar({ sugestao_automatica: false })}>
                  Aceitar sugestão
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
        <label>
          Quantidade ({i.unidade_omie})
          <NumberInput value={i.quantidade} onValueChange={(v) => alterar({ quantidade: v })} />
        </label>
        <label>
          Fator de conversão
          <NumberInput
            value={i.fator_conversao}
            onValueChange={(v) => alterar({ fator_conversao: v })}
          />
        </label>
        <div className="col-span-2 pb-1 text-muted-foreground">
          {unidade && fator > 0 && entrada(i) > 0 ? (
            <>
              <strong className="text-primary">
                Entrada de {entrada(i).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} {unidade}
              </strong>{' '}
              · {reais(i.valor_unitario / fator)}/{unidade}
              <br />1 {i.unidade_omie} equivale a {i.fator_conversao.replace('.', ',')} {unidade}
            </>
          ) : (
            'Exemplo de fator 10 para uma caixa com 10 unidades.'
          )}
        </div>
      </div>
      {!criar && (
        <label className="flex items-center gap-2">
          <Checkbox
            checked={i.atualizar_custo}
            onChange={(e) => alterar({ atualizar_custo: e.target.checked })}
          />
          Atualizar custo do produto
        </label>
      )}
    </div>
  )
}

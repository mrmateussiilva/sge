import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, Trash2, Loader2, Calculator } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, getErrorMessage } from '@/api/client'
import { ProdutoSelect } from '@/components/produtos/ProdutoSelect'
import type { ProdutoItem } from '@/types'

interface ItemLinha {
  id: string
  produto: ProdutoItem | null
  produto_id: string
  quantidade: string
  preco_unitario: string
}

interface FornecedorSimples {
  id: number
  nome: string
}

const novoItem = (): ItemLinha => ({ id: crypto.randomUUID(), produto: null, produto_id: '', quantidade: '1', preco_unitario: '' })

export interface OrdemParaEditar {
  id: number
  fornecedor: { id: number; nome: string } | null
  observacao: string
  itens: Array<{
    id: number
    produto_id: number
    produto_descricao: string
    produto_unidade: string
    produto_quantidade_formatada?: string
    produto_preco_custo?: number | null
    quantidade: number
    preco_unitario: number
  }>
}

interface OrdemFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess?: () => void
  ordemParaEditar?: OrdemParaEditar | null
}

export function OrdemFormModal({
  isOpen,
  onClose,
  onSuccess,
  ordemParaEditar = null,
}: OrdemFormModalProps) {
  const queryClient = useQueryClient()
  const isEditing = Boolean(ordemParaEditar)

  const [fornecedorId, setFornecedorId] = useState('')
  const [observacao, setObservacao] = useState('')
  const [itens, setItens] = useState<ItemLinha[]>([
    novoItem(),
  ])

  // Carrega fornecedores e produtos para os selects
  const { data: fornecedoresData } = useQuery({
    queryKey: ['fornecedores-select'],
    queryFn: () => api.get<{ ok: boolean; itens: FornecedorSimples[] }>('/api/v1/fornecedores/'),
    enabled: isOpen,
  })

  useEffect(() => {
    if (!isOpen) return

    if (ordemParaEditar) {
      setFornecedorId(ordemParaEditar.fornecedor ? String(ordemParaEditar.fornecedor.id) : '')
      setObservacao(ordemParaEditar.observacao || '')
      if (ordemParaEditar.itens.length > 0) {
        setItens(
          ordemParaEditar.itens.map((it) => ({
            id: crypto.randomUUID(),
            produto: {
              id: it.produto_id,
              descricao: it.produto_descricao,
              quantidade: 0,
              quantidade_formatada: it.produto_quantidade_formatada || `0 ${it.produto_unidade}`,
              estoque_minimo: 0,
              status_estoque: 'NORMAL',
              tipo_produto: 'OUTRO',
              tipo_label: '',
              fornecedor: ordemParaEditar.fornecedor?.nome || null,
              preco_custo: it.produto_preco_custo ?? it.preco_unitario,
              preco_venda: null,
              preco_custo_formatado: '',
              preco_venda_formatado: '',
              margem: null,
              metros_por_rolo: 0,
              litros_por_vidro: 0,
              embalagens_estimadas: 0,
              tipo_tinta: 'N/A',
              cor_tinta: 'INCOLOR',
              unidade_simbolo: it.produto_unidade,
            },
            produto_id: String(it.produto_id),
            quantidade: String(it.quantidade),
            preco_unitario: String(it.preco_unitario),
          }))
        )
      } else {
        setItens([novoItem()])
      }
    } else {
      setFornecedorId('')
      setObservacao('')
      setItens([novoItem()])
    }
  }, [isOpen, ordemParaEditar])

  function handleAddItem() {
    setItens((prev) => [...prev, novoItem()])
  }

  function handleRemoveItem(idx: number) {
    setItens((prev) => prev.filter((_, i) => i !== idx))
  }

  function handleItemChange(idx: number, campo: 'quantidade' | 'preco_unitario', valor: string) {
    setItens((prev) => {
      const copy = [...prev]
      copy[idx] = { ...copy[idx], [campo]: valor }

      return copy
    })
  }

  function handleProdutoChange(idx: number, produto: ProdutoItem | null) {
    setItens((prev) => prev.map((item, index) => index === idx ? {
      ...item, produto, produto_id: produto ? String(produto.id) : '',
      preco_unitario: produto?.preco_custo == null ? '' : String(produto.preco_custo),
    } : item))
  }

  // Cálculo do valor total em tempo real
  const totalOrdem = itens.reduce((acc, item) => {
    const q = parseFloat(item.quantidade.replace(',', '.')) || 0
    const p = parseFloat(item.preco_unitario.replace(',', '.')) || 0
    return acc + q * p
  }, 0)

  const mutation = useMutation({
    mutationFn: (body: any) =>
      ordemParaEditar
        ? api.post(`/api/v1/ordens/${ordemParaEditar.id}/editar/`, body)
        : api.post('/api/v1/ordens/criar/', body),
    onSuccess: (res) => {
      toast.success(
        ordemParaEditar
          ? `Ordem de compra #${ordemParaEditar.id} atualizada com sucesso!`
          : `Ordem de compra #${res.id} criada com sucesso!`
      )
      queryClient.invalidateQueries({ queryKey: ['ordens'] })
      queryClient.invalidateQueries({ queryKey: ['ordem-detalhe'] })
      queryClient.invalidateQueries({ queryKey: ['me'] })
      onSuccess?.()
      onClose()
    },
    onError: (err: unknown) => {
      toast.error(
        getErrorMessage(
          err,
          ordemParaEditar ? 'Erro ao atualizar ordem de compra.' : 'Erro ao criar ordem de compra.'
        )
      )
    },
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    const itensValidos = itens.filter(
      (it) => it.produto_id && parseFloat(it.quantidade.replace(',', '.')) > 0
    )

    if (itensValidos.length === 0) {
      toast.warning('Adicione pelo menos um item válido na ordem.')
      return
    }

    const payload = {
      fornecedor_id: fornecedorId ? Number(fornecedorId) : null,
      observacao: observacao.trim(),
      itens: itensValidos.map((it) => ({
        produto_id: Number(it.produto_id),
        quantidade: it.quantidade.replace(',', '.'),
        preco_unitario: it.preco_unitario ? it.preco_unitario.replace(',', '.') : '0',
      })),
    }

    mutation.mutate(payload)
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `Editar Ordem de Compra #${ordemParaEditar?.id}` : 'Nova Ordem de Compra'}
      description={
        isEditing
          ? 'Altere fornecedor, observações ou itens enquanto a ordem está pendente.'
          : 'Gere um pedido formal a fornecedores com itens e quantidades.'
      }
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold text-muted-foreground block mb-1">
              Fornecedor
            </label>
            <select
              value={fornecedorId}
              onChange={(e) => setFornecedorId(e.target.value)}
              className="w-full h-9 px-3 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Selecione um fornecedor...</option>
              {fornecedoresData?.itens?.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted-foreground block mb-1">
              Observações / Referência
            </label>
            <Input
              placeholder="Ex: Pedido ref. reposição mensal ou NF 8452"
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
            />
          </div>
        </div>

        {/* Lista Dinâmica de Itens */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Itens do Pedido ({itens.length})
            </h4>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddItem}
              className="h-7 text-xs gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar Linha</span>
            </Button>
          </div>

          <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
            {itens.map((item, idx) => {
              const q = parseFloat(item.quantidade.replace(',', '.')) || 0
              const p = parseFloat(item.preco_unitario.replace(',', '.')) || 0
              const subtotal = q * p

              return (
                <div
                  key={item.id}
                  className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-lg border border-border bg-muted/20 text-sm"
                >
                  <div className="col-span-12 sm:col-span-5 min-w-0">
                    <ProdutoSelect value={item.produto} onChange={(produto) => handleProdutoChange(idx, produto)} enabled={isOpen} />
                  </div>

                  <div className="col-span-3 sm:col-span-2">
                    <Input
                      aria-label="Quantidade do item"
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="Qtd"
                      value={item.quantidade}
                      onChange={(e) => handleItemChange(idx, 'quantidade', e.target.value)}
                      className="h-8 text-xs font-semibold"
                      required
                    />
                  </div>

                  <div className="col-span-3 sm:col-span-2">
                    <Input
                      aria-label="Preço unitário do item"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="Preço R$"
                      value={item.preco_unitario}
                      onChange={(e) => handleItemChange(idx, 'preco_unitario', e.target.value)}
                      className="h-8 text-xs font-semibold"
                    />
                  </div>

                  <div className="col-span-4 sm:col-span-2 text-right text-xs font-mono font-bold text-foreground truncate">
                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(subtotal)}
                  </div>

                  <div className="col-span-2 sm:col-span-1 text-right">
                    {itens.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-muted-foreground hover:text-destructive p-1 rounded transition-colors"
                        title="Remover linha"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Rodapé com Valor Total */}
          <div className="p-3 bg-muted/40 rounded-lg border border-border flex items-center justify-between text-sm">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Calculator className="w-4 h-4 text-primary" />
              <span>Total acumulado da ordem:</span>
            </div>
            <div className="font-extrabold text-base text-primary">
              {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalOrdem)}
            </div>
          </div>
        </div>

        {/* Ações */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={mutation.isPending} className="gap-2">
            {mutation.isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isEditing ? 'Salvando...' : 'Criando Ordem...'}</span>
              </>
            ) : (
              <span>{isEditing ? 'Salvar Alterações' : 'Criar Ordem de Compra'}</span>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

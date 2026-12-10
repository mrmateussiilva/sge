import { useState, useEffect } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Truck } from 'lucide-react'
import { api, getErrorMessage } from '@/api/client'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { FornecedorItem } from '@/types'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/ui/field'

interface FornecedorFormModalProps {
  isOpen: boolean
  onClose: () => void
  fornecedor?: FornecedorItem | null
}

export function FornecedorFormModal({
  isOpen,
  onClose,
  fornecedor,
}: FornecedorFormModalProps) {
  const queryClient = useQueryClient()
  const isEditing = Boolean(fornecedor?.id)

  const [nome, setNome] = useState('')
  const [cnpj, setCnpj] = useState('')
  const [email, setEmail] = useState('')
  const [telefone, setTelefone] = useState('')
  const [observacao, setObservacao] = useState('')
  const [prazo, setPrazo] = useState('7')
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (fornecedor) {
      setNome(fornecedor.nome || '')
      setCnpj(fornecedor.cnpj || '')
      setEmail(fornecedor.email || '')
      setTelefone(fornecedor.telefone || '')
      setObservacao(fornecedor.observacao || '')
      setPrazo(String(fornecedor.prazo_entrega_dias ?? 7))
    } else {
      setNome('')
      setCnpj('')
      setEmail('')
      setTelefone('')
      setObservacao('')
      setPrazo('7')
    }
    setErro(null)
  }, [fornecedor, isOpen])

  const salvarMutation = useMutation({
    mutationFn: async () => {
      const url = isEditing
        ? `/api/v1/fornecedores/${fornecedor!.id}/editar/`
        : '/api/v1/fornecedores/salvar/'
      return api.post<{ ok: boolean; id?: number; erro?: string }>(url, {
        nome: nome.trim(),
        cnpj: cnpj.trim(),
        email: email.trim(),
        telefone: telefone.trim(),
        observacao: observacao.trim(),
        prazo_entrega_dias: Number(prazo) || 0,
      })
    },
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(
          isEditing
            ? 'Fornecedor atualizado com sucesso!'
            : 'Fornecedor cadastrado com sucesso!'
        )
        queryClient.invalidateQueries({ queryKey: ['fornecedores'] })
        queryClient.invalidateQueries({ queryKey: ['produtos'] })
        queryClient.invalidateQueries({ queryKey: ['produtos_opcoes'] })
        onClose()
      } else {
        setErro(res.erro || 'Erro ao salvar fornecedor.')
        toast.error(res.erro || 'Erro ao salvar fornecedor.')
      }
    },
    onError: (err: unknown) => {
      const msg = getErrorMessage(err, 'Erro inesperado ao salvar.')
      setErro(msg)
      toast.error(msg)
    },
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!nome.trim()) {
      setErro('O nome da empresa ou razão social é obrigatório.')
      return
    }
    setErro(null)
    salvarMutation.mutate()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <Truck className="w-5 h-5 text-primary" />
          <span>{isEditing ? 'Editar Fornecedor' : 'Novo Fornecedor'}</span>
        </div>
      }
      description={
        isEditing
          ? 'Atualize os dados de contato e faturamento do fornecedor.'
          : 'Cadastre um novo fornecedor de insumos e matérias-primas.'
      }
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {erro && (
          <div className="p-3 text-xs rounded-lg bg-destructive/10 text-destructive border border-destructive/20 font-medium">
            {erro}
          </div>
        )}

        {/* Nome */}
        <FormField label="Razão Social / Nome Fantasia" required>
          {(campo) => (
            <Input {...campo}
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Têxtil Brasil Ltda, Tintas & Co..."
              required
              autoFocus
            />
          )}
        </FormField>

        {/* CNPJ */}
        <FormField label={<>CNPJ <span className="text-xs text-muted-foreground font-normal">(Opcional)</span></>}>
          {(campo) => (
            <Input {...campo}
              value={cnpj}
              onChange={(e) => setCnpj(e.target.value)}
              placeholder="00.000.000/0000-00"
            />
          )}
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* E-mail */}
          <FormField label="E-mail de Contato">
            {(campo) => (
              <Input {...campo}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="comercial@fornecedor.com"
              />
            )}
          </FormField>

          {/* Telefone */}
          <FormField label="Telefone / WhatsApp">
            {(campo) => (
              <Input {...campo}
                value={telefone}
                onChange={(e) => setTelefone(e.target.value)}
                placeholder="(11) 99999-9999"
              />
            )}
          </FormField>
        </div>

        {/* Prazo de entrega */}
        <FormField
          label="Prazo de entrega (dias)"
          hint="Define a urgência: o material é urgente quando acaba antes da entrega chegar."
        >
          {(campo) => (
            <Input {...campo}
              inputMode="numeric"
              value={prazo}
              onChange={(e) => setPrazo(e.target.value.replace(/\D/g, '').slice(0, 3))}
              className="sm:w-32"
            />
          )}
        </FormField>

        {/* Observações */}
        <FormField label={<>Observações Comerciais <span className="text-xs text-muted-foreground font-normal">(Condições, chave PIX, etc)</span></>}>
          {(campo) => (
            <Textarea {...campo}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Ex: Prazo padrão de entrega: 5 dias úteis. Condição: 30 dias boleto."
              rows={3}
              className="resize-none"
            />
          )}
        </FormField>

        {/* Ações */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={salvarMutation.isPending}
          >
            Cancelar
          </Button>
          <Button type="submit" disabled={salvarMutation.isPending}>
            {salvarMutation.isPending ? 'Salvando...' : isEditing ? 'Salvar Alterações' : 'Cadastrar Fornecedor'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

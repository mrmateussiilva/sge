import * as React from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'

interface ConfirmDeleteModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  description?: React.ReactNode
  /** Conteúdo principal (ex.: "Deseja realmente excluir X?") */
  children?: React.ReactNode
  isPending?: boolean
  /** Texto que o usuário precisa digitar para habilitar a exclusão */
  confirmWord?: string
  confirmLabel?: string
}

export function ConfirmDeleteModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  children,
  isPending = false,
  confirmWord = 'EXCLUIR',
  confirmLabel = 'Confirmar Exclusão',
}: ConfirmDeleteModalProps) {
  const [texto, setTexto] = React.useState('')

  React.useEffect(() => {
    if (!isOpen) setTexto('')
  }, [isOpen])

  const confirmado = texto.trim().toUpperCase() === confirmWord.toUpperCase()

  return (
    <Modal
      isOpen={isOpen}
      onClose={isPending ? () => {} : onClose}
      title={
        <div className="flex items-center gap-2 text-destructive">
          <AlertCircle className="w-5 h-5" />
          <span>{title}</span>
        </div>
      }
      description={description}
      maxWidth="sm"
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (confirmado && !isPending) onConfirm()
        }}
      >
        {children && <div className="text-sm">{children}</div>}

        <div className="space-y-1.5 pt-1">
          <label htmlFor="confirm-delete-input" className="text-xs font-semibold text-foreground">
            Para confirmar, digite{' '}
            <span className="font-mono text-destructive font-bold">{confirmWord}</span> abaixo:
          </label>
          <input
            id="confirm-delete-input"
            type="text"
            autoComplete="off"
            placeholder={`Digite ${confirmWord}`}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            className="w-full px-3 py-1.5 rounded-md border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-destructive/30"
            autoFocus
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
            Cancelar
          </Button>
          <Button type="submit" variant="destructive" disabled={isPending || !confirmado} className="gap-1.5">
            {isPending ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Excluindo...</span>
              </>
            ) : (
              <span>{confirmLabel}</span>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

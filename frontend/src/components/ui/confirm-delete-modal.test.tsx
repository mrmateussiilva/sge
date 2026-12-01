import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDeleteModal } from './confirm-delete-modal'

function setup(props: Partial<Parameters<typeof ConfirmDeleteModal>[0]> = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  render(
    <ConfirmDeleteModal isOpen onClose={onClose} onConfirm={onConfirm} title="Excluir item" {...props}>
      Deseja excluir <strong>Papel</strong>?
    </ConfirmDeleteModal>
  )
  return { onConfirm, onClose, user: userEvent.setup() }
}

const botaoConfirmar = () => screen.getByRole('button', { name: 'Confirmar Exclusão' })

describe('ConfirmDeleteModal', () => {
  it('começa com a exclusão desabilitada e o campo focado', () => {
    setup()
    expect(botaoConfirmar()).toBeDisabled()
    expect(screen.getByLabelText(/Para confirmar, digite/)).toHaveFocus()
  })

  it('só habilita ao digitar EXCLUIR (sem diferenciar maiúsculas/espaços)', async () => {
    const { user } = setup()
    const campo = screen.getByLabelText(/Para confirmar, digite/)
    await user.type(campo, 'excluir')
    expect(botaoConfirmar()).toBeEnabled()
    await user.clear(campo)
    await user.type(campo, 'EXCLUI')
    expect(botaoConfirmar()).toBeDisabled()
    await user.type(campo, 'R ')
    expect(botaoConfirmar()).toBeEnabled()
  })

  it('não confirma com palavra errada, nem via Enter', async () => {
    const { user, onConfirm } = setup()
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'apagar{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('confirma com clique ou Enter depois de digitar a palavra', async () => {
    const { user, onConfirm } = setup()
    const campo = screen.getByLabelText(/Para confirmar, digite/)
    await user.type(campo, 'EXCLUIR')
    await user.click(botaoConfirmar())
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await user.type(campo, '{Enter}')
    expect(onConfirm).toHaveBeenCalledTimes(2)
  })

  it('aceita palavra de confirmação customizada', async () => {
    const { user, onConfirm } = setup({ confirmWord: 'APAGAR' })
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'EXCLUIR')
    expect(botaoConfirmar()).toBeDisabled()
    await user.clear(screen.getByLabelText(/Para confirmar, digite/))
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'apagar')
    await user.click(botaoConfirmar())
    expect(onConfirm).toHaveBeenCalled()
  })

  it('Cancelar chama onClose sem confirmar', async () => {
    const { user, onClose, onConfirm } = setup()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onClose).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('durante a exclusão bloqueia botões, Enter e fechamento', async () => {
    const { user, onClose, onConfirm } = setup({ isPending: true })
    expect(screen.getByRole('button', { name: /Excluindo/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled()
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'EXCLUIR{Enter}')
    await user.keyboard('{Escape}')
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('limpa o texto digitado ao reabrir', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(
      <ConfirmDeleteModal isOpen onClose={onClose} onConfirm={() => {}} title="T" />
    )
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'EXCLUIR')
    rerender(<ConfirmDeleteModal isOpen={false} onClose={onClose} onConfirm={() => {}} title="T" />)
    rerender(<ConfirmDeleteModal isOpen onClose={onClose} onConfirm={() => {}} title="T" />)
    expect(screen.getByLabelText(/Para confirmar, digite/)).toHaveValue('')
  })
})

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Modal } from './modal'

describe('Modal', () => {
  it('não renderiza nada quando fechado', () => {
    render(
      <Modal isOpen={false} onClose={() => {}} title="Título">
        conteúdo
      </Modal>
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('expõe role=dialog, aria-modal e nomes acessíveis', () => {
    render(
      <Modal isOpen onClose={() => {}} title="Excluir item" description="Ação irreversível">
        <button>ok</button>
      </Modal>
    )
    const dialog = screen.getByRole('dialog', { name: 'Excluir item' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription('Ação irreversível')
  })

  it('fecha com Escape e pelo botão Fechar', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(
      <Modal isOpen onClose={onClose} title="T">
        <input aria-label="campo" />
      </Modal>
    )
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Fechar modal' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('não dispara onClose ao clicar dentro do conteúdo, mas dispara no backdrop', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    const { container } = render(
      <Modal isOpen onClose={onClose} title="T">
        <p>dentro</p>
      </Modal>
    )
    await user.click(screen.getByText('dentro'))
    expect(onClose).not.toHaveBeenCalled()
    await user.click(container.querySelector('[aria-hidden="true"]') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('coloca o foco inicial no primeiro campo (não no botão Fechar)', () => {
    render(
      <Modal isOpen onClose={() => {}} title="T">
        <input aria-label="primeiro" />
        <button>segundo</button>
      </Modal>
    )
    expect(screen.getByLabelText('primeiro')).toHaveFocus()
  })

  it('mantém o foco preso dentro do modal com Tab e Shift+Tab', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button>fora</button>
        <Modal isOpen onClose={() => {}} title="T">
          <input aria-label="a" />
          <button>b</button>
        </Modal>
      </>
    )
    const a = screen.getByLabelText('a')
    const b = screen.getByRole('button', { name: 'b' })
    expect(a).toHaveFocus()
    await user.tab()
    expect(b).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Fechar modal' })).toHaveFocus()
    await user.tab() // volta ao início em vez de escapar para "fora"
    expect(a).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Fechar modal' })).toHaveFocus()
  })

  it('devolve o foco ao elemento que abriu e libera o scroll ao fechar', async () => {
    const user = userEvent.setup()
    function Exemplo() {
      const [aberto, setAberto] = useState(false)
      return (
        <>
          <button onClick={() => setAberto(true)}>abrir</button>
          <Modal isOpen={aberto} onClose={() => setAberto(false)} title="T">
            <input aria-label="campo" />
          </Modal>
        </>
      )
    }
    render(<Exemplo />)
    const abrir = screen.getByRole('button', { name: 'abrir' })
    await user.click(abrir)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(document.body.style.overflow).toBe('hidden')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(abrir).toHaveFocus()
    expect(document.body.style.overflow).toBe('')
  })
})

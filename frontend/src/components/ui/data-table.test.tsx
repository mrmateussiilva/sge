import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataTable, type Column } from './data-table'

interface Item {
  id: number
  nome: string
  qtd: number
}

/** Simula a largura da tela: jsdom não tem matchMedia (o padrão do hook é o layout desktop). */
function usarLargura(tipo: 'mobile' | 'desktop') {
  window.matchMedia = ((query: string) => ({
    matches: tipo === 'desktop',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

afterEach(() => {
  // @ts-expect-error volta ao ambiente padrão do jsdom (sem matchMedia)
  delete window.matchMedia
})

const rows: Item[] = [
  { id: 1, nome: 'Papel', qtd: 10 },
  { id: 2, nome: 'Tinta', qtd: 5 },
]

const columns: Column<Item>[] = [
  { key: 'nome', header: 'Nome', sortKey: 'nome', cell: (r) => r.nome, mobile: 'primary' },
  { key: 'qtd', header: 'Qtd', sortKey: 'qtd', numeric: true, cell: (r) => r.qtd },
  { key: 'oculta', header: 'Oculta', cell: () => 'segredo-desktop', mobile: 'hidden' },
  {
    key: 'acoes',
    header: '',
    mobile: 'actions',
    cell: (r) => <button>Editar {r.nome}</button>,
  },
]

function setup(extra: Partial<React.ComponentProps<typeof DataTable<Item>>> = {}) {
  return render(
    <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} ariaLabel="Itens" {...extra} />
  )
}

describe('DataTable', () => {
  it('renderiza tabela com cabeçalhos e linhas', () => {
    setup()
    const tabela = screen.getByRole('table', { name: 'Itens' })
    expect(within(tabela).getAllByRole('row')).toHaveLength(3)
    expect(within(tabela).getByText('Papel')).toBeInTheDocument()
    expect(within(tabela).getAllByText('segredo-desktop')).toHaveLength(2) // uma por linha
  })

  it('renderiza só um layout por vez: tabela no desktop, lista de cards no mobile', () => {
    usarLargura('desktop')
    const { unmount } = setup()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    unmount()
    usarLargura('mobile')
    setup()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('list', { name: 'Itens' })).toBeInTheDocument()
    // sem DOM duplicado: cada ação existe uma única vez por linha
    expect(screen.getAllByRole('button', { name: 'Editar Papel' })).toHaveLength(1)
  })

  it('renderiza cards mobile: título, detalhes rotulados e ações; oculta colunas hidden', () => {
    usarLargura('mobile')
    setup()
    const lista = screen.getByRole('list', { name: 'Itens' })
    const cards = within(lista).getAllByRole('listitem')
    expect(cards).toHaveLength(2)
    expect(within(cards[0]).getByText('Papel')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Qtd')).toBeInTheDocument() // rótulo do detalhe
    expect(within(cards[0]).getByRole('button', { name: 'Editar Papel' })).toBeInTheDocument()
    expect(within(cards[0]).queryByText('segredo-desktop')).toBeNull()
  })

  it('alinha colunas numéricas à direita', () => {
    setup()
    const tabela = screen.getByRole('table')
    expect(within(tabela).getByRole('columnheader', { name: 'Qtd' })).toHaveClass('text-right')
    expect(within(tabela).getByText('10')).toHaveClass('text-right', 'tabular-nums')
  })

  it('ordenação: aria-sort e onSort pelo cabeçalho', async () => {
    const onSort = vi.fn()
    setup({ sort: 'qtd', direction: 'desc', onSort })
    const tabela = screen.getByRole('table')
    expect(within(tabela).getByRole('columnheader', { name: /Qtd/ })).toHaveAttribute('aria-sort', 'descending')
    await userEvent.click(within(tabela).getByRole('button', { name: /Nome/ }))
    expect(onSort).toHaveBeenCalledWith('nome')
  })

  it('linha clicável: clique e Enter/Espaço ativam; botões internos não', async () => {
    const onRowClick = vi.fn()
    setup({ onRowClick })
    const tabela = screen.getByRole('table')
    const linha = within(tabela).getByText('Papel').closest('tr')!
    expect(linha).toHaveAttribute('tabindex', '0')

    await userEvent.click(within(tabela).getByText('Papel'))
    expect(onRowClick).toHaveBeenCalledTimes(1)

    linha.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' ')
    expect(onRowClick).toHaveBeenCalledTimes(3)

    await userEvent.click(within(tabela).queryAllByRole('button', { name: /Editar/ })[0] ?? linha)
    expect(onRowClick).toHaveBeenCalledTimes(3) // clique no botão não dispara a linha
  })

  it('seleção: checkboxes rotulados, selecionar todos e selecionar linha', async () => {
    function Com() {
      const [keys, setKeys] = useState<Array<string | number>>([])
      return (
        <>
          <output data-testid="sel">{keys.join(',')}</output>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            ariaLabel="Itens"
            selection={{ selectedKeys: keys, onChange: setKeys, getLabel: (r) => r.nome }}
          />
        </>
      )
    }
    render(<Com />)
    const tabela = screen.getByRole('table')

    await userEvent.click(within(tabela).getByRole('checkbox', { name: 'Selecionar Papel' }))
    expect(screen.getByTestId('sel')).toHaveTextContent('1')

    await userEvent.click(within(tabela).getByRole('checkbox', { name: 'Selecionar todos os itens da página' }))
    expect(screen.getByTestId('sel')).toHaveTextContent('1,2')

    await userEvent.click(within(tabela).getByRole('checkbox', { name: 'Selecionar todos os itens da página' }))
    expect(screen.getByTestId('sel')).toHaveTextContent('')
  })

  it('selecionar todos preserva seleções de outras páginas', async () => {
    const onChange = vi.fn()
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        ariaLabel="Itens"
        selection={{ selectedKeys: [99], onChange, getLabel: (r) => r.nome }}
      />
    )
    await userEvent.click(
      within(screen.getByRole('table')).getByRole('checkbox', { name: 'Selecionar todos os itens da página' })
    )
    expect(onChange).toHaveBeenCalledWith([99, 1, 2])
  })

  it('mobileCell substitui o conteúdo só no card; align alinha coluna não numérica', () => {
    const cols: Column<Item>[] = [
      { key: 'nome', header: 'Nome', mobile: 'primary', cell: (r) => `#${r.id}`, mobileCell: (r) => `Ordem #${r.id}` },
      { key: 'acoes', header: 'Ações', align: 'right', mobile: 'actions', cell: () => <span>ver</span> },
    ]
    const { unmount } = render(<DataTable columns={cols} rows={rows} rowKey={(r) => r.id} ariaLabel="Itens" />)
    const tabela = screen.getByRole('table')
    expect(within(tabela).getByText('#1')).toBeInTheDocument()
    expect(within(tabela).queryByText('Ordem #1')).toBeNull()
    expect(within(tabela).getByRole('columnheader', { name: 'Ações' })).toHaveClass('text-right')
    expect(within(tabela).getAllByText('ver')[0].closest('td')).toHaveClass('text-right')
    unmount()
    usarLargura('mobile')
    render(<DataTable columns={cols} rows={rows} rowKey={(r) => r.id} ariaLabel="Itens" />)
    expect(within(screen.getByRole('list')).getByText('Ordem #1')).toBeInTheDocument()
  })

  it('selecionar todos fica indeterminado com seleção parcial; mobileRowClassName só afeta o card', () => {
    const props = {
      columns,
      rows,
      rowKey: (r: Item) => r.id,
      ariaLabel: 'Itens',
      rowClassName: () => 'classe-comum',
      mobileRowClassName: () => 'so-mobile',
      selection: { selectedKeys: [1], onChange: () => {}, getLabel: (r: Item) => r.nome },
    }
    const { unmount } = render(<DataTable {...props} />)
    const tabela0 = screen.getByRole('table')
    expect(within(tabela0).getByText('Papel').closest('tr')).toHaveClass('classe-comum')
    expect(within(tabela0).getByText('Papel').closest('tr')).not.toHaveClass('so-mobile')
    unmount()
    usarLargura('mobile')
    render(<DataTable {...props} />)
    expect(within(screen.getByRole('list')).getAllByRole('listitem')[0]).toHaveClass('classe-comum', 'so-mobile')
  })

  it('selecionar todos fica indeterminado com seleção parcial (desktop)', () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        ariaLabel="Itens"
        rowClassName={() => 'classe-comum'}
        mobileRowClassName={() => 'so-mobile'}
        selection={{ selectedKeys: [1], onChange: () => {}, getLabel: (r) => r.nome }}
      />
    )
    const tabela = screen.getByRole('table')
    const todos = within(tabela).getByRole('checkbox', { name: 'Selecionar todos os itens da página' }) as HTMLInputElement
    expect(todos.indeterminate).toBe(true)
    expect(todos.checked).toBe(false)
  })

  it('loading mostra esqueleto com os cabeçalhos reais e marca aria-busy', () => {
    render(<DataTable columns={columns} rows={[]} rowKey={(r) => r.id} ariaLabel="Itens" loading loadingRows={3} />)
    const tabela = screen.getByRole('table', { name: 'Itens' })
    expect(tabela).toHaveAttribute('aria-busy', 'true')
    expect(within(tabela).getAllByRole('row')).toHaveLength(4)
  })

  it('empty substitui a tabela quando não há linhas', () => {
    render(
      <DataTable columns={columns} rows={[]} rowKey={(r) => r.id} ariaLabel="Itens" empty={<p>Nada por aqui</p>} />
    )
    expect(screen.getByText('Nada por aqui')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

import { useState } from 'react'
import { Copy, ExternalLink, PackagePlus } from 'lucide-react'
import { toast } from 'sonner'
import { api, getErrorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import { DataTable, type Column } from '@/components/ui/data-table'
import type { DanfeResponse, NotaOmie, ItemNotaOmie } from '@/types'
import { formatarCNPJ, fornecedor, reais, situacao } from './notas'

export function EstadoNota({ nota }: { nota: NotaOmie }) {
  const estado = situacao(nota)
  return (
    <Badge
      variant={estado === 'Importada' ? 'success' : estado === 'Pendente' ? 'warning' : 'secondary'}
      className="gap-1.5 rounded-full"
    >
      <span className="size-1.5 rounded-full bg-current" />
      {estado}
    </Badge>
  )
}

const colunas: Column<ItemNotaOmie>[] = [
  {
    key: 'descricao',
    header: 'Produto',
    mobile: 'primary',
    cell: (i) => (
      <>
        <p className="font-medium break-words">{i.descricao || 'Sem descrição'}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Cód. {i.codigo_produto || '—'} · NCM {i.ncm || '—'} · CFOP {i.cfop || '—'}
        </p>
      </>
    ),
  },
  {
    key: 'qtd',
    header: 'Quantidade',
    numeric: true,
    cell: (i) => (
      <span className="whitespace-nowrap">
        {i.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 6 })} {i.unidade || 'UN'}
      </span>
    ),
  },
  {
    key: 'unitario',
    header: 'Preço unitário',
    numeric: true,
    cell: (i) => <span className="valor-sensivel whitespace-nowrap">{reais(i.preco_unitario)}</span>,
  },
  {
    key: 'total',
    header: 'Total',
    numeric: true,
    cell: (i) => <strong className="valor-sensivel whitespace-nowrap">{reais(i.valor_total)}</strong>,
  },
]

export function NotaDetalhes({
  nota: n,
  fechar,
  importar,
}: {
  nota: NotaOmie
  fechar: () => void
  importar?: () => void
}) {
  const [carregando, setCarregando] = useState(false)
  async function copiar() {
    try {
      await navigator.clipboard.writeText(n.chave_nfe)
      toast.success('Chave copiada.')
    } catch {
      toast.error('Selecione a chave e copie manualmente.')
    }
  }
  async function abrir() {
    const janela = window.open('about:blank', '_blank')
    if (!janela) {
      toast.error('Permita abrir uma nova aba para visualizar o DANFE.')
      return
    }
    janela.opener = null
    setCarregando(true)
    try {
      const params = new URLSearchParams({ id_receb: String(n.id_receb || ''), chave: n.chave_nfe || '' })
      const res = await api.get<DanfeResponse>('/api/v1/omie/danfe/?' + params)
      if (!res.ok || !res.danfe_url || new URL(res.danfe_url).protocol !== 'https:')
        throw new Error('DANFE indisponível.')
      janela.location.replace(res.danfe_url)
    } catch (e) {
      janela.close()
      toast.error(getErrorMessage(e, 'Não foi possível abrir o DANFE.'))
    } finally {
      setCarregando(false)
    }
  }
  const itens = (n.itens ?? []).map((i, indice) => ({ ...i, indice }))
  return (
    <Modal
      isOpen
      title={'NF-e ' + (n.numero_nfe || 'sem número')}
      description={['Série ' + (n.serie || '—'), 'Emissão ' + n.data_emissao, n.natureza_operacao]
        .filter(Boolean)
        .join(' · ')}
      onClose={fechar}
      maxWidth="4xl"
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 break-words">
            <h4 className="font-semibold text-base">{fornecedor(n)}</h4>
            {n.fornecedor_razao && n.fornecedor_razao !== fornecedor(n) && <p>{n.fornecedor_razao}</p>}
            <p className="text-muted-foreground">
              {formatarCNPJ(n.fornecedor_cnpj)} {n.etapa && ' · Omie ' + n.etapa}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="valor-sensivel text-2xl font-semibold tracking-tight">{reais(n.valor_total)}</p>
            <EstadoNota nota={n} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {importar && situacao(n) === 'Pendente' && (
            <Button onClick={importar}>
              <PackagePlus />
              Importar no estoque
            </Button>
          )}
          <Button variant="outline" disabled={carregando || (!n.chave_nfe && !n.id_receb)} onClick={abrir}>
            <ExternalLink />
            {carregando ? 'Abrindo…' : 'Abrir DANFE'}
          </Button>
          {n.chave_nfe && (
            <Button variant="outline" onClick={copiar}>
              <Copy />
              Copiar chave
            </Button>
          )}
        </div>
        {n.chave_nfe && (
          <div className="rounded-lg bg-muted px-3 py-2 text-xs">
            <p className="text-muted-foreground">Chave de acesso</p>
            <code className="break-all select-all">{n.chave_nfe}</code>
          </div>
        )}
        <section>
          <h4 className="mb-2 font-semibold">Itens da nota ({itens.length})</h4>
          <div className="rounded-lg border overflow-hidden">
            <DataTable<ItemNotaOmie & { indice: number }>
              columns={colunas}
              rows={itens}
              ariaLabel={'Itens da NF-e ' + n.numero_nfe}
              rowKey={(i) => i.indice}
              empty={<p className="p-4 text-muted-foreground">A Omie não retornou itens para esta nota.</p>}
            />
          </div>
        </section>
        {!!n.parcelas?.length && (
          <section>
            <h4 className="mb-2 font-semibold">Parcelas ({n.parcelas.length})</h4>
            <div className="divide-y">
              {n.parcelas.map((p, i) => (
                <div key={i} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    Parcela {p.sequencia || i + 1} · {p.vencimento || 'Sem vencimento'}
                  </span>
                  <strong className="valor-sensivel">{reais(p.valor)}</strong>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Modal>
  )
}

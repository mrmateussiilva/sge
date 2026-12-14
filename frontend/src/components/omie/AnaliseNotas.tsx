import { useState } from 'react'
import type { NotaOmie } from '@/types'
import { dataOrdenavel, fornecedor, reais } from './notas'

export function AnaliseNotas({ notas }: { notas: NotaOmie[] }) {
  const [ativa, selecionar] = useState('')
  const nomes = new Map<string, number>(),
    datas = new Map<string, number>()
  for (const n of notas) {
    const nome = fornecedor(n)
    const centavos = Math.round(n.valor_total * 100)
    nomes.set(nome, (nomes.get(nome) ?? 0) + centavos)
    if (n.data_emissao) datas.set(n.data_emissao, (datas.get(n.data_emissao) ?? 0) + centavos)
  }
  const top = [...nomes].sort((a, b) => b[1] - a[1]).slice(0, 5)
  const dias = [...datas].sort(([a], [b]) => dataOrdenavel(a).localeCompare(dataOrdenavel(b)))
  const destaque = dias.find(([d]) => d === ativa) ?? dias.at(-1)
  const max = Math.max(...datas.values(), 1)
  return (
    <div className="grid xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x text-sm">
      <section className="p-5 space-y-4">
        <h3 className="font-semibold">Maiores fornecedores por valor</h3>
        {top.map(([nome, total]) => (
          <div key={nome}>
            <div className="flex justify-between gap-2 mb-1.5">
              <span className="truncate" title={nome}>
                {nome}
              </span>
              <strong className="valor-sensivel whitespace-nowrap">{reais(total / 100)}</strong>
            </div>
            <div className="h-2 bg-muted rounded-full">
              <div
                className="bg-primary rounded-full h-full"
                style={{ width: (100 * total) / Math.max(1, top[0][1]) + '%' }}
              />
            </div>
          </div>
        ))}
      </section>
      <section className="min-w-0 p-5">
        <h3 className="font-semibold">Valor por data de emissão</h3>
        {dias.length === 0 ? (
          <p>Sem datas disponíveis.</p>
        ) : (
          <>
            {destaque && (
              <p className="mt-3 text-xs text-muted-foreground">
                {destaque[0]} ·{' '}
                <strong className="valor-sensivel text-foreground">{reais(destaque[1] / 100)}</strong>
              </p>
            )}
            <div className="flex gap-2 overflow-x-auto pt-2">
              {dias.map(([data, total]) => (
                <button
                  key={data}
                  aria-label={data}
                  aria-pressed={data === destaque?.[0]}
                  onFocus={() => selecionar(data)}
                  onMouseEnter={() => selecionar(data)}
                  onClick={() => selecionar(data)}
                  className="group flex flex-1 flex-col items-center min-w-12 h-52 justify-end"
                >
                  <span
                    className="w-7 bg-primary/40 rounded-t group-aria-pressed:bg-primary"
                    style={{ height: Math.max(1, (174 * total) / max) }}
                  />
                  <span className="text-xs text-muted-foreground pt-2">{data.slice(0, 5)}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  )
}

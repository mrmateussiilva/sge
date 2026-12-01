import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Paginacao } from '@/types'

interface PaginationProps {
  paginacao: Paginacao
  onPage: (pagina: number) => void
  /** Substantivo do total, no plural (ex.: "movimentações"). */
  rotulo?: string
  isLoading?: boolean
}

/** Barra de paginação padrão. Não renderiza nada quando há uma página só. */
export function Pagination({ paginacao, onPage, rotulo = 'registros', isLoading = false }: PaginationProps) {
  if (paginacao.total_paginas <= 1) return null

  return (
    <nav aria-label="Paginação" className="flex items-center justify-between gap-4 pt-2">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Página <span className="font-semibold text-foreground">{paginacao.pagina_atual}</span> de{' '}
        <span className="font-semibold text-foreground">{paginacao.total_paginas}</span> (
        {paginacao.total_itens} {rotulo})
      </p>

      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label="Página anterior"
          onClick={() => onPage(paginacao.pagina_atual - 1)}
          disabled={!paginacao.tem_anterior || isLoading}
          className="gap-1 h-8 text-xs"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Anterior</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-label="Próxima página"
          onClick={() => onPage(paginacao.pagina_atual + 1)}
          disabled={!paginacao.tem_proxima || isLoading}
          className="gap-1 h-8 text-xs"
        >
          <span>Próxima</span>
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
    </nav>
  )
}

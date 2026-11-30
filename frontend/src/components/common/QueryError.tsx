import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/api/client'

interface QueryErrorProps {
  error?: unknown
  onRetry?: () => void
  title?: string
}

export function QueryError({ error, onRetry, title = 'Não foi possível carregar os dados' }: QueryErrorProps) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
      <AlertTriangle className="w-6 h-6 text-destructive" />
      <p className="font-medium text-sm">{title}</p>
      <p className="text-xs text-muted-foreground max-w-md">{getErrorMessage(error, 'Verifique sua conexão e tente novamente.')}</p>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Tentar novamente
        </Button>
      )}
    </div>
  )
}

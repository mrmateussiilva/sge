import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
  /** Quando esta chave muda (ex.: rota), o erro é limpo. */
  resetKey?: string
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro de renderização:', error, info.componentStack)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="flex flex-col items-center justify-center gap-3 min-h-[40vh] text-center">
        <AlertTriangle className="w-8 h-8 text-destructive" />
        <h2 className="font-semibold text-lg">Algo deu errado ao carregar esta tela</h2>
        <p className="text-sm text-muted-foreground max-w-md">
          Tente novamente. Se o problema continuar, recarregue a página.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => this.setState({ error: null })}>
            Tentar novamente
          </Button>
          <Button onClick={() => window.location.reload()}>Recarregar página</Button>
        </div>
      </div>
    )
  }
}

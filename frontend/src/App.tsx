import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { toast } from 'sonner'
import { AppLayout } from '@/components/layout/AppLayout'
import { ApiError, getErrorMessage } from '@/api/client'

/** Carrega uma página com export nomeado como componente lazy. */
function lazyPage<K extends string>(
  loader: () => Promise<Record<K, ComponentType>>,
  nome: K
): LazyExoticComponent<ComponentType> {
  return lazy(() => loader().then((m) => ({ default: m[nome] })))
}

const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'), 'DashboardPage')
const ProdutosPage = lazyPage(() => import('@/pages/ProdutosPage'), 'ProdutosPage')
const ProdutoDetalhePage = lazyPage(() => import('@/pages/ProdutoDetalhePage'), 'ProdutoDetalhePage')
const MovimentacoesPage = lazyPage(() => import('@/pages/MovimentacoesPage'), 'MovimentacoesPage')
const OrdensPage = lazyPage(() => import('@/pages/OrdensPage'), 'OrdensPage')
const OrdemDetalhePage = lazyPage(() => import('@/pages/OrdemDetalhePage'), 'OrdemDetalhePage')
const FornecedoresPage = lazyPage(() => import('@/pages/FornecedoresPage'), 'FornecedoresPage')
const CategoriasPage = lazyPage(() => import('@/pages/CategoriasPage'), 'CategoriasPage')
const RelatoriosPage = lazyPage(() => import('@/pages/RelatoriosPage'), 'RelatoriosPage')
const FechamentosPage = lazyPage(() => import('@/pages/FechamentosPage'), 'FechamentosPage')
const FechamentoDetalhePage = lazyPage(() => import('@/pages/FechamentoDetalhePage'), 'FechamentoDetalhePage')
const LogsPage = lazyPage(() => import('@/pages/LogsPage'), 'LogsPage')
const UsuariosPage = lazyPage(() => import('@/pages/UsuariosPage'), 'UsuariosPage')
const NotificacoesPage = lazyPage(() => import('@/pages/NotificacoesPage'), 'NotificacoesPage')
const NotasFiscaisPage = lazyPage(() => import('@/pages/NotasFiscaisPage'), 'NotasFiscaisPage')
const ReposicaoPage = lazyPage(() => import('@/pages/ReposicaoPage'), 'ReposicaoPage')
const InteligenciaComprasPage = lazyPage(() => import('@/pages/InteligenciaComprasPage'), 'InteligenciaComprasPage')
const ConsumoMaterialPage = lazyPage(() => import('@/pages/ConsumoMaterialPage'), 'ConsumoMaterialPage')
const NotFoundPage = lazyPage(() => import('@/pages/NotFoundPage'), 'NotFoundPage')

/**
 * Rotas filhas de AppLayout. Ao adicionar um prefixo de primeiro nível aqui,
 * inclua-o também na regex `spa_routes` em core/urls.py.
 */
const ROTAS: { path?: string; index?: boolean; Component: ComponentType }[] = [
  { index: true, Component: DashboardPage },
  { path: 'produtos', Component: ProdutosPage },
  { path: 'produtos/:id', Component: ProdutoDetalhePage },
  { path: 'movimentacoes', Component: MovimentacoesPage },
  { path: 'ordens', Component: OrdensPage },
  { path: 'ordens/:id', Component: OrdemDetalhePage },
  { path: 'reposicao', Component: ReposicaoPage },
  { path: 'inteligencia-compras', Component: InteligenciaComprasPage },
  { path: 'consumo-material', Component: ConsumoMaterialPage },
  { path: 'notas-fiscais', Component: NotasFiscaisPage },
  { path: 'fornecedores', Component: FornecedoresPage },
  { path: 'categorias', Component: CategoriasPage },
  { path: 'relatorios', Component: RelatoriosPage },
  { path: 'fechamentos', Component: FechamentosPage },
  { path: 'fechamentos/:id', Component: FechamentoDetalhePage },
  { path: 'logs', Component: LogsPage },
  { path: 'usuarios', Component: UsuariosPage },
  { path: 'notificacoes', Component: NotificacoesPage },
  { path: '*', Component: NotFoundPage },
]

/** Erros de sessão já redirecionam para o login; os demais viram toast. */
function avisarErro(error: unknown) {
  if (error instanceof ApiError && (error.status === 401 || error.codigo === 'NAO_AUTENTICADO')) return
  toast.error(getErrorMessage(error, 'Falha ao carregar os dados.'), { id: 'erro-consulta' })
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // Só avisa quando já havia dados na tela (refetch em segundo plano falhou);
    // erros de carga inicial são exibidos pela própria página.
    onError: (error, query) => {
      if (query.state.data !== undefined) avisarErro(error)
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

const basename = typeof window !== 'undefined' && window.location.pathname.startsWith('/app') ? '/app' : '/'

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={basename}>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            {ROTAS.map(({ path, index, Component }) =>
              index ? (
                <Route key="index" index element={<Component />} />
              ) : (
                <Route key={path} path={path} element={<Component />} />
              )
            )}
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App

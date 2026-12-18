import { useState } from 'react'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import {
  Bell,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  History,
  Users,
  Plus,
  Trash2,
  Edit2,
  Send,
  Eye,
  ShieldAlert
} from 'lucide-react'
import { api, getErrorMessage } from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { useTableState } from '@/hooks/useTableState'
import { Pagination } from '@/components/ui/pagination'
import type { NotificacaoLog, NotificacaoLogsResponse, Paginacao } from '@/types'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { Modal } from '@/components/ui/modal'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState } from '@/components/common/QueryStates'
import { FormField } from '@/components/ui/field'

// Quando cada evento dispara (texto fixo: reflete o que o backend faz em notifications/events.py).
const EVENTOS_INFO: Record<string, { titulo: string; quando: string }> = {
  'stock.low': { titulo: 'Estoque baixo', quando: 'No momento em que uma movimentação leva o saldo ao mínimo ou menos (só na virada, não a cada saída).' },
  'stock.zero': { titulo: 'Estoque zerado', quando: 'Quando o saldo de um produto chega a zero.' },
  'stock.reminder': { titulo: 'Lembrete de estoque', quando: 'Resumo periódico (confere de hora em hora) dos itens zerados ou abaixo do mínimo, com sugestão de compra. Cada item volta a aparecer depois de 24 h.' },
  'nfe.received': { titulo: 'NF-e de fornecedor', quando: 'Quando a sincronização com a Omie encontra uma nota fiscal nova.' },
}

export function NotificacoesPage() {
  const { user } = useAuth()
  const isAdmin = user?.permissoes?.admin
  const queryClient = useQueryClient()
  
  // States
  const [abaEscolhida, setActiveTab] = useState('destinatarios')
  // Não-admins só veem o histórico (derivado, sem setState durante o render)
  const activeTab = isAdmin ? abaEscolhida : 'logs'
  // Página e filtros do histórico na URL (voltar/F5/compartilhar mantêm o recorte)
  const { page: pagina, setPage, update, searchParams } = useTableState()
  const logFiltroEvento = searchParams.get('evento') ?? ''
  const logFiltroStatus = searchParams.get('status') ?? ''
  const [modalDestinatarioOpen, setModalDestinatarioOpen] = useState(false)
  const [destinatarioEditando, setDestinatarioEditando] = useState<any>(null)
  const [modalDeleteOpen, setModalDeleteOpen] = useState(false)
  const [destinatarioParaDeletar, setDestinatarioParaDeletar] = useState<any>(null)
  const [confirmacaoExclusao, setConfirmacaoExclusao] = useState('')
  const [modalLogOpen, setModalLogOpen] = useState(false)
  const [logSelecionado, setLogSelecionado] = useState<NotificacaoLog | null>(null)

  // Queries
  const { data: configData, isLoading: configLoading } = useQuery({
    queryKey: ['notificacoes', 'configuracoes'],
    queryFn: () => api.get<{ eventos: any[]; destinatarios: any[] }>('/api/v1/notificacoes/configuracoes/'),
  })

  const { data: logsData, isLoading: logsLoading, isFetching: logsFetching } = useQuery({
    queryKey: ['notificacoes', 'logs', pagina, logFiltroEvento, logFiltroStatus],
    queryFn: () => {
      const params = new URLSearchParams()
      params.set('page', String(pagina))
      params.set('page_size', '20')
      if (logFiltroEvento) params.set('evento', logFiltroEvento)
      if (logFiltroStatus) params.set('status', logFiltroStatus)
      return api.get<NotificacaoLogsResponse>(`/api/v1/notificacoes/logs/?${params.toString()}`)
    },
    placeholderData: keepPreviousData,
  })

  // Mutations
  const toggleEventoMutation = useMutation({
    mutationFn: ({ event, enabled, audiences }: { event: string, enabled?: boolean, audiences?: string[] }) => 
      api.post(`/api/v1/notificacoes/eventos/${event}/toggle/`, { enabled, audiences }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notificacoes', 'configuracoes'] })
      toast.success('Configuração de evento atualizada')
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Erro ao atualizar configuração'))
  })

  const salvarDestinatarioMutation = useMutation({
    mutationFn: (data: any) => {
      if (destinatarioEditando) {
        return api.patch(`/api/v1/notificacoes/destinatarios/${destinatarioEditando.id}/`, data)
      }
      return api.post('/api/v1/notificacoes/destinatarios/', data)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notificacoes', 'configuracoes'] })
      toast.success(destinatarioEditando ? 'Destinatário atualizado' : 'Destinatário criado')
      setModalDestinatarioOpen(false)
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Erro ao salvar destinatário'))
  })

  const deletarDestinatarioMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/v1/notificacoes/destinatarios/${id}/`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notificacoes', 'configuracoes'] })
      toast.success('Destinatário excluído')
      setModalDeleteOpen(false)
      setConfirmacaoExclusao('')
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Erro ao excluir destinatário'))
  })
  
  const testarNotificacaoMutation = useMutation({
    mutationFn: (audience_key: string) => 
      api.post('/api/v1/notificacoes/teste/', { audience: audience_key, message: `Teste disparado pelo usuário ${user?.nome_completo}` }),
    onSuccess: (_resp, audience_key) => {
      toast.success(`Teste enviado para ${nomePorChave[audience_key] ?? audience_key}. Confira se chegou no WhatsApp.`)
      queryClient.invalidateQueries({ queryKey: ['notificacoes', 'logs'] })
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Erro ao enviar notificação'))
  })

  const eventos = configData?.eventos || []
  const destinatarios = configData?.destinatarios || []
  // Chaves padrão do n8n mais os destinatários cadastrados (sem repetir uma chave já listada).
  const opcoesDestino: { chave: string; rotulo: string }[] = [
    { chave: 'admin', rotulo: 'Administradores (admin)' },
    { chave: 'purchasing', rotulo: 'Compras (purchasing)' },
    ...destinatarios
      .filter((d: any) => d.audience_key !== 'admin' && d.audience_key !== 'purchasing')
      .map((d: any) => ({ chave: d.audience_key, rotulo: `${d.nome} (${d.audience_key})` })),
  ]
  // Chave já gravada num evento mas sem destinatário cadastrado (ex.: apagado): continua visível para poder desmarcar.
  for (const ev of eventos) {
    for (const chave of ev.audiences ?? []) {
      if (!opcoesDestino.some((o) => o.chave === chave)) opcoesDestino.push({ chave, rotulo: `${chave} (sem cadastro)` })
    }
  }
  const escolhidasDe = (ev: any): string[] => (ev.audiences?.length ? ev.audiences : (ev.audience ? [ev.audience] : []))
  const nomePorChave: Record<string, string> = Object.fromEntries(destinatarios.map((d: any) => [d.audience_key, d.nome]))
  // Eventos que cada chave recebe (só os habilitados) para mostrar nos cartões de destinatário.
  const eventosPorChave = (chave: string) => eventos.filter((ev: any) => ev.enabled && escolhidasDe(ev).includes(chave))
  const eventosComProblema = eventos.filter((ev: any) => {
    if (!ev.enabled) return false
    const ativos = escolhidasDe(ev).filter((c) => {
      const d = destinatarios.find((x: any) => x.audience_key === c)
      return d ? d.ativo : true
    })
    return ativos.length === 0
  })
  const logs = logsData?.itens || []
  const paginacao: Paginacao = logsData?.paginacao ?? {
    pagina_atual: 1,
    total_paginas: 1,
    total_itens: 0,
    tem_proxima: false,
    tem_anterior: false,
    itens_por_pagina: 20,
  }

  const handleSalvarDestinatario = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formData = new FormData(e.currentTarget)
    salvarDestinatarioMutation.mutate({
      nome: formData.get('nome'),
      telefone: formData.get('telefone'),
      audience_key: formData.get('audience_key'),
    })
  }

  const getSeverityBadge = (severity: string) => {
    switch(severity) {
      case 'critical': return <Badge variant="destructive"><AlertTriangle className="w-3 h-3 mr-1" /> Crítico</Badge>
      case 'warning': return <Badge variant="warning"><AlertTriangle className="w-3 h-3 mr-1" /> Aviso</Badge>
      default: return <Badge variant="secondary">Info</Badge>
    }
  }

  return (
    <div className="flex-1 overflow-auto bg-background/95">
      <div className="p-6 max-w-7xl mx-auto space-y-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
            <Bell className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Notificações</h1>
            <p className="text-muted-foreground">Gerencie destinatários, eventos e acompanhe o histórico de disparos no n8n.</p>
          </div>
        </div>

        <div className="space-y-6">
          <div className="flex space-x-2 bg-muted/50 p-1 rounded-md">
            {isAdmin && (
              <>
                <button onClick={() => setActiveTab("destinatarios")} className={`flex items-center px-3 py-1.5 text-sm font-medium rounded-md transition-all ${activeTab === "destinatarios" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-muted"}`} type="button"><Users className="w-4 h-4 mr-2" /> Destinatários</button>
                <button onClick={() => setActiveTab("eventos")} className={`flex items-center px-3 py-1.5 text-sm font-medium rounded-md transition-all ${activeTab === "eventos" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-muted"}`} type="button"><ShieldAlert className="w-4 h-4 mr-2" /> Eventos do Sistema</button>
              </>
            )}
            <button onClick={() => setActiveTab("logs")} className={`flex items-center px-3 py-1.5 text-sm font-medium rounded-md transition-all ${activeTab === "logs" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-muted"}`} type="button"><History className="w-4 h-4 mr-2" /> Histórico de Envios</button>
          </div>

          {isAdmin && (
            <>
              {activeTab === "destinatarios" && (<div className="space-y-4 outline-none">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Grupos e Destinatários</h2>
                  <Button onClick={() => {
                    setDestinatarioEditando(null)
                    setModalDestinatarioOpen(true)
                  }}>
                    <Plus className="w-4 h-4 mr-2" /> Adicionar Destinatário
                  </Button>
                </div>
                
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {destinatarios.map((dest: any) => (
                    <Card key={dest.id} className={!dest.ativo ? 'opacity-70' : ''}>
                      <CardHeader className="pb-3 flex flex-row items-start justify-between space-y-0">
                        <div>
                          <CardTitle className="text-base">{dest.nome}</CardTitle>
                          <CardDescription className="font-mono mt-1 text-xs">{dest.telefone}</CardDescription>
                        </div>
                        <Checkbox aria-label="Destinatário ativo" checked={dest.ativo} onChange={(e) => ((checked) => salvarDestinatarioMutation.mutate({ ativo: checked }))(e.target.checked)} onClick={() => setDestinatarioEditando(dest)} />
                      </CardHeader>
                      <CardContent>
                        <div className="mb-3 flex flex-wrap gap-1">
                          {!dest.ativo ? (
                            <Badge variant="warning">Inativo: não recebe nada</Badge>
                          ) : eventosPorChave(dest.audience_key).length === 0 ? (
                            <Badge variant="warning">Não recebe nenhum evento</Badge>
                          ) : (
                            eventosPorChave(dest.audience_key).map((ev: any) => (
                              <Badge key={ev.event} variant="secondary" className="text-xs">{EVENTOS_INFO[ev.event]?.titulo ?? ev.description}</Badge>
                            ))
                          )}
                        </div>
                        <div className="flex items-center justify-between mt-2">
                          <Badge variant="outline" className="font-mono text-xs">{dest.audience_key}</Badge>
                          <div className="flex gap-2">
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" onClick={() => {
                              setDestinatarioEditando(dest)
                              setModalDestinatarioOpen(true)
                            }}>
                              <Edit2 className="w-4 h-4" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-primary" onClick={() => testarNotificacaoMutation.mutate(dest.audience_key)}>
                              <Send className="w-4 h-4" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => {
                              setDestinatarioParaDeletar(dest)
                              setModalDeleteOpen(true)
                            }}>
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                  {destinatarios.length === 0 && !configLoading && (
                    <div className="col-span-full border-2 border-dashed rounded-xl"><EmptyState icon={Users} title="Nenhum destinatário cadastrado" /></div>
                  )}
                </div>
              </div>)}

              {activeTab === "eventos" && (<div className="space-y-4 outline-none">
                <p className="text-sm text-muted-foreground">
                  Cada linha é uma pessoa ou grupo; cada coluna é um evento. Marque onde a pessoa deve receber o aviso no WhatsApp. Cada pessoa marcada recebe a sua própria mensagem.
                </p>

                {eventosComProblema.length > 0 && (
                  <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                    <p className="font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Estes eventos não chegam a ninguém agora:</p>
                    <ul className="mt-1 list-disc pl-6">
                      {eventosComProblema.map((ev: any) => (
                        <li key={ev.event}>{EVENTOS_INFO[ev.event]?.titulo ?? ev.description}: todos os destinatários marcados estão inativos.</li>
                      ))}
                    </ul>
                  </div>
                )}

                <Card>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/40 align-top">
                          <th className="p-3 text-left font-medium min-w-48">Quem</th>
                          {eventos.map((ev: any) => (
                            <th key={ev.event} className="p-3 text-left font-normal min-w-48">
                              <div className="flex items-center gap-2">
                                <Checkbox aria-label={`Evento ${ev.event} habilitado`} checked={ev.enabled} onChange={(e) => ((checked) => toggleEventoMutation.mutate({ event: ev.event, enabled: checked }))(e.target.checked)} />
                                <span className="font-semibold">{EVENTOS_INFO[ev.event]?.titulo ?? ev.description}</span>
                              </div>
                              <Badge variant="outline" className="font-mono mt-1">{ev.event}</Badge>
                              {!ev.enabled && <Badge variant="warning" className="ml-1 mt-1">Desligado</Badge>}
                              <p className="mt-1 text-xs text-muted-foreground">{EVENTOS_INFO[ev.event]?.quando}</p>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {opcoesDestino.map((opcao) => {
                          const cadastro = destinatarios.find((d: any) => d.audience_key === opcao.chave)
                          return (
                            <tr key={opcao.chave} className={cadastro && !cadastro.ativo ? 'opacity-60' : ''}>
                              <td className="p-3">
                                <div className="font-medium">{opcao.rotulo}</div>
                                {cadastro ? (
                                  <div className="text-xs text-muted-foreground font-mono">{cadastro.telefone}{!cadastro.ativo && ' · inativo'}</div>
                                ) : (
                                  <div className="text-xs text-amber-600">Sem cadastro: usa o número fixo do n8n, se existir</div>
                                )}
                              </td>
                              {eventos.map((ev: any) => {
                                const escolhidas = escolhidasDe(ev)
                                return (
                                  <td key={ev.event} className="p-3">
                                    <Checkbox
                                      aria-label={`${opcao.rotulo} recebe ${ev.event}`}
                                      checked={escolhidas.includes(opcao.chave)}
                                      onChange={(e) => {
                                        const novas = e.target.checked
                                          ? [...escolhidas, opcao.chave]
                                          : escolhidas.filter((c) => c !== opcao.chave)
                                        if (novas.length === 0) {
                                          toast.error('Escolha ao menos um destinatário para este evento')
                                          return
                                        }
                                        toggleEventoMutation.mutate({ event: ev.event, audiences: novas })
                                      }}
                                    />
                                  </td>
                                )
                              })}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>)}
            </>
          )}

          {activeTab === "logs" && (<div className="space-y-4 outline-none">
            <Card>
              <CardHeader className="py-4 border-b">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex gap-2 flex-1">
                    <Select value={logFiltroEvento} onChange={(e) => update({ evento: e.target.value })} aria-label="Filtrar por evento">
                      
                        <option value="" disabled>Todos os eventos</option>
                      
                      
                        <option value="">Todos os eventos</option>
                        <option value="stock.low">Estoque Baixo</option>
                        <option value="stock.zero">Estoque Zerado</option>
                        <option value="stock.reminder">Lembrete de Estoque</option>
                        <option value="nfe.received">NF-e de Fornecedor</option>
                        <option value="teste_sistema">Teste de Sistema</option>
                      
                    </Select>
                    <Select value={logFiltroStatus} onChange={(e) => update({ status: e.target.value })} aria-label="Filtrar por status">
                      
                        <option value="" disabled>Qualquer status</option>
                      
                      
                        <option value="">Qualquer status</option>
                        <option value="sucesso">Sucesso</option>
                        <option value="erro">Erro</option>
                      
                    </Select>
                  </div>
                </div>
              </CardHeader>
              <div className="relative">
                {logsFetching && (
                  <div className="absolute inset-0 bg-background/50 flex items-center justify-center z-10">
                    <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  </div>
                )}
                <div className="divide-y border-b">
                  {logs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between p-4 hover:bg-muted/50 transition-colors">
                      <div className="flex items-start gap-4">
                        <div className="mt-1">
                          {log.sucesso ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                          ) : (
                            <XCircle className="w-5 h-5 text-destructive" />
                          )}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-medium">{log.event}</span>
                            {getSeverityBadge(log.severity)}
                            <Badge variant="outline" className="text-xs">{nomePorChave[log.audience] ? `${nomePorChave[log.audience]} (${log.audience})` : log.audience}</Badge>
                          </div>
                          <div className="text-sm text-muted-foreground flex gap-4">
                            <span>{new Date(log.created_at).toLocaleString('pt-BR')}</span>
                            {log.http_status && <span>HTTP {log.http_status}</span>}
                          </div>
                          {log.erro && (
                            <p className="text-sm text-destructive mt-1 font-medium">{log.erro}</p>
                          )}
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => {
                        setLogSelecionado(log)
                        setModalLogOpen(true)
                      }}>
                        <Eye className="w-4 h-4 mr-2" /> Detalhes
                      </Button>
                    </div>
                  ))}
                  {logs.length === 0 && !logsLoading && (
                    <EmptyState icon={History} title="Nenhum log de notificação encontrado" />
                  )}
                </div>
              </div>
              <div className="px-4 pb-4">
                <Pagination paginacao={paginacao} onPage={setPage} rotulo="registros" isLoading={logsLoading} />
              </div>
            </Card>
          </div>)}
        </div>
      </div>

      {/* Modals */}
      <Modal isOpen={modalDestinatarioOpen} onClose={() => setModalDestinatarioOpen(false)} title={destinatarioEditando ? 'Editar Destinatário' : 'Novo Destinatário'} description="Cadastre o telefone WhatsApp e a chave de roteamento do n8n.">
        
          
            
            
          
          <form onSubmit={handleSalvarDestinatario} className="space-y-4 mt-2">
            <FormField label="Nome do Grupo/Pessoa" className="space-y-2">
              {(campo) => (
                <Input {...campo} name="nome" defaultValue={destinatarioEditando?.nome} placeholder="Ex: Compras" required />
              )}
            </FormField>
            <FormField label="Telefone WhatsApp" className="space-y-2">
              {(campo) => (
                <Input {...campo} name="telefone" defaultValue={destinatarioEditando?.telefone} placeholder="Ex: +5511999999999" required />
              )}
            </FormField>
            <div className="space-y-2">
              <label htmlFor="audience-key">Chave de Roteamento (Audience Key)</label>
              <Input
                id="audience-key"
                name="audience_key" 
                defaultValue={destinatarioEditando?.audience_key} 
                placeholder="Ex: purchasing" 
                required 
                className="font-mono text-sm"
              />
              <p className="text-xs text-muted-foreground">Use apenas letras, números e underline.</p>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setModalDestinatarioOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={salvarDestinatarioMutation.isPending}>Salvar</Button>
            </div>
          </form>
        
      </Modal>

      <Modal isOpen={modalDeleteOpen} onClose={() => setModalDeleteOpen(false)} title="Excluir Destinatário" description={<>Você está prestes a excluir <b>{destinatarioParaDeletar?.nome}</b>. Esta ação não pode ser desfeita.</>}>
        
          
            
            
          
          <FormField label="Digite EXCLUIR para confirmar" className="space-y-3 py-4">
            {(campo) => (
              <Input {...campo} 
                value={confirmacaoExclusao} 
                onChange={(e) => setConfirmacaoExclusao(e.target.value)}
                placeholder="EXCLUIR"
              />
            )}
          </FormField>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setModalDeleteOpen(false)}>Cancelar</Button>
            <Button 
              variant="destructive" 
              disabled={confirmacaoExclusao !== 'EXCLUIR' || deletarDestinatarioMutation.isPending}
              onClick={() => deletarDestinatarioMutation.mutate(destinatarioParaDeletar?.id)}
            >
              Excluir Destinatário
            </Button>
          </div>
        
      </Modal>

      <Modal isOpen={modalLogOpen} onClose={() => setModalLogOpen(false)} title="Detalhes do Log" description={`UUID: ${logSelecionado?.event_id}`}>
        <div className="max-w-3xl">
          
            
            
          
          {logSelecionado && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm bg-muted/30 p-4 rounded-lg">
                <div><span className="text-muted-foreground">Evento:</span> <span className="font-medium">{logSelecionado.event}</span></div>
                <div><span className="text-muted-foreground">Audience:</span> <span className="font-medium">{logSelecionado.audience}</span></div>
                <div><span className="text-muted-foreground">Status:</span> {logSelecionado.sucesso ? <span className="text-emerald-500 font-medium">Sucesso</span> : <span className="text-destructive font-medium">Erro</span>}</div>
                <div><span className="text-muted-foreground">Data/Hora:</span> {new Date(logSelecionado.created_at).toLocaleString('pt-BR')}</div>
                <div><span className="text-muted-foreground">HTTP Status:</span> {logSelecionado.http_status || '-'}</div>
                <div><span className="text-muted-foreground">Severidade:</span> {getSeverityBadge(logSelecionado.severity)}</div>
              </div>
              
              {logSelecionado.erro && (
                <div>
                  <h4 className="text-sm font-semibold mb-2 text-destructive">Mensagem de Erro</h4>
                  <pre className="bg-destructive/10 text-destructive p-3 rounded-md text-xs whitespace-pre-wrap font-mono">
                    {logSelecionado.erro}
                  </pre>
                </div>
              )}

              <div>
                <h4 className="text-sm font-semibold mb-2">Payload JSON Enviado</h4>
                <pre className="bg-muted p-3 rounded-md text-xs overflow-auto max-h-[300px] font-mono">
                  {JSON.stringify(logSelecionado.payload, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}

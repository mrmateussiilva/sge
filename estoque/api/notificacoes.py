import json
import logging

from django.core.paginator import Paginator
from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods, require_POST
from django.contrib.auth.decorators import login_required
from django.views.decorators.csrf import ensure_csrf_cookie

from notifications.telefone import normalizar_telefone
from notifications.models import NotificationEventConfig, NotificationRecipient, NotificationLog
from notifications.client import NotificationClient

logger = logging.getLogger(__name__)

PAGE_SIZE_PADRAO = 20
PAGE_SIZE_MAXIMO = 100

ERRO_DADOS_INVALIDOS = 'Dados inválidos. Confira os campos enviados.'
ERRO_GENERICO = 'Não foi possível concluir a operação.'
ERRO_CHAVE_DUPLICADA = 'Já existe um destinatário com essa chave de roteamento. Use outra chave.'


def _erro_de_escrita(exc):
    """Resposta 400 sem expor o texto interno da exceção (SQL, caminhos, nomes de campo)."""
    if isinstance(exc, (json.JSONDecodeError, KeyError, TypeError, ValueError)):
        mensagem = ERRO_DADOS_INVALIDOS
    else:
        logger.exception('Falha ao gravar configuração de notificações')
        mensagem = ERRO_GENERICO
    return JsonResponse({'ok': False, 'erro': mensagem}, status=400)


def _validar_audiences(valor):
    """Lista de chaves de roteamento sem repetição; ValueError (vira 400) se vazia ou malformada."""
    if not isinstance(valor, list):
        raise ValueError('audiences deve ser uma lista')
    chaves = []
    for item in valor:
        if not isinstance(item, str):
            raise ValueError('chave de roteamento inválida')
        chave = item.strip()
        if len(chave) > 100:
            raise ValueError('chave de roteamento longa demais')
        if chave and chave not in chaves:
            chaves.append(chave)
    if not chaves:
        raise ValueError('escolha ao menos um destinatário')
    return chaves


def _is_admin(user):
    """Admin = superusuário ou membro do grupo "Admin" (mesma regra de /api/v1/me/).

    Atenção: o usuário do Django não tem atributo ``permissoes``; esse objeto só existe
    na resposta JSON de ``/me/``. Ler esse atributo aqui negava acesso a todo mundo.
    """
    if not getattr(user, 'is_authenticated', False):
        return False
    return user.is_superuser or user.groups.filter(name='Admin').exists()


@login_required
@require_http_methods(['GET'])
def listar_configuracoes(request):
    eventos = NotificationEventConfig.objects.all()
    # Telefones são dado pessoal: só admin vê a lista (a tela só a mostra para admin).
    destinatarios = NotificationRecipient.objects.all() if _is_admin(request.user) else []

    dados_eventos = [
        {
            'event': ev.event,
            'description': ev.description,
            'enabled': ev.enabled,
            'audience': ev.audience,
            'audiences': ev.lista_audiences(),
        }
        for ev in eventos
    ]

    dados_destinatarios = [
        {
            'id': dest.id,
            'nome': dest.nome,
            'telefone': dest.telefone,
            'audience_key': dest.audience_key,
            'ativo': dest.ativo,
        }
        for dest in destinatarios
    ]

    return JsonResponse({
        'ok': True,
        'eventos': dados_eventos,
        'destinatarios': dados_destinatarios,
    })


@login_required
@require_http_methods(['POST'])
def toggle_evento(request, event_name):
    if not _is_admin(request.user):
        return JsonResponse({'ok': False, 'erro': 'Acesso negado'}, status=403)

    try:
        data = json.loads(request.body)
        evento = NotificationEventConfig.objects.get(event=event_name)
        
        if 'enabled' in data:
            evento.enabled = data['enabled']
        if 'audiences' in data:
            evento.audiences = _validar_audiences(data['audiences'])
            evento.audience = evento.audiences[0]
        elif data.get('audience') is not None:
            # Formato antigo (uma só chave): vira uma lista de um item.
            evento.audiences = _validar_audiences([data['audience']])
            evento.audience = evento.audiences[0]

        evento.save()
        return JsonResponse({'ok': True})
    except NotificationEventConfig.DoesNotExist:
        return JsonResponse({'ok': False, 'erro': 'Evento não encontrado'}, status=404)
    except Exception as e:
        return _erro_de_escrita(e)


@login_required
@require_http_methods(['GET', 'POST'])
def gerenciar_destinatarios(request):
    if request.method == 'GET':
        if not _is_admin(request.user):
            return JsonResponse({'ok': False, 'erro': 'Acesso negado'}, status=403)
        destinatarios = NotificationRecipient.objects.all()
        dados = [
            {
                'id': dest.id,
                'nome': dest.nome,
                'telefone': dest.telefone,
                'audience_key': dest.audience_key,
                'ativo': dest.ativo,
            }
            for dest in destinatarios
        ]
        return JsonResponse({'ok': True, 'itens': dados})
        
    elif request.method == 'POST':
        if not _is_admin(request.user):
            return JsonResponse({'ok': False, 'erro': 'Acesso negado'}, status=403)
            
        try:
            data = json.loads(request.body)
            try:
                telefone = normalizar_telefone(data['telefone'])
            except ValueError as exc:
                return JsonResponse({'ok': False, 'erro': str(exc)}, status=400)
            with transaction.atomic():
                destinatario = NotificationRecipient.objects.create(
                    nome=data['nome'],
                    telefone=telefone,
                    audience_key=data['audience_key'],
                    ativo=data.get('ativo', True)
                )
            return JsonResponse({
                'ok': True, 
                'id': destinatario.id,
                'nome': destinatario.nome,
                'telefone': destinatario.telefone,
                'audience_key': destinatario.audience_key,
                'ativo': destinatario.ativo
            }, status=201)
        except IntegrityError:
            return JsonResponse({'ok': False, 'erro': ERRO_CHAVE_DUPLICADA}, status=409)
        except Exception as e:
            return _erro_de_escrita(e)


@login_required
@require_http_methods(['PATCH', 'DELETE'])
def detalhe_destinatario(request, destinatario_id):
    if not _is_admin(request.user):
        return JsonResponse({'ok': False, 'erro': 'Acesso negado'}, status=403)

    try:
        destinatario = NotificationRecipient.objects.get(id=destinatario_id)
    except NotificationRecipient.DoesNotExist:
        return JsonResponse({'ok': False, 'erro': 'Destinatário não encontrado'}, status=404)
        
    if request.method == 'PATCH':
        try:
            data = json.loads(request.body)
            if 'nome' in data:
                destinatario.nome = data['nome']
            if 'telefone' in data:
                try:
                    destinatario.telefone = normalizar_telefone(data['telefone'])
                except ValueError as exc:
                    return JsonResponse({'ok': False, 'erro': str(exc)}, status=400)
            if 'audience_key' in data:
                destinatario.audience_key = data['audience_key']
            if 'ativo' in data:
                destinatario.ativo = data['ativo']
                
            with transaction.atomic():
                destinatario.save()
            return JsonResponse({'ok': True})
        except IntegrityError:
            return JsonResponse({'ok': False, 'erro': ERRO_CHAVE_DUPLICADA}, status=409)
        except Exception as e:
            return _erro_de_escrita(e)
            
    elif request.method == 'DELETE':
        destinatario.delete()
        return JsonResponse({'ok': True})


@login_required
@require_http_methods(['GET'])
def listar_logs(request):
    logs = NotificationLog.objects.all()
    
    # Filtros
    evento = request.GET.get('evento')
    if evento:
        logs = logs.filter(event=evento)
        
    status = request.GET.get('status')
    if status == 'sucesso':
        logs = logs.filter(sucesso=True)
    elif status == 'erro':
        logs = logs.filter(sucesso=False)
        
    # Paginação
    try:
        page_num = int(request.GET.get('page', 1))
        page_size = int(request.GET.get('page_size', PAGE_SIZE_PADRAO))
    except ValueError:
        page_num = 1
        page_size = PAGE_SIZE_PADRAO
    # page_size=0 causava ZeroDivisionError (500) e valores enormes carregavam a tabela inteira.
    page_num = max(page_num, 1)
    page_size = min(max(page_size, 1), PAGE_SIZE_MAXIMO)
        
    paginator = Paginator(logs, page_size)
    page_obj = paginator.get_page(page_num)
    
    dados = [
        {
            'id': log.id,
            'event': log.event,
            'event_id': str(log.event_id),
            'severity': log.severity,
            'audience': log.audience,
            'sucesso': log.sucesso,
            'payload': log.payload,
            'http_status': log.http_status,
            'erro': log.erro,
            'created_at': log.created_at.isoformat(),
        }
        for log in page_obj
    ]
    
    return JsonResponse({
        'ok': True,
        'itens': dados,
        'paginacao': {
            'pagina_atual': page_obj.number,
            'total_paginas': paginator.num_pages,
            'total_itens': paginator.count,
            'tem_proxima': page_obj.has_next(),
            'tem_anterior': page_obj.has_previous(),
        }
    })


@login_required
@require_POST
def disparar_teste_notificacao(request):
    # Dispara o webhook de verdade (pode chegar ao WhatsApp): só admin.
    if not _is_admin(request.user):
        return JsonResponse({'ok': False, 'erro': 'Acesso negado'}, status=403)
    try:
        data = json.loads(request.body)
        audience = data.get('audience', 'admin')
        # A tela envia "message"; aceita também "mensagem". Limita o tamanho do texto livre.
        mensagem = str(
            data.get('mensagem') or data.get('message') or 'Este é um teste de notificação do SGE!'
        )[:500]
    except Exception:
        audience = 'admin'
        mensagem = 'Este é um teste genérico de notificação do SGE!'
        
    sucesso = NotificationClient.send(
        event='teste_sistema',
        audience=audience,
        data={
            'mensagem': mensagem,
            'usuario': request.user.username
        }
    )

    if sucesso:
        return JsonResponse({'ok': True, 'mensagem': 'Evento enviado para o Webhook com sucesso!'})
    else:
        return JsonResponse({'ok': False, 'erro': 'Falha ao comunicar com o webhook. Verifique os logs e as variáveis de ambiente.'}, status=500)

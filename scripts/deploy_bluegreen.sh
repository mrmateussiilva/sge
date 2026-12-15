#!/usr/bin/env bash
# Deploy blue/green sem indisponibilidade (executado na VPS pelo workflow "Deploy para VPS").
#
#   1. baixa a imagem pronta do GHCR (SGE_IMAGE) ou, sem ela, constrói na VPS (a cor ativa continua atendendo);
#   2. sobe a cor inativa com a versão nova e espera ficar saudável (migrations rodam aqui);
#   3. atualiza worker e proxy;
#   4. confirma que o proxy atende a versão nova e só então para a cor antiga.
#
# Se a cor nova não ficar saudável, ela é parada e a antiga segue no ar (o script termina com erro).
# As migrations rodam com a versão antiga ainda atendendo: precisam ser compatíveis com o código
# anterior (adicionar campo/tabela é seguro; renomear/remover exige dois deploys).

set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-180}"
URL_PROXY="${DEPLOY_PROXY_URL:-http://127.0.0.1:8000/health/}"

log() { printf '==> %s\n' "$*"; }
rodando() { [[ -n "$(docker compose ps --status running -q "$1" 2>/dev/null)" ]]; }

esperar_saudavel() {
    local servico="$1" limite=$((SECONDS + TIMEOUT)) id estado
    while ((SECONDS < limite)); do
        id="$(docker compose ps -q "$servico" 2>/dev/null | head -n 1)"
        if [[ -n "$id" ]]; then
            estado="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)"
            case "$estado" in
                healthy) return 0 ;;
                exited | dead) return 1 ;;
            esac
        fi
        sleep 2
    done
    return 1
}

proxy_ok() {
    curl --fail --silent --show-error --max-time 5 -H 'X-Forwarded-Proto: https' "$URL_PROXY" 2>/dev/null
}

if rodando web-blue && ! rodando web-green; then
    ATIVA=blue NOVA=green
elif rodando web-green && ! rodando web-blue; then
    ATIVA=green NOVA=blue
elif rodando web-blue && rodando web-green; then
    log 'AVISO: as duas cores estão rodando (deploy anterior interrompido). Recriando a blue e parando a green.'
    ATIVA=green NOVA=blue
else
    log 'Nenhuma cor rodando (primeiro deploy blue/green ou migração do serviço antigo).'
    ATIVA='' NOVA=blue
fi
log "Cor ativa: ${ATIVA:-nenhuma} | cor nova: $NOVA"

if [[ -n "${SGE_IMAGE:-}" ]]; then
    # Imagem já construída pelo GitHub Actions: a VPS só baixa (sem build de Node/Python aqui).
    log "Baixando a imagem pronta ($SGE_IMAGE)..."
    docker pull "$SGE_IMAGE"
    docker tag "$SGE_IMAGE" sge-app:latest
    docker rmi "$SGE_IMAGE" >/dev/null 2>&1 || true
else
    # Sem SGE_IMAGE (deploy manual): constrói na própria VPS, como antes.
    log 'Construindo a imagem nova (o site continua no ar)...'
    docker compose build worker
fi

log "Subindo web-$NOVA com a versão nova..."
docker compose up -d --no-deps --force-recreate "web-$NOVA"

log "Esperando web-$NOVA ficar saudável (até ${TIMEOUT}s)..."
if ! esperar_saudavel "web-$NOVA"; then
    log "ERRO: web-$NOVA não ficou saudável. Logs:"
    docker compose logs --tail=100 "web-$NOVA" || true
    docker compose stop "web-$NOVA" || true
    log "A versão anterior segue no ar (cor ativa: ${ATIVA:-nenhuma})."
    exit 1
fi

log 'Atualizando worker (backup, lembretes e replicação)...'
docker compose up -d --no-deps worker

# Instalação antiga (serviço único "sge" na porta 8000): sai de cena só agora, com a cor nova pronta.
if [[ -z "$ATIVA" ]]; then
    ANTIGOS="$(docker ps -aq \
        --filter 'label=com.docker.compose.service=sge' \
        --filter "label=com.docker.compose.project.working_dir=$PWD")"
    if [[ -n "$ANTIGOS" ]]; then
        log 'Removendo o container antigo (serviço sge); o proxy assume a porta 8000...'
        # shellcheck disable=SC2086
        docker rm -f $ANTIGOS >/dev/null
    fi
fi

log 'Subindo/atualizando o proxy...'
docker compose up -d --no-deps proxy

log 'Conferindo o site pelo proxy...'
limite=$((SECONDS + 60))
until RESPOSTA="$(proxy_ok)"; do
    if ((SECONDS >= limite)); then
        log 'ERRO: o proxy não respondeu ao health check.'
        docker compose logs --tail=50 proxy || true
        if [[ -n "$ATIVA" ]]; then
            docker compose stop "web-$NOVA" || true
            log "Revertido: web-$ATIVA segue atendendo."
        fi
        exit 1
    fi
    sleep 2
done
log "Proxy respondeu: $RESPOSTA"

if [[ -n "$ATIVA" ]]; then
    log "Parando web-$ATIVA (versão antiga) com encerramento gracioso..."
    docker compose stop "web-$ATIVA"
fi

if ! proxy_ok >/dev/null; then
    log 'ERRO: o site parou de responder depois de trocar a cor.'
    exit 1
fi

log 'Limpando imagens antigas...'
docker image prune -f >/dev/null

log "Deploy concluído! Cor ativa: $NOVA"

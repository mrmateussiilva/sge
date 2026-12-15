#!/bin/bash
set -e

# Papel do container (deploy blue/green):
#   web    -> migrations + estáticos + Gunicorn (as cores blue e green)
#   worker -> daemon de backup, lembretes, fila de webhook e Litestream (um só, não é recriado a cada cor)
#   all    -> tudo junto (docker compose local sem blue/green; padrão)
SGE_ROLE="${SGE_ROLE:-all}"

# Se a URL de réplica estiver configurada e o banco local ainda não existir, restaura do backup
if [ -n "$LITESTREAM_REPLICA_URL" ] && [ ! -f /app/data/db.sqlite3 ]; then
  echo "[Litestream] Restaurando banco de dados a partir da réplica..."
  litestream restore -if-replica-exists -config /app/litestream.yml /app/data/db.sqlite3 || true
fi

if [ "$SGE_ROLE" = "web" ] || [ "$SGE_ROLE" = "all" ]; then
  python manage.py migrate --noinput

  # Cria o superusuário apenas se username e senha foram informados.
  # "já existe" é esperado nas reinicializações; qualquer outro erro continua visível no log.
  if [ -n "${DJANGO_SUPERUSER_USERNAME:-}" ] && [ -n "${DJANGO_SUPERUSER_PASSWORD:-}" ]; then
    python manage.py createsuperuser \
        --noinput \
        --username "$DJANGO_SUPERUSER_USERNAME" \
        --email "${DJANGO_SUPERUSER_EMAIL:-}" 2>&1 | grep -v "already taken" || true
  else
    echo "[Aviso] DJANGO_SUPERUSER_USERNAME/DJANGO_SUPERUSER_PASSWORD não definidos; superusuário não será criado."
  fi

  python manage.py collectstatic --noinput

fi

if [ "$SGE_ROLE" = "worker" ] || [ "$SGE_ROLE" = "all" ]; then
  # Inicia o daemon de backup periódico em Python em segundo plano (se habilitado ou padrão)
  if [ "${BACKUP_ENABLED:-true}" = "true" ]; then
    echo "[Backup] Iniciando daemon de backup periódico em segundo plano..."
    # Supervisor simples: se o daemon morrer, registra e reinicia após 30s
    (
      while true; do
        python scripts/backup_daemon.py || echo "[Backup] Daemon encerrou com erro; reiniciando em 30s..."
        sleep 30
      done
    ) &
  fi

  # Avaliação semanal independente do canal de notificações.
  (
    while true; do
      sleep 3600
      python manage.py avaliar_previsoes || echo "[Previsões] Nova tentativa no próximo ciclo."
    done
  ) &

  # Lembretes de estoque baixo no WhatsApp: a cada STOCK_REMINDER_CHECK_SECONDS verifica se há
  # produto abaixo do mínimo cujo último aviso passou de STOCK_REMINDER_HOURS (padrão 24h).
  if [ "${STOCK_REMINDER_ENABLED:-true}" = "true" ]; then
    echo "[Lembretes] Iniciando verificação periódica de estoque baixo em segundo plano..."
    (
      while true; do
        sleep "${STOCK_REMINDER_CHECK_SECONDS:-3600}"
        python manage.py lembrar_estoque_baixo || echo "[Lembretes] Falha ao enviar lembretes; tentará de novo no próximo ciclo."
      done
    ) &
  fi

  # Fila de envio do webhook: manda os alertas de estoque gravados pelo sistema (a cada minuto) e
  # reenvia o que falhou por motivo transitório (rede, timeout, 5xx), com espera crescente
  # (5 min, 15 min, 1 h, 4 h).
  if [ "${NOTIFICATION_RETRY_ENABLED:-true}" = "true" ]; then
    echo "[Notificações] Iniciando fila de reenvio do webhook em segundo plano..."
    (
      while true; do
        sleep "${NOTIFICATION_RETRY_CHECK_SECONDS:-60}"
        python manage.py reenviar_notificacoes || echo "[Notificações] Falha no reenvio; tentará de novo no próximo ciclo."
      done
    ) &
  fi

fi

if [ "$SGE_ROLE" = "worker" ]; then
  # Sem Gunicorn: replica o SQLite (se configurado) ou só mantém o container vivo para os loops acima.
  if [ -n "$LITESTREAM_REPLICA_URL" ]; then
    echo "[Litestream] Iniciando replicação contínua para o SQLite..."
    exec litestream replicate -config /app/litestream.yml
  fi
  exec tail -f /dev/null
fi

# Gunicorn enxuto para VPS pequena: 2 workers (ajustável por GUNICORN_WORKERS), --preload carrega o
# Django uma vez e divide a memória entre os workers, e --max-requests recicla um worker que cresça demais.
GUNICORN_ARGS="--bind 0.0.0.0:${PORT:-8000} --workers ${GUNICORN_WORKERS:-2} --preload --max-requests 1000 --max-requests-jitter 100 --worker-tmp-dir /dev/shm --timeout ${GUNICORN_TIMEOUT:-120}"

# Sem blue/green (papel "all") e com Litestream, roda gunicorn encapsulado no replicate.
# No papel "web" a replicação fica a cargo do worker.
if [ "$SGE_ROLE" = "all" ] && [ -n "$LITESTREAM_REPLICA_URL" ]; then
  echo "[Litestream] Iniciando replicação contínua para o SQLite..."
  exec litestream replicate -config /app/litestream.yml -exec "gunicorn core.wsgi:application $GUNICORN_ARGS"
else
  exec gunicorn core.wsgi:application $GUNICORN_ARGS
fi

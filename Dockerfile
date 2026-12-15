# ── Stage 1: Build Frontend (React + Vite) ──
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ── Stage 2: Dependências Python (o cache do uv e as ferramentas de build ficam só aqui) ──
FROM python:3.13-slim AS python-deps
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

# ── Stage 3: Imagem final (só o que roda em produção) ──
FROM python:3.13-slim
LABEL org.opencontainers.image.source="https://github.com/mrmateussiilva/sge"

WORKDIR /app

# Baixa e instala o Litestream (para replicação do SQLite)
ADD https://github.com/benbjohnson/litestream/releases/download/v0.3.13/litestream-v0.3.13-linux-amd64.tar.gz /tmp/litestream.tar.gz
RUN tar -C /usr/local/bin -xzf /tmp/litestream.tar.gz && rm /tmp/litestream.tar.gz

# O uv continua na imagem para `docker compose exec ... uv run python manage.py ...`,
# mas o entrypoint usa o Python do venv direto (menos um processo a cada ciclo do worker).
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
COPY --from=python-deps /app/.venv /app/.venv
ENV PATH="/app/.venv/bin:$PATH" \
    UV_NO_SYNC=1 \
    PYTHONUNBUFFERED=1

COPY . .
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

RUN mkdir -p /app/data && chmod +x entrypoint.sh

EXPOSE ${PORT:-8000}

ENTRYPOINT ["./entrypoint.sh"]

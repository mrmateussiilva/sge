# SGE - Sistema de Gestão de Estoque

Sistema moderno e completo para controle de estoque físico, movimentações, ordens de compra, fornecedores, categorias, fechamentos contábeis mensais e relatórios gerenciais.

---

## 🏗️ Arquitetura e Stack Tecnológica

O sistema adota uma arquitetura híbrida de alto desempenho: **Frontend SPA desacoplado + Backend Django REST proprietário das regras de negócio**.

### Backend (Regras de Negócio & Persistência)
- **Python 3.13** & **Django 6**
- **SQLite** com integridade transacional (`transaction.atomic` + `select_for_update`)
- **API RESTful JSON** (`/api/v1/`) protegida por sessão e CSRF tokens
- **WhiteNoise** com `CompressedManifestStaticFilesStorage`
- **uv** como gerenciador rápido de pacotes e ambientes virtuais

### Frontend (SPA & Experiência do Usuário)
- **React 19** & **TypeScript**
- **Vite** para compilação ultrarrápida e HMR
- **Tailwind CSS** para design system coeso e responsivo
- **TanStack Query (React Query v5)** para cache, auto-refresh e sincronização de estado servidor
- **React Router v7** com roteamento SPA e persistência de estado na URL
- **Sonner** para toasts e notificações acessíveis
- **Lucide React** para iconografia consistente

### Infraestrutura & Deploy
- **Docker Multi-Stage Build**: Estágio 1 compila o frontend Node.js; Estágio 2 prepara o runtime Python otimizado
- **Gunicorn** como WSGI server em produção
- **Caddy** como reverse proxy com HTTPS automático

---

## ⚡ Recursos de Destaque & UX (v1.6.5)

- 🔍 **Command Palette Global (`Ctrl + K`)**: Busca instantânea de insumos por nome/fornecedor, atalhos para todas as páginas e ações rápidas sem sair da tela atual.
- 📱 **Leitor de Código de Barras / QR Code**: Integração nativa no modal de movimentação e barra de navegação para escanear etiquetas de insumos usando a câmera do dispositivo, localizando rapidamente o produto correto no estoque.
- ⚡ **Busca com Debounce (`useDebounce`)**: O usuário digita de forma fluida e instantânea; o backend só é consultado quando a digitação pausa (350ms), eliminando requisições redundantes.
- 🎯 **Navegação Sem "Piscadas" (`keepPreviousData`)**: Transição suave entre abas, filtros e páginas mantendo os dados anteriores visíveis durante o carregamento com barra de progresso discreta.
- 🔗 **Filtros e Paginação na URL (`useSearchParams`)**: Compartilhe links ou dê F5 sem perder os filtros ou a página selecionada.
- 🔄 **Dashboard em Tempo Real**: Métricas atualizadas automaticamente a cada 60s em segundo plano, com botão manual de atualização.
- 🛡️ **Exclusão Segura**: Operações destrutivas exigem confirmação explícita digitando `EXCLUIR`.
- ✨ **Feedback Visual de Alterações**: Destaque suave em verde (`emerald ring`) na linha da tabela do item recém-movimentado ou alterado.

---

## 📐 Regras de Negócio & Diretrizes de Código

### 1. Saldo e Unidade Base
- `Produto.quantidade_base` é a **fonte única da verdade** do saldo físico:
  - Tecidos e papéis: **metros**.
  - Tintas: **litros**.
  - Outros materiais: unidade cadastrada em `unidade_medida`.
- Rolos e vidros são **sempre projeções calculadas** para visualização (`embalagens_estimadas`), nunca saldo fixo.

### 2. Mutação de Estoque
- **Nunca** altere saldo de produtos diretamente em views ou páginas. Toda entrada ou saída física deve gerar um registro em `Movimentacao`.
- `Movimentacao.save()` valida quantidades estritamente positivas, roda sob `transaction.atomic()` com bloqueio pessimista (`select_for_update()`) e impede saídas sem saldo suficiente.
- Ações críticas de usuários geram auditoria automática em `LogAcao`.

### 3. Padrões do Frontend React
- Ao criar novos campos de busca em tabelas, sempre use o hook `useDebounce(busca, 350)`.
- Ao utilizar `useQuery` para listagens paginadas ou com filtros, sempre configure `placeholderData: keepPreviousData` e desestruture `isFetching` para indicar carregamento secundário sem apagar a tela.
- Mantenha valores e textos em **Português (pt-BR)** e use `Intl.NumberFormat` para valores monetários e quantidades formatadas.

---

## 🚀 Como Executar Localmente

### Pré-requisitos
- Python 3.13+ e [`uv`](https://docs.astral.sh/uv/)
- Node.js 20+ e `npm`

### 1. Configurar Backend (Django)
```bash
# Clone o repositório
git clone https://github.com/mrmateussiilva/sge.git
cd sge

# Sincronize o ambiente Python
uv sync

# Configure as variáveis de ambiente
cp .env.example .env

# Execute as migrations
uv run python manage.py migrate

# Inicie o servidor Django
uv run python manage.py runserver
```

### 2. Configurar Frontend (React SPA)
Em outro terminal:
```bash
cd frontend

# Instale as dependências
npm install

# Inicie o servidor Vite em modo desenvolvimento
npm run dev
```
O frontend estará acessível em `http://localhost:5173` conectando ao backend Django em `http://localhost:8000`.

---

## 🐳 Executando com Docker

O Dockerfile utiliza build multi-estágio automático:

```bash
docker compose up --build
```
O build compila o frontend React, executa `collectstatic`, aplica migrations no banco SQLite e inicia o Gunicorn em `http://localhost:8000`.

---

## 🧪 Testes Automatizados

Para rodar os testes unitários e de integração do backend:
```bash
uv run python manage.py test
```

Para rodar os testes do frontend (Vitest + Testing Library) e validar tipagem/compilação:
```bash
cd frontend
npm test
npm run build
```

---

## 🏷️ Lançamento de Versão

> ⚠️ **Todo push na `main` vira deploy na VPS** quando o CI passa (`.github/workflows/deploy.yml`: backup, `git merge --ff-only` no commit validado e `scripts/deploy_bluegreen.sh`). O deploy é *blue/green*: a versão nova sobe ao lado da antiga e o tráfego só troca depois do health check, sem indisponibilidade. Commits do dono (`mrmateussiilva`) fazem deploy automático (ambiente `production-auto`); commits de outro autor, como o agente OpenBot, usam o ambiente `production` e esperam aprovação manual (*Review deployments > Approve*). Migrations precisam ser retrocompatíveis com a versão anterior.

Convenção de versionamento: [SemVer](https://semver.org/lang/pt-BR/) (`MAJOR.MINOR.PATCH`), com tags anotadas `vX.Y.Z`.

1. **Validar**: `uv run python manage.py test`, `cd frontend && npm test && npm run build` e, se mexeu em infra, `docker compose up --build` conferindo o health check.
2. **Atualizar a versão** nestes arquivos (mantenha todos iguais):
   - `core/settings.py` → `APP_VERSION`
   - `pyproject.toml` e `uv.lock` (entrada `sge-final`) → `version`
   - `frontend/package.json` e `frontend/package-lock.json` (`npm version X.Y.Z --no-git-tag-version`)
3. **Commit da release**: `chore(release): bump version to vX.Y.Z`
4. **Tag anotada**, com mensagem no padrão `Release vX.Y.Z: resumo das mudanças`:
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z: resumo das mudanças"
   ```
5. **Publicar** (o deploy roda sozinho depois do CI): `git push origin main && git push origin vX.Y.Z`
6. **Conferir** o deploy no GitHub Actions e `GET /health/` (retorna `{"ok": true, "version": "X.Y.Z"}`).

Antes do primeiro deploy de uma versão que exija novas variáveis de ambiente, atualize o `.env` da VPS (ver `.env.example`). Desde a v1.16.0 `OMIE_ENCRYPTION_KEY` é obrigatória em produção (gere com o comando indicado no `.env.example`).

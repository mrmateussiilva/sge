import logging

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import connection
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET

logger = logging.getLogger(__name__)


@require_GET
def health_check(request):
    """Saúde da aplicação: responde 200 só se o banco de dados também responde."""
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
    except Exception:
        logger.exception('Health check: banco de dados indisponível.')
        return JsonResponse(
            {'ok': False, 'erro': 'Banco de dados indisponível.', 'version': settings.APP_VERSION},
            status=503,
        )
    return JsonResponse({'ok': True, 'version': settings.APP_VERSION})


@login_required
@ensure_csrf_cookie
def spa_view(request, *args, **kwargs):
    """Serve a Single Page Application React para usuários autenticados."""
    index_file = settings.BASE_DIR / 'frontend' / 'dist' / 'index.html'
    if index_file.exists():
        with open(index_file, 'r', encoding='utf-8') as f:
            return HttpResponse(f.read(), content_type='text/html')
    return HttpResponse(
        '<h1>Frontend SPA não compilado</h1>'
        '<p>Execute <code>npm run build</code> dentro da pasta <code>frontend/</code>.</p>',
        status=503,
        content_type='text/html',
    )

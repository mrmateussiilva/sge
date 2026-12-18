"""
Django settings for core project.
"""

import base64
import hashlib
import os
from decimal import Decimal
import sys
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent
APP_VERSION = '2.0.0'


# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = os.getenv('DJANGO_DEBUG', 'False').lower() in ('true', '1', 't')

_em_teste = 'test' in sys.argv
SECRET_KEY = os.getenv('DJANGO_SECRET_KEY', '').strip()
if not SECRET_KEY:
    if not DEBUG and not _em_teste:
        raise ImproperlyConfigured('DJANGO_SECRET_KEY é obrigatório quando DEBUG=False.')
    SECRET_KEY = 'django-insecure-desenvolvimento-local-apenas'

_hosts_configurados = [host.strip() for host in os.getenv('DJANGO_ALLOWED_HOSTS', '').split(',') if host.strip()]
if not _hosts_configurados:
    if not DEBUG and not _em_teste:
        raise ImproperlyConfigured('DJANGO_ALLOWED_HOSTS é obrigatório quando DEBUG=False.')
    _hosts_configurados = ['localhost', '127.0.0.1', '[::1]']
# Loopback sempre permitido: healthchecks (Docker/CI) chamam http://127.0.0.1:PORT/health/.
# Não amplia a superfície de ataque: só o próprio host consegue enviar esse cabeçalho Host.
ALLOWED_HOSTS = list(dict.fromkeys([*_hosts_configurados, '127.0.0.1', 'localhost']))

# Domínios confiáveis para CSRF (necessário para requisições com Origin no Django 4+)
_trusted_origins = [
    h.strip() for h in os.getenv('CSRF_TRUSTED_ORIGINS', '').split(',') if h.strip()
]
if DEBUG or _em_teste:
    _trusted_origins.extend([
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:8000',
        'http://127.0.0.1:8000',
    ])
CSRF_TRUSTED_ORIGINS = list(dict.fromkeys(_trusted_origins))

# Segurança em produção — ativas quando DEBUG=False
if not DEBUG:
    # Necessário quando atrás de proxy reverso (Caddy, Nginx, etc.)
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SECURE_SSL_REDIRECT = not _em_teste
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv('DJANGO_SECURE_HSTS_SECONDS', '31536000'))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = False
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = 'same-origin'
    SESSION_COOKIE_HTTPONLY = True
    CSRF_COOKIE_SAMESITE = 'Lax'
    SESSION_COOKIE_SAMESITE = 'Lax'
    X_FRAME_OPTIONS = 'DENY'


# Application definition

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'estoque',
    'notifications',
    'omie',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
                'estoque.context_processors.estoque_baixo',
                'estoque.context_processors.app_info',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'


# Database
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': os.getenv('DJANGO_DB_NAME', str(BASE_DIR / 'data' / 'db.sqlite3')),
        'OPTIONS': {
            'timeout': int(os.getenv('DJANGO_SQLITE_TIMEOUT', '30')),
            # Evita "database is locked" em transações que leem e depois escrevem
            'transaction_mode': 'IMMEDIATE',
        },
    }
}


# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]


# Internacionalização
LANGUAGE_CODE = 'pt-br'
TIME_ZONE = 'America/Sao_Paulo'
USE_I18N = True
USE_TZ = True


# Static files (CSS, JavaScript, Images)
STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

# Whitenoise — compressão e cache de estáticos
# Django 5.1+ removeu STATICFILES_STORAGE; usa-se STORAGES. O manifest exige collectstatic,
# por isso só é ativado fora de DEBUG/testes (o entrypoint já roda collectstatic).
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {
        'BACKEND': (
            'django.contrib.staticfiles.storage.StaticFilesStorage'
            if (DEBUG or _em_teste)
            else 'whitenoise.storage.CompressedManifestStaticFilesStorage'
        ),
    },
}

FRONTEND_DIST_DIR = BASE_DIR / 'frontend' / 'dist'
STATICFILES_DIRS = [FRONTEND_DIST_DIR] if FRONTEND_DIST_DIR.exists() else []

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Cache compartilhado entre os workers do Gunicorn (o LocMemCache padrão é por processo, o que
# enfraquece o limite de tentativas de login e o cache da Omie). Nos testes usa memória local.
if _em_teste:
    CACHES = {'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}}
else:
    CACHES = {
        'default': {
            'BACKEND': 'django.core.cache.backends.filebased.FileBasedCache',
            'LOCATION': os.getenv('DJANGO_CACHE_DIR', '/tmp/sge-django-cache'),
        }
    }

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'padrao': {'format': '[{asctime}] {levelname} {name}: {message}', 'style': '{'},
    },
    'handlers': {
        'console': {'class': 'logging.StreamHandler', 'formatter': 'padrao'},
    },
    'root': {'handlers': ['console'], 'level': os.getenv('DJANGO_LOG_LEVEL', 'INFO')},
}

LOGIN_URL = '/accounts/login/'
LOGIN_REDIRECT_URL = '/'
LOGOUT_REDIRECT_URL = '/accounts/login/'

# ── Notificações ─────────────────────────────────────────────────────────────
NOTIFICATION_WEBHOOK_URL = os.getenv('NOTIFICATION_WEBHOOK_URL', '')
NOTIFICATION_TOKEN = os.getenv('NOTIFICATION_TOKEN', '')
# Lembretes de estoque baixo: intervalo mínimo (em horas) entre avisos do mesmo produto.
# URL pública do SGE (sem barra final); usada para o link do produto nas mensagens de WhatsApp.
SGE_PUBLIC_URL = os.getenv('SGE_PUBLIC_URL', '')
STOCK_REMINDER_HOURS = int(os.getenv('STOCK_REMINDER_HOURS', '24'))
# Sugestão de compra: repor até (estoque mínimo × este fator).
STOCK_TARGET_MULTIPLIER = Decimal(os.getenv('STOCK_TARGET_MULTIPLIER', '2'))
# Estoque de segurança (dias de consumo) somado ao prazo de entrega no "mínimo sugerido".
STOCK_SAFETY_DAYS = int(os.getenv('STOCK_SAFETY_DAYS', '3'))

# ── Baixa automática por consumo/produção (API externa) ─────────────────────
# Token compartilhado com o sistema que informa o consumo. Vazio = endpoint desativado.
CONSUMO_API_TOKEN = os.getenv('CONSUMO_API_TOKEN', '')

# ── Integração Omie ──────────────────────────────────────────────────────────
# Chamadas HTTP à Omie: timeout por tentativa, nº de tentativas e prazo total (segundos).
# O prazo total precisa ficar abaixo do GUNICORN_TIMEOUT (entrypoint.sh), pois a
# sincronização manual roda dentro de uma requisição web.
OMIE_HTTP_TIMEOUT = int(os.getenv('OMIE_HTTP_TIMEOUT', '30'))
OMIE_HTTP_RETRIES = int(os.getenv('OMIE_HTTP_RETRIES', '3'))
OMIE_HTTP_DEADLINE = int(os.getenv('OMIE_HTTP_DEADLINE', '60'))
OMIE_APP_KEY = os.getenv('OMIE_APP_KEY', '')
OMIE_APP_SECRET = os.getenv('OMIE_APP_SECRET', '')
OMIE_CNPJ_PROPRIO = os.getenv('OMIE_CNPJ_PROPRIO', '06098674000157')
OMIE_ENCRYPTION_KEY = os.getenv('OMIE_ENCRYPTION_KEY', '').strip()
if not OMIE_ENCRYPTION_KEY:
    if not DEBUG and not _em_teste:
        raise ImproperlyConfigured('OMIE_ENCRYPTION_KEY é obrigatório quando DEBUG=False.')
    OMIE_ENCRYPTION_KEY = base64.urlsafe_b64encode(hashlib.sha256(SECRET_KEY.encode()).digest()).decode()


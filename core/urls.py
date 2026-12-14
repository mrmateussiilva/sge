"""
URL configuration for core project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.0/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import include, path, re_path

from .login_throttle import ThrottledLoginView
from .views import health_check, spa_view

urlpatterns = [
    path('health/', health_check, name='health_check'),
    path('admin/', admin.site.urls),
    path('accounts/login/', ThrottledLoginView.as_view(), name='login'),
    path('accounts/', include('django.contrib.auth.urls')),
    path('api/v1/', include('estoque.api.urls')),
    path('', spa_view, name='spa_root'),
    re_path(r'^app(?:/.*)?$', spa_view, name='spa'),
    re_path(
        r'^(?:produtos|movimentacoes|ordens|notas-fiscais|fornecedores|categorias|relatorios|fechamentos|logs|usuarios|notificacoes|reposicao|consumo-material|inteligencia-compras)(?:/.*)?$',
        spa_view,
        name='spa_routes',
    ),
]

"""Limite simples de tentativas de login (por IP + usuário) usando o cache do Django."""
from django.conf import settings
from django.contrib.auth.views import LoginView
from django.core.cache import cache
from django.http import HttpResponse

MAX_TENTATIVAS = int(getattr(settings, 'LOGIN_MAX_TENTATIVAS', 5))
JANELA_SEGUNDOS = int(getattr(settings, 'LOGIN_JANELA_SEGUNDOS', 15 * 60))


def _chave(request):
    ip = request.META.get('HTTP_X_FORWARDED_FOR', '').split(',')[0].strip() or request.META.get('REMOTE_ADDR', '')
    usuario = (request.POST.get('username') or '').strip().lower()[:150]
    return f'login_falhas:{ip}:{usuario}'


class ThrottledLoginView(LoginView):
    def post(self, request, *args, **kwargs):
        chave = _chave(request)
        if cache.get(chave, 0) >= MAX_TENTATIVAS:
            return HttpResponse(
                'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
                status=429,
            )
        return super().post(request, *args, **kwargs)

    def form_invalid(self, form):
        chave = _chave(self.request)
        cache.add(chave, 0, timeout=JANELA_SEGUNDOS)
        cache.incr(chave)
        return super().form_invalid(form)

    def form_valid(self, form):
        cache.delete(_chave(self.request))
        return super().form_valid(form)

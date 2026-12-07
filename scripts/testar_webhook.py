"""
Teste rápido do webhook n8n — sem precisar subir o Django.

O token NUNCA deve ficar escrito neste arquivo. Informe-o pelo ambiente:

    NOTIFICATION_TOKEN='token-do-n8n' python scripts/testar_webhook.py

Opcional: NOTIFICATION_WEBHOOK_URL (padrão abaixo).

ATENÇÃO: o script envia 3 eventos de verdade ao n8n (teste_sistema, stock.low e
stock.zero). Se o fluxo estiver ligado ao WhatsApp, as mensagens chegam aos
destinatários reais.
"""

import json
import os
import socket
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone

# ─── CONFIG — vem do ambiente (mesmos nomes do .env do SGE) ──────────────────
WEBHOOK_URL = os.environ.get(
    "NOTIFICATION_WEBHOOK_URL", "https://n8n.corrigeja.com.br/webhook/notifications/v3"
)
TOKEN = os.environ.get("NOTIFICATION_TOKEN", "").strip()
# ─────────────────────────────────────────────────────────────────────────────

TIMEOUT = 10  # segundos


def enviar(event: str, audience: str, data: dict, severity: str = "info") -> bool:
    payload = {
        "event_id":    str(uuid.uuid4()),
        "event":       event,
        "source":      "sge",
        "audience":    audience,
        "severity":    severity,
        "occurred_at": datetime.now(tz=timezone.utc).isoformat(),
        "data":        data,
    }

    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req  = urllib.request.Request(
        WEBHOOK_URL,
        data=body,
        method="POST",
        headers={
            "Content-Type":  "application/json",
            "X-Notify-Token": TOKEN,
        },
    )

    print(f"\n  evento: {event}")
    print(f"  payload: {json.dumps(payload, indent=2, ensure_ascii=False)}")

    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            resposta = resp.read().decode("utf-8", errors="replace")
            print(f"\n  OK HTTP {resp.status}")
            print(f"  resposta n8n: {resposta}")
            return True

    except urllib.error.HTTPError as exc:
        corpo = ""
        try:
            corpo = exc.read(500).decode("utf-8", errors="replace")
        except Exception:
            pass
        print(f"\n  ERRO HTTP {exc.code} {exc.reason}")
        print(f"  corpo: {corpo}")

    except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
        print(f"\n  FALHA de conexao: {exc}")

    return False


def main():
    if not TOKEN:
        print("⚠️  Defina NOTIFICATION_TOKEN no ambiente antes de rodar. Exemplo:")
        print("    NOTIFICATION_TOKEN='token-do-n8n' python scripts/testar_webhook.py")
        return 1

    print("=" * 60)
    print("SGE — Teste de Webhook n8n")
    print(f"URL: {WEBHOOK_URL}")
    print("=" * 60)

    # ── Evento 1: teste genérico ──────────────────────────────────
    print("\n[1/3] Enviando evento: teste_sistema")
    enviar(
        event="teste_sistema",
        audience="admin",
        severity="info",
        data={
            "mensagem": "Ola do SGE! Webhook funcionando!",
            "usuario":  "script_teste",
        },
    )

    # ── Evento 2: estoque baixo ───────────────────────────────────
    print("\n[2/3] Enviando evento: stock.low")
    enviar(
        event="stock.low",
        audience="purchasing",
        severity="warning",
        data={
            "product_id":    99,
            "product":       "Tinta Azul Royal (teste)",
            "current_stock": 8.5,
            "minimum_stock": 20.0,
            "unit":          "L",
        },
    )

    # ── Evento 3: estoque zerado ──────────────────────────────────
    print("\n[3/3] Enviando evento: stock.zero")
    enviar(
        event="stock.zero",
        audience="purchasing",
        severity="critical",
        data={
            "product_id":    100,
            "product":       "Papel A4 (teste)",
            "current_stock": 0.0,
            "unit":          "m",
        },
    )

    print("\n" + "=" * 60)
    print("Pronto. Confira os logs do n8n para ver os eventos recebidos.")
    print("=" * 60)


if __name__ == "__main__":
    raise SystemExit(main())

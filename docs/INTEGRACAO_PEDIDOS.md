# Integração com o sistema de pedidos (baixa automática de estoque)

O SGE recebe do sistema de pedidos **o que foi consumido** e dá baixa no estoque. Um único endpoint
faz isso; o sistema de pedidos chama o SGE (o SGE não chama o sistema de pedidos).

- **Base:** `https://sge.finderbit.com.br`
- **Endpoint:** `POST /api/v1/consumo/`
- **Formato:** JSON (`Content-Type: application/json`), respostas em JSON.

## Autenticação

Token compartilhado, definido na VPS em `CONSUMO_API_TOKEN` (arquivo `.env`). Sem sessão e sem CSRF.

Envie **um** dos dois cabeçalhos:

```
Authorization: Bearer <CONSUMO_API_TOKEN>
X-Consumo-Token: <CONSUMO_API_TOKEN>
```

Guarde o token como segredo no sistema de pedidos (nunca em código ou repositório).

## Requisição

```json
{
  "referencia": "PEDIDO-1042",
  "observacao": "Pedido do cliente X (opcional)",
  "itens": [
    { "produto_id": 17, "quantidade": "12.5" },
    { "produto_id": 23, "quantidade": "3" }
  ]
}
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `referencia` | sim | Identificador único do consumo (ex.: nº do pedido ou da ordem de produção). Até 100 caracteres. |
| `observacao` | não | Texto livre; vai junto na observação da movimentação. |
| `itens` | sim | Lista de 1 a 200 itens. |
| `itens[].produto_id` | sim | ID do produto **no SGE** (número inteiro). |
| `itens[].quantidade` | sim | Maior que zero, na **unidade base** do produto no SGE. Aceita decimal em texto (`"12.5"`). |

Se o mesmo `produto_id` aparecer mais de uma vez no envio, as quantidades são somadas.

## Respostas

| Status | `codigo` | Significado |
|---|---|---|
| `201` | — | Baixa feita. Devolve `{"ok": true, "duplicado": false, "referencia": "...", "movimentacao_ids": [...]}`. |
| `200` | — | `referencia` já registrada com os mesmos itens: nada foi baixado de novo. Devolve `"duplicado": true`. |
| `400` | `VALIDACAO` | JSON inválido, sem `referencia`, sem itens, quantidade inválida ou ≤ 0. |
| `401` | `NAO_AUTORIZADO` | Token ausente ou errado. |
| `404` | `PRODUTO_NAO_ENCONTRADO` | Algum `produto_id` não existe no SGE (nada é baixado). |
| `409` | `REFERENCIA_DUPLICADA` | `referencia` já usada com **itens diferentes**. |
| `422` | `SALDO_INSUFICIENTE` | Algum item não tem saldo; devolve também `produto_id`. **Nada é baixado.** |
| `503` | `DESATIVADO` | `CONSUMO_API_TOKEN` não está configurado na VPS. |

Erros vêm assim: `{"ok": false, "erro": "mensagem", "codigo": "..."}`.

## Garantias importantes

- **Idempotente por `referencia`:** pode reenviar a mesma chamada (por timeout, por exemplo) sem baixar em dobro.
- **Tudo ou nada:** se qualquer item falhar, o lote inteiro é desfeito.
- **Saldo nunca fica negativo:** o SGE recusa a baixa (422) se faltar estoque.
- **Gera movimentação:** cada item vira uma `SAIDA` com motivo `PRODUCAO`, sem usuário, com a observação `Consumo automático: <referencia>`.
- **Dispara os alertas:** se a baixa levar o produto ao mínimo ou a zero, os avisos de WhatsApp saem normalmente.

## Exemplo

```bash
curl -sS -X POST https://sge.finderbit.com.br/api/v1/consumo/ \
  -H "Authorization: Bearer $CONSUMO_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"referencia":"PEDIDO-1042","itens":[{"produto_id":17,"quantidade":"2"}]}'
```

## Como ligar os dois sistemas

1. **Mapeamento:** cada item vendido/produzido no sistema de pedidos precisa apontar para um `produto_id` do SGE. O ID aparece na URL do produto no SGE (`/app/produtos/<id>`). Guarde esse vínculo no sistema de pedidos (ex.: um campo "ID no SGE" em cada produto ou matéria-prima).
2. **Quando enviar:** na confirmação do pedido (ou quando entrar em produção), uma chamada por pedido, com `referencia` = número do pedido.
3. **Se o pedido for cancelado depois:** este endpoint não desfaz baixa. O estorno é feito no SGE (movimentação de entrada manual).
4. **Falhas:** tente de novo em erro de rede ou `5xx` com a **mesma** `referencia`. Não repita automaticamente em `4xx` (corrija o dado). Em `422`, avise quem compra: falta estoque.

## O que a integração ainda não tem

- **Listagem de produtos por token:** hoje a consulta de produtos (`GET /api/v1/produtos/`) exige login de usuário. Para montar o mapeamento sem ir à tela do SGE, é preciso adicionar uma consulta somente leitura com o mesmo token.
- **Estorno por API.**

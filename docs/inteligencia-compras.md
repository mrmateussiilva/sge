# Plano de inteligência de compras

1. Usar saídas físicas sem ajustes. Comparar volumes na mesma unidade nos últimos 90 dias. Curva ABC por participação acumulada anterior a cada item (80/95%), XYZ por coeficiente de variação semanal (0,5 e 1). Sem consumo ou amostra suficiente, indicar classe incompleta.
2. Comparar previsões em até quatro semanas consecutivas, treinando só no passado. Medir erro absoluto médio dos totais semanais em unidade base e WAPE quando o total observado for positivo. Reavaliar a cada mudança do histórico. Não estimar demanda perdida durante falta de estoque.
3. Compartilhar a decisão entre consumo, reposição e lembretes. Usar reservas manuais, previsão de entrega por ordem e lote mínimo por material do fornecedor atual. Não alterar saldo nem emitir ordens automaticamente.
4. Exibir projeções, riscos e premissas. Revisar sem giro após 90 dias. Separar compra adicional de cobrança de entrega ou aprovação pendente.
5. Validar com séries sintéticas, permissões, ordens parciais, ausência de dados, telas e testes de regressão. Antes de ativar em produção, comparar sugestões com o comprador e calibrar prazos e margens.

## Operação

A reserva é uma quantidade total para planejamento, mantida pelo operador e liberada manualmente após o uso. Não bloqueia movimentações. Lote mínimo em unidade base, seguido do arredondamento de embalagem. Rever o lote ao trocar de fornecedor. Entrega informada uma vez por ordem para todos os seus itens. Ordens pendentes evitam duplicação, mas não garantem disponibilidade. Confirmar entregas sem data e atrasadas. A projeção presume recebimento integral e não substitui a conferência de notas.

## Critérios implementados

- A classe ABC é por unidade física, sem preços. Produtos empatados ficam na mesma faixa. XYZ usa semanas completas da janela. As classes ajudam a filtrar e analisar, sem impor um algoritmo fixo.
- Janela de até 90 dias. Com pelo menos 42 dias e consumo nas semanas avaliadas, comparam-se as últimas duas a quatro semanas. A métrica de seleção é o erro absoluto médio semanal. O percentual exibido divide a soma dos erros absolutos pelo consumo total observado.
- Média ponderada e suavização exponencial concorrem em geral. Quando há saídas em menos de metade dos dias, entram Croston, SBA e TSB se houver duas ocorrências no treino. Nos demais casos entra Holt-Winters aditivo amortecido. Cada método projeta uma semana, repetida nos horizontes longos. Não há previsão de sazonalidade anual.
- Sem comparação válida, usa-se média ponderada ou SBA se disponível. Com apenas um dia de saída, usa-se a média inicial. A confiança mede a quantidade de histórico e não a probabilidade de acerto.
- Segurança por desvio diário × 1,645 × raiz do prazo, com piso de STOCK_SAFETY_DAYS dias de consumo médio. Para uso intermitente com ao menos 28 dias e dois prazos observáveis, usa-se o percentil 95 das janelas do prazo menos a previsão, respeitando o piso.
- Ponto de pedido é o maior entre mínimo cadastrado e previsão no prazo mais segurança. Meta é o maior entre 30 dias, mínimo multiplicado por STOCK_TARGET_MULTIPLIER e ponto calculado mais sete dias de consumo. Prazo padrão sem fornecedor de sete dias.
- Em risco de ruptura ou ao atingir o ponto de pedido, subtrair saldo livre e todas as ordens abertas da meta. Se as ordens cobrem a quantidade mas há risco de atraso, conferir o pedido. Nunca gerar ordem só por abrir o painel. A simulação diária de falta vai até 366 dias.
- O processo de segundo plano registra aos domingos a previsão para segunda a domingo. Após o encerramento, compara com as saídas reais, sem ajustes. A tela mostra as semanas recentes. O registro exige que o worker atualizado esteja ativo no domingo. Períodos sem registro não são reconstruídos com dados futuros.
- Os lembretes existentes incluem riscos mesmo com pedidos em curso e avisos de ponto de pedido. O envio continua dependendo da configuração de notificações e do webhook.

## Validação local

Executar as migrações 0028 e 0029 em base de teste. Rodar a suíte Django e no frontend os testes, compilação e lint. Validar no painel o caso de saldo 8, consumo de 1 por dia, prazo de 7 e segurança de 3. Uma ordem pendente de 4 deve deixar 18 para comprar. Uma ordem aprovada de 5 com chegada em 3 dias, usada isoladamente, leva o projetado a 13 e suspende a compra.

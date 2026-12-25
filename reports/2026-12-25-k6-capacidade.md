# Capacidade com k6: 4.000 lojas (25/12/2026)

Máquina local, stack do devkit, k6 local presos a núcleos separados
(`K6_LOCAL=1`). Comparado com [11/12](2026-12-11-k6-capacidade.md).

## Maior taxa que passou no limite de p95

| Cenário | 11/12 | 25/12 | p95 no ponto | Consultas/req |
|---|---|---|---|---|
| Vitrine | ~900 rps | 448 rps (901 com p95 50,4 ms, 0,4 ms acima do limite) | 12,7 ms | 6,3–7,3 |
| Produto | 400 rps | 400 rps | 11,8 ms | 10,3–10,9 |
| Busca | — | não passou: 5/s com p95 69 ms | 69,2 ms | 19,6 |
| Carrinho | 1.189 rps | 600 rps (1.075 com p95 322 ms) | 20,1 ms | 8,7–9,2 |
| Checkout | 361 rps | 181 rps (397 com descartes) | 28,9 ms | 21–29 |
| Painel | 801 rps | 801 rps | 5,9 ms | 3,5–7,2 |
| Entregador | 1.500 rps | 1.500 rps | 243 ms | 3,0–3,7 |

Nenhum erro em nenhum degrau (0,00%).

## O que mudou desde a primeira rodada de hoje

A primeira rodada desta data mostrou vitrine em 227, carrinho em 600 e
checkout em 181. Ela estava contaminada: o consumidor de eventos da busca,
sem motor configurado, repetia cada evento sem fim, cerca de 2.600
consultas/s com o banco ocioso. A correção (consumidor confirma sem
trabalho quando não há motor) baixou o ruído para 5,9 consultas/s, e a
vitrine voltou ao nível de 11/12.

## Pontos a olhar

- Carrinho e checkout passam no degrau abaixo do de 11/12. Os degraus
  dobram (200 → 400, 20 → 40), então a capacidade real fica entre os dois;
  o próximo passo é rodar degraus intermediários (300, 30).
- A busca local roda sem motor de índice (OpenSearch fora do devkit) e
  faz ~20 consultas por requisição no Postgres. O número só vale com o
  motor ligado.
- Checkout em 21–29 consultas por requisição é o maior custo por chamada.

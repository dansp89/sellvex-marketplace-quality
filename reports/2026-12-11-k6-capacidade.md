# Capacidade com k6: 200, 4.000 e 40.000 lojas, e projeção até 6 milhões

Data: 2026-12-11 · Stack local `sellvex-minimal` · Dados em `reports/data/2026-12-11/` (40.000) e `reports/data/2026-12-11-limpo/` (200 e 4.000).

**O que este relatório é:** a mesma bateria de 2026-11-25, rodada de novo com o core atual (fase A de `DEC-DATA-001`, que pôs `store_id` em 17 tabelas filhas por trigger) em 200, 4.000 e 40.000 lojas, mais a projeção da calculadora para 120 mil, 300 mil e 6 milhões.

**O que não é:** declaração de capacidade de produção. O gate de `08 §Gate de capacidade` continua fechado. A máquina é um notebook, não houve teste de falha, e as projeções de 120 mil em diante são conta, não medição.

## Registro (08 §Registro de cada teste)

| item | valor |
|---|---|
| commit core | `f2e7f8c` (fase A de DEC-DATA-001, Go 1.26.12, SeaweedFS) |
| commit quality | `7d3019d` (preparar recria o dev-idp) mais este relatório |
| imagens | commerce `a37eedbaa742`, transaction `bac1ac16e06f`, postgres `b07129cc272f` (ids locais) |
| hardware, kernel, SO, Postgres | os mesmos de `2026-11-25-k6-capacidade.md` (mesma máquina), com o disco a 93–95% de uso |
| dataset | lojas clonadas das 5 lojas-molde, ~19 produtos por loja. `seed-*.json` na pasta de dados |
| método | idêntico a 2026-11-25: degraus de 20 s, chegada aberta, k6 nos núcleos 6-7 e serviços nos 0-5 |

### Contaminação e o que foi refeito

- **A primeira passada de 200 e de 4.000 lojas foi descartada.** Ela dividiu a CPU com a CI do core, disparada pelo hook do push, e com baterias de teste de outro repositório. Os dados dessa passada ficam em `reports/data/2026-12-11/200-*` e `4000-*` só como registro.
- **200 e 4.000 foram refeitos com a máquina parada,** depois de remover e semear de novo. Esses são os números da pasta `-limpo`.
- **40.000 rodou sem trabalho concorrente da sessão.** A máquina tem contêineres de outros projetos rodando, como em novembro.

### Defeito encontrado no gerador

Depois de `seed.ts --remove` e nova semeadura, o `preparar.ts` não recriava o dev-idp. Ele seguia emitindo tokens com o `sellvex_store_id` das lojas apagadas, e toda chamada dos lojistas de carga dava 404.

Corrigido com `--force-recreate` (commit `7d3019d`). As rodadas que só acrescentam lojas, como 4.000 e 40.000 na passada contínua, não foram afetadas: as 20 lojas quentes mantêm os ids.

## Resultado: RPS máximo com p95 no orçamento

Mesma regra de 2026-11-25: o degrau quebra com p95 acima do orçamento, erro acima de 1%, iterações descartadas acima de 1% ou k6 acima de 85%.

| rodada | vitrine (50 ms) | produto (50 ms) | busca (50 ms) | carrinho (300 ms) | checkout (500 ms/etapa) | painel (150 ms) | entregador (300 ms) |
|---|---|---|---|---|---|---|---|
| nov · 200 | 900 | 400 | 400 | 600 | 374 | 801 | 401 |
| nov · 2.000 | 898 | 800 | 0 | 1.200 | 390 | 801 | 1.500 |
| nov · 20.000 | 225 | 400 | 0 | 1.199 | 371 | 801 | 401 |
| nov · 120.000 (após índices) | 903 | — | 0 | — | — | — | — |
| **dez · 200** | 450 | 800 | 400 | 1.200 | 361 | 801 | 1.500 |
| **dez · 4.000** | 900 | 400 | 200 | 1.189 | 361 | 801 | 1.500 |
| **dez · 40.000** | 897 | 400 | 0 | 1.200 | 362 | 801 | 1.500 |

**Erro: 0,00% em todos os degraus de todas as rodadas.** O que quebra é a latência, não a correção.

## Achados

1. **Fora a busca, a capacidade não depende do número de lojas.** De 200 a 40.000 lojas, os tetos de vitrine, carrinho, checkout, painel e entregador ficam iguais. O limite medido é o da máquina, não o da base.
2. **A fase A não custou nada mensurável.** O checkout foi de 374, 390 e 371 RPS em novembro para 361 e 362 agora (~3%, dentro da variação entre rodadas). A cada inserção em tabela filha, o trigger lê a linha-pai pela chave primária.
3. **A busca continua sendo o único caminho que piora com a base,** embora muito menos que em novembro:
   - 400 RPS com 200 lojas, 200 com 4.000.
   - Com 40.000, p95 de 56 ms a 5 req/s, um pouco acima do orçamento de 50 ms. Em novembro foram 2,3 s com 120 mil.
   - A saída prevista continua a mesma: busca fora do Postgres (OpenSearch ou Meilisearch, `DEC-INFRA-001`).
4. **A vitrine com 200 lojas (450 RPS) é provavelmente artefato.** Foi o primeiro cenário logo depois de semear, com a base fria. Em 4.000 e 40.000 ela volta a ~900. Não foi investigado.

## Projeção (calculadora, não medição)

`bun capacity-model/calculadora.ts --lojas N --pedidos-loja-dia 5 --visitas-loja-dia 200 --custo --dados reports/data/2026-12-11`

- **Premissas** (são flags da calculadora, não medições):
  - 5 pedidos e 200 visitas por loja por dia;
  - pico de 3× a média;
  - CPU a 60% de uso;
  - um vCPU alvo igual a um núcleo desta máquina.
- **Medido:** os custos por requisição, que vêm de 40.000 lojas.
- **Fora do custo:** tráfego de saída, balanceador, NAT, mídia, busca externa e observabilidade.

| lojas | RPS no pico | app (nós 8 vCPU) | worker | banco | custo/mês (AWS sa-east-1) |
|---|---|---|---|---|---|
| 200 | 11 | 3 | 2 | 1 célula · 0,1 vCPU · 21 GB | US$ 3.850 |
| 4.000 | 227 | 3 | 2 | 1 célula · 1,5 vCPU · 410 GB | US$ 3.968 |
| 40.000 | 2.268 | 3 | 2 | 4 células · 14 vCPU · 4,1 TB | US$ 12.832 |
| 120.000 | 6.804 | 3 | 2 | 10 células · 43 vCPU · 12 TB | US$ 30.808 |
| 300.000 | 17.011 | 7 | 3 | 25 células · 106 vCPU · 31 TB | US$ 76.316 |
| 6.000.000 | 340.219 | 139 | 54 | 495 células · 2.127 vCPU · 614 TB | US$ 1.510.393 |

**Como ler a projeção:**
- **Até 40.000 lojas,** o pedido de recursos é modesto. A topologia atual cabe: um Aurora com réplicas de leitura (fase A) e o cluster com HPA.
- **De 120.000 em diante,** o número de "células" da calculadora vem do volume de disco e de RAM do banco. Isso exige a **fase B de `DEC-DATA-001`**: um banco por célula e a relocação de lojas entre bancos.
- **6 milhões é extrapolação linear** de 30 mil para 6 milhões, longe de qualquer dado medido. O número serve para ordem de grandeza, não para planejamento. Nessa escala dominam fatores que esta bateria não mede: busca, mídia, cache de borda e fila entre células.

## Como reproduzir

```sh
cd sellvex-marketplace-quality
DIA=2026-12-11-limpo bun datasets/carga/seed.ts --remove
DIA=2026-12-11-limpo bun datasets/carga/seed.ts 200 && bun k6/preparar.ts && DIA=2026-12-11-limpo bun k6/medir.ts 200
DIA=2026-12-11-limpo bun datasets/carga/seed.ts 4000 && bun k6/preparar.ts && DIA=2026-12-11-limpo bun k6/medir.ts 4000
DIA=2026-12-11 bun datasets/carga/seed.ts 40000 && bun k6/preparar.ts && DIA=2026-12-11 bun k6/medir.ts 40000
```

**Antes de comparar com estes números,** registre que a semeadura usou a versão de `datasets/carga/seed.ts` e `clone.sql` que estava no disco em 11/12, com mudanças locais ainda sem commit.

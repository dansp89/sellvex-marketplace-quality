// Mistura de leitura e escrita da meta (DEC-PERF-005, DEC-PERF-003,
// DEC-DB-001), em escala reduzida e num só teste: todos os cortes ao mesmo
// tempo, como em produção, em vez de um cenário por vez (cenarios.js).
//
//   TAXA=<req-alvo/s no total>  DURACAO=<s>  VUS_MAX=<n>  k6 run k6/mistura.js
//   ou: ./k6/mistura.sh <TAXA> <DURACAO>   (mede também o banco: WAL, commits, conexões)
//
// Proporção por iteração (cada iteração faz 1 a 3 requisições):
//   vitrine 40 % · produto 30 % · busca 10 % · carrinho 10 % · painel 8 % · checkout 2 %
// A meta é 3 milhões de acessos/min (50 mil acessos/s, ~200 mil req/s na
// borda) com pico de 1.000 pedidos/s, ou seja ~2 % de pedidos sobre os
// acessos: é essa a fração do checkout aqui. TAXA conta iterações (≈
// acessos) por segundo; TAXA=50 é 1/1000 da meta.
//
// Chegada aberta (constant-arrival-rate) por cenário: a taxa não cai
// quando o sistema fica lento; dropped_iterations > 0 invalida o resultado.
import { vitrine, produto, busca, carrinho, checkout, painel, handleSummary as _hs } from "./cenarios.js"
import http from "k6/http"
import { check } from "k6"
import { SharedArray } from "k6/data"

const D = new SharedArray("dados-m", () => { const x = JSON.parse(open("./.tmp/dados.json")); return [{ quentes: x.quentes, segredo: x.segredo }] })[0]
const TAXA = Number(__ENV.TAXA || 50)
const DURACAO = `${Number(__ENV.DURACAO || 60)}s`
const VUS = Number(__ENV.VUS_MAX || 600)
const IDP = __ENV.IDP || "http://localhost:9000"
const COMMERCE = __ENV.COMMERCE || "http://localhost:8082"
const TRANSACTION = __ENV.TRANSACTION || "http://localhost:8083"

const PESOS = { vitrine: 0.40, produto: 0.30, busca: 0.10, carrinho: 0.10, painel: 0.08, checkout: 0.02 }

const scenarios = {}
// SO=checkout roda um corte só, com a TAXA inteira (para medir o custo dele).
for (const [nome, peso] of Object.entries(PESOS).filter(([n]) => !__ENV.SO || n === __ENV.SO).map(([n, p]) => [n, __ENV.SO ? 1 : p])) {
  // taxa mínima de 1 por minuto para nenhum corte sumir em escala pequena
  const porMin = Math.max(1, Math.round(TAXA * peso * 60))
  scenarios[nome] = {
    executor: "constant-arrival-rate", rate: porMin, timeUnit: "1m", duration: DURACAO,
    preAllocatedVUs: Math.max(2, Math.ceil(porMin / 60) * (nome === "checkout" ? 20 : 2)), maxVUs: VUS, exec: { checkout: "pedido", painel: "lojista" }[nome] || nome,
  }
}

export const options = {
  scenarios,
  discardResponseBodies: false,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    // Orçamentos de DEC-PERF-001 por classe; sem abortar, só para o resumo.
    "http_req_failed": ["rate<0.01"],
    "http_req_duration{scenario:vitrine}": ["p(95)<50"],
    "http_req_duration{scenario:produto}": ["p(95)<50"],
    "http_req_duration{scenario:busca}": ["p(95)<50"],
    "http_req_duration{scenario:carrinho}": ["p(95)<300"],
    "http_req_duration{scenario:painel}": ["p(95)<150"],
    "http_req_duration{scenario:checkout}": ["p(95)<500"],
    "dropped_iterations": ["count<1"],
  },
}

export { vitrine, produto, busca, carrinho }

// Sem token do lojista (o dev-idp pode estar servindo outro conjunto de
// clientes, por ex. o do e2e), o pedido vai até o checkout criado, que é
// onde está a escrita pesada (pedido, pagamento, reserva, outbox), e o
// painel não roda. O resumo diz qual dos dois aconteceu.
const chave = () => `${__VU}-${__ITER}-${Date.now()}-${Math.random()}`
const escrita = (n) => ({ tags: { name: n }, headers: { "content-type": "application/json", "idempotency-key": chave() } })
export function pedido(tokens) {
  const q = D.quentes[Math.floor(Math.random() * D.quentes.length)]
  if (tokens[q.store]) return checkout(tokens)
  const F = `/v1/storefronts/${q.store}`
  const c = http.post(`${COMMERCE}${F}/carts`, JSON.stringify({ currency: "BRL" }), escrita("POST /carts"))
  if (!check(c, { carrinho: (r) => r.status === 201 })) return
  const cart = c.json("id")
  const v = q.variants[Math.floor(Math.random() * q.variants.length)]
  const p = http.put(`${COMMERCE}${F}/carts/${cart}/items/${v}`, JSON.stringify({ quantity: 1 }), escrita("PUT /carts/{id}/items/{vid}"))
  if (!check(p, { item: (r) => r.status === 200 })) return
  check(http.post(`${TRANSACTION}${F}/checkouts`, JSON.stringify({ cart_id: cart, payment_method_token: "manual:pix" }), escrita("POST /checkouts")), { checkout: (r) => r.status === 201 })
}
export function lojista(tokens) { if (Object.keys(tokens).length) return painel(tokens) }

export function setup() {
  const t = {}
  for (const q of D.quentes) {
    const r = http.post(`${IDP}/token`, { grant_type: "client_credentials", client_id: q.seller, client_secret: D.segredo, audience: "sellvex-api" })
    if (r.status === 200) t[q.store] = r.json("access_token")
  }
  if (!Object.keys(t).length) console.warn("sem tokens de lojista: checkout sem baixa do Pix e painel desligado")
  return t
}

export function handleSummary(data) { return _hs(data) }

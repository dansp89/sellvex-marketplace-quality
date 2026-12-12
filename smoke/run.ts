// Teste de fumaça de um ambiente instalado (HAD, AWS ou outro): diz, em
// poucos minutos, se o que montamos está de pé e junto. Só lê; não cria
// pedido, conta nem dado.
//
//   bun smoke/run.ts                                   tudo (kubectl + domínios)
//   SMOKE_ZONE=sellvex.com.br bun smoke/run.ts --public   só por fora
//   bun smoke/run.ts --cluster                           só por dentro
//
// Por dentro usa o contexto atual do kubectl (o kubeconfig do cluster).
// Por fora usa os domínios públicos de SMOKE_ZONE (padrão sellvex.com.br).
// Sai com código 1 se algum item obrigatório falhar.
import { $ } from "bun";

const zone = process.env.SMOKE_ZONE ?? "sellvex.com.br";
const cell = process.env.SMOKE_CELL ?? "cell-br-001";
const args = new Set(process.argv.slice(2));
const doCluster = !args.has("--public");
const doPublic = !args.has("--cluster");

type Result = { area: string; item: string; ok: boolean; detail: string; optional?: boolean };
const results: Result[] = [];
const check = async (area: string, item: string, fn: () => Promise<string>, optional = false) => {
  try {
    results.push({ area, item, ok: true, detail: await fn(), optional });
  } catch (e) {
    results.push({ area, item, ok: false, detail: (e as Error).message.split("\n")[0]!.slice(0, 160), optional });
  }
};
const fail = (msg: string): never => { throw new Error(msg); };

async function kjson<T = any>(...a: string[]): Promise<T> {
  const r = await $`kubectl ${a} -o json`.quiet().nothrow();
  if (r.exitCode !== 0) fail(r.stderr.toString().trim() || `kubectl ${a.join(" ")} falhou`);
  return JSON.parse(r.stdout.toString());
}

// ---------- por dentro ----------
async function cluster() {
  await check("cluster", "contexto do kubectl", async () => (await $`kubectl config current-context`.text()).trim());
  await check("cluster", "nós prontos", async () => {
    const n = await kjson("get", "nodes");
    const bad = n.items.filter((x: any) => !x.status.conditions.some((c: any) => c.type === "Ready" && c.status === "True"));
    if (bad.length) fail(`${bad.length} nó(s) sem Ready: ${bad.map((x: any) => x.metadata.name).join(", ")}`);
    return `${n.items.length} nós Ready`;
  });
  await check("gitops", "aplicações do Argo CD Synced/Healthy", async () => {
    const a = await kjson("-n", "argocd", "get", "applications");
    const bad = a.items.filter((x: any) => x.status?.sync?.status !== "Synced" || x.status?.health?.status !== "Healthy");
    if (bad.length) fail(bad.map((x: any) => `${x.metadata.name}=${x.status?.sync?.status}/${x.status?.health?.status}`).join(", "));
    return `${a.items.length} aplicações`;
  });
  await check("cluster", "pods sem crash nem espera", async () => {
    const p = await kjson("get", "pods", "-A");
    const bad = p.items.filter((x: any) => {
      if (x.status.phase === "Succeeded") return false;
      const waits = (x.status.containerStatuses ?? []).filter((c: any) => c.state?.waiting && c.state.waiting.reason !== "ContainerCreating");
      return x.status.phase !== "Running" || waits.length > 0;
    });
    if (bad.length) fail(bad.slice(0, 6).map((x: any) => `${x.metadata.namespace}/${x.metadata.name}:${x.status.containerStatuses?.find((c: any) => c.state?.waiting)?.state.waiting.reason ?? x.status.phase}`).join(", "));
    return `${p.items.length} pods`;
  });
  await check("core", `APIs da célula ${cell} prontas`, async () => {
    const d = await kjson("-n", cell, "get", "deploy");
    const want = ["control-plane-api", "commerce-api", "commerce-storefront", "transaction-api", "worker"];
    const bad = want.filter((n) => { const x = d.items.find((i: any) => i.metadata.name === n); return !x || (x.status.availableReplicas ?? 0) < 1; });
    if (bad.length) fail(`sem réplica disponível: ${bad.join(", ")}`);
    return want.join(", ");
  });
  await check("dados", "Postgres (CloudNativePG) saudáveis", async () => {
    const c = await kjson("-n", "data", "get", "clusters.postgresql.cnpg.io");
    const bad = c.items.filter((x: any) => x.status?.phase !== "Cluster in healthy state");
    if (bad.length) fail(bad.map((x: any) => `${x.metadata.name}: ${x.status?.phase}`).join("; "));
    return c.items.map((x: any) => `${x.metadata.name} ${x.status.readyInstances}/${x.spec.instances}`).join(", ");
  });
  await check("dados", "backup contínuo (WAL) enviando", async () => {
    const c = await kjson("-n", "data", "get", "clusters.postgresql.cnpg.io");
    const bad = c.items.filter((x: any) => !(x.status?.conditions ?? []).some((k: any) => k.type === "ContinuousArchiving" && k.status === "True"));
    if (bad.length) fail(`sem arquivamento: ${bad.map((x: any) => x.metadata.name).join(", ")} (chave postgres-backup? bucket?)`);
    return "ContinuousArchiving em todos";
  });
  await check("acesso", "Keycloak com 2 réplicas", async () => {
    const d = await kjson("-n", "identity", "get", "deploy", "keycloak");
    if ((d.status.availableReplicas ?? 0) < 2) fail(`${d.status.availableReplicas ?? 0} disponível(is)`);
    return "2/2";
  });
  await check("acesso", "Job de configuração do Keycloak concluído", async () => {
    const j = await kjson("-n", "identity", "get", "job", "keycloak-configure");
    if (!j.status?.succeeded) fail("não concluiu (segredos dos clientes? senha do admin?)");
    return "amr e segredos aplicados";
  });
  await check("segurança", "Kyverno exigindo assinatura das imagens", async () => {
    const p = await kjson("get", "imagevalidatingpolicy", "sellvex-signed-images");
    const ready = (p.status?.conditions ?? []).some((c: any) => c.status === "True");
    if (!ready) fail("política não pronta");
    return "sellvex-signed-images pronta";
  });
  await check("segurança", "segredos sincronizados (External Secrets)", async () => {
    const e = await kjson("get", "externalsecrets", "-A");
    const bad = e.items.filter((x: any) => !(x.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True"));
    if (bad.length) fail(bad.map((x: any) => `${x.metadata.namespace}/${x.metadata.name}`).join(", "));
    return `${e.items.length} segredos`;
  });
  await check("observabilidade", "Prometheus e Alertmanager de pé", async () => {
    const s = await kjson("-n", "observability", "get", "statefulset");
    const want = s.items.filter((x: any) => /prometheus|alertmanager|loki|tempo/.test(x.metadata.name));
    /* Nenhum encontrado é falha, não "tudo certo com zero". */
    for (const n of ["prometheus", "alertmanager", "loki", "tempo"]) {
      if (!want.some((x: any) => x.metadata.name.includes(n))) fail(`${n} não existe no namespace observability`);
    }
    const bad = want.filter((x: any) => (x.status.readyReplicas ?? 0) < 1);
    if (bad.length) fail(bad.map((x: any) => x.metadata.name).join(", "));
    return want.map((x: any) => x.metadata.name).join(", ");
  });
  await check("observabilidade", "métricas do core chegando", async () => {
    const query = "count(sellvex_http_server_request_duration_seconds_count)";
    const r = await $`kubectl -n observability exec sts/prometheus-kube-prometheus-stack-prometheus -c prometheus -- promtool query instant http://localhost:9090 ${query}`.quiet().nothrow();
    const out = r.stdout.toString();
    if (r.exitCode !== 0 || !/=>\s*\d/.test(out)) fail("nenhuma série sellvex_* (coletor OTel? OTEL_EXPORTER_OTLP_ENDPOINT?)");
    return out.trim().split("=>")[1]!.trim().split(" ")[0] + " séries";
  });
  await check("observabilidade", "alertas disparando agora (além do Watchdog)", async () => {
    const r = await $`kubectl -n observability exec sts/alertmanager-kube-prometheus-stack-alertmanager -c alertmanager -- amtool alert query --alertmanager.url=http://localhost:9093 -o simple`.quiet().nothrow();
    /* O comando falhar não é "nenhum alerta". */
    if (r.exitCode !== 0) fail(`não consegui consultar o Alertmanager: ${r.stderr.toString().trim().split("\n")[0]}`);
    const lines = r.stdout.toString().split("\n").slice(1).filter((l) => l.trim() && !/Watchdog|InfoInhibitor/.test(l));
    if (lines.length) fail(lines.slice(0, 5).map((l) => l.trim().split(/\s+/)[0]).join(", "));
    return "nenhum";
  }, true);
}

// ---------- por fora ----------
async function get(url: string, init?: RequestInit) {
  return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), ...init });
}

async function publicChecks() {
  const api = `https://api.${zone}`;
  await check("público", "APIs respondem (readiness)", async () => {
    const r = await get(`${api}/v1/health/readiness`);
    if (r.status !== 200) fail(`HTTP ${r.status}`);
    return api;
  });
  await check("público", "vitrine abre (SSR)", async () => {
    const r = await get(`https://${zone}/`);
    const html = await r.text();
    if (r.status !== 200 || !/<html/i.test(html)) fail(`HTTP ${r.status}`);
    return `${(html.length / 1024).toFixed(0)} KB`;
  });
  for (const [name, host] of [["painel da plataforma", `painel.${zone}`], ["painel do lojista", `lojista.${zone}`], ["app de entregas (web)", `entregas.${zone}`]]) {
    await check("público", `${name} abre`, async () => {
      const r = await get(`https://${host}/`);
      if (r.status !== 200) fail(`HTTP ${r.status}`);
      return host;
    });
  }
  await check("público", "cabeçalhos de segurança na resposta", async () => {
    const r = await get(`${api}/v1/health/readiness`);
    const need = ["strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy"];
    const miss = need.filter((h) => !r.headers.get(h));
    if (miss.length) fail(`faltam: ${miss.join(", ")} (middleware security-headers no Traefik?)`);
    return need.length + " cabeçalhos";
  });
  await check("acesso", "Keycloak publica o realm (OIDC)", async () => {
    const r = await get(`https://id.${zone}/realms/sellvex/.well-known/openid-configuration`);
    const d = r.status === 200 ? await r.json() as { issuer: string } : null;
    if (!d || d.issuer !== `https://id.${zone}/realms/sellvex`) fail(`HTTP ${r.status} issuer ${d?.issuer}`);
    return d.issuer;
  });
  await check("segurança", "console de admin do Keycloak NÃO exposto", async () => {
    const r = await get(`https://id.${zone}/admin/master/console/`);
    if (r.status === 200) fail("o console de admin responde de fora: rota só /realms/sellvex e /resources");
    return `HTTP ${r.status}`;
  });
  await check("segurança", "API exige login", async () => {
    const r = await get(`${api}/v1/me`);
    if (r.status !== 401) fail(`HTTP ${r.status} sem token`);
    return "401 sem token";
  });
  await check("segurança", "CORS fechado para origem estranha", async () => {
    const r = await get(`${api}/v1/health/readiness`, { method: "OPTIONS", headers: { Origin: "https://mal.example", "Access-Control-Request-Method": "GET" } });
    const allow = r.headers.get("access-control-allow-origin");
    if (allow === "*" || allow === "https://mal.example") fail(`libera ${allow}`);
    return "nenhuma origem liberada";
  });
  await check("observabilidade", "Grafana atrás do Cloudflare Access", async () => {
    const r = await get(`https://grafana.${zone}/`);
    const loc = r.headers.get("location") ?? "";
    if (r.status === 200) fail("Grafana abre sem o Access na frente");
    if (!/cloudflareaccess|cdn-cgi\/access/.test(loc) && r.status !== 403) fail(`HTTP ${r.status} ${loc}`);
    return "pede o login do Access";
  }, true);
}

if (doCluster) await cluster();
if (doPublic) await publicChecks();

let area = "";
for (const r of results) {
  if (r.area !== area) { area = r.area; console.log(`\n${area}`); }
  console.log(`  ${r.ok ? "OK   " : r.optional ? "AVISO" : "FALHA"} ${r.item}: ${r.detail}`);
}
const failed = results.filter((r) => !r.ok && !r.optional);
const warned = results.filter((r) => !r.ok && r.optional);
const passed = results.filter((r) => r.ok);
console.log(`\n${passed.length}/${results.length} ok` +
  (failed.length ? ` — ${failed.length} falha(s)` : "") +
  (warned.length ? ` — ${warned.length} aviso(s)` : ""));
process.exit(failed.length ? 1 : 0);

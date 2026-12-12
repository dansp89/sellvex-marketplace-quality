// Bateria de resiliência: um cenário por vez, contra o cluster do kubectl
// atual. Cada cenário liga uma sonda DENTRO do cluster (uma requisição a
// cada 200 ms ao Service; port-forward não serve, ele morre com o pod),
// faz a ação, espera o sistema se recuperar sozinho e diz o que viu:
// disponibilidade, maior janela fora do ar e tempo de recuperação.
//
//   bun chaos/run.ts <cenário> --ns <ns> --deploy <deployment> --url <url> [opções]
//
// Cenários:
//   pod          apaga um pod do deployment (o normal: deploy, OOM, nó lento)
//   pods-all     apaga todos os pods de uma vez (o pior caso de um deploy)
//   node-drain   esvazia o nó de um dos pods, como numa manutenção
//   node-down    desliga o nó de um dos pods sem aviso (NODE_DOWN_CMD / NODE_UP_CMD)
//   hpa          carga crescente até o HPA criar réplicas; depois, a volta
//   vpa          mostra a recomendação de memória do VPA e se ele já ajustou os pods
//   postgres     derruba o primário do CloudNativePG (--cluster) e mede o failover
//   opensearch   derruba um nó do OpenSearch (--cluster) e espera o verde
//
// Opções: --rate (req/s da carga do hpa, padrão 40), --duration (s, padrão 180),
// --settle (s de observação depois de recuperado, padrão 20),
// --min-availability (%, padrão 99), --max-outage (s, padrão 5).
//
// Resultado: uma linha em chaos/results/<data>.jsonl por execução.
import { $ } from "bun";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

type Opts = Record<string, string>;
const [scenario, ...rest] = process.argv.slice(2);
const opts: Opts = {};
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith("--")) opts[rest[i].slice(2)] = rest[i + 1]?.startsWith("--") ? "true" : rest[++i] ?? "true";
const num = (k: string, d: number) => (opts[k] ? Number(opts[k]) : d);
const need = (k: string) => opts[k] ?? fail(`--${k} é obrigatório`);
function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

const PROBE_NS = "chaos";
const log = (...a: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const kc = async (...args: string[]) => (await $`kubectl ${args}`.quiet().text()).trim();
const kcJson = async <T = any>(...args: string[]): Promise<T> => JSON.parse(await kc(...args, "-o", "json"));

// ---------- sonda ----------
async function startProbe(url: string) {
  await $`kubectl create namespace ${PROBE_NS}`.quiet().nothrow();
  await $`kubectl -n ${PROBE_NS} delete deploy chaos-probe --ignore-not-found --wait`.quiet();
  const manifest = {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name: "chaos-probe" },
    spec: {
      replicas: 1, selector: { matchLabels: { app: "chaos-probe" } },
      template: {
        metadata: { labels: { app: "chaos-probe" } },
        spec: {
          // Longe dos nós que os cenários derrubam: o plano de controle.
          tolerations: [{ operator: "Exists" }],
          affinity: { nodeAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 100, preference: { matchExpressions: [{ key: "node-role.kubernetes.io/control-plane", operator: "Exists" }] } }] } },
          containers: [{
            name: "probe", image: "curlimages/curl:8.11.1",
            // O date do busybox não tem milissegundos: o relógio fino é o
            // /proc/uptime (centésimos), ancorado na hora real de cada linha.
            command: ["sh", "-c", `while true; do u=$(cut -d' ' -f1 /proc/uptime); e=$(date +%s); c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$URL" || true); echo "$e $u $c"; sleep 0.2; done`],
            env: [{ name: "URL", value: url }],
            resources: { requests: { cpu: "20m", memory: "16Mi" } },
          }],
        },
      },
    },
  };
  await $`kubectl -n ${PROBE_NS} apply -f - < ${new Response(JSON.stringify(manifest))}`.quiet();
  await $`kubectl -n ${PROBE_NS} rollout status deploy/chaos-probe --timeout=120s`.quiet();
  await sleep(3000);
}

type Sample = { t: number; ok: boolean };
async function probeSamples(since: number): Promise<Sample[]> {
  const text = await kc("-n", PROBE_NS, "logs", "deploy/chaos-probe", "--tail=-1");
  // Âncora: a menor diferença entre a hora (s) e o uptime de todas as linhas
  // dá o instante do boot com precisão de centésimo.
  const rows = text.split("\n").map((l) => l.trim().split(" ")).filter((r) => r.length === 3).map(([e, u, c]) => ({ e: Number(e), u: Number(u), c }));
  if (!rows.length) return [];
  const boot = Math.max(...rows.map((r) => r.e - r.u));
  return rows.flatMap((r) => {
    const t = Math.round((boot + r.u) * 1000);
    return t >= since ? [{ t, ok: /^2\d\d$/.test(r.c) }] : [];
  });
}

function analyse(samples: Sample[]) {
  const ok = samples.filter((s) => s.ok).length;
  let worst = 0, start: number | null = null;
  for (const s of samples) {
    if (!s.ok && start === null) start = s.t;
    if (s.ok && start !== null) { worst = Math.max(worst, s.t - start); start = null; }
  }
  if (start !== null && samples.length) worst = Math.max(worst, samples[samples.length - 1].t - start);
  return { requests: samples.length, failed: samples.length - ok, availability: samples.length ? (100 * ok) / samples.length : 0, worstOutageS: worst / 1000 };
}

// ---------- espera ----------
async function waitFor(what: string, cond: () => Promise<boolean>, timeoutS = 600): Promise<number> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutS * 1000) {
    if (await cond().catch(() => false)) return (Date.now() - t0) / 1000;
    await sleep(1000);
  }
  throw new Error(`não recuperou em ${timeoutS}s: ${what}`);
}
async function deployReady(ns: string, name: string) {
  const d = await kcJson("-n", ns, "get", "deploy", name);
  const want = d.spec.replicas ?? 1;
  return (d.status.readyReplicas ?? 0) >= want && (d.status.updatedReplicas ?? 0) >= want && (d.status.unavailableReplicas ?? 0) === 0;
}
async function podsOf(ns: string, deploy: string) {
  const d = await kcJson("-n", ns, "get", "deploy", deploy);
  const sel = Object.entries(d.spec.selector.matchLabels as Record<string, string>).map(([k, v]) => `${k}=${v}`).join(",");
  return (await kcJson("-n", ns, "get", "pods", "-l", sel)).items as any[];
}

// ---------- cenários ----------
type Outcome = { recoveredS?: number; notes: Record<string, unknown> };

async function scnPod(ns: string, deploy: string, all: boolean): Promise<Outcome> {
  const pods = await podsOf(ns, deploy);
  const victims = all ? pods : [pods[0]];
  log(`apagando ${victims.map((p) => p.metadata.name).join(", ")}`);
  await kc("-n", ns, "delete", "pod", ...victims.map((p) => p.metadata.name), "--wait=false");
  await sleep(1500);
  const recoveredS = await waitFor(`${deploy} pronto`, () => deployReady(ns, deploy));
  return { recoveredS, notes: { killed: victims.length, of: pods.length } };
}

async function nodeOf(ns: string, deploy: string) {
  const pods = await podsOf(ns, deploy);
  const node = pods.map((p) => p.spec.nodeName).find(Boolean);
  if (!node) throw new Error("nenhum pod com nó");
  return { node, pods: pods.length };
}

async function scnNodeDrain(ns: string, deploy: string): Promise<Outcome> {
  const { node } = await nodeOf(ns, deploy);
  log(`esvaziando ${node}`);
  const t0 = Date.now();
  try {
    await $`kubectl drain ${node} --ignore-daemonsets --delete-emptydir-data --timeout=300s`.quiet();
    const recoveredS = await waitFor(`${deploy} pronto fora de ${node}`, () => deployReady(ns, deploy));
    return { recoveredS, notes: { node, drainS: (Date.now() - t0) / 1000 } };
  } finally {
    await $`kubectl uncordon ${node}`.quiet().nothrow();
    log(`${node} devolvido (uncordon)`);
  }
}

async function scnNodeDown(ns: string, deploy: string): Promise<Outcome> {
  const { node } = await nodeOf(ns, deploy);
  // kind: o nó é um contêiner. Num cluster real, um comando por SSH, ex.:
  //   NODE_DOWN_CMD='ssh root@{node} systemctl stop rke2-agent'
  const down = (process.env.NODE_DOWN_CMD ?? "docker stop {node}").replaceAll("{node}", node);
  const up = (process.env.NODE_UP_CMD ?? "docker start {node}").replaceAll("{node}", node);
  log(`desligando ${node}: ${down}`);
  await $`sh -c ${down}`.quiet();
  const t0 = Date.now();
  try {
    // O Kubernetes só tira os pods de um nó mudo depois do tolerationSeconds
    // (300 s por padrão); até lá, o Service já parou de mandar tráfego para
    // eles assim que a readiness falhou.
    const recoveredS = await waitFor(`${deploy} com todas as réplicas prontas`, () => deployReady(ns, deploy), 900);
    const notReadyS = await waitFor(`${node} NotReady`, async () => {
      const n = await kcJson("get", "node", node);
      return n.status.conditions.find((c: any) => c.type === "Ready")?.status !== "True";
    }, 120).catch(() => -1);
    return { recoveredS, notes: { node, nodeNotReadyAfterS: notReadyS, sinceDownS: (Date.now() - t0) / 1000 } };
  } finally {
    log(`religando ${node}: ${up}`);
    await $`sh -c ${up}`.quiet().nothrow();
  }
}

async function hpaReplicas(ns: string, name: string) {
  const h = await kcJson("-n", ns, "get", "hpa", name);
  return { current: h.status.currentReplicas ?? 0, desired: h.status.desiredReplicas ?? 0, min: h.spec.minReplicas ?? 1, max: h.spec.maxReplicas };
}

async function scnHpa(ns: string, deploy: string, url: string): Promise<Outcome> {
  const hpa = opts.hpa ?? deploy;
  const rate = num("rate", 40), duration = num("duration", 180);
  const before = await hpaReplicas(ns, hpa);
  log(`HPA ${hpa}: ${before.current} réplicas (mín ${before.min}, máx ${before.max}); carga de ${rate} req/s por ${duration}s`);
  const script = `import http from "k6/http";
export const options = { scenarios: { c: { executor: "ramping-arrival-rate", startRate: 1, timeUnit: "1s", preAllocatedVUs: 50, maxVUs: 400,
  stages: [{ target: ${rate}, duration: "${Math.round(duration / 3)}s" }, { target: ${rate}, duration: "${duration - Math.round(duration / 3)}s" }] } } };
export default function () { http.get(__ENV.URL, { timeout: "5s" }); }`;
  await $`kubectl -n ${PROBE_NS} delete job/chaos-load configmap/chaos-load --ignore-not-found --wait`.quiet().nothrow();
  await $`kubectl -n ${PROBE_NS} create configmap chaos-load --from-literal=load.js=${script}`.quiet();
  const job = {
    apiVersion: "batch/v1", kind: "Job", metadata: { name: "chaos-load" },
    spec: { backoffLimit: 0, template: { spec: {
      restartPolicy: "Never",
      containers: [{ name: "k6", image: "grafana/k6:0.57.0", args: ["run", "--quiet", "/s/load.js"], env: [{ name: "URL", value: url }],
        volumeMounts: [{ name: "s", mountPath: "/s" }] }],
      volumes: [{ name: "s", configMap: { name: "chaos-load" } }],
    } } },
  };
  await $`kubectl -n ${PROBE_NS} apply -f - < ${new Response(JSON.stringify(job))}`.quiet();
  const timeline: string[] = [];
  let peak = before.current, firstUpS = -1;
  const t0 = Date.now();
  while (Date.now() - t0 < (duration + 30) * 1000) {
    const r = await hpaReplicas(ns, hpa).catch(() => null);
    if (r) {
      if (r.current > peak) peak = r.current;
      if (firstUpS < 0 && r.desired > before.current) firstUpS = (Date.now() - t0) / 1000;
      const cpu = await kc("-n", ns, "get", "hpa", hpa, "-o", "jsonpath={.status.currentMetrics[0].resource.current.averageUtilization}").catch(() => "?");
      timeline.push(`${Math.round((Date.now() - t0) / 1000)}s:${r.current}/${r.desired}@${cpu}%`);
    }
    await sleep(5000);
  }
  log(`linha do tempo (réplicas atuais/desejadas@CPU): ${timeline.join(" ")}`);
  const recoveredS = await waitFor(`${deploy} pronto com ${peak} réplicas`, () => deployReady(ns, deploy));
  let downS = -1;
  if (opts["wait-down"]) {
    log("esperando o HPA devolver as réplicas (janela de estabilização: 5 min)");
    downS = await waitFor("volta ao mínimo", async () => (await hpaReplicas(ns, hpa)).current <= before.min, 900).catch(() => -1);
  }
  await $`kubectl -n ${PROBE_NS} delete job/chaos-load configmap/chaos-load --ignore-not-found --wait`.quiet().nothrow();
  if (peak <= before.current) throw new Error(`o HPA não criou réplicas: ficou em ${peak} (aumente --rate)`);
  return { recoveredS, notes: { from: before.current, peak, max: before.max, firstScaleUpS: firstUpS, backToMinS: downS } };
}

async function scnVpa(ns: string, deploy: string): Promise<Outcome> {
  const v = await kcJson("-n", ns, "get", "vpa", opts.vpa ?? deploy);
  const rec = v.status?.recommendation?.containerRecommendations ?? [];
  if (!rec.length) throw new Error("o VPA ainda não tem recomendação (precisa de alguns minutos de métricas)");
  const pods = await podsOf(ns, deploy);
  const current = pods.map((p) => ({
    pod: p.metadata.name,
    requests: p.spec.containers[0].resources?.requests?.memory,
    resized: (p.status.containerStatuses?.[0]?.resources?.requests?.memory ?? null),
  }));
  log(`recomendação: ${JSON.stringify(rec.map((r: any) => ({ c: r.containerName, alvo: r.target, min: r.lowerBound, max: r.upperBound })))}`);
  log(`pods: ${JSON.stringify(current)}`);
  return { notes: { mode: v.spec.updatePolicy?.updateMode, recommendation: rec, pods: current } };
}

async function scnPostgres(): Promise<Outcome> {
  const cluster = need("cluster"), ns = opts["db-ns"] ?? "data";
  const before = (await kcJson("-n", ns, "get", "cluster", cluster)).status.currentPrimary;
  log(`primário atual: ${before}; derrubando`);
  await kc("-n", ns, "delete", "pod", before, "--wait=false");
  const failoverS = await waitFor("novo primário", async () => {
    const s = (await kcJson("-n", ns, "get", "cluster", cluster)).status;
    return s.currentPrimary !== before && s.currentPrimary === s.targetPrimary;
  });
  const healthyS = await waitFor("cluster saudável", async () => (await kcJson("-n", ns, "get", "cluster", cluster)).status.phase === "Cluster in healthy state", 900);
  const after = (await kcJson("-n", ns, "get", "cluster", cluster)).status.currentPrimary;
  return { recoveredS: failoverS, notes: { before, after, healthyAfterS: healthyS } };
}

async function scnOpenSearch(): Promise<Outcome> {
  const cluster = need("cluster"), ns = need("ns");
  const pods = (await kcJson("-n", ns, "get", "pods", "-l", `opensearch.org/opensearch-cluster=${cluster}`)).items;
  const victim = pods[pods.length - 1].metadata.name;
  const health = async () => JSON.parse(await kc("-n", ns, "exec", pods[0].metadata.name === victim ? pods[1].metadata.name : pods[0].metadata.name, "--", "curl", "-s", "localhost:9200/_cluster/health")).status;
  log(`derrubando ${victim} (saúde antes: ${await health()})`);
  await kc("-n", ns, "delete", "pod", victim, "--wait=false");
  await sleep(5000);
  const recoveredS = await waitFor("cluster verde", async () => (await health()) === "green", 900);
  return { recoveredS, notes: { victim } };
}

// ---------- execução ----------
const scenarios = ["pod", "pods-all", "node-drain", "node-down", "hpa", "vpa", "postgres", "opensearch"];
if (!scenarios.includes(scenario)) fail(`cenário: ${scenarios.join(" | ")}`);

const ns = opts.ns ?? "", deploy = opts.deploy ?? "", url = opts.url ?? "";
const probed = scenario !== "vpa";
if (probed && !url) fail("--url é obrigatório (o endereço do Service, de dentro do cluster)");
if (["pod", "pods-all", "node-drain", "node-down", "hpa", "vpa"].includes(scenario) && (!ns || !deploy)) fail("--ns e --deploy são obrigatórios");

let outcome: Outcome | null = null, error: string | null = null, probe = null;
const t0 = Date.now();
try {
  if (probed) { log(`sonda em ${url}`); await startProbe(url); }
  const since = Date.now();
  switch (scenario) {
    case "pod": outcome = await scnPod(ns, deploy, false); break;
    case "pods-all": outcome = await scnPod(ns, deploy, true); break;
    case "node-drain": outcome = await scnNodeDrain(ns, deploy); break;
    case "node-down": outcome = await scnNodeDown(ns, deploy); break;
    case "hpa": outcome = await scnHpa(ns, deploy, url); break;
    case "vpa": outcome = await scnVpa(ns, deploy); break;
    case "postgres": outcome = await scnPostgres(); break;
    case "opensearch": outcome = await scnOpenSearch(); break;
  }
  if (probed) {
    await sleep(num("settle", 20) * 1000);
    probe = analyse(await probeSamples(since));
  }
} catch (e) {
  error = (e as Error).message;
} finally {
  if (probed) await $`kubectl -n ${PROBE_NS} delete deploy chaos-probe --ignore-not-found --wait=false`.quiet().nothrow();
}

const minAvail = num("min-availability", scenario === "pods-all" ? 0 : 99), maxOut = num("max-outage", scenario === "pods-all" ? 120 : 5);
const verdicts: string[] = [];
if (error) verdicts.push(`erro: ${error}`);
if (probe && probe.availability < minAvail) verdicts.push(`disponibilidade ${probe.availability.toFixed(2)}% < ${minAvail}%`);
if (probe && probe.worstOutageS > maxOut) verdicts.push(`ficou ${probe.worstOutageS.toFixed(1)}s fora do ar (> ${maxOut}s)`);
const passed = verdicts.length === 0;

const result = { at: new Date().toISOString(), scenario, ns, deploy, url, context: (await kc("config", "current-context").catch(() => "?")), tookS: (Date.now() - t0) / 1000, probe, ...outcome, passed, verdicts };
const dir = join(dirname(import.meta.path), "results");
mkdirSync(dir, { recursive: true });
appendFileSync(join(dir, `${result.at.slice(0, 10)}.jsonl`), JSON.stringify(result) + "\n");

console.log(`\n${passed ? "PASSOU" : "FALHOU"}  ${scenario}${deploy ? ` ${ns}/${deploy}` : ""}`);
if (probe) console.log(`  requisições ${probe.requests}, falhas ${probe.failed}, disponibilidade ${probe.availability.toFixed(2)}%, pior janela fora ${probe.worstOutageS.toFixed(1)}s`);
if (outcome?.recoveredS !== undefined) console.log(`  recuperado em ${outcome.recoveredS.toFixed(1)}s`);
if (outcome) console.log(`  ${JSON.stringify(outcome.notes)}`);
for (const v of verdicts) console.log(`  ✗ ${v}`);
process.exit(passed ? 0 : 1);

// Põe as APIs do Sellvex dentro do cluster kind de testes, com HPA, VPA,
// PDB e probes, usando os bancos da stack local (docker compose) que já
// têm as lojas de demonstração. Os painéis e a loja continuam chamando
// 127.0.0.1:8080/8082/8083: um balanceador nginx nessas portas espalha as
// requisições pelos nós do kind, então derrubar um pod ou um nó aparece
// para quem está usando o painel.
//
//   bun chaos/sellvex/up.ts      liga (para as APIs do compose)
//   bun chaos/sellvex/down.ts    desliga e devolve as APIs do compose
import { $ } from "bun";

const CLUSTER = process.env.KIND_CLUSTER ?? "chaos";
const NS = "sellvex";
const COMPOSE = process.env.COMPOSE_PROJECT ?? "sellvex-minimal";
const LB = "sellvex-kind-lb";

type Svc = { name: string; port: number; nodePort: number; hostPort?: number; http: string };
export const SERVICES: Svc[] = [
  { name: "control-plane-api", port: 8080, nodePort: 30080, hostPort: 8080, http: ":8080" },
  { name: "commerce-api", port: 8080, nodePort: 30082, hostPort: 8082, http: ":8080" },
  { name: "transaction-api", port: 8080, nodePort: 30083, hostPort: 8083, http: ":8080" },
  { name: "worker", port: 8081, nodePort: 30081, http: ":8081" },
];

const kindNet = (await $`docker network inspect kind -f ${"{{range .IPAM.Config}}{{.Gateway}} {{end}}"}`.text()).trim().split(" ").find((g) => g.includes("."))!;
const nodes = (await $`kubectl get nodes -l ${"!node-role.kubernetes.io/control-plane"} -o jsonpath=${"{.items[*].status.addresses[?(@.type=='InternalIP')].address}"}`.text()).trim().split(" ");
console.log(`gateway do kind ${kindNet}; nós de trabalho ${nodes.join(", ")}`);

// Os nomes da rede do compose viram o gateway do kind, onde as portas do
// compose estão publicadas.
function rewrite(k: string, v: string): string | null {
  if (k.startsWith("PATH") || k.startsWith("SSL_CERT")) return null;
  if (k === "SELLVEX_HTTP_ADDR") return null;
  if (k === "SELLVEX_AUTH_ISSUER") return v; // é o "iss" do token, não um endereço
  return v
    .replace("@postgres:5432/", `@${kindNet}:55432/`)
    .replace("nats://nats:4222", `nats://${kindNet}:4222`)
    .replace(/^valkey:6379$/, `${kindNet}:56379`)
    .replace("http://dev-idp:9000", `http://${kindNet}:9000`)
    .replace("http://otel-collector:4318", `http://${kindNet}:4318`);
}

const docs: unknown[] = [{ apiVersion: "v1", kind: "Namespace", metadata: { name: NS } }];
for (const s of SERVICES) {
  const container = `${COMPOSE}-${s.name}-1`;
  const env = (await $`docker inspect ${container} -f ${"{{range .Config.Env}}{{println .}}{{end}}"}`.text()).trim().split("\n");
  const data: Record<string, string> = { SELLVEX_HTTP_ADDR: s.http };
  for (const line of env) {
    const i = line.indexOf("=");
    const v = rewrite(line.slice(0, i), line.slice(i + 1));
    if (v !== null) data[line.slice(0, i)] = v;
  }
  const labels = { "app.kubernetes.io/name": s.name };
  docs.push(
    { apiVersion: "v1", kind: "Secret", metadata: { name: `${s.name}-env`, namespace: NS }, stringData: data },
    {
      apiVersion: "apps/v1", kind: "Deployment", metadata: { name: s.name, namespace: NS, labels },
      spec: {
        replicas: 2, selector: { matchLabels: labels },
        template: {
          metadata: { labels },
          spec: {
            topologySpreadConstraints: [{ maxSkew: 1, topologyKey: "kubernetes.io/hostname", whenUnsatisfiable: "ScheduleAnyway", labelSelector: { matchLabels: labels } }],
            terminationGracePeriodSeconds: 30,
            containers: [{
              name: s.name, image: `sellvex-marketplace-${s.name}:local`, imagePullPolicy: "Never",
              envFrom: [{ secretRef: { name: `${s.name}-env` } }],
              ports: [{ name: "http", containerPort: s.port }],
              startupProbe: { httpGet: { path: "/v1/health/liveness", port: "http" }, periodSeconds: 2, failureThreshold: 60 },
              livenessProbe: { httpGet: { path: "/v1/health/liveness", port: "http" }, periodSeconds: 10, failureThreshold: 3 },
              readinessProbe: { httpGet: { path: "/v1/health/readiness", port: "http" }, periodSeconds: 3, failureThreshold: 2 },
              resources: { requests: { cpu: "100m", memory: "96Mi" }, limits: { memory: "512Mi" } },
              // Como em produção (kubernetes/gen.ts): o pod espera o Service
              // tirá-lo do balanceamento antes de fechar a porta.
              lifecycle: { preStop: { sleep: { seconds: 5 } } },
            }],
          },
        },
      },
    },
    { apiVersion: "v1", kind: "Service", metadata: { name: s.name, namespace: NS },
      spec: { type: "NodePort", selector: labels, ports: [{ name: "http", port: s.port, targetPort: "http", nodePort: s.nodePort }] } },
    { apiVersion: "policy/v1", kind: "PodDisruptionBudget", metadata: { name: s.name, namespace: NS },
      spec: { maxUnavailable: 1, selector: { matchLabels: labels } } },
    { apiVersion: "autoscaling/v2", kind: "HorizontalPodAutoscaler", metadata: { name: s.name, namespace: NS },
      spec: { scaleTargetRef: { apiVersion: "apps/v1", kind: "Deployment", name: s.name }, minReplicas: 2, maxReplicas: 8,
        metrics: [{ type: "Resource", resource: { name: "cpu", target: { type: "Utilization", averageUtilization: 60 } } }] } },
    { apiVersion: "autoscaling.k8s.io/v1", kind: "VerticalPodAutoscaler", metadata: { name: s.name, namespace: NS },
      spec: { targetRef: { apiVersion: "apps/v1", kind: "Deployment", name: s.name }, updatePolicy: { updateMode: "InPlaceOrRecreate" },
        resourcePolicy: { containerPolicies: [{ containerName: "*", controlledResources: ["memory"], minAllowed: { memory: "64Mi" }, maxAllowed: { memory: "1Gi" } }] } } },
  );
}

console.log("==> imagens para o kind");
for (const s of SERVICES) await $`kind load docker-image sellvex-marketplace-${s.name}:local --name ${CLUSTER}`.quiet();

console.log("==> manifestos");
await $`kubectl apply -f - < ${new Response(docs.map((d) => JSON.stringify(d)).join("\n"))}`.quiet();
for (const s of SERVICES) await $`kubectl -n ${NS} rollout status deploy/${s.name} --timeout=180s`;

console.log("==> as APIs do compose saem; o balanceador entra nas mesmas portas");
for (const s of SERVICES) await $`docker stop ${COMPOSE}-${s.name}-1`.quiet().nothrow();
const conf = `events {}
stream {
${SERVICES.filter((s) => s.hostPort).map((s) => `  upstream ${s.name.replaceAll("-", "_")} {
${nodes.map((n) => `    server ${n}:${s.nodePort} max_fails=1 fail_timeout=5s;`).join("\n")}
  }
  server { listen 0.0.0.0:${s.hostPort}; proxy_pass ${s.name.replaceAll("-", "_")}; proxy_connect_timeout 1s; proxy_next_upstream on; proxy_next_upstream_tries 3; }`).join("\n")}
}
`;
await $`docker rm -f ${LB}`.quiet().nothrow();
await $`docker run -d --name ${LB} --network kind -p 8080:8080 -p 8082:8082 -p 8083:8083 nginx:1.27.5-alpine sh -c ${`printf '%s' '${conf.replaceAll("'", "")}' > /etc/nginx/nginx.conf && nginx -g 'daemon off;'`}`.quiet();
await Bun.sleep(1500);
for (const s of SERVICES.filter((s) => s.hostPort)) {
  const code = (await $`curl -s -o /dev/null -w ${"%{http_code}"} http://127.0.0.1:${s.hostPort}/v1/health/readiness`.nothrow().text()).trim();
  console.log(`  ${s.name}: 127.0.0.1:${s.hostPort} → ${code}`);
}
console.log("pronto. Para desligar: bun chaos/sellvex/down.ts");

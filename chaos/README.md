# Resiliência: derrubar, escalar e ver voltar

`bun chaos/run.ts <cenário>` roda um cenário de cada vez contra o cluster
do `kubectl` atual. Uma sonda dentro do cluster faz uma requisição a cada
200 ms ao Service e mede a disponibilidade, a maior janela fora do ar e o
tempo de recuperação. Cada execução vira uma linha em
`chaos/results/<data>.jsonl`.

| cenário | o que faz | passa se |
|---|---|---|
| `pod` | apaga um pod | ≥ 99% e ≤ 5 s fora |
| `pods-all` | apaga todos os pods de uma vez | volta sozinho (até 120 s fora) |
| `node-drain` | esvazia o nó de um dos pods (manutenção) | ≥ 99% e ≤ 5 s fora |
| `node-down` | desliga o nó sem aviso (`NODE_DOWN_CMD`/`NODE_UP_CMD`) | ≥ 99% e ≤ 5 s fora |
| `hpa` | carga crescente (k6 no cluster) até o HPA criar réplicas | criou réplicas, ≥ 99% |
| `vpa` | mostra a recomendação de memória e se os pods já foram ajustados | há recomendação |
| `postgres` | derruba o primário do CloudNativePG | failover sem perder o banco |
| `opensearch` | derruba um nó do OpenSearch | volta ao verde |

## Testar no seu computador (cluster kind)

```sh
kind create cluster --config chaos/demo/kind.yaml
helm install metrics-server metrics-server/metrics-server --version 3.14.0 -n kube-system --set 'args={--kubelet-insecure-tls}'
helm install vpa autoscaler/vertical-pod-autoscaler --version 0.18.0 -n kube-system
kubectl create ns demo && kubectl -n demo apply -f chaos/demo/app.yaml

bun chaos/run.ts pod        --ns demo --deploy demo --url http://demo.demo.svc/
bun chaos/run.ts pods-all   --ns demo --deploy demo --url http://demo.demo.svc/
bun chaos/run.ts node-drain --ns demo --deploy demo --url http://demo.demo.svc/
bun chaos/run.ts node-down  --ns demo --deploy demo --url http://demo.demo.svc/
bun chaos/run.ts hpa        --ns demo --deploy demo --url http://demo.demo.svc/ --rate 60 --duration 180 --wait-down
bun chaos/run.ts vpa        --ns demo --deploy demo
```

Para ver acontecer: o painel Headlamp no cluster
(`helm install headlamp headlamp/headlamp -n kube-system`, depois
`kubectl -n kube-system port-forward svc/headlamp 4466:80`).

## No cluster de verdade (HAD)

Os mesmos comandos, com o kubeconfig do cluster e os Services reais:

```sh
# core
bun chaos/run.ts pod --ns cell-br-001 --deploy commerce-api --url http://commerce-api.cell-br-001.svc:8082/v1/health/liveness
bun chaos/run.ts hpa --ns cell-br-001 --deploy commerce-api --url http://commerce-api.cell-br-001.svc:8082/v1/marketplace/listings --rate 300
# nó desligado por SSH
NODE_DOWN_CMD='ssh root@{node} systemctl stop rke2-agent' NODE_UP_CMD='ssh root@{node} systemctl start rke2-agent' \
  bun chaos/run.ts node-down --ns cell-br-001 --deploy commerce-api --url http://commerce-api.cell-br-001.svc:8082/v1/health/liveness
# dados
bun chaos/run.ts postgres --cluster postgres --url http://commerce-api.cell-br-001.svc:8082/v1/marketplace/listings
bun chaos/run.ts opensearch --ns cell-br-001 --cluster search --url http://commerce-api.cell-br-001.svc:8082/v1/marketplace/search?q=mochila
```

Faça um cenário por vez e espere o anterior voltar ao normal.

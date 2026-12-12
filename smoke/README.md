# Teste de fumaça de um ambiente instalado

Diz, em poucos minutos, se o que foi instalado (HAD, AWS ou outro) está de
pé e funcionando junto. Só lê: não cria pedido, conta nem dado.

```sh
# com o kubeconfig do cluster novo como contexto atual
bun smoke/run.ts                                     # tudo
SMOKE_ZONE=sellvex.com.br bun smoke/run.ts --public  # só pelos domínios
bun smoke/run.ts --cluster                           # só por dentro (kubectl)
```

Sai com código 1 se algum item obrigatório falhar. `AVISO` não reprova.

## O que confere

**Por dentro** (`kubectl`): nós prontos; aplicações do Argo CD
Synced/Healthy; nenhum pod em crash; as cinco APIs da célula com réplica;
Postgres saudáveis **e enviando WAL ao backup**; Keycloak com 2 réplicas
e o Job de configuração concluído; Kyverno exigindo assinatura; todos os
segredos sincronizados; Prometheus, Alertmanager, Loki e Tempo de pé;
métricas do core chegando; alertas disparando agora.

**Por fora** (domínios de `SMOKE_ZONE`): APIs, vitrine, os dois painéis
e o app de entregas abrem; cabeçalhos de segurança; o Keycloak publica o
realm com o emissor certo; o **console de admin do Keycloak não** responde
de fora; a API recusa sem login; CORS fechado; Grafana atrás do
Cloudflare Access.

## Testado

12/12/2026, antes de existir o cluster da HAD: contra o kind de testes
(roda até o fim e aponta, com o motivo, tudo o que o kind não tem) e
contra um domínio inexistente (todas as checagens públicas falham, nenhuma
passa por engano). Três defeitos do próprio script achados e corrigidos
nessa prova: item que passava com zero componentes, comando que falhava em
silêncio e virava "nenhum alerta", e o resumo contando aviso como acerto.

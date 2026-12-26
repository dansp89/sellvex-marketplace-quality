# Mapa de features do Bagisto x Sellvex (26/12/2026)

Fontes: bagisto.com/en/features, README do github.com/bagisto/bagisto, devdocs e catálogo
público de extensões (conhecimento das extensões conhecidas). Do lado Sellvex: os 43 módulos
em `sellvex-marketplace-core/internal/modules` (descrição de cada `manifest.yaml`), as páginas
de `app-admin`, `app-seller` e `storefront`, e o roadmap aprovado em 25/12.

Só ideias de funcionalidade; nenhum código ou marca é copiado.

Legenda: **Temos?** sim / parcial / não. **Prioridade** alta / média / baixa. **Esforço** P (dias), M (1-3 semanas), G (mês ou mais).

## 1. Core: catálogo e conteúdo

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Produto simples e com variações (configurável) | sim | `catalog`; admin Products/ProductEdit, seller ProductEdit | — | — | — |
| Atributos personalizados e famílias de atributos | parcial | `catalog` (variações) | família de atributos por categoria, para filtro e cadastro guiado | alta | M |
| Produto agrupado, kit (bundle) | não | — | kit de produtos com preço próprio | média | M |
| Produto virtual / digital (download) | não | — | entrega de arquivo e serviço sem frete | baixa | M |
| Reserva / agendamento (booking, aluguel) | não | roadmap: "serviços locais com agendamento" | agenda de horários por loja | média | G |
| Árvore de categorias e subcategorias | sim | storefront `/categories/:slug`, `listings` | — | — | — |
| Navegação em camadas (filtros por atributo, preço) | parcial | `search`, storefront Products | filtros facetados por atributo dependem da família de atributos | alta | M |
| SEO: meta título/descrição, URL amigável, sitemap | parcial | slugs `/p/:slug`, Nuxt SSR | campos de meta editáveis, sitemap.xml, dados estruturados (schema.org) | alta | P |
| Reescrita de URL / redirecionamentos 301 | não | — | redirecionar slug antigo quando produto muda de nome | média | P |
| CMS: páginas, banners, blocos | parcial | storefront `info/*`, admin StorefrontAppearance, PlatformSplash | editor de páginas e banners por loja e por cidade | média | M |
| Temas da vitrine | parcial | `brand`, PlatformAppearance, StoreBranding | temas por loja além de cores/logo | baixa | M |
| Multi-idioma | não | só pt-BR | i18n de conteúdo (baixa relevância no Brasil) | baixa | G |
| Multimoeda | parcial | câmbio em cascata (memória `live-data-from-apis`) | exibição em outra moeda não faz sentido no BR | baixa | P |
| Produto sem estoque: ocultar / mostrar / avisar | parcial | `inventory` | "avise-me quando chegar" (roadmap: avisos de volta ao estoque) | alta | P |
| Importação/exportação em massa | sim | `jobs`, `reporting`, regra "importar tudo" | — | — | — |
| Comparar produtos | sim | storefront `/compare` | — | — | — |
| Lista de desejos | sim | `reviews` (favoritos), `/wishlist` | lista compartilhável (roadmap) | baixa | P |
| Avaliações de produto | sim | `reviews`, `/account/orders/:id/review` | foto/vídeo na avaliação (roadmap) | média | P |
| Perguntas sobre produto | sim | `reviews`, `/p/:slug/ask` | — | — | — |
| Vídeo do produto, 360°/AR | parcial | `media` | vídeo no produto; AR baixa prioridade | média | P |
| Tabela de medidas / provador (redução de devolução) | não | — | guia de tamanho por categoria | baixa | P |

## 2. Core: vendas, pedidos, frete, fiscal

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Carrinho e checkout | sim | `carts`, `checkout`; `/cart`, `/checkout` | — | — | — |
| Checkout de uma página / visitante | parcial | Checkout.vue | compra sem cadastro (guest) com conta criada depois | média | M |
| Carrinho abandonado (lembrete) | parcial | `/cart/resume`, `notifications` | disparo automático por e-mail/WhatsApp | alta | P |
| Pedidos, faturas, remessas, notas de crédito | parcial | `orders`, `returns`, `shipping`, `tax` | NF-e/NFC-e de fato (tax deixa pendente) | alta | G |
| Devoluções (RMA) | sim | `returns`, `/account/orders/:id/return` | — | — | — |
| Regras de imposto por categoria/região | parcial | `tax` | regra fiscal configurável (CFOP, ICMS) | alta | G |
| Frete fixo, grátis, por tabela e zonas | parcial | `shipping` (Melhor Envio), `dispatch` | frete grátis por regra e tabela por bairro/CEP | alta | M |
| Retirada na loja | parcial | `dispatch`, seller PickupAddress | opção "retirar" no checkout e ponto parceiro (roadmap ★) | alta | M |
| Data/horário de entrega agendado | não | roadmap | janela de entrega no checkout | média | M |
| Pagamento: gateways, COD, transferência | sim | `payments` (Asaas), pagamento manual | Pix na entrega/maquininha (roadmap) | média | M |
| Cupons e regras de carrinho/catálogo | sim | `promotions` | campanha da cidade valendo em várias lojas (roadmap) | alta | M |
| Grupos de clientes com preço diferente | parcial | `pricing` (listas de preço) | grupo de cliente (CNPJ, atacado, CDL) ligado à lista | média | M |
| Multi-armazém | sim | `inventory` (depósitos) | — | — | — |
| Multicanal | sim | `channels` | feeds Google Shopping / Meta / ML (ML na fila) | média | M |
| Relatórios de vendas/clientes | sim | `reporting`, admin/seller metrics | — | — | — |
| Papéis e permissões (ACL) | sim | `identity`, Roles | — | — | — |
| Newsletter | sim | `/newsletter/*`, `notifications`, `privacy` | — | — | — |
| GDPR (LGPD) | sim | `privacy` | — | — | — |
| Login social / por OTP SMS | parcial | `identity` | login por WhatsApp/SMS e Google | média | P |

## 3. Multi-vendor marketplace

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Cadastro e aprovação de vendedor | sim | `/seller/signup`, seller `approval`, aprovação de loja | — | — | — |
| Painel do vendedor (catálogo, pedidos, transações) | sim | app-seller inteiro | — | — | — |
| Página pública da loja | sim | `/stores/:handle` | — | — | — |
| Comissão por loja/categoria | sim | `commissions` (congelada no pedido) | — | — | — |
| Repasse / saque do vendedor | parcial | `payouts`, `ledger`, seller finance | repasse rápido e extrato claro (roadmap 6); antecipação | alta | M |
| Aprovação de produtos pelo admin | parcial | admin catalogue | fila de moderação de produto antes de publicar | média | P |
| Avaliação da loja (seller review) | parcial | nota do entregador, `performance` | reputação pública da loja (roadmap 5) | alta | M |
| "Vender este produto" (vários vendedores no mesmo produto, buy box) | não | — | produto-mestre com ofertas de várias lojas | alta | G |
| Mensagens comprador ↔ vendedor | parcial | seller `chat`, Messages | chat dentro do pedido no storefront (roadmap 4) | alta | M |
| Denunciar loja/produto (flag) | não | — | botão "denunciar" com fila no admin | média | P |
| Frete por vendedor (tabela própria) | parcial | `shipping`, `couriers` frota própria | tabela de frete local editável pela loja | média | M |
| Pedido mínimo por vendedor | não | — | valor mínimo por loja no carrinho | média | P |
| Planos/assinatura do vendedor (membership) | não | — | planos com limite de produtos e taxa diferente | média | M |
| Marketplace hiperlocal (loja por CEP/raio) | parcial | `/cities/:slug`, `cdl`, `dispatch` | filtro por bairro/raio e selo "chega hoje" (roadmap 3) | alta | M |
| Selo de vendedor (verificado, top) | não | roadmap "loja verificada" | selo e regra pública | média | P |
| Política de disputa/devolução pública | sim | `/stores/:handle/dispute-rules`, `risk` | — | — | — |
| Anúncios patrocinados | sim | `ads` | painel de retorno (roadmap) | média | M |
| Afiliados | sim | `affiliates` | — | — | — |
| Dropshipping | não | — | fornecedor envia direto | baixa | G |

## 4. B2B

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Conta de empresa com vários usuários | parcial | `organizations`, `identity` (lado lojista) | conta CNPJ do comprador com compradores filhos | média | M |
| Cotação / RFQ e negociação | não | — | pedir orçamento à loja, resposta com preço | média | M |
| Preço por quantidade (tier) | não | `pricing` só lista | faixas de quantidade (roadmap atacado) | média | P |
| Pedido rápido por SKU / planilha | não | — | quick order e lista de reposição | baixa | P |
| Limite de crédito / pagar depois (boleto a prazo) | não | gateway próprio 2027 | crédito para CNPJ | baixa | G |
| Aprovação de compra interna | não | — | fluxo de aprovação do comprador empresa | baixa | M |

## 5. POS (ponto de venda)

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| PDV no navegador com estoque unificado | não | `inventory` pronto para ser fonte única | PDV simples no app-seller (venda no balcão baixa estoque) | alta | G |
| Caixa, operadores, sangria | não | — | abertura/fechamento de caixa | média | M |
| Leitor de código de barras / etiqueta | parcial | `dispatch` (etiqueta QR) | GTIN/EAN no produto e leitura pela câmera | média | P |
| Funcionar offline | não | — | fila local e sincronização | baixa | G |
| Recibo / NFC-e | não | `tax` | NFC-e no PDV | média | G |

## 6. PWA, mobile e headless

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| PWA instalável, offline | parcial | Nuxt SSR; roadmap "PWA para sinal fraco" | manifest, service worker, push web | alta | M |
| App nativo do comprador | não | app de entregas existe ("Log") | app comprador (PWA primeiro) | baixa | G |
| App do entregador | sim | `couriers`, `dispatch`, app Delivery | — | — | — |
| API headless (REST) | sim | contrato público OpenAPI, SDK gerado | — | — | — |
| GraphQL | não | REST + SDK | não necessário; REST cobre | baixa | M |
| Storefront desacoplado de exemplo | sim | storefront Nuxt consome o SDK | — | — | — |
| Webhooks para terceiros | sim | `webhooks` | — | — | — |
| Marketplace de extensões | parcial | `extensions`, admin Extensions/Modules | loja pública de extensões e SDK de extensão | baixa | G |

## 7. IA

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Geração de descrição/título/tags com LLM | sim | `assist` | — | — | — |
| Cadastro por foto | parcial | `assist` | foto → produto completo (roadmap ★) | alta | M |
| Busca por imagem | não | roadmap | similaridade visual | média | M |
| Busca semântica / "você quis dizer" | parcial | `search`, OpenSearch aprovado | sinônimos, correção, linguagem natural | alta | M |
| Recomendação de produtos | não | — | "quem comprou também comprou", vistos recentemente | alta | M |
| Chatbot de atendimento | não | roadmap (respostas com aprovação) | resposta sugerida a perguntas, aprovada pela loja | média | M |
| Geração/melhoria de imagem | não | roadmap (base sellvex-compress) | remover fundo, melhorar foto | média | M |
| Servidor MCP / prontidão para agentes de IA | não | — | expor catálogo e pedidos a agentes (MCP/feeds) | baixa | M |

## 8. Multi-tenant SaaS e infraestrutura

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Várias lojas isoladas num só sistema | sim | `stores`, `organizations`, `controlplane` (células) | — | — | — |
| Loja com domínio próprio | parcial | `channels` (canal próprio) | domínio custom com TLS automático | média | M |
| Cache de página, CDN, busca dedicada | sim/parcial | SSR + Dragonfly, OpenSearch planejado | — | — | — |
| Balanceamento / escala | sim | células, Kubernetes | teste de carga (roadmap 2) | alta | M |
| Auditoria | sim | `audit` | — | — | — |

## 9. Extensões pagas populares

| Feature do Bagisto | Temos? | Onde no Sellvex | Lacuna | Prior. | Esf. |
|---|---|---|---|---|---|
| Programa de pontos | sim | `loyalty` | — | — | — |
| Vale-presente | não | roadmap | gift card digital | média | M |
| Carteira / saldo / cashback | não | roadmap | saldo da plataforma | média | M |
| Assinatura / compra recorrente | não | roadmap (Pix Automático) | assinatura de produto | média | G |
| Pré-venda | não | — | vender antes do estoque | baixa | P |
| Leilão | não | — | — | baixa | G |
| Venda ao vivo (live stream) | não | roadmap | live com carrinho | baixa | G |
| Alerta de queda de preço | não | roadmap | aviso por e-mail/WhatsApp | média | P |
| Etiquetas de produto (novo, oferta) | parcial | `/new`, `/deals` | selos configuráveis | baixa | P |
| Blog / FAQ | parcial | `/help/:topic` | blog da plataforma | baixa | P |
| WhatsApp (avisos e pedido) | parcial | pacote whatsapp no core | comprar pelo WhatsApp (roadmap ★) | alta | G |
| Integração ERP/PIM | parcial | `integrations`, PlatformErp | conectores Bling/Tiny | alta | M |
| Help desk / tickets | parcial | disputas `risk`, Messages | central de chamados | média | M |
| Usados / troca | não | roadmap | condição do produto | baixa | P |

## Recomendo copiar (ordem: impacto / esforço)

1. **Avise-me quando chegar e alerta de preço** (P) — retenção barata, usa `notifications` e WhatsApp.
2. **Lembrete de carrinho abandonado automático** (P) — `/cart/resume` já existe, falta o disparo.
3. **SEO completo: meta editável, sitemap, schema.org, 301 de slug** (P) — tráfego orgânico para 40 mil lojas.
4. **Selo "chega hoje" e filtro por bairro/raio** (M) — o diferencial hiperlocal da CDL, entrega própria já pronta.
5. **Retirada na loja / ponto parceiro no checkout** (M) — custo zero de frete para loja local.
6. **Chat comprador ↔ loja no pedido** (M) — já existe no seller, falta o lado do comprador.
7. **Reputação pública da loja + selo verificado + denúncia** (M) — confiança.
8. **Família de atributos e filtros facetados** (M) — base de busca e cadastro guiado.
9. **Campanha da cidade (cupom multi-loja) e frete grátis por regra** (M).
10. **Recomendações e busca semântica** (M) — OpenSearch já aprovado.
11. **Cadastro por foto com IA** (M) — `assist` já existe; ataca a perda de 56,7% no cadastro.
12. **Repasse rápido com extrato e antecipação** (M) — receita e fidelização do lojista.
13. **PWA com push web** (M) — sinal fraco em cidade pequena.
14. **Conectores ERP (Bling/Tiny)** (M) — loja local já tem estoque no ERP.
15. **PDV simples com estoque unificado** (G) — loja física da CDL vende no balcão e online sem dupla contagem.
16. **Buy box (várias lojas no mesmo produto)** (G) — essencial na escala de 40 mil lojas.
17. **Atacado: preço por quantidade, cotação, conta CNPJ** (P→M).
18. **Vale-presente, saldo e cashback** (M), depois **assinatura com Pix Automático** (G).
19. **Comprar pelo WhatsApp** (G).
20. Baixa prioridade: GraphQL, multi-idioma, leilão, live, dropshipping, app nativo, MCP.

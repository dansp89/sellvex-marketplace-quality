/* Dá fotos reais aos produtos de demonstração, pela API da plataforma.
 *
 *   bun datasets/imagens/seed.ts [--limite 2000] [--refazer]
 *
 * Os produtos de demonstração não têm imagem, e a vitrine sem foto parece
 * vazia. Para cada tipo de produto (o título sem " — modelo N"), busca no
 * catálogo coletado (Postgres do sellvex-ml-catalogo) produtos parecidos
 * com foto e usa uma foto diferente por modelo. O envio segue o caminho de
 * qualquer lojista: intenção → PUT dos bytes → finalizar → publicar →
 * galeria do produto. Sem --refazer, produto que já tem galeria é pulado:
 * rodar de novo continua de onde parou.
 *
 * Usa o login develop (daniel.rootdir+develop@gmail.com / 123456), que age
 * em qualquer loja. Liga o módulo de mídia na loja quando falta. */
import { execFileSync } from "node:child_process"

const args = process.argv.slice(2)
const LIMIT = Number(args[args.indexOf("--limite") + 1]) || 5000
const REDO = args.includes("--refazer")
const IDP = "http://localhost:9000"
const CONTROL = "http://localhost:8080"
const COMMERCE = "http://localhost:8082"
const PG = "sellvex-minimal-postgres-1"
const CAT = "sellvex-ml-catalogo-postgres-1"

const sql = (container: string, q: string, user = "sellvex", db = "sellvex") =>
  execFileSync("docker", ["exec", container, "psql", "-U", user, "-d", db, "-AtF", "\t", "-c", q], { encoding: "utf8", maxBuffer: 64 << 20 })
    .trim().split("\n").filter(Boolean).map((l) => l.split("\t"))
const catEnv = (k: string) => execFileSync("docker", ["exec", CAT, "printenv", k], { encoding: "utf8" }).trim()

async function token(): Promise<string> {
  const r = await fetch(`${IDP}/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: "daniel.rootdir+develop@gmail.com", client_secret: "123456", audience: "sellvex-api" }),
  })
  const b = await r.json() as { access_token?: string }
  if (!b.access_token) throw new Error("o dev-idp não emitiu token para o develop")
  return b.access_token
}

async function api<T = any>(tok: string, method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { authorization: `Bearer ${tok}` }
  if (method !== "GET") headers["idempotency-key"] = crypto.randomUUID()
  if (body !== undefined) headers["content-type"] = "application/json"
  const r = await fetch(url, { method, headers, body: body === undefined ? null : JSON.stringify(body) })
  const t = await r.text()
  let b: unknown = null
  try { b = t ? JSON.parse(t) : null } catch { b = t }
  return { status: r.status, body: b as T }
}

const stopwords = new Set(["de", "da", "do", "com", "para", "e", "em", "kit", "sem", "a", "o"])
function keywords(title: string): string[] {
  return title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/).filter((w) => w.length > 2 && !stopwords.has(w) && !/^\d/.test(w)).slice(0, 3)
}

/* Fotos de produtos parecidos no catálogo coletado, das mais ofertadas. */
const photoCache = new Map<string, string[]>()
function photosFor(base: string): string[] {
  const hit = photoCache.get(base)
  if (hit) return hit
  const user = catEnv("POSTGRES_USER"), db = catEnv("POSTGRES_DB")
  let words = keywords(base)
  let found: string[] = []
  while (words.length && !found.length) {
    const like = "%" + words.join("%") + "%"
    found = sql(CAT, `select pictures->>0 from products where title_norm ilike '${like.replace(/'/g, "''")}' and jsonb_array_length(pictures) > 0 order by offers_count desc limit 12`, user, db)
      .map((r) => r[0]!).filter((u) => u.startsWith("https://"))
    words = words.slice(0, -1)
  }
  photoCache.set(base, found)
  return found
}

async function main() {
  const tok = await token()
  const rows = sql(PG, `select p.id, p.store_id, p.title, (select count(*) from catalog.product_images i where i.product_id = p.id)
                          from catalog.products p order by p.store_id, p.created_at limit ${LIMIT}`)
  const enabled = new Set<string>()
  let done = 0, skipped = 0, failed = 0
  for (const [id, store, title, count] of rows) {
    if (!REDO && Number(count) > 0) { skipped++; continue }
    const base = title!.split(" — ")[0]!
    const model = Number(/modelo (\d+)/.exec(title!)?.[1] ?? 0)
    const photos = photosFor(base)
    if (!photos.length) { failed++; console.log(`sem foto no catálogo: ${base}`); continue }
    if (!enabled.has(store!)) {
      for (const a of ["install", "enable"]) await api(tok, "POST", `${CONTROL}/v1/stores/${store}/modules/media/${a}`)
      enabled.add(store!)
    }
    try {
      const url = photos[model % photos.length]!
      const img = await fetch(url)
      if (!img.ok) throw new Error(`foto ${img.status}`)
      const bytes = new Uint8Array(await img.arrayBuffer())
      const type = img.headers.get("content-type")?.split(";")[0] || "image/jpeg"
      const sha = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
      const s = `${COMMERCE}/v1/stores/${store}`
      const intent = await api<{ media: { id: string }; upload_url?: string }>(tok, "POST", `${s}/media/intents`, { content_type: type, size: bytes.length, checksum_sha256: sha })
      if (intent.status >= 300) throw new Error(`intenção ${intent.status} ${JSON.stringify(intent.body).slice(0, 160)}`)
      const mid = intent.body.media.id
      if (intent.body.upload_url) {
        const put = await fetch(intent.body.upload_url, { method: "PUT", headers: { "content-type": type }, body: bytes })
        if (!put.ok) throw new Error(`upload ${put.status}`)
        const fin = await api(tok, "POST", `${s}/media/${mid}/finalize`)
        if (fin.status >= 300 && fin.status !== 409) throw new Error(`finalizar ${fin.status} ${JSON.stringify(fin.body).slice(0, 160)}`)
      }
      const pub = await api(tok, "POST", `${s}/media/${mid}/publish`)
      if (pub.status >= 300 && pub.status !== 409) throw new Error(`publicar ${pub.status} ${JSON.stringify(pub.body).slice(0, 160)}`)
      const set = await api(tok, "PUT", `${s}/products/${id}/images`, { images: [{ media_id: mid, alt: title }] })
      if (set.status >= 300) throw new Error(`galeria ${set.status} ${JSON.stringify(set.body).slice(0, 160)}`)
      done++
      if (done % 50 === 0) console.log(`${done} produtos com foto`)
    } catch (e) {
      failed++
      console.log(`✗ ${title}: ${(e as Error).message}`)
      if (failed > 20 && done === 0) throw new Error("falhas demais logo no começo; parando")
    }
  }
  console.log(`pronto: ${done} com foto, ${skipped} já tinham, ${failed} falharam`)
}

main().catch((e) => { console.error(`✗ ${(e as Error).message}`); process.exit(1) })

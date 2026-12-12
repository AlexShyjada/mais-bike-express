import type { Env } from "./env";

/**
 * Onde as fotos ficam guardadas. A chave salva no banco diz onde cada foto está, então trocar de
 * armazenamento depois não quebra as fotos antigas.
 * 1. Cloudinary (secret CLOUDINARY_URL): plano grátis sem cartão, 25 créditos por mês
 *    (1 crédito = 1 GB guardado ou 1 GB de visualização). As fotos sobem como "private": só o Worker
 *    consegue baixá-las, com assinatura, e as entrega ao painel logado.
 * 2. R2 (binding BUCKET), quando ativado na conta Cloudflare.
 * 3. D1 (tabela files), para não ficar sem fotos se nada acima estiver configurado.
 */
const DB_PREFIX = "db:";
const CLD_PREFIX = "cld:";
/** Limite de um valor no D1 é 2 MB; deixa folga. */
const DB_MAX_BYTES = 1_900_000;
/** O D1 grátis tem 500 MB por banco, e esse espaço é dividido com os dados. */
const D1_LIMIT_BYTES = 500 * 1024 * 1024;

export class StorageFullError extends Error {}

type Cld = { cloud: string; key: string; secret: string };
function cld(env: Env): Cld | null {
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec((env.CLOUDINARY_URL ?? "").trim());
  return m ? { key: m[1], secret: m[2], cloud: m[3] } : null;
}

export type StorageBackend = "cloudinary" | "r2" | "d1";
export const backendOf = (env: Env): StorageBackend => (cld(env) ? "cloudinary" : env.BUCKET ? "r2" : "d1");

export function storageLimit(env: Env, fallback: number) {
  return backendOf(env) === "d1" ? Math.min(fallback, DB_MAX_BYTES) : fallback;
}

// ---------- Assinatura da API da Cloudinary: sha1 dos parâmetros em ordem alfabética + segredo
export async function cldSign(params: Record<string, string | number>, secret: string) {
  const str = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + secret;
  const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const ts = () => Math.floor(Date.now() / 1000);
const cldApi = (c: Cld, path: string) => `https://api.cloudinary.com/v1_1/${c.cloud}/${path}`;
/** cld:<public_id>.<formato> */
function parseCldKey(key: string) {
  const rest = key.slice(CLD_PREFIX.length);
  const dot = rest.lastIndexOf(".");
  return { publicId: rest.slice(0, dot), format: rest.slice(dot + 1) };
}

/** Grava e devolve a chave final (com o prefixo de onde ficou). */
export async function putFile(env: Env, key: string, buf: Uint8Array, contentType: string): Promise<string> {
  const c = cld(env);
  if (c) {
    const status = await storageStatus(env);
    if (status.level === "full") throw new StorageFullError();
    const params = { public_id: `mais-bike/${key}`, timestamp: ts(), type: "private" };
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.append(k, String(v));
    form.append("api_key", c.key);
    form.append("signature", await cldSign(params, c.secret));
    form.append("file", new Blob([buf], { type: contentType }));
    const r = await fetch(cldApi(c, "image/upload"), { method: "POST", body: form });
    const body = (await r.json().catch(() => ({}))) as { public_id?: string; format?: string; error?: { message?: string } };
    if (!r.ok || !body.public_id) {
      const msg = body.error?.message ?? r.statusText;
      if (/quota|limit|exceed|disabled/i.test(msg)) { statusCache = null; throw new StorageFullError(); }
      throw new Error(`Cloudinary recusou a foto: ${msg}`);
    }
    return `${CLD_PREFIX}${body.public_id}.${body.format ?? "jpg"}`;
  }
  if (env.BUCKET) {
    await env.BUCKET.put(key, buf, { httpMetadata: { contentType } });
    return key;
  }
  const dbKey = DB_PREFIX + key;
  await env.DB.prepare("INSERT OR REPLACE INTO files (key, data, content_type, size, created_at) VALUES (?,?,?,?,?)")
    .bind(dbKey, buf, contentType, buf.byteLength, Date.now()).run();
  return dbKey;
}

/** Larguras de miniatura liberadas: poucas, para não gerar uma versão nova a cada tamanho pedido. */
export const THUMB_WIDTHS = [480, 960] as const;
export type ThumbWidth = (typeof THUMB_WIDTHS)[number];

/** URL assinada de entrega da Cloudinary (fotos "private" só abrem assim), com transformação. */
async function cldDeliveryUrl(c: Cld, publicId: string, format: string, transformation: string) {
  const path = `${transformation}/${publicId}.${format}`;
  const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(path + c.secret));
  const sig = btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").slice(0, 8);
  return `https://res.cloudinary.com/${c.cloud}/image/private/s--${sig}--/${path}`;
}

export type StoredFile = { body: BodyInit; size: number | null; etag: string; contentType?: string };

/**
 * Lê uma foto. Com `width`, a Cloudinary entrega uma miniatura já otimizada (f_auto escolhe AVIF/WebP
 * conforme o navegador, q_auto ajusta a qualidade), o que economiza a cota de visualização.
 * `accept` é o cabeçalho Accept do navegador, para o f_auto saber o que ele abre.
 */
export async function getFile(env: Env, key: string, opts: { width?: ThumbWidth; accept?: string } = {}): Promise<StoredFile | null> {
  if (key.startsWith(CLD_PREFIX)) {
    const c = cld(env);
    if (!c) return null;
    const { publicId, format } = parseCldKey(key);
    if (opts.width) {
      const url = await cldDeliveryUrl(c, publicId, format, `c_limit,w_${opts.width},h_${opts.width}/f_auto,q_auto`);
      const r = await fetch(url, { headers: opts.accept ? { accept: opts.accept } : {} }).catch(() => null);
      if (r?.ok && r.body) {
        return {
          body: r.body,
          size: r.headers.has("content-length") ? Number(r.headers.get("content-length")) : null,
          etag: `"${publicId.slice(-12)}-w${opts.width}-${(r.headers.get("content-type") ?? "").split("/")[1] ?? ""}"`,
          contentType: r.headers.get("content-type") ?? undefined,
        };
      }
      // Se a miniatura falhar, entrega a foto inteira
    }
    const params = { format, public_id: publicId, timestamp: ts(), type: "private" };
    const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: c.key, signature: await cldSign(params, c.secret) });
    const r = await fetch(`${cldApi(c, "image/download")}?${qs}`);
    if (!r.ok || !r.body) return null;
    return { body: r.body, size: Number(r.headers.get("content-length") ?? 0), etag: `"${publicId.slice(-12)}"` };
  }
  if (key.startsWith(DB_PREFIX)) {
    const row = await env.DB.prepare("SELECT data, size, created_at FROM files WHERE key = ?").bind(key)
      .first<{ data: ArrayBuffer | number[]; size: number; created_at: number }>();
    if (!row) return null;
    const data = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
    return { body: data, size: row.size, etag: `"${key.slice(-12)}-${row.created_at}"` };
  }
  if (!env.BUCKET) return null;
  const obj = await env.BUCKET.get(key);
  return obj ? { body: obj.body, size: obj.size, etag: obj.httpEtag } : null;
}

export async function deleteFiles(env: Env, keys: string[]) {
  const db = keys.filter((k) => k.startsWith(DB_PREFIX));
  const cl = keys.filter((k) => k.startsWith(CLD_PREFIX));
  const r2 = keys.filter((k) => !k.startsWith(DB_PREFIX) && !k.startsWith(CLD_PREFIX));
  if (db.length) await env.DB.batch(db.map((k) => env.DB.prepare("DELETE FROM files WHERE key = ?").bind(k)));
  if (r2.length && env.BUCKET) await env.BUCKET.delete(r2);
  const c = cld(env);
  if (c) {
    for (const k of cl) {
      const params = { public_id: parseCldKey(k).publicId, timestamp: ts(), type: "private" };
      const form = new FormData();
      for (const [name, v] of Object.entries(params)) form.append(name, String(v));
      form.append("api_key", c.key);
      form.append("signature", await cldSign(params, c.secret));
      await fetch(cldApi(c, "image/destroy"), { method: "POST", body: form }).catch(() => undefined);
    }
  }
}

// ---------- Quanto do armazenamento já foi usado (para avisar no painel)

export type StorageStatus = {
  backend: StorageBackend;
  /** 0–100, ou null quando não dá para medir (R2: 10 GB grátis, longe de encher). */
  percent: number | null;
  level: "ok" | "warning" | "full";
  detail: string;
};
export const WARN_PERCENT = 80;
let statusCache: { at: number; value: StorageStatus } | null = null;
const CACHE_MS = 10 * 60_000; // a API de uso da Cloudinary tem limite de chamadas por hora

const levelOf = (p: number | null): StorageStatus["level"] => (p == null ? "ok" : p >= 100 ? "full" : p >= WARN_PERCENT ? "warning" : "ok");
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2).replace(".", ",")} GB`;
const mb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;

export async function storageStatus(env: Env): Promise<StorageStatus> {
  if (statusCache && Date.now() - statusCache.at < CACHE_MS) return statusCache.value;
  const backend = backendOf(env);
  let value: StorageStatus;
  if (backend === "cloudinary") {
    const c = cld(env)!;
    const r = await fetch(cldApi(c, "usage"), { headers: { Authorization: `Basic ${btoa(`${c.key}:${c.secret}`)}` } })
      .then((x) => x.json() as Promise<{ credits?: { usage: number; limit: number; used_percent: number }; storage?: { usage: number } }>)
      .catch(() => null);
    const p = r?.credits ? Math.round(r.credits.used_percent * 10) / 10 : null;
    value = {
      backend, percent: p, level: levelOf(p),
      detail: r?.credits
        ? `${r.credits.usage.toFixed(1).replace(".", ",")} de ${r.credits.limit} créditos do mês na Cloudinary (fotos guardadas: ${gb(r.storage?.usage ?? 0)})`
        : "Não consegui ler o uso da Cloudinary agora.",
    };
  } else if (backend === "d1") {
    const r = await env.DB.prepare("SELECT 1").run();
    const size = (r.meta as { size_after?: number }).size_after ?? 0;
    const p = Math.round((size / D1_LIMIT_BYTES) * 1000) / 10;
    value = { backend, percent: p, level: levelOf(p), detail: `${mb(size)} de 500 MB do banco (dados e fotos)` };
  } else {
    value = { backend, percent: null, level: "ok", detail: "Fotos no R2 da Cloudflare (10 GB grátis)" };
  }
  statusCache = { at: Date.now(), value };
  return value;
}

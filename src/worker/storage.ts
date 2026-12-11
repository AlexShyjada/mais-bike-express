import type { Env } from "./env";

/**
 * Onde as imagens ficam guardadas.
 * - Com o R2 ativado na conta (binding BUCKET), vão para o R2 (até 10 GB grátis).
 * - Sem R2 (a Cloudflare pede cartão para ativá-lo), ficam numa tabela do D1. Cabe bem para o volume
 *   de uma oficina, porque o navegador comprime as fotos para ~200–400 KB antes de enviar, mas divide
 *   os 500 MB do D1 com os dados. Se o R2 for ativado depois, as fotos novas vão para lá e as antigas
 *   continuam sendo lidas do D1 (a chave diz onde cada uma está).
 */
const DB_PREFIX = "db:";
/** Limite de um valor no D1 é 2 MB; deixa folga. */
export const DB_MAX_BYTES = 1_900_000;

export function storageLimit(env: Env, fallback: number) {
  return env.BUCKET ? fallback : Math.min(fallback, DB_MAX_BYTES);
}

/** Grava e devolve a chave final (com prefixo quando foi para o D1). */
export async function putFile(env: Env, key: string, buf: Uint8Array, contentType: string): Promise<string> {
  if (env.BUCKET) {
    await env.BUCKET.put(key, buf, { httpMetadata: { contentType } });
    return key;
  }
  const dbKey = DB_PREFIX + key;
  await env.DB.prepare("INSERT OR REPLACE INTO files (key, data, content_type, size, created_at) VALUES (?,?,?,?,?)")
    .bind(dbKey, buf, contentType, buf.byteLength, Date.now()).run();
  return dbKey;
}

export async function getFile(env: Env, key: string): Promise<{ body: BodyInit; size: number; etag: string } | null> {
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
  const r2 = keys.filter((k) => !k.startsWith(DB_PREFIX));
  if (db.length) await env.DB.batch(db.map((k) => env.DB.prepare("DELETE FROM files WHERE key = ?").bind(k)));
  if (r2.length && env.BUCKET) await env.BUCKET.delete(r2);
}

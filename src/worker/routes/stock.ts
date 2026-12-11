import { Hono } from "hono";
import { MAX_UPLOAD_BYTES, type StockItem } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, uuid } from "../http";
import { stockItemSchema, stockUseSchema } from "../schemas";
import { isImageType, MAGIC } from "../images";
import { StorageFullError, deleteFiles, getFile, putFile, storageLimit } from "../storage";

type Row = Omit<StockItem, "has_photo"> & { photo_key: string | null; photo_type: string | null; photo_size: number | null };

const mapItem = ({ photo_key, photo_type: _t, photo_size: _s, ...r }: Row): StockItem => ({ ...r, has_photo: !!photo_key });

export const stock = new Hono<AppEnv>();

async function getRow(c: { env: AppEnv["Bindings"] }, id: string) {
  const row = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ?").bind(id).first<Row>();
  if (!row) throw new HttpError(404, "Item não encontrado.");
  return row;
}

stock.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM stock_items ORDER BY name COLLATE NOCASE").all<Row>();
  return c.json(results.map(mapItem));
});

stock.post("/", async (c) => {
  const b = await parseBody(c, stockItemSchema);
  const id = uuid();
  const t = now();
  await c.env.DB.prepare(
    "INSERT INTO stock_items (id, name, kind, quantity, used, price_cents, payback_uses, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
  ).bind(id, b.name, b.kind, b.quantity, b.used, b.price_cents, b.payback_uses, t, t).run();
  return c.json(mapItem(await getRow(c, id)), 201);
});

stock.put("/:id", async (c) => {
  const id = c.req.param("id");
  const b = await parseBody(c, stockItemSchema);
  const r = await c.env.DB.prepare(
    "UPDATE stock_items SET name = ?, kind = ?, quantity = ?, used = ?, price_cents = ?, payback_uses = ?, updated_at = ? WHERE id = ?"
  ).bind(b.name, b.kind, b.quantity, b.used, b.price_cents, b.payback_uses, now(), id).run();
  if (!r.meta.changes) throw new HttpError(404, "Item não encontrado.");
  return c.json(mapItem(await getRow(c, id)));
});

/** Registra uso (+1) ou desfaz (−1). Insumo não passa da quantidade total; nada fica negativo. */
stock.post("/:id/use", async (c) => {
  const id = c.req.param("id");
  const { delta } = await parseBody(c, stockUseSchema);
  const r = await c.env.DB.prepare(
    `UPDATE stock_items SET
       used = MAX(0, CASE WHEN kind = 'supply' THEN MIN(quantity, used + ?1) ELSE used + ?1 END),
       updated_at = ?2
     WHERE id = ?3`
  ).bind(delta, now(), id).run();
  if (!r.meta.changes) throw new HttpError(404, "Item não encontrado.");
  return c.json(mapItem(await getRow(c, id)));
});

stock.delete("/:id", async (c) => {
  const row = await getRow(c, c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM stock_items WHERE id = ?").bind(row.id).run();
  if (row.photo_key) await deleteFiles(c.env, [row.photo_key]);
  return c.json({ ok: true });
});

// ---------- Foto do produto (uma por item; enviar de novo substitui)

stock.put("/:id/photo", async (c) => {
  const row = await getRow(c, c.req.param("id"));
  const contentType = (c.req.header("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!isImageType(contentType)) throw new HttpError(415, "Formato não suportado. Use JPG, PNG, WebP ou GIF.");
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.byteLength) throw new HttpError(422, "Arquivo vazio.");
  const limit = storageLimit(c.env, MAX_UPLOAD_BYTES);
  if (buf.byteLength > limit) throw new HttpError(413, `Imagem maior que ${Math.floor(limit / 1e6)} MB.`);
  if (!MAGIC[contentType](buf)) throw new HttpError(415, "O conteúdo do arquivo não corresponde a uma imagem válida.");
  const key = await putFile(c.env, `stock/${row.id}/${uuid()}`, buf, contentType).catch((e) => {
    if (e instanceof StorageFullError) throw new HttpError(507, "O armazenamento de fotos está cheio. Veja o aviso no topo do painel.");
    throw e;
  });
  await c.env.DB.prepare("UPDATE stock_items SET photo_key = ?, photo_type = ?, photo_size = ?, updated_at = ? WHERE id = ?")
    .bind(key, contentType, buf.byteLength, now(), row.id).run();
  if (row.photo_key) await deleteFiles(c.env, [row.photo_key]);
  return c.json(mapItem(await getRow(c, row.id)));
});

stock.delete("/:id/photo", async (c) => {
  const row = await getRow(c, c.req.param("id"));
  if (row.photo_key) await deleteFiles(c.env, [row.photo_key]);
  await c.env.DB.prepare("UPDATE stock_items SET photo_key = NULL, photo_type = NULL, photo_size = NULL, updated_at = ? WHERE id = ?")
    .bind(now(), row.id).run();
  return c.json(mapItem(await getRow(c, row.id)));
});

stock.get("/:id/photo", async (c) => {
  const row = await getRow(c, c.req.param("id"));
  const obj = row.photo_key ? await getFile(c.env, row.photo_key) : null;
  if (!obj || !row.photo_type) throw new HttpError(404, "Item sem foto.");
  return new Response(obj.body, {
    headers: {
      "content-type": row.photo_type,
      "content-length": String(row.photo_size ?? obj.size),
      // A URL leva ?v=<updated_at>: trocar a foto muda a URL, então dá para guardar em cache
      "cache-control": "private, max-age=604800, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      etag: obj.etag,
    },
  });
});

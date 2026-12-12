/**
 * Categorias do catálogo (painel). Criadas, renomeadas e excluídas direto no campo Categoria do serviço,
 * como as opções de um select do Notion. A categoria é do SERVIÇO (services.category_id), não da versão:
 * mover serviços entre categorias não toca nas versões publicadas.
 *   GET    /api/categories                 lista (com quantos serviços usam cada uma)
 *   POST   /api/categories                 nova {label, icon?}
 *   PATCH  /api/categories/:id             renomeia / troca o ícone {label?, icon?}
 *   DELETE /api/categories/:id?mover_para= exclui; com serviços, exige para onde movê-los
 */
import { Hono } from "hono";
import { z } from "zod";
import { CATEGORY_ICONS, DEFAULT_CATEGORY_ICON, type ServiceCategory } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, slugify } from "../http";

export const categories = new Hono<AppEnv>();

const label = z.string().trim().min(2, "Dê um nome com pelo menos 2 letras.").max(40, "Use até 40 letras.");
const icon = z.enum(CATEGORY_ICONS.map((i) => i.id) as [string, ...string[]]);

export async function listCategories(db: D1Database): Promise<ServiceCategory[]> {
  const { results } = await db.prepare(
    `SELECT c.id, c.label, c.icon, c.position, (SELECT COUNT(*) FROM services s WHERE s.category_id = c.id) AS service_count
     FROM service_categories c ORDER BY c.position, c.label`
  ).all<ServiceCategory>();
  return results;
}

async function sameName(db: D1Database, name: string, except = "") {
  const { results } = await db.prepare("SELECT id, label FROM service_categories WHERE id <> ?").bind(except).all<{ id: string; label: string }>();
  const key = slugify(name);
  return results.find((c) => slugify(c.label) === key);
}

categories.get("/", async (c) => c.json(await listCategories(c.env.DB)));

categories.post("/", async (c) => {
  const body = await parseBody(c, z.object({ label, icon: icon.optional() }));
  const db = c.env.DB;
  if (await sameName(db, body.label)) throw new HttpError(409, `Já existe a categoria “${body.label}”.`);
  const base = slugify(body.label) || "categoria";
  let id = base;
  for (let n = 2; await db.prepare("SELECT 1 FROM service_categories WHERE id = ?").bind(id).first(); n++) id = `${base}-${n}`;
  const max = await db.prepare("SELECT COALESCE(MAX(position), -1) AS m FROM service_categories").first<number>("m");
  await db.prepare("INSERT INTO service_categories (id, label, icon, position, created_at) VALUES (?,?,?,?,?)")
    .bind(id, body.label, body.icon ?? DEFAULT_CATEGORY_ICON, (max ?? -1) + 1, now()).run();
  const list = await listCategories(db);
  return c.json({ id, categories: list }, 201);
});

categories.patch("/:id", async (c) => {
  const body = await parseBody(c, z.object({ label: label.optional(), icon: icon.optional() }));
  const db = c.env.DB;
  const id = c.req.param("id");
  if (body.label && (await sameName(db, body.label, id))) throw new HttpError(409, `Já existe a categoria “${body.label}”.`);
  const r = await db.prepare("UPDATE service_categories SET label = COALESCE(?, label), icon = COALESCE(?, icon) WHERE id = ?")
    .bind(body.label ?? null, body.icon ?? null, id).run();
  if (!r.meta.changes) throw new HttpError(404, "Categoria não encontrada.");
  return c.json(await listCategories(db));
});

categories.delete("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const moveTo = c.req.query("mover_para") || null;
  const all = await listCategories(db);
  const cat = all.find((x) => x.id === id);
  if (!cat) throw new HttpError(404, "Categoria não encontrada.");
  if (all.length <= 1) throw new HttpError(409, "O catálogo precisa de pelo menos uma categoria.");
  if (cat.service_count > 0) {
    // Nada some: os serviços mudam de categoria antes (o site continua mostrando todos)
    if (!moveTo) throw new HttpError(409, `${cat.service_count} serviço(s) usam “${cat.label}”. Escolha para qual categoria movê-los.`);
    if (moveTo === id || !all.some((x) => x.id === moveTo)) throw new HttpError(422, "Escolha outra categoria para os serviços.");
  }
  await db.batch([
    db.prepare("UPDATE services SET category_id = ?, updated_at = ? WHERE category_id = ?").bind(moveTo, now(), id),
    db.prepare("DELETE FROM service_categories WHERE id = ?").bind(id),
  ]);
  return c.json(await listCategories(db));
});

import { Hono } from "hono";
import type { Column } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, uuid } from "../http";
import { columnOrderSchema, columnSchema } from "../schemas";

export const columns = new Hono<AppEnv>();

columns.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM orders s WHERE s.column_id = c.id) AS card_count
     FROM columns c ORDER BY c.position`
  ).all<Column>();
  return c.json(results);
});

columns.post("/", async (c) => {
  const { name, color } = await parseBody(c, columnSchema);
  const max = await c.env.DB.prepare("SELECT COALESCE(MAX(position), -1) AS m FROM columns").first<number>("m");
  const id = uuid();
  await c.env.DB.prepare("INSERT INTO columns (id, name, color, position, created_at) VALUES (?,?,?,?,?)")
    .bind(id, name, color, (max ?? -1) + 1, now())
    .run();
  return c.json({ id }, 201);
});

// Precisa vir antes de "/:id"
columns.put("/order", async (c) => {
  const { order } = await parseBody(c, columnOrderSchema);
  await c.env.DB.batch(order.map((id, i) => c.env.DB.prepare("UPDATE columns SET position = ? WHERE id = ?").bind(i, id)));
  return c.json({ ok: true });
});

columns.put("/:id", async (c) => {
  const { name, color } = await parseBody(c, columnSchema);
  const r = await c.env.DB.prepare("UPDATE columns SET name = ?, color = ? WHERE id = ?").bind(name, color, c.req.param("id")).run();
  if (!r.meta.changes) throw new HttpError(404, "Etapa não encontrada.");
  return c.json({ ok: true });
});

columns.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const moveTo = c.req.query("move_to");
  const db = c.env.DB;
  const total = await db.prepare("SELECT COUNT(*) AS n FROM columns").first<number>("n");
  if ((total ?? 0) <= 1) throw new HttpError(409, "O quadro precisa de pelo menos uma etapa.");
  const cards = await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE column_id = ?").bind(id).first<number>("n");
  const stmts: D1PreparedStatement[] = [];
  if (cards) {
    if (!moveTo || moveTo === id) throw new HttpError(409, "Escolha para qual etapa mover os pedidos desta coluna.", { needs_move: true });
    const target = await db.prepare("SELECT id FROM columns WHERE id = ?").bind(moveTo).first();
    if (!target) throw new HttpError(404, "Etapa de destino não encontrada.");
    const maxPos = await db.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM orders WHERE column_id = ?").bind(moveTo).first<number>("m");
    stmts.push(
      db.prepare("UPDATE orders SET column_id = ?, position = position + ? + 1, updated_at = ? WHERE column_id = ?").bind(moveTo, maxPos ?? 0, now(), id)
    );
  }
  stmts.push(db.prepare("DELETE FROM columns WHERE id = ?").bind(id));
  await db.batch(stmts);
  return c.json({ ok: true });
});

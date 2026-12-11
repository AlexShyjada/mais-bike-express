/**
 * Etapas dos quadros. Cada serviço tem o seu quadro; etapas com service_id NULL são o MODELO
 * copiado para serviços que ainda não têm quadro.
 *   GET    /api/columns                    todas as etapas (de todos os quadros + modelo)
 *   POST   /api/columns                    nova etapa { name, color, service_id }
 *   PUT    /api/columns/order              ordem das etapas de UM quadro
 *   PUT    /api/columns/:id                nome e cor
 *   DELETE /api/columns/:id?move_to=…      exclui (movendo os pedidos para outra etapa do mesmo quadro)
 */
import { Hono } from "hono";
import { z } from "zod";
import type { Column } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, uuid } from "../http";
import { columnOrderSchema, columnSchema } from "../schemas";

export const columns = new Hono<AppEnv>();

/**
 * Copia as etapas do modelo para os serviços sem quadro (todos, ou só um). Idempotente: o id da
 * cópia é "<modelo>@<serviço>" e só copia quando o serviço não tem nenhuma etapa.
 */
export const ensureBoardsStmt = (db: D1Database, serviceId?: string) =>
  db.prepare(
    `INSERT OR IGNORE INTO columns (id, name, color, position, role, service_id, created_at)
     SELECT c.id || '@' || s.id, c.name, c.color, c.position, c.role, s.id, ?1
     FROM services s CROSS JOIN columns c
     WHERE c.service_id IS NULL AND (?2 IS NULL OR s.id = ?2)
       AND NOT EXISTS (SELECT 1 FROM columns x WHERE x.service_id = s.id)`
  ).bind(now(), serviceId ?? null);

columns.get("/", async (c) => {
  const db = c.env.DB;
  const [, list] = await db.batch([
    ensureBoardsStmt(db),
    db.prepare(
      `SELECT c.id, c.name, c.color, c.position, c.role, c.service_id,
         (SELECT COUNT(*) FROM orders s WHERE s.column_id = c.id) AS card_count
       FROM columns c ORDER BY c.service_id IS NOT NULL, c.service_id, c.position`
    ),
  ]);
  return c.json(list.results as unknown as Column[]);
});

columns.post("/", async (c) => {
  const { name, color, service_id } = await parseBody(c, columnSchema.extend({ service_id: z.string().min(1).nullable().default(null) }));
  const db = c.env.DB;
  if (service_id && !(await db.prepare("SELECT 1 FROM services WHERE id = ?").bind(service_id).first())) throw new HttpError(404, "Serviço não encontrado.");
  if (service_id) await ensureBoardsStmt(db, service_id).run(); // a etapa nova não pode impedir a cópia do modelo
  const max = await db.prepare("SELECT COALESCE(MAX(position), -1) AS m FROM columns WHERE service_id IS ?").bind(service_id).first<number>("m");
  const id = uuid();
  await db.prepare("INSERT INTO columns (id, name, color, position, service_id, created_at) VALUES (?,?,?,?,?,?)")
    .bind(id, name, color, (max ?? -1) + 1, service_id, now())
    .run();
  return c.json({ id }, 201);
});

// Precisa vir antes de "/:id"
columns.put("/order", async (c) => {
  const { order } = await parseBody(c, columnOrderSchema);
  if (!order.length) return c.json({ ok: true });
  const db = c.env.DB;
  const boards = await db.prepare(`SELECT COUNT(DISTINCT COALESCE(service_id, '')) AS n FROM columns WHERE id IN (${order.map(() => "?").join(",")})`)
    .bind(...order).first<number>("n");
  if (boards !== 1) throw new HttpError(422, "Só dá para ordenar etapas de um quadro por vez.");
  await db.batch(order.map((id, i) => db.prepare("UPDATE columns SET position = ? WHERE id = ?").bind(i, id)));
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
  const col = await db.prepare("SELECT service_id FROM columns WHERE id = ?").bind(id).first<{ service_id: string | null }>();
  if (!col) throw new HttpError(404, "Etapa não encontrada.");
  const total = await db.prepare("SELECT COUNT(*) AS n FROM columns WHERE service_id IS ?").bind(col.service_id).first<number>("n");
  if ((total ?? 0) <= 1) throw new HttpError(409, "O quadro precisa de pelo menos uma etapa.");
  const cards = await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE column_id = ?").bind(id).first<number>("n");
  const stmts: D1PreparedStatement[] = [];
  if (cards) {
    if (!moveTo || moveTo === id) throw new HttpError(409, "Escolha para qual etapa mover os pedidos desta coluna.", { needs_move: true });
    const target = await db.prepare("SELECT id FROM columns WHERE id = ? AND service_id IS ?").bind(moveTo, col.service_id).first();
    if (!target) throw new HttpError(404, "Etapa de destino não encontrada neste quadro.");
    const maxPos = await db.prepare("SELECT COALESCE(MAX(position), 0) AS m FROM orders WHERE column_id = ?").bind(moveTo).first<number>("m");
    stmts.push(
      db.prepare("UPDATE orders SET column_id = ?, position = position + ? + 1, updated_at = ? WHERE column_id = ?").bind(moveTo, maxPos ?? 0, now(), id)
    );
  }
  stmts.push(db.prepare("DELETE FROM columns WHERE id = ?").bind(id));
  await db.batch(stmts);
  return c.json({ ok: true });
});

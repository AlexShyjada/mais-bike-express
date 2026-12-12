/**
 * Pedidos (painel):
 *   GET   /api/orders               lista (com etapa, serviço, próximo compromisso)
 *   GET   /api/orders/:id           detalhe (respostas, fotos, compromissos)
 *   PATCH /api/orders/:id           etapa, anotações internas, orçamento
 *   PUT   /api/orders/:id/lines     itens do orçamento (troca a lista inteira)
 *   POST  /api/orders/:id/quotes    envia o orçamento ao cliente (nova revisão, com link para aprovar)
 *   POST  /api/orders/:id/quotes/:revision/decision   registra a resposta dada fora do link (WhatsApp, telefone…)
 *   PATCH /api/appointments/:id     status do compromisso e profissional responsável
 */
import { Hono } from "hono";
import { z } from "zod";
import { BIKE_KINDS, PART_ORIGINS, QUOTE_CHANNELS, QUOTE_DEFAULTS, bikeLabel, linesTotal, type Answer, type AppointmentInfo, type Bike, type OrderDetail, type OrderEvent, type OrderLine, type OrderSummary } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, uuid } from "../http";
import { notifyAppointment, notifyStage } from "../email/notify";
import { applyDecision, createQuote, quotesStmt, toQuote, type QuoteRow } from "../quotes";

export const orders = new Hono<AppEnv>();
export const appointments = new Hono<AppEnv>();

const ACTIVE = "('requested','confirmed','in_progress')";

/** Statement que registra um evento no histórico do pedido (vai no mesmo batch da mudança). */
export const eventStmt = (db: D1Database, orderId: string, type: OrderEvent["type"], data: Record<string, unknown>, actor = "painel", at = now()) =>
  db.prepare("INSERT INTO order_events (order_id, type, data, actor, created_at) VALUES (?,?,?,?,?)").bind(orderId, type, JSON.stringify(data), actor, at);

export const bikeSchema = z.object({
  kind: z.enum(BIKE_KINDS),
  brand: z.string().trim().max(60).default(""),
  model: z.string().trim().max(80).default(""),
  rim: z.string().trim().max(12).default(""),
  color: z.string().trim().max(40).default(""),
});

/** Pedidos concluídos ou cancelados há mais tempo que isso saem do quadro (a busca ainda encontra). */
const FINISHED_VISIBLE_DAYS = 60;

orders.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim().replace(/^#/, "");
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const digits = q.replace(/\D/g, "");
  const search = q.length >= 2;
  const filter = search
    ? `WHERE (o.customer_name LIKE ?1 ESCAPE '\\' OR i.service_name LIKE ?1 ESCAPE '\\' OR i.answers LIKE ?1 ESCAPE '\\' OR o.bike_label LIKE ?1 ESCAPE '\\'
         OR CAST(o.number AS TEXT) = ?2 OR (length(?2) >= 4 AND o.customer_phone LIKE '%' || ?2 || '%'))`
    : `WHERE NOT (o.column_id IN (SELECT id FROM columns WHERE role IN ('done', 'canceled')) AND o.updated_at < ?1)`;
  const binds: unknown[] = search ? [like, digits || "-"] : [Date.now() - FINISHED_VISIBLE_DAYS * 86_400_000];
  const { results } = await c.env.DB.prepare(
    `SELECT o.id, o.number, o.service_id, o.column_id, o.position, o.title, o.customer_name, o.customer_phone, o.total_cents, o.created_at, o.updated_at, o.bike_label,
       i.service_name, i.answers,
       a.id AS appt_id, a.kind AS appt_kind, a.starts_at AS appt_starts_at, a.status AS appt_status, u.name AS appt_user_name,
       (SELECT COUNT(*) FROM uploads f WHERE f.order_id = o.id) AS image_count
     FROM orders o
     LEFT JOIN order_items i ON i.order_id = o.id AND i.position = 0
     LEFT JOIN appointments a ON a.order_item_id = i.id AND a.status IN ${ACTIVE}
     LEFT JOIN users u ON u.id = a.user_id
     ${filter}
     ORDER BY o.position, o.created_at DESC
     LIMIT 1000`
  ).bind(...binds).all<Record<string, unknown>>();
  const out: OrderSummary[] = results.map((r) => {
    const answers = JSON.parse((r.answers as string) || "[]") as Answer[];
    const addr = answers.find((a) => a.type === "address" && a.value && typeof a.value === "object");
    return {
      id: r.id as string, number: r.number as number, service_id: (r.service_id as string) ?? null, column_id: r.column_id as string, position: r.position as number,
      title: r.title as string, customer_name: r.customer_name as string, customer_phone: r.customer_phone as string,
      total_cents: r.total_cents as number | null, created_at: r.created_at as number, updated_at: r.updated_at as number,
      service_name: (r.service_name as string) ?? "", image_count: r.image_count as number,
      district: addr ? (addr.value as { district: string }).district : null,
      bike_label: (r.bike_label as string) ?? "",
      appointment: r.appt_id
        ? { id: r.appt_id as string, kind: r.appt_kind as AppointmentInfo["kind"], starts_at: r.appt_starts_at as number, status: r.appt_status as AppointmentInfo["status"], user_name: r.appt_user_name as string }
        : null,
    };
  });
  return c.json(out);
});

orders.get("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const o = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const [items, appts, files, staff, bikes, lines, events, quotes] = await db.batch([
    db.prepare(
      `SELECT i.*, v.version, v.duration_min, v.buffer_min FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
       WHERE i.order_id = ? ORDER BY i.position`
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.order_item_id, a.kind, a.starts_at, a.ends_at, a.status, a.user_id, u.name AS user_name, a.calendar_id
       FROM appointments a JOIN order_items i ON i.id = a.order_item_id JOIN users u ON u.id = a.user_id
       WHERE i.order_id = ? ORDER BY a.starts_at DESC`
    ).bind(id),
    db.prepare("SELECT id, content_type, size, filename FROM uploads WHERE order_id = ? ORDER BY created_at").bind(id),
    db.prepare(
      `SELECT DISTINCT u.id, u.name, s.calendar_id FROM users u JOIN staff_schedules s ON s.user_id = u.id WHERE u.active = 1 ORDER BY u.name`
    ),
    db.prepare(
      `SELECT b.id, b.kind, b.brand, b.model, b.rim, b.color, b.serial, b.notes, (SELECT COUNT(*) FROM orders x WHERE x.bike_id = b.id) AS order_count
       FROM bikes b WHERE b.customer_id = ? ORDER BY b.updated_at DESC`
    ).bind(o.customer_id),
    db.prepare("SELECT id, kind, description, quantity, unit_cents, optional, part_origin, declined FROM order_lines WHERE order_id = ? ORDER BY position").bind(id),
    db.prepare("SELECT id, type, data, actor, created_at FROM order_events WHERE order_id = ? ORDER BY created_at DESC, id DESC LIMIT 200").bind(id),
    quotesStmt(db, id),
  ]);
  const customerBikes = bikes.results as Bike[];
  type I = Record<string, unknown>;
  const detail: OrderDetail = {
    id: o.id as string, number: o.number as number, service_id: (o.service_id as string) ?? null, column_id: o.column_id as string, title: o.title as string,
    customer_name: o.customer_name as string, customer_phone: o.customer_phone as string, customer_email: (o.customer_email as string) ?? null,
    notes: o.notes as string, total_cents: o.total_cents as number | null, created_at: o.created_at as number, updated_at: o.updated_at as number,
    items: (items.results as I[]).map((i) => ({
      id: i.id as string, service_id: i.service_id as string, service_name: i.service_name as string, version: i.version as number,
      price_cents: i.price_cents as number | null, answers: JSON.parse(i.answers as string) as Answer[],
    })),
    appointments: (appts.results as I[]).map((a) => ({
      id: a.id as string, order_item_id: a.order_item_id as string, kind: a.kind as AppointmentInfo["kind"], starts_at: a.starts_at as number,
      ends_at: a.ends_at as number, status: a.status as AppointmentInfo["status"], user_id: a.user_id as string, user_name: a.user_name as string,
      calendar_id: a.calendar_id as string,
    })),
    files: files.results as OrderDetail["files"],
    staff: staff.results as OrderDetail["staff"],
    bike: customerBikes.find((b) => b.id === o.bike_id) ?? null,
    customer_bikes: customerBikes,
    lines: (lines.results as (Omit<OrderLine, "optional" | "declined"> & { optional: number; declined: number })[])
      .map((l) => ({ ...l, optional: !!l.optional, declined: !!l.declined })),
    events: (events.results as (Omit<OrderEvent, "data"> & { data: string })[]).map((e) => ({ ...e, data: JSON.parse(e.data || "{}") })),
    quotes: (quotes.results as QuoteRow[]).map((q) => toQuote(q)),
    access_token: (o.access_token as string) ?? null,
  };
  return c.json(detail);
});

const patchSchema = z.object({
  column_id: z.string().min(1).optional(),
  /** Posição dentro da etapa (o quadro manda a média entre os vizinhos). Sem ela, entra no topo. */
  position: z.number().finite().optional(),
  notes: z.string().max(5000).optional(),
  total_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
});

orders.patch("/:id", async (c) => {
  const body = await parseBody(c, patchSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const o = await db.prepare(
    `SELECT o.column_id, o.service_id, o.position, o.notes, o.total_cents, c.name AS column_name, (SELECT COUNT(*) FROM order_lines l WHERE l.order_id = o.id) AS line_count
     FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?`
  ).bind(id).first<{ column_id: string; service_id: string | null; position: number; notes: string; total_cents: number | null; column_name: string; line_count: number }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const sets: string[] = [];
  const vals: unknown[] = [];
  const events: D1PreparedStatement[] = [];
  let newRole: string | null = null;
  if (body.column_id !== undefined && body.column_id !== o.column_id) {
    // Só dentro do quadro do próprio serviço
    const col = await db.prepare("SELECT id, name, role FROM columns WHERE id = ? AND service_id IS ?").bind(body.column_id, o.service_id).first<{ name: string; role: string | null }>();
    if (!col) throw new HttpError(404, "Etapa não encontrada no quadro deste serviço.");
    newRole = col.role;
    sets.push("column_id = ?");
    vals.push(body.column_id);
    if (body.position === undefined) {
      // Entra no topo da etapa de destino
      sets.push("position = (SELECT COALESCE(MIN(position), 1) - 1 FROM orders WHERE column_id = ?)");
      vals.push(body.column_id);
    }
    events.push(eventStmt(db, id, "stage", { from: o.column_name, to: col.name }, "painel", t));
  }
  if (body.position !== undefined && body.position !== o.position) {
    sets.push("position = ?");
    vals.push(body.position);
  }
  if (body.notes !== undefined && body.notes !== o.notes) {
    sets.push("notes = ?"); vals.push(body.notes);
    events.push(eventStmt(db, id, "notes", {}, "painel", t));
  }
  if (body.total_cents !== undefined && body.total_cents !== o.total_cents) {
    if (o.line_count) throw new HttpError(422, "Este pedido tem orçamento em itens: o total é a soma deles.", { fields: { total_cents: "calculado" } });
    sets.push("total_cents = ?"); vals.push(body.total_cents);
    events.push(eventStmt(db, id, "budget", { from: o.total_cents, to: body.total_cents }, "painel", t));
  }
  if (!sets.length) return c.json({ ok: true });
  sets.push("updated_at = ?");
  vals.push(t);
  await db.batch([db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id), ...events]);
  // E-mail para o cliente quando entra numa etapa com papel (orçamento, pronta…). Não segura a resposta.
  if (newRole) c.executionCtx.waitUntil(notifyStage(c.env, new URL(c.req.url).origin, id, newRole));
  return c.json({ ok: true });
});

// ---------- Orçamento em itens: troca a lista inteira
const linesSchema = z.object({
  lines: z.array(z.object({
    kind: z.enum(["part", "labor", "other"]),
    description: z.string().trim().min(1, "Descreva o item.").max(160),
    quantity: z.number().int().min(1).max(999),
    unit_cents: z.number().int().min(0).max(10_000_000),
    id: z.string().min(1).max(64).optional(),
    optional: z.boolean().default(false),
    part_origin: z.enum(["", ...PART_ORIGINS]).default(""),
    declined: z.boolean().default(false),
  })).max(60),
});

orders.put("/:id/lines", async (c) => {
  const { lines } = await parseBody(c, linesSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const ord = await db.prepare("SELECT total_cents FROM orders WHERE id = ?").bind(id).first<{ total_cents: number | null }>();
  if (!ord) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const total = lines.length ? linesTotal(lines) : null;
  const before = ord.total_cents;
  // Ids de itens que já existiam se mantêm (as revisões enviadas ao cliente apontam para eles); o resto ganha id novo
  const { results: existing } = await db.prepare("SELECT id FROM order_lines WHERE order_id = ?").bind(id).all<{ id: string }>();
  const own = new Set(existing.map((r) => r.id));
  const seen = new Set<string>();
  const ids = lines.map((l) => (l.id && own.has(l.id) && !seen.has(l.id) ? (seen.add(l.id), l.id) : uuid()));
  await db.batch([
    db.prepare("DELETE FROM order_lines WHERE order_id = ?").bind(id),
    ...lines.map((l, i) => db.prepare(
      "INSERT INTO order_lines (id, order_id, kind, description, quantity, unit_cents, position, optional, part_origin, declined, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(ids[i], id, l.kind, l.description, l.quantity, l.unit_cents, i, l.optional ? 1 : 0, l.kind === "part" ? l.part_origin : "", l.declined ? 1 : 0, t)),
    db.prepare("UPDATE orders SET total_cents = ?, updated_at = ? WHERE id = ?").bind(total, t, id),
    eventStmt(db, id, "budget", { from: before, to: total, lines: lines.length }, "painel", t),
  ]);
  return c.json({ ok: true, total_cents: total });
});

// ---------- Orçamento enviado ao cliente
const isoDate = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")]);
const sendQuoteSchema = z.object({
  valid_days: z.number().int().min(1).max(90).default(QUOTE_DEFAULTS.valid_days),
  starts_on: isoDate.default(""),
  ends_on: isoDate.default(""),
  payment_terms: z.string().trim().max(300).default(QUOTE_DEFAULTS.payment_terms),
  warranty_days: z.number().int().min(0).max(3650).default(QUOTE_DEFAULTS.warranty_days),
  notes: z.string().trim().max(1000).default(""),
});

orders.post("/:id/quotes", async (c) => {
  const terms = await parseBody(c, sendQuoteSchema);
  const id = c.req.param("id");
  const r = await createQuote(c.env.DB, id, terms);
  // E-mail "orçamento pronto" com os itens e o link para aprovar
  c.executionCtx.waitUntil(notifyStage(c.env, new URL(c.req.url).origin, id, "quote_review"));
  return c.json({ ok: true, ...r }, 201);
});

const decisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  optional_ids: z.array(z.string().min(1).max(64)).max(60).default([]),
  note: z.string().trim().max(500).default(""),
  channel: z.enum(QUOTE_CHANNELS).exclude(["link"]),
});

orders.post("/:id/quotes/:revision/decision", async (c) => {
  const body = await parseBody(c, decisionSchema);
  const id = c.req.param("id");
  const revision = Number(c.req.param("revision"));
  if (!Number.isInteger(revision) || revision < 1) throw new HttpError(404, "Orçamento não encontrado.");
  // Resposta dada por telefone ou na oficina vale mesmo depois da validade: a oficina decide se aceita
  const r = await applyDecision(c.env.DB, id, revision, body, { channel: body.channel, actor: "painel", enforceValidity: false });
  if (r.movedTo) c.executionCtx.waitUntil(notifyStage(c.env, new URL(c.req.url).origin, id, r.movedTo));
  return c.json({ ok: true, quote: r.quote });
});

// ---------- Bike do pedido: edita a bike atual, troca por outra do cliente ou cria uma nova
const orderBikeSchema = bikeSchema.extend({
  id: z.string().min(1).nullable().default(null), // null = nova bike
  serial: z.string().trim().max(60).default(""),
  notes: z.string().trim().max(500).default(""),
});

orders.put("/:id/bike", async (c) => {
  const b = await parseBody(c, orderBikeSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const o = await db.prepare("SELECT customer_id, bike_label FROM orders WHERE id = ?").bind(id).first<{ customer_id: string; bike_label: string }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const label = bikeLabel(b);
  let bikeId = b.id;
  const stmts: D1PreparedStatement[] = [];
  if (bikeId) {
    const own = await db.prepare("SELECT id FROM bikes WHERE id = ? AND customer_id = ?").bind(bikeId, o.customer_id).first();
    if (!own) throw new HttpError(404, "Bike não encontrada para este cliente.");
    stmts.push(db.prepare("UPDATE bikes SET kind=?, brand=?, model=?, rim=?, color=?, serial=?, notes=?, updated_at=? WHERE id=?")
      .bind(b.kind, b.brand, b.model, b.rim, b.color, b.serial, b.notes, t, bikeId));
  } else {
    bikeId = uuid();
    stmts.push(db.prepare("INSERT INTO bikes (id, customer_id, kind, brand, model, rim, color, serial, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind(bikeId, o.customer_id, b.kind, b.brand, b.model, b.rim, b.color, b.serial, b.notes, t, t));
  }
  stmts.push(db.prepare("UPDATE orders SET bike_id = ?, bike_label = ?, updated_at = ? WHERE id = ?").bind(bikeId, label, t, id));
  if (label !== o.bike_label) stmts.push(eventStmt(db, id, "bike", { from: o.bike_label, to: label }, "painel", t));
  await db.batch(stmts);
  return c.json({ ok: true, bike_id: bikeId });
});

const apptSchema = z.object({
  status: z.enum(["requested", "confirmed", "in_progress", "done", "no_show", "canceled"]).optional(),
  user_id: z.string().min(1).optional(),
});

appointments.patch("/:id", async (c) => {
  const body = await parseBody(c, apptSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const a = await db.prepare(
    `SELECT a.*, i.order_id, u.name AS user_name FROM appointments a JOIN order_items i ON i.id = a.order_item_id JOIN users u ON u.id = a.user_id WHERE a.id = ?`
  ).bind(id).first<{ starts_at: number; ends_at: number; user_id: string; status: string; calendar_id: string; order_id: string; user_name: string; kind: string }>();
  if (!a) throw new HttpError(404, "Compromisso não encontrado.");
  const t = now();
  if (body.user_id && body.user_id !== a.user_id) {
    // Trocar o profissional: só se o novo estiver livre no mesmo intervalo (checagem na própria instrução)
    const r = await db.prepare(
      `UPDATE appointments SET user_id = ?1, updated_at = ?2 WHERE id = ?3 AND NOT EXISTS (
         SELECT 1 FROM appointments x WHERE x.user_id = ?1 AND x.id <> ?3 AND x.status IN ${ACTIVE} AND x.starts_at < ?5 AND x.ends_at > ?4
       ) AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND active = 1)`
    ).bind(body.user_id, t, id, a.starts_at, a.ends_at).run();
    if (!r.meta.changes) throw new HttpError(409, "Esse profissional já tem compromisso nesse horário.");
    const to = await db.prepare("SELECT name FROM users WHERE id = ?").bind(body.user_id).first<string>("name");
    await eventStmt(db, a.order_id, "appointment", { kind: a.kind, starts_at: a.starts_at, user_from: a.user_name, user_to: to }, "painel", t).run();
  }
  if (body.status && body.status !== a.status) {
    try {
      await db.batch([
        db.prepare("UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?").bind(body.status, t, id),
        eventStmt(db, a.order_id, "appointment", { kind: a.kind, starts_at: a.starts_at, status_from: a.status, status_to: body.status }, "painel", t),
      ]);
    } catch {
      throw new HttpError(409, "Este item já tem outro compromisso ativo. Cancele o outro antes.");
    }
    const appt = { kind: a.kind as "service" | "pickup" | "delivery", starts_at: a.starts_at, status: body.status };
    c.executionCtx.waitUntil(notifyAppointment(c.env, new URL(c.req.url).origin, a.order_id, appt));
  }
  return c.json({ ok: true });
});

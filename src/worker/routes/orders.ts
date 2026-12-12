/**
 * Pedidos (painel):
 *   GET   /api/orders               lista (com etapa, serviço, próximo compromisso)
 *   GET   /api/orders/:id           detalhe (respostas, fotos, compromissos)
 *   PATCH /api/orders/:id           etapa, anotações internas, orçamento
 *   PUT   /api/orders/:id/lines     itens do orçamento (troca a lista inteira)
 *   POST  /api/orders/:id/quotes    envia o orçamento ao cliente (nova revisão, com link para aprovar)
 *   POST  /api/orders/:id/quotes/:revision/decision   registra a resposta dada fora do link (WhatsApp, telefone…)
 *   PUT   /api/orders/:id/checkin   checklist de entrada (como a bike chegou, acessórios, relato do cliente)
 *   PUT   /api/orders/:id/delivery  entrega: quem retirou, garantia (move para "entregue")
 *   POST  /api/orders/:id/photos?kind=entrada|saida   foto tirada pela equipe (corpo = a imagem)
 *   DELETE /api/orders/:id/photos/:fileId            apaga uma foto da equipe
 *   GET   /api/orders/:id/documento?tipo=entrada|os|relatorio|laudo  comprovante de entrada, OS, relatório (semáforo), laudo técnico
 *   PUT   /api/orders/:id/diagnosis diagnóstico da oficina (constatação, testes, causa, recomendação)
 *   POST  /api/orders/:id/payments  lançamento de pagamento { kind: deposit|payment|refund, method, amount_cents, note }
 *   DELETE /api/orders/:id/payments/:entryId   desfaz um lançamento
 *   PUT   /api/orders/:id/payment   desconto { discount_cents }
 *   POST  /api/orders/:id/items     acrescenta um serviço à OS { service_id }
 *   DELETE /api/orders/:id/items/:itemId   tira um serviço acrescentado
 *   PUT   /api/orders/:id/items/:itemId/execution   checklist do mecânico (resultado de cada tarefa do "inclui")
 *   PUT   /api/orders/:id/logistics como a bike chega e volta (endereços, observação)
 *   GET   /api/orders/:id/logistics/days?from=AAAA-MM-DD   horários livres dos coletores
 *   POST  /api/orders/:id/logistics/appointments  marca ou remarca a coleta/entrega { kind, date, start_min }
 *   PATCH /api/appointments/:id     status do compromisso e profissional responsável
 */
import { Hono } from "hono";
import { z } from "zod";
import { EXEC_STATUSES, execProgress, paymentSummary, parsePage, type ExecutionRecord, ACCESSORIES, BIKE_KINDS, CHECKIN_ITEMS, MAX_UPLOAD_BYTES, PART_ORIGINS, QUOTE_CHANNELS, QUOTE_DEFAULTS, bikeLabel, linesTotal, type Answer, type AppointmentInfo, type Bike, type OrderDetail, type OrderEvent, type OrderLine, type OrderSummary } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, uuid } from "../http";
import { notifyAppointment, notifyCheckin, notifyStage } from "../email/notify";
import { applyDecision, createQuote, quotesStmt, toQuote, type QuoteRow } from "../quotes";
import { defaultWarrantyDays, deliveryOnDoneStmts, parseCheckin, parseDelivery, saveCheckin, saveDelivery } from "../intake";
import { docKind, renderDocument } from "../documents";
import { diagnosisSchema, parseDiagnosis, saveDiagnosis } from "../reports";
import { DUE_SQL, addPaymentEntry, bikeHistory, discountSchema, orderPayment, parsePayment, paymentEntrySchema, removePaymentEntry, setDiscount } from "../loyalty";
import { addDays, availability, isDate, localParts } from "../agenda";
import { afterLogisticsDone, bookLogistics, liveLogistics, cleanLogistics, logisticsSchema, parseLogistics, pickupService, toPickupConfig } from "../logistics";
import { MAGIC, isImageType } from "../images";
import { StorageFullError, deleteFiles, putFile, storageLimit } from "../storage";

export const orders = new Hono<AppEnv>();
export const appointments = new Hono<AppEnv>();

const ACTIVE = "('requested','confirmed','in_progress')";

/** Statement que registra um evento no histórico do pedido (vai no mesmo batch da mudança). */
export const eventStmt = (db: D1Database, orderId: string, type: OrderEvent["type"], data: Record<string, unknown>, actor = "painel", at = now()) =>
  db.prepare("INSERT INTO order_events (order_id, type, data, actor, created_at) VALUES (?,?,?,?,?)").bind(orderId, type, JSON.stringify(data), actor, at);

export const bikeSchema = z.object({
  kind: z.enum(BIKE_KINDS),
  kind_other: z.string().trim().max(40).default(""),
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
    ? `WHERE (o.customer_name LIKE ?1 ESCAPE '\\' OR EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.service_name LIKE ?1 ESCAPE '\\') OR i.answers LIKE ?1 ESCAPE '\\' OR o.bike_label LIKE ?1 ESCAPE '\\'
         OR CAST(o.number AS TEXT) = ?2 OR (length(?2) >= 4 AND o.customer_phone LIKE '%' || ?2 || '%'))`
    : `WHERE NOT (o.column_id IN (SELECT id FROM columns WHERE role IN ('done', 'canceled')) AND o.updated_at < ?1)`;
  const binds: unknown[] = search ? [like, digits || "-"] : [Date.now() - FINISHED_VISIBLE_DAYS * 86_400_000];
  const { results } = await c.env.DB.prepare(
    `SELECT o.id, o.number, o.service_id, o.column_id, o.position, o.title, o.customer_name, o.customer_phone, o.total_cents, o.created_at, o.updated_at, o.bike_label, o.logistics, o.payment, ${DUE_SQL} AS due_cents,
       i.service_name, i.answers,
       a.id AS appt_id, a.kind AS appt_kind, a.starts_at AS appt_starts_at, a.status AS appt_status, u.name AS appt_user_name,
       (SELECT COUNT(*) FROM uploads f WHERE f.order_id = o.id) AS image_count,
       (SELECT group_concat(x.service_id) FROM (SELECT service_id FROM order_items WHERE order_id = o.id ORDER BY position) x) AS service_ids
     FROM orders o
     LEFT JOIN order_items i ON i.order_id = o.id AND i.position = 0
     LEFT JOIN appointments a ON a.id = (SELECT x.id FROM appointments x WHERE x.order_item_id = i.id AND x.status IN ${ACTIVE} ORDER BY x.starts_at LIMIT 1)
     LEFT JOIN users u ON u.id = a.user_id
     ${filter}
     ORDER BY o.position, o.created_at DESC
     LIMIT 1000`
  ).bind(...binds).all<Record<string, unknown>>();
  // Progresso do checklist de execução de cada OS (o "inclui" vem da versão do serviço de cada item)
  const prog = new Map<string, { done: number; total: number; flagged: number }>();
  if (results.length) {
    const { results: its } = await c.env.DB.prepare(
      `SELECT i.order_id, json_extract(v.page, '$.includes') AS includes, i.execution FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
       WHERE i.order_id IN (SELECT value FROM json_each(?)) AND json_array_length(json_extract(v.page, '$.includes')) > 0`
    ).bind(JSON.stringify(results.map((r) => r.id))).all<{ order_id: string; includes: string; execution: string | null }>();
    for (const it of its) {
      const p = execProgress(JSON.parse(it.includes) as string[], parseExecution(it.execution));
      const acc = prog.get(it.order_id) ?? { done: 0, total: 0, flagged: 0 };
      prog.set(it.order_id, { done: acc.done + p.done, total: acc.total + p.total, flagged: acc.flagged + p.flagged });
    }
  }
  const out: OrderSummary[] = results.map((r) => {
    const answers = JSON.parse((r.answers as string) || "[]") as Answer[];
    const addr = answers.find((a) => a.type === "address" && a.value && typeof a.value === "object");
    const lg = r.logistics ? parseLogistics(r.logistics) : null;
    const lgAddr = lg ? (r.appt_kind === "delivery" ? lg.delivery_address : lg.pickup_address ?? lg.delivery_address) : null;
    return {
      id: r.id as string, number: r.number as number, service_id: (r.service_id as string) ?? null, column_id: r.column_id as string, position: r.position as number,
      title: r.title as string, customer_name: r.customer_name as string, customer_phone: r.customer_phone as string,
      total_cents: r.total_cents as number | null, created_at: r.created_at as number, updated_at: r.updated_at as number,
      service_name: (r.service_name as string) ?? "", image_count: r.image_count as number,
      service_ids: ((r.service_ids as string) ?? "").split(",").filter(Boolean),
      extra_services: Math.max(0, ((r.service_ids as string) ?? "").split(",").filter(Boolean).length - 1),
      district: lgAddr?.district ?? (addr ? (addr.value as { district: string }).district : null),
      bike_label: (r.bike_label as string) ?? "",
      logistics: lg && { arrival: lg.arrival, return: lg.return },
      checklist: prog.get(r.id as string) ?? null,
      payment: ((p) => (p.status === "none" ? null : p.status))(paymentSummary((r.due_cents as number) ?? 0, parsePayment(r.payment))),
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
      `SELECT i.*, v.version, v.duration_min, v.buffer_min, v.page, v.report_kind FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
       WHERE i.order_id = ? ORDER BY i.position`
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.order_item_id, a.kind, a.starts_at, a.ends_at, a.status, a.user_id, u.name AS user_name, a.calendar_id
       FROM appointments a JOIN order_items i ON i.id = a.order_item_id JOIN users u ON u.id = a.user_id
       WHERE i.order_id = ? ORDER BY a.starts_at DESC`
    ).bind(id),
    db.prepare("SELECT id, content_type, size, filename, kind FROM uploads WHERE order_id = ? ORDER BY created_at").bind(id),
    db.prepare(
      `SELECT DISTINCT u.id, u.name, s.calendar_id FROM users u JOIN staff_schedules s ON s.user_id = u.id WHERE u.active = 1 ORDER BY u.name`
    ),
    db.prepare(
      `SELECT b.id, b.kind, b.kind_other, b.brand, b.model, b.rim, b.color, b.serial, b.notes, (SELECT COUNT(*) FROM orders x WHERE x.bike_id = b.id) AS order_count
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
      checklist: parsePage(i.page as string).includes, execution: parseExecution(i.execution), report_kind: i.report_kind as "report" | "laudo",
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
    checkin: parseCheckin(o.checkin),
    delivery: parseDelivery(o.delivery),
    diagnosis: parseDiagnosis(o.diagnosis),
    payment: await orderPayment(db, id),
    bike_history: await bikeHistory(db, id, (o.bike_id as string) ?? null),
    logistics: parseLogistics(o.logistics),
    pickup: toPickupConfig(await pickupService(db)),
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
    `SELECT o.column_id, o.service_id, o.position, o.notes, o.total_cents, o.customer_name, c.name AS column_name, (SELECT COUNT(*) FROM order_lines l WHERE l.order_id = o.id) AS line_count
     FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?`
  ).bind(id).first<{ column_id: string; service_id: string | null; position: number; notes: string; total_cents: number | null; customer_name: string; column_name: string; line_count: number }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const sets: string[] = [];
  const vals: unknown[] = [];
  const events: D1PreparedStatement[] = [];
  let newRole: string | null = null;
  if (body.column_id !== undefined && body.column_id !== o.column_id) {
    const col = await db.prepare("SELECT id, name, role FROM columns WHERE id = ? AND service_id IS NULL").bind(body.column_id).first<{ name: string; role: string | null }>();
    if (!col) throw new HttpError(404, "Etapa não encontrada no quadro.");
    newRole = col.role;
    sets.push("column_id = ?");
    vals.push(body.column_id);
    if (body.position === undefined) {
      // Entra no topo da etapa de destino
      sets.push("position = (SELECT COALESCE(MIN(position), 1) - 1 FROM orders WHERE column_id = ?)");
      vals.push(body.column_id);
    }
    events.push(eventStmt(db, id, "stage", { from: o.column_name, to: col.name, to_id: body.column_id }, "painel", t));
    // Entregue pelo quadro, sem registrar a entrega: a garantia começa hoje assim mesmo
    if (col.role === "done") events.push(...(await deliveryOnDoneStmts(db, id, o.customer_name, t)));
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

// ---------- Entrada da bike
const itemIds = CHECKIN_ITEMS.map((i) => i.id) as [string, ...string[]];
const checkinSchema = z.object({
  items: z.partialRecord(z.enum(itemIds), z.object({
    status: z.enum(["ok", "damage", "na"]),
    note: z.string().trim().max(200).default(""),
  })).default({}),
  accessories: z.array(z.enum(ACCESSORIES)).max(ACCESSORIES.length).default([]),
  other_accessories: z.string().trim().max(200).default(""),
  customer_report: z.string().trim().max(2000).default(""),
  notes: z.string().trim().max(2000).default(""),
});

orders.put("/:id/checkin", async (c) => {
  const body = await parseBody(c, checkinSchema);
  const id = c.req.param("id");
  const { first } = await saveCheckin(c.env.DB, id, body);
  // Primeira vez: o cliente recebe o comprovante de entrada por e-mail
  if (first) c.executionCtx.waitUntil(notifyCheckin(c.env, new URL(c.req.url).origin, id));
  return c.json({ ok: true });
});

// ---------- Entrega e garantia
const deliverySchema = z.object({
  received_by: z.string().trim().min(2, "Informe quem retirou a bike.").max(120),
  notes: z.string().trim().max(1000).default(""),
  warranty_days: z.number().int().min(0).max(3650).optional(),
});

orders.put("/:id/delivery", async (c) => {
  const body = await parseBody(c, deliverySchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const warranty_days = body.warranty_days ?? (await defaultWarrantyDays(db, id));
  const r = await saveDelivery(db, id, { received_by: body.received_by, notes: body.notes, warranty_days });
  if (r.movedTo) c.executionCtx.waitUntil(notifyStage(c.env, new URL(c.req.url).origin, id, r.movedTo));
  return c.json({ ok: true, delivery: r.delivery });
});

// ---------- Fotos da equipe (entrada e saída)
const STAFF_PHOTO_KINDS = ["entrada", "saida"] as const;
const MAX_STAFF_PHOTOS = 30;

orders.post("/:id/photos", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const kind = c.req.query("kind") ?? "";
  if (!(STAFF_PHOTO_KINDS as readonly string[]).includes(kind)) throw new HttpError(400, "Tipo de foto inválido.");
  const n = await db.prepare("SELECT COUNT(*) AS n FROM uploads WHERE order_id = ? AND kind = ?").bind(id, kind).first<number>("n");
  const exists = await db.prepare("SELECT 1 FROM orders WHERE id = ?").bind(id).first();
  if (!exists) throw new HttpError(404, "Pedido não encontrado.");
  if ((n ?? 0) >= MAX_STAFF_PHOTOS) throw new HttpError(422, `Até ${MAX_STAFF_PHOTOS} fotos por etapa.`);
  const type = (c.req.header("content-type") ?? "").split(";")[0].trim();
  const limit = storageLimit(c.env, MAX_UPLOAD_BYTES);
  const tooBig = `A imagem passa de ${Math.floor(limit / 1e6)} MB.`;
  if (Number(c.req.header("content-length") ?? 0) > limit) throw new HttpError(413, tooBig);
  if (!isImageType(type)) throw new HttpError(415, "Use JPG, PNG, WEBP ou GIF.");
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length) throw new HttpError(400, "Imagem vazia.");
  if (buf.length > limit) throw new HttpError(413, tooBig);
  if (!MAGIC[type](buf)) throw new HttpError(415, "O arquivo não parece ser uma imagem válida.");
  let filename = "";
  try { filename = decodeURIComponent(c.req.header("x-filename") ?? ""); } catch { /* nome inválido */ }
  const fid = uuid();
  const key = await putFile(c.env, `uploads/${fid}`, buf, type).catch((e) => {
    if (e instanceof StorageFullError) throw new HttpError(507, "O armazenamento de fotos está cheio.");
    throw e;
  });
  await db.prepare("INSERT INTO uploads (id, order_id, r2_key, content_type, size, filename, kind, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .bind(fid, id, key, type, buf.length, filename.slice(0, 120), kind, now()).run();
  return c.json({ id: fid }, 201);
});

orders.delete("/:id/photos/:fileId", async (c) => {
  const db = c.env.DB;
  // Só as fotos da equipe: as do cliente fazem parte do pedido que ele mandou
  const f = await db.prepare("SELECT id, r2_key FROM uploads WHERE id = ? AND order_id = ? AND kind != 'cliente'")
    .bind(c.req.param("fileId"), c.req.param("id")).first<{ id: string; r2_key: string }>();
  if (!f) throw new HttpError(404, "Foto não encontrada.");
  await deleteFiles(c.env, [f.r2_key]);
  await db.prepare("DELETE FROM uploads WHERE id = ?").bind(f.id).run();
  return c.json({ ok: true });
});

// ---------- Documentos para imprimir
orders.get("/:id/documento", async (c) => {
  const html = await renderDocument(c.env.DB, c.req.param("id"), docKind(c.req.query("tipo")), { photos: true });
  return c.html(html);
});

// ---------- Serviços da OS: a oficina acrescenta (ou tira) serviços na mesma visita da bike
orders.post("/:id/items", async (c) => {
  const { service_id } = await parseBody(c, z.object({ service_id: z.string().min(1).max(64) }));
  const db = c.env.DB;
  const id = c.req.param("id");
  if (!(await db.prepare("SELECT 1 FROM orders WHERE id = ?").bind(id).first())) throw new HttpError(404, "Pedido não encontrado.");
  // Versão em uso do serviço (a publicada mais recente)
  const v = await db.prepare(
    `SELECT v.id, v.name, v.price_from_cents FROM services s JOIN service_versions v ON v.id = s.current_version_id
     WHERE s.id = ? AND v.published_at IS NOT NULL`
  ).bind(service_id).first<{ id: string; name: string; price_from_cents: number | null }>();
  if (!v) throw new HttpError(404, "Serviço não encontrado ou ainda não publicado.");
  const dup = await db.prepare("SELECT 1 FROM order_items WHERE order_id = ? AND service_id = ?").bind(id, service_id).first();
  if (dup) throw new HttpError(409, "Este serviço já está na OS.");
  const t = now();
  await db.batch([
    db.prepare(
      `INSERT INTO order_items (id, order_id, service_id, service_version_id, service_name, position, answers, price_cents, created_at)
       VALUES (?,?,?,?,?,(SELECT COALESCE(MAX(position), -1) + 1 FROM order_items WHERE order_id = ?),'[]',?,?)`
    ).bind(uuid(), id, service_id, v.id, v.name, id, v.price_from_cents, t),
    db.prepare("UPDATE orders SET updated_at = ? WHERE id = ?").bind(t, id),
    eventStmt(db, id, "items", { action: "added", name: v.name }, "painel", t),
  ]);
  return c.json({ ok: true }, 201);
});

orders.delete("/:id/items/:itemId", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const it = await db.prepare("SELECT id, service_name, position, answers FROM order_items WHERE id = ? AND order_id = ?")
    .bind(c.req.param("itemId"), id).first<{ id: string; service_name: string; position: number; answers: string }>();
  if (!it) throw new HttpError(404, "Serviço não encontrado nesta OS.");
  // O serviço principal guarda as respostas do cliente e o horário: esse não sai
  if (it.position === 0) throw new HttpError(409, "O serviço principal do pedido não pode ser tirado.");
  const appt = await db.prepare("SELECT 1 FROM appointments WHERE order_item_id = ?").bind(it.id).first();
  if (appt) throw new HttpError(409, "Este serviço tem horário na agenda. Cancele o horário antes.");
  const t = now();
  await db.batch([
    db.prepare("DELETE FROM order_items WHERE id = ?").bind(it.id),
    db.prepare("UPDATE orders SET updated_at = ? WHERE id = ?").bind(t, id),
    eventStmt(db, id, "items", { action: "removed", name: it.service_name }, "painel", t),
  ]);
  return c.json({ ok: true });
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
    stmts.push(db.prepare("UPDATE bikes SET kind=?, kind_other=?, brand=?, model=?, rim=?, color=?, serial=?, notes=?, updated_at=? WHERE id=?")
      .bind(b.kind, b.kind === "outra" ? b.kind_other : "", b.brand, b.model, b.rim, b.color, b.serial, b.notes, t, bikeId));
  } else {
    bikeId = uuid();
    stmts.push(db.prepare("INSERT INTO bikes (id, customer_id, kind, kind_other, brand, model, rim, color, serial, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(bikeId, o.customer_id, b.kind, b.kind === "outra" ? b.kind_other : "", b.brand, b.model, b.rim, b.color, b.serial, b.notes, t, t));
  }
  stmts.push(db.prepare("UPDATE orders SET bike_id = ?, bike_label = ?, updated_at = ? WHERE id = ?").bind(bikeId, label, t, id));
  if (label !== o.bike_label) stmts.push(eventStmt(db, id, "bike", { from: o.bike_label, to: label }, "painel", t));
  await db.batch(stmts);
  return c.json({ ok: true, bike_id: bikeId });
});

// ---------- Diagnóstico da oficina (base do laudo técnico)

// ---------- Pagamento da OS

orders.post("/:id/payments", async (c) => {
  const body = await parseBody(c, paymentEntrySchema);
  return c.json(await addPaymentEntry(c.env.DB, c.req.param("id"), body, "painel"));
});
orders.delete("/:id/payments/:entryId", async (c) => c.json(await removePaymentEntry(c.env.DB, c.req.param("id"), c.req.param("entryId"), "painel")));
orders.put("/:id/payment", async (c) => {
  const { discount_cents } = await parseBody(c, discountSchema);
  return c.json(await setDiscount(c.env.DB, c.req.param("id"), discount_cents, "painel"));
});

orders.put("/:id/diagnosis", async (c) => {
  const body = await parseBody(c, diagnosisSchema);
  return c.json(await saveDiagnosis(c.env.DB, c.req.param("id"), body));
});

// ---------- Checklist de execução (o mecânico marca o "inclui" do serviço)

export const parseExecution = (s: unknown): ExecutionRecord | null => {
  if (typeof s !== "string" || !s) return null;
  try { return JSON.parse(s) as ExecutionRecord; } catch { return null; }
};

const executionSchema = z.object({
  tasks: z.record(z.string().regex(/^\d{1,2}$/), z.object({
    status: z.enum(EXEC_STATUSES as [string, ...string[]]).nullable(),
    note: z.string().trim().max(300).default(""),
    return_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.").or(z.literal("")).optional(),
  })),
});

orders.put("/:id/items/:itemId/execution", async (c) => {
  const body = await parseBody(c, executionSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const it = await db.prepare(
    "SELECT i.id, i.service_name, i.execution, v.page FROM order_items i JOIN service_versions v ON v.id = i.service_version_id WHERE i.id = ? AND i.order_id = ?"
  ).bind(c.req.param("itemId"), id).first<{ id: string; service_name: string; execution: string | null; page: string }>();
  if (!it) throw new HttpError(404, "Serviço não encontrado nesta OS.");
  const checklist = parsePage(it.page).includes;
  if (!checklist.length) throw new HttpError(409, "Este serviço não tem checklist. Preencha \"O que inclui\" na página do serviço.");
  const tasks: ExecutionRecord["tasks"] = {};
  for (const [k, v] of Object.entries(body.tasks)) {
    if (Number(k) >= checklist.length) throw new HttpError(422, "Tarefa que não existe neste serviço.");
    const flagged = v.status === "attention" || v.status === "urgent";
    // A data de retorno só vale para itens sinalizados (o cliente volta para revisar o que ficou em atenção/urgente)
    if (v.status || v.note) tasks[k] = { status: v.status as ExecutionRecord["tasks"][string]["status"], note: v.note, ...(flagged && v.return_on ? { return_on: v.return_on } : {}) };
  }
  const t = now();
  const rec: ExecutionRecord = { tasks, updated_at: t };
  const before = execProgress(checklist, parseExecution(it.execution));
  const after = execProgress(checklist, rec);
  await db.batch([
    db.prepare("UPDATE order_items SET execution = ? WHERE id = ?").bind(JSON.stringify(rec), it.id),
    db.prepare("UPDATE orders SET updated_at = ? WHERE id = ?").bind(t, id),
    // Um evento por avanço (não a cada nota), para o histórico não virar ruído
    ...(after.done !== before.done || after.flagged !== before.flagged
      ? [eventStmt(db, id, "execution", { service: it.service_name, done: after.done, total: after.total, flagged: after.flagged }, "painel", t)]
      : []),
    ...returnDateEvents(db, id, checklist, parseExecution(it.execution), rec, t),
  ]);
  return c.json(rec);
});

/** Histórico: "Retorno de X marcado para 12/01" quando o técnico marca ou muda a data de retorno de um item. */
function returnDateEvents(db: D1Database, orderId: string, checklist: string[], before: ExecutionRecord | null, after: ExecutionRecord, t: number) {
  return checklist.flatMap((label, i) => {
    const a = after.tasks[i]?.return_on ?? "";
    const b = before?.tasks[i]?.return_on ?? "";
    return a && a !== b ? [eventStmt(db, orderId, "execution", { action: "return", task: label, return_on: a }, "painel", t)] : [];
  });
}

// ---------- Logística: como a bike chega e volta

orders.put("/:id/logistics", async (c) => {
  const body = await parseBody(c, logisticsSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const o = await db.prepare("SELECT logistics FROM orders WHERE id = ?").bind(id).first<{ logistics: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const before = parseLogistics(o.logistics);
  const l = cleanLogistics(body, await pickupService(db));
  const t = now();
  // Deixou de ter coleta/entrega: o compromisso que estava marcado é cancelado
  const drop = [...(l.arrival === "shop" ? ["pickup"] : []), ...(l.return === "shop" ? ["delivery"] : [])];
  await db.batch([
    db.prepare("UPDATE orders SET logistics = ?, updated_at = ? WHERE id = ?")
      .bind(l.arrival === "shop" && l.return === "shop" ? null : JSON.stringify(l), t, id),
    ...drop.map((k) => db.prepare(
      `UPDATE appointments SET status = 'canceled', updated_at = ? WHERE kind = ? AND status IN ${ACTIVE}
       AND order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)`
    ).bind(t, k, id)),
    eventStmt(db, id, "logistics", { action: "edited", arrival_from: before.arrival, arrival_to: l.arrival, return_from: before.return, return_to: l.return }, "painel", t),
  ]);
  return c.json(l);
});

orders.get("/:id/logistics/days", async (c) => {
  const db = c.env.DB;
  const pickup = await pickupService(db);
  if (!pickup) return c.json({ days: [] });
  const today = localParts(now()).date;
  const from = c.req.query("from");
  const start = from && isDate(from) && from > today ? from : today;
  const kind = c.req.query("kind") === "delivery" ? "delivery" : "pickup";
  const old = await liveLogistics(db, c.req.param("id"), kind);
  const days = await availability(db, pickup, start, 14, now(), old?.id);
  return c.json({ days: days.map((d) => ({ date: d.date, weekday: d.weekday, slots: d.slots.map((s) => ({ start_min: s.start, label: minLabel(s.start) })) })), last_date: addDays(today, pickup.max_days_ahead) });
});
const minLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

const bookSchema = z.object({
  kind: z.enum(["pickup", "delivery"]),
  date: z.string(),
  start_min: z.number().int().min(0).max(24 * 60),
});

orders.post("/:id/logistics/appointments", async (c) => {
  const body = await parseBody(c, bookSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const o = await db.prepare("SELECT logistics FROM orders WHERE id = ?").bind(id).first<{ logistics: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const l = parseLogistics(o.logistics);
  if (body.kind === "pickup" && l.arrival !== "pickup") throw new HttpError(409, "Esta OS não tem coleta. Mude \"Como a bike chega\" primeiro.");
  if (body.kind === "delivery" && l.return !== "delivery") throw new HttpError(409, "Esta OS não tem entrega. Mude \"Como a bike volta\" primeiro.");
  const a = await bookLogistics(db, id, body.kind, body.date, body.start_min);
  c.executionCtx.waitUntil(notifyAppointment(c.env, new URL(c.req.url).origin, id, { kind: body.kind, starts_at: a.starts_at, status: a.status }));
  return c.json(a, 201);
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
    const origin = new URL(c.req.url).origin;
    c.executionCtx.waitUntil(notifyAppointment(c.env, origin, a.order_id, appt));
    // Coleta feita = bike na oficina; entrega feita = OS entregue (com garantia)
    if (body.status === "done" && (a.kind === "pickup" || a.kind === "delivery")) {
      const movedTo = await afterLogisticsDone(db, a.order_id, a.kind);
      if (movedTo) c.executionCtx.waitUntil(notifyStage(c.env, origin, a.order_id, movedTo));
    }
  }
  return c.json({ ok: true });
});

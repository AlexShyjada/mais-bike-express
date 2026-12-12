/**
 * Fidelização e gestão (etapa 7): pagamento da OS, histórico da bike, lembretes e métricas.
 * Os lembretes são calculados a partir das OS; a tabela follow_ups só guarda o que a equipe fez com eles.
 */
import { z } from "zod";
import {
  FOLLOW_UP_DEFAULTS, PAYMENT_METHODS, bikeLabel, paymentSummary,
  type BikeInput, type CustomerRow,
  type BikeVisit, type FollowUp, type FollowUpAction, type FollowUpKind, type Metrics, type PaymentEntry,
  type PaymentRecord, type PaymentSummary, type QuoteLine, type Recommendation, type ReturnItem, type StageTime,
} from "../shared/types";
import { HttpError, now, uuid } from "./http";
import { reportItems } from "./reports";
import { eventStmt } from "./routes/orders";

const DAY = 86_400_000;

// ---------- Pagamento

export const parsePayment = (s: unknown): PaymentRecord | null => {
  if (typeof s !== "string" || !s) return null;
  try { return JSON.parse(s) as PaymentRecord; } catch { return null; }
};

/** Valor devido em SQL: orçamento aprovado mais recente; sem nenhum orçamento, o total combinado (pedidos antigos). */
export const DUE_SQL = `COALESCE(
  (SELECT q.approved_cents FROM quotes q WHERE q.order_id = o.id AND q.status = 'approved' ORDER BY q.revision DESC LIMIT 1),
  CASE WHEN EXISTS (SELECT 1 FROM quotes q WHERE q.order_id = o.id) THEN 0 ELSE o.total_cents END, 0)`;

export async function orderPayment(db: D1Database, orderId: string): Promise<PaymentSummary> {
  const o = await db.prepare(`SELECT o.payment, ${DUE_SQL} AS due FROM orders o WHERE o.id = ?`).bind(orderId).first<{ payment: string | null; due: number }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  return paymentSummary(o.due ?? 0, parsePayment(o.payment));
}

export const paymentEntrySchema = z.object({
  kind: z.enum(["deposit", "payment", "refund"]),
  method: z.enum(PAYMENT_METHODS),
  amount_cents: z.number().int().positive("Informe o valor.").max(100_000_000),
  note: z.string().trim().max(200).default(""),
});
export const discountSchema = z.object({ discount_cents: z.number().int().min(0).max(100_000_000) });

async function writePayment(db: D1Database, orderId: string, change: (r: PaymentRecord) => PaymentRecord, event: Record<string, unknown>, actor: string) {
  const o = await db.prepare("SELECT payment FROM orders WHERE id = ?").bind(orderId).first<{ payment: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const rec = change(parsePayment(o.payment) ?? { discount_cents: 0, entries: [] });
  const t = now();
  await db.batch([
    db.prepare("UPDATE orders SET payment = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(rec), t, orderId),
    eventStmt(db, orderId, "payment", event, actor, t),
  ]);
  return orderPayment(db, orderId);
}

export const addPaymentEntry = (db: D1Database, orderId: string, input: z.infer<typeof paymentEntrySchema>, actor: string) => {
  const entry: PaymentEntry = { id: uuid(), ...input, at: now(), actor };
  return writePayment(db, orderId, (r) => ({ ...r, entries: [...r.entries, entry] }), { action: "added", kind: input.kind, method: input.method, cents: input.amount_cents }, actor);
};

export const removePaymentEntry = async (db: D1Database, orderId: string, entryId: string, actor: string) => {
  let removed: PaymentEntry | undefined;
  const res = await writePayment(db, orderId, (r) => {
    removed = r.entries.find((e) => e.id === entryId);
    if (!removed) throw new HttpError(404, "Lançamento não encontrado.");
    return { ...r, entries: r.entries.filter((e) => e.id !== entryId) };
  }, { action: "removed", entry: entryId }, actor);
  return res;
};

export const setDiscount = (db: D1Database, orderId: string, cents: number, actor: string) =>
  writePayment(db, orderId, (r) => ({ ...r, discount_cents: cents }), { action: "discount", cents }, actor);

// ---------- Recomendações (itens sinalizados e recusados) de várias OS de uma vez

export async function recommendationsFor(db: D1Database, ids: string[]): Promise<Map<string, Recommendation[]>> {
  const out = new Map<string, Recommendation[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const json = JSON.stringify(ids);
  const [declined, rejected] = await db.batch([
    db.prepare("SELECT order_id, description, optional FROM order_lines WHERE declined = 1 AND order_id IN (SELECT value FROM json_each(?)) ORDER BY position").bind(json),
    // OS em que o cliente recusou o orçamento inteiro e nunca aprovou nada: o último orçamento recusado
    db.prepare(
      `SELECT q.order_id, q.lines FROM quotes q WHERE q.order_id IN (SELECT value FROM json_each(?1)) AND q.status = 'rejected'
         AND q.revision = (SELECT MAX(revision) FROM quotes x WHERE x.order_id = q.order_id AND x.status <> 'superseded')
         AND NOT EXISTS (SELECT 1 FROM quotes a WHERE a.order_id = q.order_id AND a.status = 'approved')`
    ).bind(json),
  ]);
  for (const id of ids) {
    const items = await reportItems(db, id);
    for (const it of items) it.checklist.forEach((task, i) => {
      const t = it.execution?.tasks[i];
      if (t?.status === "attention" || t?.status === "urgent") out.get(id)!.push({ text: t.note ? `${task}: ${t.note}` : task, level: t.status, source: "checklist", return_on: t.return_on || null });
    });
  }
  for (const r of declined.results as { order_id: string; description: string; optional: number }[])
    out.get(r.order_id)?.push({ text: r.description, level: r.optional ? "attention" : "urgent", source: "declined", return_on: null });
  for (const r of rejected.results as { order_id: string; lines: string }[]) {
    const lines = JSON.parse(r.lines) as QuoteLine[];
    const list = out.get(r.order_id)!;
    for (const l of lines) if (!list.some((x) => x.text === l.description)) list.push({ text: l.description, level: l.optional ? "attention" : "urgent", source: "declined", return_on: null });
  }
  for (const list of out.values()) list.sort((a, b) => (a.level === b.level ? 0 : a.level === "urgent" ? -1 : 1));
  return out;
}

// ---------- Histórico da bike

export async function bikeHistory(db: D1Database, orderId: string, bikeId: string | null): Promise<BikeVisit[]> {
  if (!bikeId) return [];
  const { results } = await db.prepare(
    `SELECT o.id, o.number, o.created_at, o.delivered_at, c.name AS stage,
       (SELECT group_concat(service_name, '|') FROM (SELECT service_name FROM order_items WHERE order_id = o.id ORDER BY position)) AS services,
       (SELECT q.approved_cents FROM quotes q WHERE q.order_id = o.id AND q.status = 'approved' ORDER BY q.revision DESC LIMIT 1) AS approved_cents
     FROM orders o JOIN columns c ON c.id = o.column_id
     WHERE o.bike_id = ? AND o.id <> ? ORDER BY o.created_at DESC LIMIT 20`
  ).bind(bikeId, orderId).all<{ id: string; number: number; created_at: number; delivered_at: number | null; stage: string; services: string | null; approved_cents: number | null }>();
  const recs = await recommendationsFor(db, results.map((r) => r.id));
  return results.map((r) => ({ ...r, services: r.services ? r.services.split("|") : [], recommendations: recs.get(r.id) ?? [] }));
}

// ---------- Lembretes

type Row = {
  id: string; number: number; customer_id: string; customer_name: string; customer_phone: string; bike_label: string; bike_id: string | null;
  created_at: number; delivered_at: number | null; role: string | null; staged_at: number | null;
};

export async function followUps(db: D1Database, t = now()): Promise<FollowUp[]> {
  const [orders, actions] = await db.batch([
    db.prepare(
      `SELECT o.id, o.number, o.customer_id, o.customer_name, o.customer_phone, o.bike_label, o.bike_id, o.created_at, o.delivered_at, c.role,
         (SELECT MAX(e.created_at) FROM order_events e WHERE e.order_id = o.id AND e.type = 'stage') AS staged_at
       FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.created_at > ? OR o.delivered_at IS NULL`
    ).bind(t - 3 * 365 * DAY),
    db.prepare("SELECT order_id, kind, status, until, created_at FROM follow_ups ORDER BY created_at"),
  ]);
  const rows = orders.results as Row[];
  const last = new Map<string, { status: FollowUpAction; until: number | null; created_at: number }>();
  const lastContact = new Map<string, number>();
  for (const a of actions.results as { order_id: string; kind: FollowUpKind; status: FollowUpAction; until: number | null; created_at: number }[]) {
    last.set(`${a.order_id}:${a.kind}`, a);
    if (a.status === "contacted") lastContact.set(`${a.order_id}:${a.kind}`, a.created_at);
  }
  const hidden = (id: string, kind: FollowUpKind) => {
    const a = last.get(`${id}:${kind}`);
    if (!a) return false;
    if (a.status === "dismissed") return true;
    if (a.status === "contacted" && kind !== "pickup") return true;
    return (a.until ?? 0) > t;
  };

  // A bike "voltou" se tem OS mais nova. Sem bike cadastrada, cada OS vale por si.
  const newest = new Map<string, number>();
  const key = (r: Row) => r.bike_id ?? `o:${r.id}`;
  for (const r of rows) newest.set(key(r), Math.max(newest.get(key(r)) ?? 0, r.created_at));
  const latestDelivered = rows.filter((r) => r.delivered_at && newest.get(key(r)) === r.created_at);

  const out: FollowUp[] = [];
  const base = (r: Row, kind: FollowUpKind, since: number, due: number): FollowUp => ({
    kind, order_id: r.id, number: r.number, customer_name: r.customer_name, customer_phone: r.customer_phone, bike_label: r.bike_label,
    since, due_at: due, recommendations: [], last_contact_at: lastContact.get(`${r.id}:${kind}`) ?? null,
  });

  for (const r of rows) {
    if (r.delivered_at || (r.role !== "ready" && r.role !== "declined")) continue;
    const since = r.staged_at ?? r.created_at;
    const due = since + FOLLOW_UP_DEFAULTS.pickup_days * DAY;
    if (due <= t && !hidden(r.id, "pickup")) out.push(base(r, "pickup", since, due));
  }

  const recs = await recommendationsFor(db, latestDelivered.map((r) => r.id));
  for (const r of latestDelivered) {
    const list = recs.get(r.id) ?? [];
    if (list.length) {
      const due = recommendationDue(list, r.delivered_at!)!;
      if (due <= t && !hidden(r.id, "recommendation")) out.push({ ...base(r, "recommendation", r.delivered_at!, due), recommendations: list });
    }
    if (r.role === "declined") continue; // bike devolvida sem serviço: o lembrete é o das recomendações
    const due = addMonths(r.delivered_at!, FOLLOW_UP_DEFAULTS.revision_months);
    if (due <= t && !hidden(r.id, "revision")) out.push(base(r, "revision", r.delivered_at!, due));
  }
  const order: FollowUpKind[] = ["pickup", "recommendation", "revision"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.due_at - b.due_at);
}

/** Data de retorno: a mais próxima marcada pelo técnico; sem data, o padrão a partir da entrega (null se ainda não entregue). */
export function recommendationDue(list: Recommendation[], deliveredAt: number | null) {
  const dated = list.map((r) => r.return_on).filter((d): d is string => !!d).sort();
  if (dated.length) return isoToMs(dated[0]);
  if (!deliveredAt) return null;
  return deliveredAt + (list.some((x) => x.level === "urgent") ? FOLLOW_UP_DEFAULTS.urgent_days : FOLLOW_UP_DEFAULTS.attention_days) * DAY;
}
/** 'AAAA-MM-DD' → meio-dia em Salvador (UTC-3), para a data não "voltar um dia" em nenhum fuso. */
const isoToMs = (iso: string) => Date.parse(`${iso}T12:00:00-03:00`);

/**
 * Aba Retornos: todo cliente com item em Atenção/Urgente (ou recusado) cuja bike não voltou depois daquela OS,
 * entregue ou ainda na oficina, com a data de retorno. Descartados saem; avisados continuam, com a data do aviso.
 */
export async function returns(db: D1Database, t = now()): Promise<ReturnItem[]> {
  const [orders, actions] = await db.batch([
    db.prepare(
      `SELECT o.id, o.number, o.customer_id, o.customer_name, o.customer_phone, o.bike_label, o.bike_id, o.created_at, o.delivered_at, c.role
       FROM orders o JOIN columns c ON c.id = o.column_id WHERE (o.created_at > ? OR o.delivered_at IS NULL) AND c.role IS NOT 'canceled'`
    ).bind(t - 3 * 365 * DAY),
    db.prepare("SELECT order_id, status, until, created_at FROM follow_ups WHERE kind = 'recommendation' ORDER BY created_at"),
  ]);
  const rows = orders.results as (Omit<Row, "staged_at">)[];
  const last = new Map<string, { status: FollowUpAction; until: number | null; created_at: number }>();
  const contact = new Map<string, number>();
  for (const a of actions.results as { order_id: string; status: FollowUpAction; until: number | null; created_at: number }[]) {
    last.set(a.order_id, a);
    if (a.status === "contacted") contact.set(a.order_id, a.created_at);
  }
  const newest = new Map<string, number>();
  const key = (r: { bike_id: string | null; id: string }) => r.bike_id ?? `o:${r.id}`;
  for (const r of rows) newest.set(key(r), Math.max(newest.get(key(r)) ?? 0, r.created_at));
  const latest = rows.filter((r) => newest.get(key(r)) === r.created_at);
  const lastService = new Map<string, number>();
  for (const r of rows) if (r.delivered_at) lastService.set(r.customer_id, Math.max(lastService.get(r.customer_id) ?? 0, r.delivered_at));
  const recs = await recommendationsFor(db, latest.map((r) => r.id));
  const out: ReturnItem[] = [];
  for (const r of latest) {
    const list = recs.get(r.id) ?? [];
    if (!list.length) continue;
    const a = last.get(r.id);
    if (a?.status === "dismissed" || (a?.status === "snoozed" && (a.until ?? 0) > t)) continue;
    out.push({
      kind: "recommendation", order_id: r.id, number: r.number, customer_name: r.customer_name, customer_phone: r.customer_phone, bike_label: r.bike_label,
      since: r.delivered_at ?? r.created_at, delivered: !!r.delivered_at, due_at: recommendationDue(list, r.delivered_at),
      dated: list.some((x) => !!x.return_on), recommendations: list, last_contact_at: contact.get(r.id) ?? null,
      last_service_at: lastService.get(r.customer_id) ?? null,
    });
  }
  // Atrasados e mais próximos primeiro; sem data por último
  return out.sort((a, b) => (a.due_at ?? Infinity) - (b.due_at ?? Infinity));
}

/** Aba Clientes: todos os clientes com o último serviço, pedidos e retornos pendentes. Quem está há mais tempo sem serviço vem primeiro. */
export async function customers(db: D1Database, t = now()): Promise<CustomerRow[]> {
  const [cs, os, bikes] = await db.batch([
    db.prepare("SELECT id, name, phone, email FROM customers"),
    db.prepare(`SELECT o.id, o.number, o.customer_id, o.created_at, o.delivered_at, c.role FROM orders o JOIN columns c ON c.id = o.column_id ORDER BY o.created_at`),
    db.prepare("SELECT customer_id, kind, brand, model, rim, color FROM bikes ORDER BY created_at"),
  ]);
  const ret = await returns(db, t);
  const retBy = new Map<string, number>();
  const orderCustomer = new Map<string, string>();
  const by = new Map<string, { orders: number; last: number | null; lastId: string; lastNumber: number; inShop: boolean }>();
  for (const o of os.results as { id: string; number: number; customer_id: string; created_at: number; delivered_at: number | null; role: string | null }[]) {
    orderCustomer.set(o.id, o.customer_id);
    const cur = by.get(o.customer_id) ?? { orders: 0, last: null, lastId: o.id, lastNumber: o.number, inShop: false };
    if (o.role === "canceled") { by.set(o.customer_id, cur); continue; }
    cur.orders += 1;
    cur.lastId = o.id; cur.lastNumber = o.number;
    if (o.delivered_at) cur.last = Math.max(cur.last ?? 0, o.delivered_at);
    else cur.inShop = true;
    by.set(o.customer_id, cur);
  }
  for (const r of ret) { const cid = orderCustomer.get(r.order_id); if (cid) retBy.set(cid, (retBy.get(cid) ?? 0) + r.recommendations.length); }
  const bikeBy = new Map<string, string[]>();
  for (const b of bikes.results as unknown as (BikeInput & { customer_id: string })[]) bikeBy.set(b.customer_id, [...(bikeBy.get(b.customer_id) ?? []), bikeLabel(b)]);
  const out: CustomerRow[] = [];
  for (const c of cs.results as { id: string; name: string; phone: string; email: string | null }[]) {
    const o = by.get(c.id);
    if (!o || !o.orders) continue;
    out.push({ id: c.id, name: c.name, phone: c.phone, email: c.email, bikes: bikeBy.get(c.id) ?? [], orders: o.orders, last_service_at: o.last,
      last_order_id: o.lastId, last_order_number: o.lastNumber, in_shop: o.inShop, returns: retBy.get(c.id) ?? 0 });
  }
  // Mais tempo sem serviço primeiro; quem nunca concluiu (ou está com a bike aqui) vai para o fim
  return out.sort((a, b) => (a.in_shop ? 1 : 0) - (b.in_shop ? 1 : 0) || (a.last_service_at ?? Infinity) - (b.last_service_at ?? Infinity));
}

const addMonths = (ms: number, n: number) => { const d = new Date(ms); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); };

export const followUpSchema = z.object({
  order_id: z.string().min(1),
  kind: z.enum(["revision", "recommendation", "pickup"]),
  action: z.enum(["contacted", "snoozed", "dismissed"]),
  days: z.number().int().min(1).max(365).optional(),
});

export async function recordFollowUp(db: D1Database, input: z.infer<typeof followUpSchema>, actor: string) {
  const ok = await db.prepare("SELECT 1 FROM orders WHERE id = ?").bind(input.order_id).first();
  if (!ok) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const until = input.action === "snoozed" ? t + (input.days ?? 30) * DAY
    : input.action === "contacted" && input.kind === "pickup" ? t + FOLLOW_UP_DEFAULTS.pickup_repeat_days * DAY : null;
  await db.prepare("INSERT INTO follow_ups (id, order_id, kind, status, until, actor, created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(uuid(), input.order_id, input.kind, input.action, until, actor, t).run();
  return { ok: true };
}

// ---------- Métricas

export async function metrics(db: D1Database, days: number, t = now()): Promise<Metrics> {
  const since = t - days * DAY;
  const [counts, quotes, delivered, pay, events, cols, top] = await db.batch([
    db.prepare("SELECT (SELECT COUNT(*) FROM orders WHERE created_at >= ?1) AS created, (SELECT COUNT(*) FROM orders WHERE delivered_at >= ?1) AS delivered").bind(since),
    db.prepare(
      `SELECT SUM(sent_at >= ?1) AS sent,
         SUM(status = 'approved' AND responded_at >= ?1 AND approved_cents >= total_cents) AS approved,
         SUM(status = 'approved' AND responded_at >= ?1 AND approved_cents < total_cents) AS partial,
         SUM(status = 'rejected' AND responded_at >= ?1) AS rejected
       FROM quotes`
    ).bind(since),
    db.prepare(`SELECT ${DUE_SQL} AS due, o.delivered_at, COALESCE(o.checkin_at, o.created_at) AS start FROM orders o WHERE o.delivered_at >= ?`).bind(since),
    db.prepare(`SELECT o.payment, ${DUE_SQL} AS due, c.role FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.payment IS NOT NULL OR ${DUE_SQL} > 0`),
    db.prepare(
      `SELECT e.order_id, e.data, e.created_at, o.created_at AS order_created FROM order_events e JOIN orders o ON o.id = e.order_id
       WHERE e.type = 'stage' AND e.order_id IN (SELECT order_id FROM order_events WHERE type = 'stage' AND created_at >= ?)
       ORDER BY e.order_id, e.created_at`
    ).bind(since),
    db.prepare("SELECT id, name, position FROM columns WHERE service_id IS NULL ORDER BY position"),
    db.prepare(
      `SELECT i.service_name AS name, COUNT(*) AS count FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.created_at >= ? GROUP BY i.service_name ORDER BY count DESC LIMIT 5`
    ).bind(since),
  ]);
  const c = counts.results[0] as { created: number; delivered: number };
  const q = quotes.results[0] as { sent: number | null; approved: number | null; partial: number | null; rejected: number | null };
  const answered = (q.approved ?? 0) + (q.partial ?? 0) + (q.rejected ?? 0);

  const dl = delivered.results as { due: number; delivered_at: number; start: number }[];
  const paid = dl.filter((d) => d.due > 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

  let received = 0, receivable = 0;
  for (const p of pay.results as { payment: string | null; due: number; role: string | null }[]) {
    const rec = parsePayment(p.payment);
    for (const e of rec?.entries ?? []) if (e.at >= since) received += e.kind === "refund" ? -e.amount_cents : e.amount_cents;
    if (p.role === "canceled") continue;
    const s = paymentSummary(p.due ?? 0, rec);
    if (s.balance_cents > 0) receivable += s.balance_cents;
  }

  // Tempo em cada etapa: do evento que entrou até o seguinte (o trecho em andamento não conta)
  const byName = new Map<string, number[]>();
  const evs = events.results as { order_id: string; data: string; created_at: number; order_created: number }[];
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const d = JSON.parse(e.data) as { from: string; to: string };
    const prev = evs[i - 1];
    if (!prev || prev.order_id !== e.order_id) {
      if (e.created_at >= since) push(byName, d.from, e.created_at - e.order_created); // etapa inicial, desde a criação
    }
    const next = evs[i + 1];
    if (next && next.order_id === e.order_id && next.created_at >= since) push(byName, d.to, next.created_at - e.created_at);
  }
  const stage_times: StageTime[] = (cols.results as { id: string; name: string }[]).flatMap((col) => {
    const xs = byName.get(col.name);
    return xs?.length ? [{ column_id: col.id, name: col.name, avg_hours: round1(avg(xs)! / 3_600_000), samples: xs.length }] : [];
  });

  const turn = avg(dl.map((d) => d.delivered_at - d.start));
  return {
    days,
    orders_created: c.created,
    orders_delivered: c.delivered,
    quotes_sent: q.sent ?? 0,
    quotes_approved: q.approved ?? 0,
    quotes_partial: q.partial ?? 0,
    quotes_declined: q.rejected ?? 0,
    approval_rate: answered ? ((q.approved ?? 0) + (q.partial ?? 0)) / answered : null,
    avg_ticket_cents: paid.length ? Math.round(avg(paid.map((d) => d.due))!) : null,
    received_cents: received,
    receivable_cents: receivable,
    avg_turnaround_hours: turn == null ? null : round1(turn / 3_600_000),
    stage_times,
    top_services: top.results as { name: string; count: number }[],
  };
}

const push = (m: Map<string, number[]>, k: string, v: number) => { if (v >= 0) m.set(k, [...(m.get(k) ?? []), v]); };
const round1 = (n: number) => Math.round(n * 10) / 10;

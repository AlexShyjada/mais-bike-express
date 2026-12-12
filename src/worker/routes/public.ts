/**
 * API pública (sem login): o formulário de pedido em /pedido usa estas rotas.
 *   GET  /api/public/services                 serviços publicados (versão em uso de cada um)
 *   GET  /api/public/services/:id/days        horários livres dos próximos dias (só serviços com agenda)
 *   POST /api/public/uploads                  foto da bike (fica órfã até o pedido ser enviado)
 *   POST /api/public/orders                   envia o pedido (e marca o horário, se houver)
 *   GET  /api/public/os/:token                página do cliente (/acompanhar?c=token): etapa e orçamentos
 *   POST /api/public/os/:token/quotes/:rev    o cliente aprova (tudo ou parte) ou recusa o orçamento
 *   GET  /api/public/os/:token/documento?tipo=entrada|os|relatorio|laudo   documentos da OS (sem as fotos da equipe)
 */
import { getCheckinItems } from "../settings";
import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  checkinRows, IMAGE_TYPES, OTHER_PREFIX, isOther, otherText, MAX_UPLOAD_BYTES, bikeLabel, parsePage, minToLabel, normalizePhone, visibleQuestions,
  type AddressValue, type Answer, type AnswerValue, type ColumnRole, type PublicDay, type PublicOrderResult, type PublicOs, type PublicService, type Question,
} from "../../shared/types";
import { addDays, assertSlot, availability, bookStatements, dayStart, isDate, isSlotTaken, localParts, type SlotService } from "../agenda";
import type { AppEnv } from "../env";
import { HttpError, isEmail, isUrl, now, parseBody, sha256, uuid } from "../http";
import { bikeSchema, eventStmt } from "./orders";
import { MAGIC, isImageType } from "../images";
import { StorageFullError, putFile, storageLimit } from "../storage";
import { notifyNewOrder, notifyQuoteResponse, notifyStage } from "../email/notify";
import { applyDecision, quotesStmt, toQuote, type QuoteRow } from "../quotes";
import { parseCheckin, parseDelivery } from "../intake";
import { docKind, renderDocument } from "../documents";
import { hasLaudo, parseDiagnosis, reportItems, reportSummary } from "../reports";
import { addressSchema, cleanLogistics, logisticsSchema, parseLogistics, pickupService, type PickupRow } from "../logistics";

export const publicApi = new Hono<AppEnv>();

const ORDERS_PER_HOUR = 5;
const UPLOADS_PER_HOUR = 40;
const HOUR = 3_600_000;

export type VersionRow = {
  service_id: string; slug: string; version_id: string; name: string; description: string; price_from_cents: number | null;
  scheduling_mode: "none" | "slot"; calendar_id: string | null; duration_min: number | null; slot_step_min: number;
  buffer_min: number; min_notice_hours: number; max_days_ahead: number; questions: string; appointment_kind: "service" | "pickup"; page: string;
  category_id: string | null;
};

export const VERSION_SELECT = `SELECT s.id AS service_id, s.slug, v.id AS version_id, v.name, v.description, v.price_from_cents,
  v.scheduling_mode, v.calendar_id, v.duration_min, v.slot_step_min, v.buffer_min, v.min_notice_hours, v.max_days_ahead, v.questions, v.appointment_kind, v.page, s.category_id
  FROM services s JOIN service_versions v ON v.id = s.current_version_id
  WHERE s.archived_at IS NULL AND v.published_at IS NOT NULL`;

export const toPublic = (r: VersionRow): PublicService => ({
  id: r.service_id, slug: r.slug, version_id: r.version_id, name: r.name, description: r.description,
  price_from_cents: r.price_from_cents, scheduling_mode: r.scheduling_mode, duration_min: r.duration_min, appointment_kind: r.appointment_kind,
  questions: JSON.parse(r.questions) as Question[], page: parsePage(r.page), category_id: r.category_id ?? null,
});

const slotService = (r: VersionRow): SlotService => ({
  calendar_id: r.calendar_id!, duration_min: r.duration_min!, slot_step_min: r.slot_step_min,
  buffer_min: r.buffer_min, min_notice_hours: r.min_notice_hours, max_days_ahead: r.max_days_ahead,
});

async function ipHash(c: Context<AppEnv>) {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  return sha256(ip + "|" + (c.env.SESSION_SECRET || c.env.ADMIN_PASSWORD || ""));
}

publicApi.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
});

publicApi.get("/services", async (c) => {
  const [svc, cats] = await c.env.DB.batch([
    c.env.DB.prepare(VERSION_SELECT + " ORDER BY s.position, v.name"),
    // Mesma ordem do site (/servicos): o formulário agrupa a lista por categoria
    c.env.DB.prepare("SELECT id, label FROM service_categories ORDER BY position, label"),
  ]);
  return c.json({
    services: (svc.results as VersionRow[]).map(toPublic), categories: cats.results as { id: string; label: string }[],
    limits: { max_upload_bytes: MAX_UPLOAD_BYTES, image_types: IMAGE_TYPES },
  });
});

publicApi.get("/services/:id/days", async (c) => {
  const row = await c.env.DB.prepare(VERSION_SELECT + " AND s.id = ?").bind(c.req.param("id")).first<VersionRow>();
  if (!row) throw new HttpError(404, "Serviço não encontrado.");
  if (row.scheduling_mode !== "slot") return c.json({ days: [] });
  const today = localParts(now()).date;
  const from = c.req.query("from");
  const start = from && isDate(from) && from > today ? from : today;
  const count = Math.min(Math.max(Number(c.req.query("days")) || 14, 1), 31);
  const days = await availability(c.env.DB, slotService(row), start, count);
  const out: PublicDay[] = days.map((d) => ({ date: d.date, weekday: d.weekday, slots: d.slots.map((s) => ({ start_min: s.start, label: minToLabel(s.start) })) }));
  return c.json({ days: out, last_date: addDays(today, row.max_days_ahead) });
});

publicApi.post("/uploads", async (c) => {
  const hash = await ipHash(c);
  const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM uploads WHERE ip_hash = ? AND created_at > ?").bind(hash, now() - HOUR).first<number>("n");
  if ((recent ?? 0) >= UPLOADS_PER_HOUR) throw new HttpError(429, "Muitas fotos enviadas agora. Tente de novo mais tarde.");
  // Corpo = a própria imagem (o site envia com XHR para mostrar o progresso)
  const type = (c.req.header("content-type") ?? "").split(";")[0].trim();
  const size = Number(c.req.header("content-length") ?? 0);
  const limit = storageLimit(c.env, MAX_UPLOAD_BYTES);
  const tooBig = `A imagem passa de ${Math.floor(limit / 1e6)} MB.`;
  if (size > limit) throw new HttpError(413, tooBig);
  if (!isImageType(type)) throw new HttpError(415, "Use JPG, PNG, WEBP ou GIF.");
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length) throw new HttpError(400, "Imagem vazia.");
  if (buf.length > limit) throw new HttpError(413, tooBig);
  if (!MAGIC[type](buf)) throw new HttpError(415, "O arquivo não parece ser uma imagem válida.");
  let filename = "";
  try { filename = decodeURIComponent(c.req.header("x-filename") ?? ""); } catch { /* nome inválido */ }
  const id = uuid();
  const key = await putFile(c.env, `uploads/${id}`, buf, type).catch((e) => {
    if (e instanceof StorageFullError) throw new HttpError(507, "No momento não conseguimos receber fotos. Siga sem elas: se precisar, a oficina pede pelo WhatsApp.");
    throw e;
  });
  await c.env.DB.prepare("INSERT INTO uploads (id, r2_key, content_type, size, filename, ip_hash, created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(id, key, type, buf.length, filename.slice(0, 120), hash, now()).run();
  return c.json({ id }, 201);
});

const orderSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(2, "Informe seu nome.").max(120),
    phone: z.string().trim().max(40),
    email: z.string().trim().max(160).default(""),
  }),
  bike: bikeSchema,
  service_version_id: z.string().min(1).max(64),
  /** Serviços a mais na mesma visita (sem horário próprio; as perguntas deles a oficina faz na entrada). */
  extra_service_version_ids: z.array(z.string().min(1).max(64)).max(5).default([]),
  answers: z.record(z.string(), z.unknown()).default({}),
  /** Respostas dos serviços a mais, por versão (cada um tem as suas perguntas). */
  extra_answers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  slot: z.object({ date: z.string(), start_min: z.number().int().min(0).max(24 * 60) }).nullable().optional(),
  /** Como a bike chega e volta. Com arrival "pickup", o slot é o da coleta. */
  logistics: logisticsSchema.optional(),
  website: z.string().optional(),
});

/** Valida e normaliza uma resposta. Lança 422 com o campo, para o site destacar a pergunta. */
function cleanAnswer(q: Question, raw: unknown): AnswerValue {
  const fail = (msg: string): never => {
    throw new HttpError(422, `${q.label}: ${msg}`, { fields: { [q.id]: msg } });
  };
  const empty = raw == null || raw === "" || (Array.isArray(raw) && !raw.length);
  if (empty) {
    if (q.required) fail("resposta obrigatória.");
    return null;
  }
  const str = (max: number) => {
    if (typeof raw !== "string" && typeof raw !== "number") fail("resposta inválida.");
    const s = String(raw).trim();
    if (s.length > max) fail(`use no máximo ${max} caracteres.`);
    if (!s && q.required) fail("resposta obrigatória.");
    return s || null;
  };
  const choices = q.config.choices ?? [];
  switch (q.type) {
    case "short_text": return str(300);
    case "long_text": return str(3000);
    case "single_choice":
    case "dropdown": {
      const s = str(OTHER_PREFIX.length + 200);
      if (s && q.config.allow_other && s === OTHER_PREFIX.trim()) fail("escreva sua resposta em Outro.");
      if (s && q.config.allow_other && isOther(s)) {
        if (!otherText(s).trim()) fail("escreva sua resposta em Outro.");
        return s;
      }
      if (s && (s.length > 200 || !choices.includes(s))) fail("escolha uma das opções.");
      return s;
    }
    case "multiple_choice": {
      const okItem = (x: unknown) => typeof x === "string" && (choices.includes(x) || (!!q.config.allow_other && isOther(x) && x.length <= OTHER_PREFIX.length + 200));
      if (!Array.isArray(raw) || raw.some((x) => !okItem(x)) || raw.filter(isOther).length > 1) fail("escolha entre as opções.");
      if ((raw as string[]).some((x) => isOther(x) && !otherText(x).trim())) fail("escreva sua resposta em Outro.");
      return [...new Set(raw as string[])];
    }
    case "date": {
      const s = str(10);
      if (s && !isDate(s)) fail("data inválida.");
      return s;
    }
    case "number": {
      const n = Number(raw);
      if (!Number.isFinite(n)) fail("informe um número.");
      return n;
    }
    case "email": {
      const s = str(160);
      if (s && !isEmail(s)) fail("e-mail inválido.");
      return s;
    }
    case "phone": {
      const s = str(40);
      if (s && !normalizePhone(s)) fail("telefone inválido. Use DDD + número.");
      return s && normalizePhone(s);
    }
    case "url": {
      const s = str(500);
      if (s && !isUrl(s)) fail("link inválido (comece com https://).");
      return s;
    }
    case "images": {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) fail("fotos inválidas.");
      const ids = [...new Set(raw as string[])];
      if (ids.length > (q.config.max_files ?? 5)) fail(`envie no máximo ${q.config.max_files ?? 5} fotos.`);
      return ids;
    }
    case "address": {
      const r = addressSchema.safeParse(raw);
      if (!r.success) fail(r.error.issues[0]?.message ?? "endereço inválido.");
      return r.data!;
    }
  }
}

/** Respostas válidas das perguntas visíveis. Com prefix, os erros apontam para "<serviço>:<pergunta>" (serviços a mais). */
function collectAnswers(questions: Question[], raw: Record<string, AnswerValue>, prefix?: string): Answer[] {
  const out: Answer[] = [];
  for (const q of visibleQuestions(questions, raw)) {
    const value = cleanAnswer(prefix ? { ...q, id: `${prefix}:${q.id}` } : q, raw[q.id]);
    out.push({ question_id: q.id, label: q.label, type: q.type, ...(q.config.choices && { choices: q.config.choices }), value });
  }
  return out;
}
const imageIds = (list: Answer[]) => list.filter((a) => a.type === "images").flatMap((a) => (a.value as string[] | null) ?? []);

publicApi.post("/orders", async (c) => {
  const body = await parseBody(c, orderSchema);
  if (body.website) return c.json({ number: 0, service_name: "", slot: null, slot_kind: null, logistics: parseLogistics(null) } satisfies PublicOrderResult, 201); // robô
  const db = c.env.DB;
  const t = now();
  const hash = await ipHash(c);

  const recent = await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE ip_hash = ? AND created_at > ?").bind(hash, t - HOUR).first<number>("n");
  if ((recent ?? 0) >= ORDERS_PER_HOUR) throw new HttpError(429, "Muitos pedidos enviados agora. Fale com a gente pelo WhatsApp.");

  const phone = normalizePhone(body.customer.phone);
  if (!phone) throw new HttpError(422, "WhatsApp inválido. Use DDD + número.", { fields: { phone: "inválido" } });
  // E-mail obrigatório: orçamento, aceite e garantia chegam por ele
  const email = body.customer.email;
  if (!email) throw new HttpError(422, "Informe seu e-mail.", { fields: { email: "obrigatório" } });
  if (!isEmail(email)) throw new HttpError(422, "E-mail inválido.", { fields: { email: "inválido" } });

  // Só a versão EM USO aceita pedidos novos (quem estava com a página aberta numa versão antiga recarrega)
  const row = await db.prepare(VERSION_SELECT + " AND v.id = ?").bind(body.service_version_id).first<VersionRow>();
  if (!row) throw new HttpError(409, "Este serviço mudou enquanto você preenchia. Recarregue a página.", { fields: { service: "desatualizado" } });
  const questions = JSON.parse(row.questions) as Question[];

  // Respostas: só as perguntas visíveis contam; as ocultas são descartadas
  const answers = collectAnswers(questions, body.answers as Record<string, AnswerValue>);
  const uploadIds = imageIds(answers);
  if (uploadIds.length) {
    const ok = await db.prepare(
      `SELECT COUNT(*) AS n FROM uploads WHERE order_id IS NULL AND id IN (${uploadIds.map(() => "?").join(",")})`
    ).bind(...uploadIds).first<number>("n");
    if (ok !== uploadIds.length) throw new HttpError(422, "Alguma foto expirou. Envie de novo.", { fields: { images: "expirada" } });
  }

  // Logística: como a bike chega e volta (a coleta usa a agenda do serviço de coleta)
  const legacyPickup = row.appointment_kind === "pickup"; // link antigo direto para o serviço "Coleta"
  const pickup: PickupRow | null = await pickupService(db);
  let logistics = cleanLogistics(body.logistics ?? logisticsSchema.parse({}), pickup);
  if (legacyPickup) {
    // Pedido feito direto no serviço "Coleta" (rascunho antigo): a logística sai das respostas, como na migração 0010
    const addrs = answers.filter((a) => a.type === "address" && a.value && typeof a.value === "object").map((a) => a.value as AddressValue);
    const delivers = answers.some((a) => typeof a.value === "string" && a.value.includes("entreguem"));
    logistics = {
      arrival: "pickup", return: delivers ? "delivery" : "shop", pickup_address: addrs[0] ?? null,
      delivery_address: delivers ? addrs[1] ?? addrs[0] ?? null : null,
      note: String(answers.filter((a) => a.type === "long_text" && a.value).at(-1)?.value ?? ""),
    };
  }

  // Horário: o da coleta (a gente busca) ou o do serviço (o cliente traz no horário)
  let slot: { date: string; start_min: number; userIds: string[] } | null = null;
  let slotCfg: { svc: SlotService; kind: "service" | "pickup"; durationMin: number; bufferMin: number } | null = null;
  if (logistics.arrival === "pickup" && !legacyPickup) {
    slotCfg = { svc: pickup!, kind: "pickup", durationMin: pickup!.duration_min!, bufferMin: pickup!.buffer_min };
  } else if (row.scheduling_mode === "slot") {
    slotCfg = { svc: slotService(row), kind: row.appointment_kind, durationMin: row.duration_min!, bufferMin: row.buffer_min };
  }
  if (slotCfg) {
    if (!body.slot || !isDate(body.slot.date)) throw new HttpError(422, slotCfg.kind === "pickup" ? "Escolha o horário da coleta." : "Escolha um horário.", { fields: { slot: "obrigatório" } });
    const days = await availability(db, slotCfg.svc, body.slot.date, 1, t);
    slot = { ...body.slot, userIds: assertSlot(days, body.slot.date, body.slot.start_min).userIds };
  }

  // Cliente (um por WhatsApp; atualiza nome e e-mail)
  const existing = await db.prepare("SELECT id FROM customers WHERE phone = ?").bind(phone).first<string>("id");
  const customerId = existing ?? uuid();
  // Serviços a mais na mesma visita: só os que não pedem horário próprio
  const extraIds = [...new Set(body.extra_service_version_ids)].filter((v) => v !== row.version_id);
  const extras: VersionRow[] = [];
  for (const vid of extraIds) {
    const x = await db.prepare(VERSION_SELECT + " AND v.id = ?").bind(vid).first<VersionRow>();
    if (!x) throw new HttpError(409, "Um dos serviços mudou enquanto você preenchia. Recarregue a página.", { fields: { service: "desatualizado" } });
    if (x.scheduling_mode === "slot" || x.service_id === row.service_id) continue;
    extras.push(x);
  }
  // Perguntas de cada serviço a mais (fotos delas também entram no pedido)
  const extraAnswers = extras.map((x) => {
    const list = collectAnswers(JSON.parse(x.questions) as Question[], (body.extra_answers[x.version_id] ?? {}) as Record<string, AnswerValue>, x.service_id);
    uploadIds.push(...imageIds(list));
    return list;
  });
  if (extraAnswers.some((l) => imageIds(l).length)) {
    const ok = await db.prepare(
      `SELECT COUNT(*) AS n FROM uploads WHERE order_id IS NULL AND id IN (${uploadIds.map(() => "?").join(",")})`
    ).bind(...uploadIds).first<number>("n");
    if (ok !== uploadIds.length) throw new HttpError(422, "Alguma foto expirou. Envie de novo.", { fields: { images: "expirada" } });
  }

  // Entra na etapa "analisar e contatar" (papel contact); sem ela, na primeira etapa do quadro da oficina
  const firstCol = await db.prepare("SELECT id FROM columns WHERE service_id IS NULL ORDER BY role = 'contact' DESC, position LIMIT 1").first<string>("id");
  if (!firstCol) throw new HttpError(500, "Nenhuma etapa configurada no quadro.");

  // Bike: reaproveita a do cliente se for a mesma (tipo + marca + modelo); senão cadastra
  const bike = { ...body.bike, kind_other: body.bike.kind === "outra" ? body.bike.kind_other : "" };
  if (bike.kind === "outra" && !bike.kind_other) throw new HttpError(422, "Escreva qual é o tipo da bike.", { fields: { bike_kind_other: "obrigatório" } });
  const found = existing
    ? await db.prepare(
        "SELECT id, kind, kind_other, brand, model, rim, color FROM bikes WHERE customer_id = ? AND kind = ? AND lower(kind_other) = lower(?) AND lower(brand) = lower(?) AND lower(model) = lower(?) ORDER BY updated_at DESC LIMIT 1"
      ).bind(customerId, bike.kind, bike.kind_other, bike.brand, bike.model).first<typeof bike & { id: string }>()
    : null;
  const sameBike = found?.id ?? null;
  const bikeId = sameBike ?? uuid();
  // Descrição com a grafia já cadastrada; aro e cor novos atualizam a bike
  const label = bikeLabel(found ? { ...found, rim: bike.rim || found.rim, color: bike.color || found.color } : bike);

  const orderId = uuid();
  const itemId = uuid();
  const name = body.customer.name;
  const firstName = name.split(/\s+/)[0];
  const base = [
    existing
      ? db.prepare("UPDATE customers SET name = ?, email = COALESCE(?, email), updated_at = ? WHERE id = ?").bind(name, email, t, customerId)
      : db.prepare("INSERT INTO customers (id, name, phone, email, created_at, updated_at) VALUES (?,?,?,?,?,?)").bind(customerId, name, phone, email, t, t),
    sameBike
      ? db.prepare("UPDATE bikes SET rim = CASE WHEN ? != '' THEN ? ELSE rim END, color = CASE WHEN ? != '' THEN ? ELSE color END, updated_at = ? WHERE id = ?")
          .bind(bike.rim, bike.rim, bike.color, bike.color, t, bikeId)
      : db.prepare("INSERT INTO bikes (id, customer_id, kind, kind_other, brand, model, rim, color, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .bind(bikeId, customerId, bike.kind, bike.kind_other, bike.brand, bike.model, bike.rim, bike.color, t, t),
    db.prepare(
      `INSERT INTO orders (id, number, customer_id, customer_name, customer_phone, customer_email, service_id, column_id, position, title, bike_id, bike_label, ip_hash, logistics, created_at, updated_at)
       SELECT ?, COALESCE(MAX(number), 1000) + 1, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MIN(position), 1) - 1 FROM orders WHERE column_id = ?), ?, ?, ?, ?, ?, ?, ? FROM orders`
    ).bind(orderId, customerId, name, phone, email, row.service_id, firstCol, firstCol, `${row.name}${extras.length ? ` +${extras.length}` : ""} · ${firstName}`, bikeId, label, hash,
      logistics.arrival === "shop" && logistics.return === "shop" ? null : JSON.stringify(logistics), t, t),
    eventStmt(db, orderId, "created", {}, "cliente", t),
    db.prepare(
      `INSERT INTO order_items (id, order_id, service_id, service_version_id, service_name, position, answers, price_cents, created_at)
       VALUES (?,?,?,?,?,0,?,?,?)`
    ).bind(itemId, orderId, row.service_id, row.version_id, row.name, JSON.stringify(answers), row.price_from_cents, t),
    ...extras.map((x, i) => db.prepare(
      `INSERT INTO order_items (id, order_id, service_id, service_version_id, service_name, position, answers, price_cents, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).bind(uuid(), orderId, x.service_id, x.version_id, x.name, i + 1, JSON.stringify(extraAnswers[i]), x.price_from_cents, t)),
    ...(uploadIds.length
      ? [db.prepare(`UPDATE uploads SET order_id = ? WHERE order_id IS NULL AND id IN (${uploadIds.map(() => "?").join(",")})`).bind(orderId, ...uploadIds)]
      : []),
  ];

  if (!slot) {
    await db.batch(base);
  } else {
    // Tenta cada profissional livre (o menos ocupado primeiro). A checagem de conflito roda dentro da transação.
    const cfg = slotCfg!;
    const startsAt = dayStart(slot.date) + slot.start_min * 60_000;
    const bufferEndsAt = startsAt + (cfg.durationMin + cfg.bufferMin) * 60_000;
    let booked = false;
    for (const userId of slot.userIds) {
      try {
        await db.batch([...base, ...bookStatements(db, { id: uuid(), orderItemId: itemId, calendarId: cfg.svc.calendar_id, kind: cfg.kind, startsAt, bufferEndsAt, userId, now: t })]);
        booked = true;
        break;
      } catch (e) {
        if (!isSlotTaken(e)) throw e;
      }
    }
    if (!booked) throw new HttpError(409, "Esse horário acabou de ser ocupado. Escolha outro.", { fields: { slot: "ocupado" } });
  }

  const number = await db.prepare("SELECT number FROM orders WHERE id = ?").bind(orderId).first<number>("number");
  c.executionCtx.waitUntil(notifyNewOrder(c.env, new URL(c.req.url).origin, orderId));
  return c.json({
    number: number!,
    service_name: [row.name, ...extras.map((x) => x.name)].join(" + "),
    slot: slot && { date: slot.date, start_min: slot.start_min, label: minToLabel(slot.start_min) },
    slot_kind: slotCfg?.kind ?? null,
    logistics,
  } satisfies PublicOrderResult, 201);
});

// ---------- Página do cliente: acompanhar a OS e responder ao orçamento

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

async function orderByToken(db: D1Database, token: string) {
  if (!TOKEN_RE.test(token)) throw new HttpError(404, "Link inválido ou expirado. Fale com a oficina pelo WhatsApp.");
  const o = await db.prepare(
    `SELECT o.id, o.number, o.customer_name, o.bike_label, o.created_at, o.checkin, o.delivery, o.logistics, o.diagnosis, c.name AS stage, c.role AS stage_role
     FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.access_token = ?`
  ).bind(token).first<{ id: string; number: number; customer_name: string; bike_label: string; created_at: number; checkin: string | null; delivery: string | null; logistics: string | null; diagnosis: string | null; stage: string; stage_role: ColumnRole | null }>();
  if (!o) throw new HttpError(404, "Link inválido ou expirado. Fale com a oficina pelo WhatsApp.");
  return o;
}

publicApi.get("/os/:token", async (c) => {
  const db = c.env.DB;
  const o = await orderByToken(db, c.req.param("token"));
  const [items, quotes, appts] = await db.batch([
    db.prepare("SELECT service_name FROM order_items WHERE order_id = ? ORDER BY position").bind(o.id),
    quotesStmt(db, o.id),
    db.prepare(
      `SELECT a.kind, a.starts_at FROM appointments a JOIN order_items i ON i.id = a.order_item_id
       WHERE i.order_id = ? AND a.kind IN ('pickup','delivery') AND a.status IN ('requested','confirmed','in_progress','done') ORDER BY a.starts_at`
    ).bind(o.id),
  ]);
  const lg = parseLogistics(o.logistics);
  const rItems = await reportItems(db, o.id);
  const apptAt = (k: string) => (appts.results as { kind: string; starts_at: number }[]).filter((a) => a.kind === k).at(-1)?.starts_at ?? null;
  const out: PublicOs = {
    number: o.number,
    first_name: o.customer_name.trim().split(/\s+/)[0] ?? "",
    bike_label: o.bike_label,
    services: (items.results as { service_name: string }[]).map((i) => i.service_name),
    stage: o.stage,
    stage_role: o.stage_role,
    created_at: o.created_at,
    quotes: (quotes.results as QuoteRow[]).filter((q) => q.status !== "superseded").map((q) => toQuote(q)),
    checkin: null,
    delivery: null,
    logistics: { arrival: lg.arrival, return: lg.return, pickup_at: apptAt("pickup"), delivery_at: apptAt("delivery") },
    report: reportSummary(rItems),
    laudo: hasLaudo(rItems, parseDiagnosis(o.diagnosis)),
  };
  const ck = parseCheckin(o.checkin);
  if (ck) {
    out.checkin = {
      at: ck.at,
      damages: checkinRows(await getCheckinItems(db), ck.items).filter((i) => i.status === "damage").map((i) => ({ label: i.label, note: i.note })),
      accessories: [...ck.accessories, ...(ck.other_accessories ? [ck.other_accessories] : [])],
    };
  }
  const dl = parseDelivery(o.delivery);
  if (dl) out.delivery = { at: dl.at, warranty_until: dl.warranty_until, warranty_days: dl.warranty_days };
  return c.json(out);
});

publicApi.get("/os/:token/documento", async (c) => {
  const o = await orderByToken(c.env.DB, c.req.param("token"));
  return c.html(await renderDocument(c.env.DB, o.id, docKind(c.req.query("tipo")), { photos: false }));
});

const publicDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  optional_ids: z.array(z.string().min(1).max(64)).max(60).default([]),
  note: z.string().trim().max(500).default(""),
});

publicApi.post("/os/:token/quotes/:revision", async (c) => {
  const body = await parseBody(c, publicDecisionSchema);
  const db = c.env.DB;
  const o = await orderByToken(db, c.req.param("token"));
  const revision = Number(c.req.param("revision"));
  if (!Number.isInteger(revision) || revision < 1) throw new HttpError(404, "Orçamento não encontrado.");
  const r = await applyDecision(db, o.id, revision, body, { channel: "link", actor: "cliente", enforceValidity: true });
  const origin = new URL(c.req.url).origin;
  c.executionCtx.waitUntil(notifyQuoteResponse(c.env, origin, o.id, r.quote));
  if (r.movedTo) c.executionCtx.waitUntil(notifyStage(c.env, origin, o.id, r.movedTo));
  return c.json({ ok: true, quote: r.quote });
});

/**
 * Serviços e versões (painel). Publicar cria uma versão nova e imutável; pedidos antigos continuam
 * apontando para a versão que usaram. Editar = mexer no RASCUNHO (no máximo um por serviço).
 *   GET    /api/services                 lista
 *   POST   /api/services                 novo serviço (nasce como rascunho)
 *   PUT    /api/services/order           ordem no site
 *   GET    /api/services/:id             serviço + versão publicada + rascunho
 *   PUT    /api/services/:id/draft       salva o rascunho (cria a partir da publicada, se não houver)
 *   DELETE /api/services/:id/draft       descarta o rascunho
 *   POST   /api/services/:id/publish     publica o rascunho
 *   PUT    /api/services/:id/category    muda a categoria na hora (não é versionada)
 *   POST   /api/services/:id/archive     some do site (continua nos pedidos)  · /unarchive volta
 *   GET    /api/calendars                agendas (para o editor)
 */
import { Hono } from "hono";
import { z } from "zod";
import { parsePage, type Question, type ServiceAdmin, type ServiceSummary, type ServiceVersion } from "../../shared/types";
import type { AppEnv } from "../env";
import { HttpError, now, parseBody, slugify, uuid } from "../http";
import { pageSchema, questionSchema } from "../schemas";

export const services = new Hono<AppEnv>();
export const calendars = new Hono<AppEnv>();

calendars.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name FROM calendars ORDER BY name").all();
  return c.json(results);
});

const parseChecklist = (s: string | undefined) => { try { const l = JSON.parse(s ?? "[]"); return Array.isArray(l) ? (l as string[]) : []; } catch { return []; } };
type VRow = Omit<ServiceVersion, "questions" | "page" | "checklist"> & { questions: string; page: string; checklist?: string };
const toVersion = (r: VRow | null): ServiceVersion | null =>
  (r ? { ...r, questions: JSON.parse(r.questions) as Question[], page: parsePage(r.page), checklist: parseChecklist(r.checklist) } : null);

services.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.slug, s.position, s.archived_at, s.current_version_id,
       v.name AS published_name, v.version AS published_version, v.published_at, v.scheduling_mode,
       d.name AS draft_name, d.id AS draft_id, COALESCE(v.page, d.page) AS page,
       (SELECT COUNT(*) FROM order_items i WHERE i.service_id = s.id) AS order_count
     FROM services s
     LEFT JOIN service_versions v ON v.id = s.current_version_id
     LEFT JOIN service_versions d ON d.service_id = s.id AND d.published_at IS NULL
     ORDER BY s.archived_at IS NOT NULL, s.position, COALESCE(v.name, d.name)`
  ).all<Record<string, unknown>>();
  const out: ServiceSummary[] = results.map((r) => ({
    id: r.id as string, slug: r.slug as string, position: r.position as number, archived: r.archived_at != null,
    name: (r.published_name ?? r.draft_name ?? "Sem nome") as string,
    published_version: (r.published_version as number) ?? null, scheduling_mode: (r.scheduling_mode as "none" | "slot") ?? null,
    has_draft: r.draft_id != null, order_count: r.order_count as number,
    photo: parsePage(r.page as string | null).photo,
  }));
  return c.json(out);
});

services.post("/", async (c) => {
  const { name } = await parseBody(c, z.object({ name: z.string().trim().min(2, "Dê um nome ao serviço.").max(80) }));
  const db = c.env.DB;
  const id = uuid();
  let slug = slugify(name);
  if (await db.prepare("SELECT 1 FROM services WHERE slug = ?").bind(slug).first()) slug = `${slug}-${id.slice(0, 4)}`;
  const t = now();
  const max = await db.prepare("SELECT COALESCE(MAX(position), -1) AS m FROM services").first<number>("m");
  await db.batch([
    db.prepare(`INSERT INTO services (id, slug, position, category_id, created_at, updated_at)
      VALUES (?,?,?,(SELECT id FROM service_categories ORDER BY position, label LIMIT 1),?,?)`).bind(id, slug, (max ?? -1) + 1, t, t),
    db.prepare("INSERT INTO service_versions (id, service_id, version, name, created_at) VALUES (?,?,1,?,?)").bind(uuid(), id, name, t),
  ]);
  return c.json({ id }, 201);
});

services.put("/order", async (c) => {
  const { order } = await parseBody(c, z.object({ order: z.array(z.string()).max(200) }));
  await c.env.DB.batch(order.map((id, i) => c.env.DB.prepare("UPDATE services SET position = ? WHERE id = ?").bind(i, id)));
  return c.json({ ok: true });
});

async function load(db: D1Database, id: string): Promise<ServiceAdmin> {
  const s = await db.prepare("SELECT * FROM services WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!s) throw new HttpError(404, "Serviço não encontrado.");
  const [pub, draft, count] = await db.batch([
    db.prepare("SELECT * FROM service_versions WHERE id = ?").bind(s.current_version_id ?? ""),
    db.prepare("SELECT * FROM service_versions WHERE service_id = ? AND published_at IS NULL").bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM order_items WHERE service_id = ?").bind(id),
  ]);
  return {
    id, slug: s.slug as string, archived: s.archived_at != null,
    published: toVersion((pub.results[0] as VRow) ?? null),
    draft: toVersion((draft.results[0] as VRow) ?? null),
    order_count: (count.results[0] as { n: number }).n,
    category_id: (s.category_id as string | null) ?? null,
  };
}

services.get("/:id", async (c) => c.json(await load(c.env.DB, c.req.param("id"))));

services.put("/:id/category", async (c) => {
  const { category_id } = await parseBody(c, z.object({ category_id: z.string().min(1) }));
  const db = c.env.DB;
  if (!(await db.prepare("SELECT 1 FROM service_categories WHERE id = ?").bind(category_id).first())) throw new HttpError(422, "Categoria não encontrada.");
  const r = await db.prepare("UPDATE services SET category_id = ?, updated_at = ? WHERE id = ?").bind(category_id, now(), c.req.param("id")).run();
  if (!r.meta.changes) throw new HttpError(404, "Serviço não encontrado.");
  return c.json(await load(db, c.req.param("id")));
});

const minutes = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label}: informe um número.` }).int(`${label}: use número inteiro.`).min(min, `${label}: mínimo ${min}.`).max(max, `${label}: máximo ${max}.`);

const draftSchema = z
  .object({
    name: z.string().trim().min(2, "Dê um nome ao serviço.").max(80),
    description: z.string().trim().max(400).default(""),
    price_from_cents: z.number().int().min(0).max(100_000_000).nullable().default(null),
    scheduling_mode: z.enum(["none", "slot"]),
    appointment_kind: z.enum(["service", "pickup"]).default("service"),
    report_kind: z.enum(["report", "laudo"]).default("report"),
    calendar_id: z.string().nullable().default(null),
    duration_min: minutes("Duração", 5, 12 * 60).nullable().default(null),
    slot_step_min: minutes("Intervalo entre horários", 5, 240).default(30),
    buffer_min: minutes("Folga depois", 0, 240).default(0),
    min_notice_hours: minutes("Antecedência mínima", 0, 24 * 30).default(0),
    max_days_ahead: minutes("Dias à frente", 1, 365).default(30),
    questions: z.array(questionSchema).max(60),
    page: pageSchema,
    checklist: z.array(z.string().trim().max(160)).max(40).default([]).transform((l) => [...new Set(l.filter(Boolean))]),
  })
  .superRefine((d, ctx) => {
    if (d.scheduling_mode === "slot") {
      if (!d.calendar_id) ctx.addIssue({ code: "custom", message: "Escolha a agenda do serviço." });
      if (!d.duration_min) ctx.addIssue({ code: "custom", message: "Informe quanto tempo cada atendimento ocupa." });
    }
    // Condições: só podem olhar para perguntas ANTERIORES de escolha, e com opções que existem
    const seen = new Map<string, Question>();
    d.questions.forEach((q, i) => {
      if (seen.has(q.id)) ctx.addIssue({ code: "custom", message: `Pergunta ${i + 1}: id repetido.` });
      if (q.show_if) {
        const ref = seen.get(q.show_if.question_id);
        if (!ref) ctx.addIssue({ code: "custom", message: `“${q.label}”: a condição precisa apontar para uma pergunta anterior.` });
        else if (!ref.config.choices?.length) ctx.addIssue({ code: "custom", message: `“${q.label}”: a condição só funciona com perguntas de escolha.` });
        else if (q.show_if.equals.some((v) => !ref.config.choices!.includes(v)))
          ctx.addIssue({ code: "custom", message: `“${q.label}”: a condição usa uma opção que não existe mais em “${ref.label}”.` });
      }
      seen.set(q.id, q as Question);
    });
  });

services.put("/:id/draft", async (c) => {
  const d = await parseBody(c, draftSchema);
  const db = c.env.DB;
  const id = c.req.param("id");
  const svc = await load(db, id);
  if (d.calendar_id && !(await db.prepare("SELECT 1 FROM calendars WHERE id = ?").bind(d.calendar_id).first())) throw new HttpError(422, "Agenda não encontrada.");
  const slot = d.scheduling_mode === "slot";
  const vals = [
    d.name, d.description, d.price_from_cents, d.scheduling_mode, slot ? d.appointment_kind : "service", slot ? d.calendar_id : null,
    slot ? d.duration_min : null, d.slot_step_min, d.buffer_min, d.min_notice_hours, d.max_days_ahead, JSON.stringify(d.questions),
    JSON.stringify(d.page), d.report_kind, JSON.stringify(d.checklist),
  ];
  const cols = "name = ?, description = ?, price_from_cents = ?, scheduling_mode = ?, appointment_kind = ?, calendar_id = ?, duration_min = ?, slot_step_min = ?, buffer_min = ?, min_notice_hours = ?, max_days_ahead = ?, questions = ?, page = ?, report_kind = ?, checklist = ?";
  if (svc.draft) {
    await db.prepare(`UPDATE service_versions SET ${cols} WHERE id = ? AND published_at IS NULL`).bind(...vals, svc.draft.id).run();
  } else {
    const next = ((await db.prepare("SELECT MAX(version) AS m FROM service_versions WHERE service_id = ?").bind(id).first<number>("m")) ?? 0) + 1;
    await db.prepare(
      `INSERT INTO service_versions (id, service_id, version, name, description, price_from_cents, scheduling_mode, appointment_kind, calendar_id,
         duration_min, slot_step_min, buffer_min, min_notice_hours, max_days_ahead, questions, page, report_kind, checklist, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(uuid(), id, next, ...vals, now()).run();
  }
  await db.prepare("UPDATE services SET updated_at = ? WHERE id = ?").bind(now(), id).run();
  return c.json(await load(db, id));
});

services.delete("/:id/draft", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const svc = await load(db, id);
  if (!svc.draft) return c.json(svc);
  if (!svc.published) throw new HttpError(409, "Este serviço nunca foi publicado: arquive-o em vez de descartar o rascunho.");
  await db.prepare("DELETE FROM service_versions WHERE id = ? AND published_at IS NULL").bind(svc.draft.id).run();
  return c.json(await load(db, id));
});

services.post("/:id/publish", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const svc = await load(db, id);
  if (!svc.draft) throw new HttpError(409, "Não há rascunho para publicar.");
  // Revalida (o rascunho pode ter sido salvo antes de uma regra nova)
  const check = draftSchema.safeParse(svc.draft);
  if (!check.success) throw new HttpError(422, check.error.issues[0]?.message ?? "Rascunho inválido.");
  if ((svc.draft.appointment_kind !== "pickup" || svc.draft.scheduling_mode !== "slot") && (await isOnlyPickup(db, id))) throw new HttpError(409, COLETA_FIXA);
  const t = now();
  await db.batch([
    db.prepare("UPDATE service_versions SET published_at = ? WHERE id = ? AND published_at IS NULL").bind(t, svc.draft.id),
    db.prepare("UPDATE services SET current_version_id = ?, updated_at = ? WHERE id = ?").bind(svc.draft.id, t, id),
  ]);
  return c.json(await load(db, id));
});

/** A coleta é pergunta fixa do formulário: o serviço que a configura não pode sair do ar sem outro no lugar. */
const COLETA_FIXA = "A pergunta “Deseja contratar a coleta da bike?” é fixa no formulário e usa este serviço (agenda, duração e taxa). Para trocar, publique outro serviço do tipo coleta antes.";
async function isOnlyPickup(db: D1Database, id: string) {
  const rows = await db.prepare(
    `SELECT s.id FROM services s JOIN service_versions v ON v.id = s.current_version_id
     WHERE s.archived_at IS NULL AND v.published_at IS NOT NULL AND v.appointment_kind = 'pickup' AND v.scheduling_mode = 'slot'`
  ).all<{ id: string }>();
  return rows.results.length === 1 && rows.results[0].id === id;
}

services.post("/:id/archive", async (c) => {
  if (await isOnlyPickup(c.env.DB, c.req.param("id"))) throw new HttpError(409, COLETA_FIXA);
  const r = await c.env.DB.prepare("UPDATE services SET archived_at = ?, updated_at = ? WHERE id = ?").bind(now(), now(), c.req.param("id")).run();
  if (!r.meta.changes) throw new HttpError(404, "Serviço não encontrado.");
  return c.json(await load(c.env.DB, c.req.param("id")));
});
services.post("/:id/unarchive", async (c) => {
  const r = await c.env.DB.prepare("UPDATE services SET archived_at = NULL, updated_at = ? WHERE id = ?").bind(now(), c.req.param("id")).run();
  if (!r.meta.changes) throw new HttpError(404, "Serviço não encontrado.");
  return c.json(await load(c.env.DB, c.req.param("id")));
});

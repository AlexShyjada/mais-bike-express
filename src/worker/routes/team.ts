/**
 * Agenda e equipe (painel):
 *   GET    /api/agenda?calendar=&from=AAAA-MM-DD&days=1..14   compromissos + escala + folgas por dia
 *   GET    /api/team                    profissionais, escalas, folgas futuras, feriados futuros
 *   POST   /api/team                    novo profissional
 *   PATCH  /api/team/:id                nome, função, ativo
 *   PUT    /api/team/:id/schedule       troca a escala semanal de uma agenda
 *   POST   /api/team/:id/time-off       folga (avisa quantos compromissos caem nela)
 *   DELETE /api/time-off/:id
 *   POST   /api/exceptions              feriado ou horário especial
 *   DELETE /api/exceptions/:id
 */
import { type Context, Hono } from "hono";
import { z } from "zod";
import { canManageTeam, addressText, type AddressValue, type AgendaAppointment, type AgendaDay, type AgendaView, type Answer, type MinRange, type ScheduleException, type StaffMember, type StaffRole, type TeamData, type TimeOff } from "../../shared/types";
import { parseLogistics } from "../logistics";
import type { AppEnv } from "../env";
import { addDays, dayStart, isDate, localParts, weekdayOf } from "../agenda";
import { HttpError, now, parseBody, uuid } from "../http";
import { mailEnabled } from "../email/brevo";
import { issuePasswordLink, requireOwner } from "./auth";

export const agenda = new Hono<AppEnv>();
export const team = new Hono<AppEnv>();
export const timeOff = new Hono<AppEnv>();
export const exceptions = new Hono<AppEnv>();

const ROLES = ["owner", "staff", "mechanic", "courier"] as const;
const SHOWN = "('requested','confirmed','in_progress','done','no_show')";
const ACTIVE = "('requested','confirmed','in_progress')";
const DAY_MIN = 24 * 60;

agenda.get("/", async (c) => {
  const db = c.env.DB;
  const cal = c.req.query("calendar") ?? "";
  const from = c.req.query("from") ?? localParts(now()).date;
  const days = Math.min(14, Math.max(1, Number(c.req.query("days") ?? 1) || 1));
  if (!isDate(from)) throw new HttpError(422, "Data inválida.");
  const calRow = await db.prepare("SELECT id FROM calendars WHERE id = ?").bind(cal).first();
  if (!calRow) throw new HttpError(404, "Agenda não encontrada.");
  const to = addDays(from, days);
  const rs = dayStart(from), re = dayStart(to);

  const [hours, exc, sched, staffRows, off, appts] = await db.batch([
    db.prepare("SELECT weekday, opens_min, closes_min FROM business_hours WHERE calendar_id = ?").bind(cal),
    db.prepare("SELECT date, opens_min, closes_min, reason FROM schedule_exceptions WHERE (calendar_id = ? OR calendar_id IS NULL) AND date >= ? AND date < ?").bind(cal, from, to),
    db.prepare("SELECT user_id, weekday, starts_min, ends_min FROM staff_schedules WHERE calendar_id = ?").bind(cal),
    db.prepare(
      `SELECT u.id, u.name, u.role FROM users u
       WHERE u.active = 1 AND EXISTS (SELECT 1 FROM staff_schedules s WHERE s.user_id = u.id AND s.calendar_id = ?)
       ORDER BY u.name`
    ).bind(cal),
    db.prepare("SELECT user_id, starts_at, ends_at, reason FROM staff_time_off WHERE starts_at < ? AND ends_at > ?").bind(re, rs),
    // Tudo que ocupa alguém desta agenda (mesmo marcado em outra) + o que foi marcado nesta agenda
    db.prepare(
      `SELECT a.id, a.kind, a.status, a.calendar_id, a.starts_at, a.ends_at, a.user_id,
         o.id AS order_id, o.number AS order_number, o.customer_name, o.logistics, i.service_name, i.answers
       FROM appointments a JOIN order_items i ON i.id = a.order_item_id JOIN orders o ON o.id = i.order_id
       WHERE a.status IN ${SHOWN} AND a.starts_at < ? AND a.ends_at > ?
         AND (a.calendar_id = ? OR a.user_id IN (SELECT user_id FROM staff_schedules WHERE calendar_id = ?))
       ORDER BY a.starts_at`
    ).bind(re, rs, cal, cal),
  ]);
  type H = { weekday: number; opens_min: number; closes_min: number };
  type E = { date: string; opens_min: number | null; closes_min: number | null; reason: string };
  type S = { user_id: string; weekday: number; starts_min: number; ends_min: number };
  type O = { user_id: string; starts_at: number; ends_at: number; reason: string };

  const staff = staffRows.results as { id: string; name: string; role: StaffRole }[];
  const out: AgendaDay[] = [];
  for (let date = from; date < to; date = addDays(date, 1)) {
    const weekday = weekdayOf(date);
    const base = dayStart(date);
    const e = (exc.results as E[]).filter((x) => x.date === date);
    let dayHours: MinRange[] = (hours.results as H[]).filter((h) => h.weekday === weekday).map((h) => ({ start: h.opens_min, end: h.closes_min }));
    if (e.length) dayHours = e.some((x) => x.opens_min == null) ? [] : e.map((x) => ({ start: x.opens_min!, end: x.closes_min! }));
    out.push({
      date, weekday, hours: dayHours,
      exception: e.length ? (e.map((x) => x.reason).filter(Boolean).join(", ") || (dayHours.length ? "Horário especial" : "Fechado")) : null,
      staff: staff.map((u) => ({
        user_id: u.id,
        shifts: (sched.results as S[]).filter((s) => s.user_id === u.id && s.weekday === weekday).map((s) => ({ start: s.starts_min, end: s.ends_min })),
        off: (off.results as O[]).filter((o) => o.user_id === u.id).map((o) => ({
          start: Math.max(0, Math.round((o.starts_at - base) / 60_000)),
          end: Math.min(DAY_MIN, Math.round((o.ends_at - base) / 60_000)),
          reason: o.reason,
        })).filter((r) => r.end > r.start),
      })),
    });
  }
  const view: AgendaView = {
    calendar_id: cal, days: out, staff,
    appointments: (appts.results as Record<string, unknown>[]).map((r) => {
      const answers = JSON.parse((r.answers as string) || "[]") as Answer[];
      const found = answers.find((a) => a.type === "address" && a.value && typeof a.value === "object");
      // Coleta e entrega: o endereço vem da logística da OS
      const lg = parseLogistics(r.logistics);
      const addr = (r.kind === "pickup" ? lg.pickup_address : r.kind === "delivery" ? lg.delivery_address : null) ?? (found ? (found.value as AddressValue) : null);
      return {
        id: r.id, order_id: r.order_id, order_number: r.order_number, customer_name: r.customer_name, service_name: r.service_name,
        district: addr?.district ?? null, address: addressText(addr) || null,
        kind: r.kind, status: r.status, calendar_id: r.calendar_id, starts_at: r.starts_at, ends_at: r.ends_at, user_id: r.user_id,
      } as AgendaAppointment;
    }),
  };
  return c.json(view);
});

// ---------- Equipe
team.get("/", async (c) => {
  const db = c.env.DB;
  const t = now();
  const today = localParts(t).date;
  const [users, sched, off, exc, cals] = await db.batch([
    db.prepare(
      `SELECT u.id, u.name, u.role, u.active, u.email, u.platform_admin, u.password_hash IS NOT NULL AS has_password, u.last_login_at,
         EXISTS (SELECT 1 FROM password_tokens t WHERE t.user_id = u.id AND t.purpose = 'invite' AND t.used_at IS NULL AND t.expires_at > ?1) AS invited
       FROM users u ORDER BY u.active DESC, u.name`
    ).bind(t),
    db.prepare("SELECT user_id, calendar_id, weekday, starts_min, ends_min FROM staff_schedules ORDER BY weekday, starts_min"),
    db.prepare("SELECT id, user_id, starts_at, ends_at, reason FROM staff_time_off WHERE ends_at > ? ORDER BY starts_at").bind(t),
    db.prepare("SELECT id, calendar_id, date, opens_min, closes_min, reason FROM schedule_exceptions WHERE date >= ? ORDER BY date").bind(today),
    db.prepare("SELECT id, name FROM calendars ORDER BY name"),
  ]);
  type S = { user_id: string; calendar_id: string; weekday: number; starts_min: number; ends_min: number };
  const data: TeamData = {
    staff: (users.results as { id: string; name: string; role: StaffRole; active: number; email: string; platform_admin: number; has_password: number; last_login_at: number | null; invited: number }[]).map((u) => {
      const schedules: StaffMember["schedules"] = {};
      for (const s of (sched.results as S[]).filter((s) => s.user_id === u.id)) {
        (schedules[s.calendar_id] ??= []).push({ weekday: s.weekday, starts_min: s.starts_min, ends_min: s.ends_min });
      }
      const access: StaffMember["access"] = {
        email: u.email.endsWith(".invalid") ? null : u.email,
        status: u.has_password ? "active" : u.invited ? "invited" : "none",
        last_login_at: u.last_login_at,
      };
      return { id: u.id, name: u.name, role: u.role, active: !!u.active, admin: !!u.platform_admin, access, schedules, time_off: (off.results as TimeOff[]).filter((o) => o.user_id === u.id) };
    }),
    exceptions: exc.results as ScheduleException[],
    calendars: cals.results as { id: string; name: string }[],
  };
  return c.json(data);
});

const name = z.string().trim().min(1, "Informe o nome.").max(80);
const emailField = z.string().trim().toLowerCase().email("Digite um e-mail válido.").max(200);
const deliver = z.enum(["email", "link"]).default("email");

async function emailTaken(db: D1Database, email: string, id: string) {
  const taken = await db.prepare("SELECT id FROM users WHERE email = ? AND id <> ?").bind(email, id).first();
  if (taken) throw new HttpError(409, "Este e-mail já é de outra pessoa da equipe.", { fields: { email: "Este e-mail já é de outra pessoa da equipe." } });
}
const isManager = (c: Context<AppEnv>) => canManageTeam(c.get("user"));
/** Conta de Adm Master só é alterada por outro Adm Master. */
function guardAdmin(c: Context<AppEnv>, target: { platform_admin: number }) {
  if (target.platform_admin && !c.get("user").admin) throw new HttpError(403, "Só o Adm Master pode alterar a conta de Adm Master.");
}

/** Novo funcionário. Com e-mail e invite, já sai o convite de acesso (só o dono pode). */
team.post("/", async (c) => {
  const b = await parseBody(c, z.object({
    name, role: z.enum(ROLES),
    email: z.union([emailField, z.literal("")]).optional(),
    invite: deliver.optional(),
  }));
  if ((b.email || b.invite || b.role === "owner") && !isManager(c)) throw new HttpError(403, "Só o Adm Master ou o dono(a) pode dar acesso ao painel.");
  if (b.invite && !b.email) throw new HttpError(422, "Informe o e-mail para mandar o convite.", { fields: { email: "Informe o e-mail para mandar o convite." } });
  const db = c.env.DB;
  const id = uuid();
  const t = now();
  if (b.email) await emailTaken(db, b.email, id);
  // E-mail é obrigatório no banco; quem não usa o painel ganha um endereço interno inválido
  await db.prepare("INSERT INTO users (id, name, email, password_hash, role, active, created_at, updated_at) VALUES (?,?,?,NULL,?,1,?,?)")
    .bind(id, b.name, b.email || `${id}@sem-acesso.invalid`, b.role, t, t).run();
  if (!b.invite) return c.json({ id }, 201);
  const r = await issuePasswordLink(c.env, c.req.url, { id, name: b.name, email: b.email! }, "invite", { invitedBy: c.get("user").name, deliver: b.invite, maxPerHour: 10 });
  return c.json({ id, sent: r.sent, link: r.link, hours: r.hours, mail: mailEnabled(c.env) }, 201);
});

team.patch("/:id", async (c) => {
  const b = await parseBody(c, z.object({
    name: name.optional(), role: z.enum(ROLES).optional(), active: z.boolean().optional(),
    email: z.union([emailField, z.literal("")]).optional(),
  }));
  const db = c.env.DB;
  const id = c.req.param("id");
  const me = c.get("user");
  const target = await db.prepare("SELECT role, email, active, platform_admin, password_hash IS NOT NULL AS has_password FROM users WHERE id = ?")
    .bind(id).first<{ role: StaffRole; email: string; active: number; platform_admin: number; has_password: number }>();
  if (!target) throw new HttpError(404, "Profissional não encontrado.");
  guardAdmin(c, target);
  const roleChange = b.role !== undefined && b.role !== target.role;
  const activeChange = b.active !== undefined && b.active !== !!target.active;
  const emailChange = b.email !== undefined && b.email !== (target.email.endsWith(".invalid") ? "" : target.email);
  // Quem tem acesso ao painel, função de dono e e-mail: só o dono mexe
  if ((roleChange && (b.role === "owner" || target.role === "owner" || target.has_password)) || emailChange || (activeChange && target.has_password)) {
    if (!isManager(c)) throw new HttpError(403, "Só o Adm Master ou o dono(a) pode mudar acesso, função ou e-mail de quem entra no painel.");
  }
  if (id === me.id && (b.active === false || (roleChange && !me.admin && b.role !== "owner"))) {
    throw new HttpError(422, "Você não pode desativar nem tirar a função de dono(a) da sua própria conta.");
  }
  if (emailChange && b.email === "" && target.has_password) throw new HttpError(422, "Quem acessa o painel precisa de e-mail. Tire o acesso antes.");
  if (emailChange && b.email) await emailTaken(db, b.email, id);
  const sets: string[] = [], vals: unknown[] = [];
  if (b.name !== undefined) { sets.push("name = ?"); vals.push(b.name); }
  if (b.role !== undefined) { sets.push("role = ?"); vals.push(b.role); }
  if (b.active !== undefined) { sets.push("active = ?"); vals.push(b.active ? 1 : 0); }
  if (emailChange) { sets.push("email = ?"); vals.push(b.email || `${id}@sem-acesso.invalid`); }
  if (!sets.length) return c.json({ ok: true });
  await db.prepare(`UPDATE users SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).bind(...vals, now(), id).run();
  let upcoming = 0;
  if (b.active === false) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE user_id = ? AND status IN ${ACTIVE} AND ends_at > ?`).bind(id, now()).first<{ n: number }>();
    upcoming = row?.n ?? 0;
  }
  return c.json({ ok: true, upcoming });
});

// ---------- Acesso ao painel (só o dono): convite, link de redefinição, tirar acesso
team.post("/:id/access", requireOwner, async (c) => {
  const b = await parseBody(c, z.object({ email: emailField, deliver }));
  const db = c.env.DB;
  const id = c.req.param("id");
  const user = await db.prepare("SELECT id, name, active, platform_admin, password_hash IS NOT NULL AS has_password FROM users WHERE id = ?")
    .bind(id).first<{ id: string; name: string; active: number; platform_admin: number; has_password: number }>();
  if (!user) throw new HttpError(404, "Profissional não encontrado.");
  guardAdmin(c, user);
  if (!user.active) throw new HttpError(422, "Reative o funcionário antes de liberar o acesso.");
  if (user.has_password) throw new HttpError(409, "Esta pessoa já tem acesso. Use “Redefinir senha”.");
  await emailTaken(db, b.email, id);
  await db.prepare("UPDATE users SET email = ?, updated_at = ? WHERE id = ?").bind(b.email, now(), id).run();
  const r = await issuePasswordLink(c.env, c.req.url, { id, name: user.name, email: b.email }, "invite", { invitedBy: c.get("user").name, deliver: b.deliver, maxPerHour: 10 });
  if (r.limited) throw new HttpError(429, "Já foram 10 links para esta pessoa na última hora. Tente de novo mais tarde.");
  return c.json({ sent: r.sent, link: r.link, hours: r.hours, mail: mailEnabled(c.env) });
});

team.post("/:id/reset", requireOwner, async (c) => {
  const b = await parseBody(c, z.object({ deliver }));
  const id = c.req.param("id");
  const user = await c.env.DB.prepare("SELECT id, name, email, active, platform_admin, password_hash IS NOT NULL AS has_password FROM users WHERE id = ?")
    .bind(id).first<{ id: string; name: string; email: string; active: number; platform_admin: number; has_password: number }>();
  if (!user) throw new HttpError(404, "Profissional não encontrado.");
  guardAdmin(c, user);
  if (!user.active || !user.has_password) throw new HttpError(422, "Esta pessoa ainda não tem acesso. Mande um convite.");
  const r = await issuePasswordLink(c.env, c.req.url, user, "reset", { deliver: b.deliver, maxPerHour: 10 });
  if (r.limited) throw new HttpError(429, "Já foram 10 links para esta pessoa na última hora. Tente de novo mais tarde.");
  return c.json({ sent: r.sent, link: r.link, hours: r.hours, mail: mailEnabled(c.env) });
});

team.delete("/:id/access", requireOwner, async (c) => {
  const id = c.req.param("id");
  if (id === c.get("user").id) throw new HttpError(422, "Você não pode tirar o seu próprio acesso.");
  const db = c.env.DB;
  const target = await db.prepare("SELECT role, platform_admin FROM users WHERE id = ?").bind(id).first<{ role: string; platform_admin: number }>();
  if (!target) throw new HttpError(404, "Profissional não encontrado.");
  guardAdmin(c, target);
  // Sem senha a sessão dele para de valer na hora (a assinatura do cookie depende do hash)
  await db.batch([
    db.prepare("UPDATE users SET password_hash = NULL, updated_at = ? WHERE id = ?").bind(now(), id),
    db.prepare("UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now(), id),
  ]);
  return c.json({ ok: true });
});

const minute = z.number().int().min(0).max(DAY_MIN);
team.put("/:id/schedule", async (c) => {
  const b = await parseBody(c, z.object({
    calendar_id: z.string().min(1),
    rows: z.array(z.object({ weekday: z.number().int().min(0).max(6), starts_min: minute, ends_min: minute }))
      .max(28)
      .superRefine((rows, ctx) => {
        rows.forEach((r, i) => {
          if (r.ends_min <= r.starts_min) ctx.addIssue({ code: "custom", path: [i], message: "O fim do turno precisa ser depois do início." });
          const clash = rows.some((o, j) => j !== i && o.weekday === r.weekday && o.starts_min < r.ends_min && r.starts_min < o.ends_min);
          if (clash) ctx.addIssue({ code: "custom", path: [i], message: "Dois turnos no mesmo dia não podem se sobrepor." });
        });
      }),
  }));
  const db = c.env.DB;
  const id = c.req.param("id");
  const [u, cal] = await db.batch([
    db.prepare("SELECT id FROM users WHERE id = ?").bind(id),
    db.prepare("SELECT id FROM calendars WHERE id = ?").bind(b.calendar_id),
  ]);
  if (!u.results.length) throw new HttpError(404, "Profissional não encontrado.");
  if (!cal.results.length) throw new HttpError(422, "Agenda inválida.");
  await db.batch([
    db.prepare("DELETE FROM staff_schedules WHERE user_id = ? AND calendar_id = ?").bind(id, b.calendar_id),
    ...b.rows.map((r) => db.prepare("INSERT INTO staff_schedules (user_id, calendar_id, weekday, starts_min, ends_min) VALUES (?,?,?,?,?)")
      .bind(id, b.calendar_id, r.weekday, r.starts_min, r.ends_min)),
  ]);
  return c.json({ ok: true });
});

team.post("/:id/time-off", async (c) => {
  const b = await parseBody(c, z.object({
    starts_at: z.number().int().positive(), ends_at: z.number().int().positive(), reason: z.string().trim().max(120).default(""),
  }).refine((v) => v.ends_at > v.starts_at, { path: ["ends_at"], message: "O fim precisa ser depois do início." }));
  const db = c.env.DB;
  const id = c.req.param("id");
  if (!(await db.prepare("SELECT id FROM users WHERE id = ?").bind(id).first())) throw new HttpError(404, "Profissional não encontrado.");
  const offId = uuid();
  const [, conflicts] = await db.batch([
    db.prepare("INSERT INTO staff_time_off (id, user_id, starts_at, ends_at, reason) VALUES (?,?,?,?,?)").bind(offId, id, b.starts_at, b.ends_at, b.reason),
    db.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE user_id = ? AND status IN ${ACTIVE} AND starts_at < ? AND ends_at > ?`).bind(id, b.ends_at, b.starts_at),
  ]);
  return c.json({ id: offId, conflicts: (conflicts.results[0] as { n: number }).n }, 201);
});

timeOff.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM staff_time_off WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ---------- Feriados e horários especiais
exceptions.post("/", async (c) => {
  const b = await parseBody(c, z.object({
    calendar_id: z.string().min(1).nullable(),
    date: z.string().refine(isDate, "Data inválida."),
    opens_min: minute.nullable(), closes_min: minute.nullable(),
    reason: z.string().trim().max(120).default(""),
  }).refine((v) => (v.opens_min == null) === (v.closes_min == null), { path: ["closes_min"], message: "Informe abertura e fechamento, ou deixe o dia fechado." })
    .refine((v) => v.opens_min == null || v.closes_min! > v.opens_min, { path: ["closes_min"], message: "O fechamento precisa ser depois da abertura." }));
  const id = uuid();
  await c.env.DB.prepare("INSERT INTO schedule_exceptions (id, calendar_id, date, opens_min, closes_min, reason) VALUES (?,?,?,?,?,?)")
    .bind(id, b.calendar_id, b.date, b.opens_min, b.closes_min, b.reason).run();
  return c.json({ id }, 201);
});

exceptions.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM schedule_exceptions WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

/**
 * Agenda: monta a entrada de freeSlots() a partir do banco e marca compromissos sem conflito.
 * Fuso da oficina: America/Bahia (UTC−3 o ano todo, sem horário de verão desde 2012).
 */
import { freeSlots, type FreeSlot, type Range } from "../shared/availability";
import { HttpError } from "./http";

export const TZ_OFFSET_MIN = -180;
const DAY_MS = 86_400_000;

/** 'AAAA-MM-DD' (dia local da oficina) → meia-noite local em ms UTC. */
export function dayStart(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) - TZ_OFFSET_MIN * 60_000;
}
/** ms UTC → { date 'AAAA-MM-DD', min (minutos desde 00:00 locais), weekday }. */
export function localParts(ms: number) {
  const t = new Date(ms + TZ_OFFSET_MIN * 60_000);
  const date = t.toISOString().slice(0, 10);
  return { date, min: t.getUTCHours() * 60 + t.getUTCMinutes(), weekday: t.getUTCDay() };
}
export const addDays = (date: string, n: number) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n)).toISOString().slice(0, 10);
export const weekdayOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

export interface SlotService {
  calendar_id: string;
  duration_min: number;
  slot_step_min: number;
  buffer_min: number;
  min_notice_hours: number;
  max_days_ahead: number;
}

export interface DaySlots {
  date: string;
  weekday: number;
  slots: FreeSlot[];
}

const ACTIVE = "('requested','confirmed','in_progress')";

/** Horários livres de um serviço para cada dia de [from, from + days). Poucas consultas para o período todo. */
/** ignoreApptId: compromisso que está sendo remarcado (não ocupa o próprio profissional). */
export async function availability(db: D1Database, svc: SlotService, from: string, days: number, nowMs = Date.now(), ignoreApptId = ""): Promise<DaySlots[]> {
  const today = localParts(nowMs).date;
  const lastAllowed = addDays(today, svc.max_days_ahead);
  const earliest = nowMs + svc.min_notice_hours * 3_600_000;
  const to = addDays(from, days);
  const rangeStart = dayStart(from);
  const rangeEnd = dayStart(to);

  const [hours, exceptions, schedules, timeOff, appts] = await db.batch([
    db.prepare("SELECT weekday, opens_min, closes_min FROM business_hours WHERE calendar_id = ?").bind(svc.calendar_id),
    db.prepare("SELECT date, opens_min, closes_min FROM schedule_exceptions WHERE (calendar_id = ? OR calendar_id IS NULL) AND date >= ? AND date < ?").bind(svc.calendar_id, from, to),
    db.prepare(
      `SELECT s.user_id, s.weekday, s.starts_min, s.ends_min FROM staff_schedules s JOIN users u ON u.id = s.user_id
       WHERE s.calendar_id = ? AND u.active = 1`
    ).bind(svc.calendar_id),
    db.prepare("SELECT user_id, starts_at, ends_at FROM staff_time_off WHERE starts_at < ? AND ends_at > ?").bind(rangeEnd, rangeStart),
    // Compromissos de QUALQUER agenda ocupam o profissional
    db.prepare(`SELECT user_id, starts_at, ends_at FROM appointments WHERE status IN ${ACTIVE} AND starts_at < ? AND ends_at > ? AND id != ?`).bind(rangeEnd, rangeStart, ignoreApptId),
  ]);
  type H = { weekday: number; opens_min: number; closes_min: number };
  type E = { date: string; opens_min: number | null; closes_min: number | null };
  type S = { user_id: string; weekday: number; starts_min: number; ends_min: number };
  type B = { user_id: string; starts_at: number; ends_at: number };

  const out: DaySlots[] = [];
  for (let date = from; date < to; date = addDays(date, 1)) {
    const weekday = weekdayOf(date);
    if (date < today || date > lastAllowed) {
      out.push({ date, weekday, slots: [] });
      continue;
    }
    const exc = (exceptions.results as E[]).filter((e) => e.date === date);
    let turns: Range[] = (hours.results as H[]).filter((h) => h.weekday === weekday).map((h) => ({ start: h.opens_min, end: h.closes_min }));
    if (exc.length) {
      // Exceção fechada vence; senão o horário especial substitui o expediente
      turns = exc.some((e) => e.opens_min == null) ? [] : exc.map((e) => ({ start: e.opens_min!, end: e.closes_min! }));
    }
    const base = dayStart(date);
    const toLocal = (b: B): Range => ({ start: Math.round((b.starts_at - base) / 60_000), end: Math.round((b.ends_at - base) / 60_000) });
    const inDay = (r: Range) => r.end > 0 && r.start < 24 * 60;
    const staffIds = [...new Set((schedules.results as S[]).filter((s) => s.weekday === weekday).map((s) => s.user_id))];
    const staff = staffIds.map((userId) => ({
      userId,
      shifts: (schedules.results as S[]).filter((s) => s.user_id === userId && s.weekday === weekday).map((s) => ({ start: s.starts_min, end: s.ends_min })),
      busy: [...(timeOff.results as B[]), ...(appts.results as B[])].filter((b) => b.user_id === userId).map(toLocal).filter(inDay),
    }));
    const notBeforeMin = Math.ceil((earliest - base) / 60_000);
    const slots = freeSlots(turns, staff, {
      durationMin: svc.duration_min,
      stepMin: svc.slot_step_min,
      bufferMin: svc.buffer_min,
      notBeforeMin: notBeforeMin > 0 ? notBeforeMin : undefined,
    });
    out.push({ date, weekday, slots });
  }
  return out;
}

/**
 * Statements que marcam o compromisso com `userId` só se ele continuar livre, para entrar no
 * MESMO batch (transação) que cria o pedido. Se outro cliente pegou o horário no meio do caminho,
 * o último statement gera erro de propósito (json inválido) e o D1 desfaz o batch inteiro.
 */
export function bookStatements(db: D1Database, a: {
  id: string; orderItemId: string; calendarId: string; kind: "service" | "pickup" | "delivery";
  startsAt: number; bufferEndsAt: number; userId: string; now: number;
}) {
  return [
    db.prepare(
      `INSERT INTO appointments (id, order_item_id, calendar_id, kind, starts_at, ends_at, status, user_id, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'requested', ?7, ?8, ?8
       WHERE NOT EXISTS (
         SELECT 1 FROM appointments WHERE user_id = ?7 AND status IN ${ACTIVE} AND starts_at < ?9 AND ends_at > ?5
       ) AND NOT EXISTS (
         SELECT 1 FROM staff_time_off WHERE user_id = ?7 AND starts_at < ?9 AND ends_at > ?5
       )`
    ).bind(a.id, a.orderItemId, a.calendarId, a.kind, a.startsAt, a.bufferEndsAt, a.userId, a.now, a.bufferEndsAt),
    db.prepare("SELECT json('horario-ocupado') WHERE NOT EXISTS (SELECT 1 FROM appointments WHERE id = ?)").bind(a.id),
  ];
}

export const isSlotTaken = (e: unknown) => String((e as Error)?.message ?? e).includes("malformed JSON");

export function assertSlot(days: DaySlots[], date: string, startMin: number) {
  const slot = days.find((d) => d.date === date)?.slots.find((s) => s.start === startMin);
  if (!slot) throw new HttpError(409, "Esse horário não está mais disponível. Escolha outro.", { fields: { slot: "indisponível" } });
  return slot;
}

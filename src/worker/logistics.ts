/**
 * Logística da OS: como a bike chega (cliente traz ou a gente busca) e como volta (cliente retira ou a gente entrega).
 * Coleta e entrega viram compromissos na agenda dos coletores, presos ao item principal da OS.
 * A agenda, a duração e a taxa vêm do serviço publicado com appointment_kind = 'pickup' ("Coleta de bike"),
 * que continua no site como página.
 */
import { z } from "zod";
import { DEFAULT_LOGISTICS, type Logistics, type PickupConfig } from "../shared/types";
import { assertSlot, availability, bookStatements, dayStart, isDate, isSlotTaken, type SlotService } from "./agenda";
import { HttpError, now, uuid } from "./http";
import { eventStmt } from "./routes/orders";
import { moveStmts } from "./quotes";
import { defaultWarrantyDays, saveDelivery } from "./intake";

export const addressSchema = z.object({
  street: z.string().trim().min(1, "informe a rua.").max(200),
  district: z.string().trim().min(1, "informe o bairro.").max(100),
  reference: z.string().trim().max(200).default(""),
  cep: z.string().trim().transform((s) => s.replace(/\D/g, "")).pipe(z.string().regex(/^(\d{8})?$/, "CEP inválido.")).optional(),
  number: z.string().trim().max(20).optional(),
  complement: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(2).optional(),
});

export const logisticsSchema = z.object({
  arrival: z.enum(["shop", "pickup"]).default("shop"),
  return: z.enum(["shop", "delivery"]).default("shop"),
  pickup_address: addressSchema.nullable().default(null),
  delivery_address: addressSchema.nullable().default(null),
  note: z.string().trim().max(500).default(""),
});

export const parseLogistics = (s: unknown): Logistics => {
  if (typeof s !== "string" || !s) return { ...DEFAULT_LOGISTICS };
  try {
    return { ...DEFAULT_LOGISTICS, ...(JSON.parse(s) as Partial<Logistics>) };
  } catch {
    return { ...DEFAULT_LOGISTICS };
  }
};

/** Limpa o que não se aplica e exige os endereços que se aplicam. 422 com o campo, para o formulário destacar. */
export function cleanLogistics(l: z.infer<typeof logisticsSchema>, pickup: PickupRow | null): Logistics {
  if (!pickup && (l.arrival === "pickup" || l.return === "delivery")) {
    throw new HttpError(422, "A oficina não está fazendo coleta e entrega agora. Escolha levar e retirar na oficina.", { fields: { arrival: "indisponível" } });
  }
  const out: Logistics = {
    arrival: l.arrival,
    return: l.return,
    pickup_address: l.arrival === "pickup" ? l.pickup_address : null,
    delivery_address: l.return === "delivery" ? l.delivery_address : null,
    note: l.arrival === "pickup" || l.return === "delivery" ? l.note : "",
  };
  if (out.arrival === "pickup" && !out.pickup_address) throw new HttpError(422, "Informe o endereço para buscar a bike.", { fields: { pickup_address: "obrigatório" } });
  if (out.return === "delivery" && !out.delivery_address) throw new HttpError(422, "Informe o endereço para entregar a bike.", { fields: { delivery_address: "obrigatório" } });
  return out;
}

export type PickupRow = PickupConfig & SlotService & { version_id: string };

/** O serviço que configura coleta e entrega (o primeiro publicado, com agenda, do tipo "buscar"). */
export const pickupService = (db: D1Database) =>
  db.prepare(
    `SELECT s.id AS service_id, v.id AS version_id, v.name, v.price_from_cents, v.calendar_id, v.duration_min, v.slot_step_min, v.buffer_min, v.min_notice_hours, v.max_days_ahead
     FROM services s JOIN service_versions v ON v.id = s.current_version_id
     WHERE s.archived_at IS NULL AND v.published_at IS NOT NULL AND v.appointment_kind = 'pickup' AND v.scheduling_mode = 'slot' AND v.calendar_id IS NOT NULL
     ORDER BY s.position LIMIT 1`
  ).first<PickupRow>();

export const toPickupConfig = (p: PickupRow | null): PickupConfig | null =>
  p && { service_id: p.service_id, name: p.name, price_from_cents: p.price_from_cents, duration_min: p.duration_min };

/** Compromisso vivo de coleta ou entrega da OS. */
export const liveLogistics = (db: D1Database, orderId: string, kind: string) =>
  db.prepare(
    `SELECT a.id, a.starts_at FROM appointments a JOIN order_items i ON i.id = a.order_item_id
     WHERE i.order_id = ? AND a.kind = ? AND a.status IN ('requested','confirmed','in_progress')`
  ).bind(orderId, kind).first<{ id: string; starts_at: number }>();

/**
 * Marca (ou remarca) a coleta ou a entrega da OS na agenda dos coletores.
 * O compromisso vivo do mesmo tipo vira "remarcado" na mesma transação.
 */
export async function bookLogistics(db: D1Database, orderId: string, kind: "pickup" | "delivery", date: string, startMin: number, actor = "painel") {
  if (!isDate(date)) throw new HttpError(422, "Data inválida.", { fields: { slot: "inválido" } });
  const pickup = await pickupService(db);
  if (!pickup) throw new HttpError(409, "Nenhum serviço de coleta publicado. Publique o serviço \"Coleta\" com agenda para marcar coletas e entregas.");
  const item = await db.prepare("SELECT id FROM order_items WHERE order_id = ? ORDER BY position LIMIT 1").bind(orderId).first<string>("id");
  if (!item) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const old = await liveLogistics(db, orderId, kind);
  const days = await availability(db, pickup, date, 1, t, old?.id);
  const slot = assertSlot(days, date, startMin);
  const startsAt = dayStart(date) + startMin * 60_000;
  const bufferEndsAt = startsAt + (pickup.duration_min! + pickup.buffer_min) * 60_000;
  for (const userId of slot.userIds) {
    const id = uuid();
    try {
      await db.batch([
        ...(old ? [db.prepare("UPDATE appointments SET status = 'rescheduled', updated_at = ? WHERE id = ?").bind(t, old.id)] : []),
        ...bookStatements(db, { id, orderItemId: item, calendarId: pickup.calendar_id, kind, startsAt, bufferEndsAt, userId, now: t }),
        // Marcado pela equipe = já confirmado
        ...(actor === "painel" ? [db.prepare("UPDATE appointments SET status = 'confirmed' WHERE id = ?").bind(id)] : []),
        eventStmt(db, orderId, "logistics", { action: old ? "rescheduled" : "booked", kind, starts_at: startsAt, from: old?.starts_at ?? null }, actor, t),
      ]);
      return { id, starts_at: startsAt, status: actor === "painel" ? "confirmed" as const : "requested" as const };
    } catch (e) {
      if (!isSlotTaken(e)) throw e;
    }
  }
  throw new HttpError(409, "Esse horário acabou de ser ocupado. Escolha outro.", { fields: { slot: "ocupado" } });
}

/**
 * Coleta concluída: a bike está na oficina (vai para "Bike na oficina" se ainda estiver antes).
 * Entrega concluída: registra a entrega com a garantia padrão (se ainda não houver) e vai para "Entregue".
 * Devolve o papel da etapa para onde o pedido foi (para o e-mail), ou null.
 */
export async function afterLogisticsDone(db: D1Database, orderId: string, kind: string): Promise<string | null> {
  const o = await db.prepare(
    "SELECT o.customer_name, o.delivered_at, c.name, c.position FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?"
  ).bind(orderId).first<{ customer_name: string; delivered_at: number | null; name: string; position: number }>();
  if (!o) return null;
  if (kind === "pickup") {
    const to = await db.prepare("SELECT id, name, position FROM columns WHERE service_id IS NULL AND role = 'received'").first<{ id: string; name: string; position: number }>();
    if (!to || o.position >= to.position) return null;
    await db.batch(moveStmts(db, orderId, o.name, to, "painel", now()));
    return "received";
  }
  if (kind === "delivery" && o.delivered_at == null) {
    const days = await defaultWarrantyDays(db, orderId);
    const r = await saveDelivery(db, orderId, { received_by: o.customer_name, notes: "Entregue pela equipe no endereço do cliente.", warranty_days: days });
    return r.movedTo;
  }
  return null;
}

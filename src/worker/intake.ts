/**
 * Entrada da bike (checklist) e entrega com garantia.
 * A entrada registra como a bike chegou (avarias que já existiam, acessórios deixados, relato do cliente).
 * A entrega marca a data que inicia a garantia do serviço (CDC art. 26: 90 dias para serviço em bem durável).
 */
import {
  WARRANTY_DEFAULT_DAYS,
  type CheckinInput, type CheckinRecord, type DeliveryInput, type DeliveryRecord,
} from "../shared/types";
import { HttpError, now } from "./http";
import { getCheckinItems } from "./settings";
import { eventStmt } from "./routes/orders";
import { moveStmts, newAccessToken, roleColumn } from "./quotes";

export const parseCheckin = (s: unknown) => (typeof s === "string" && s ? (JSON.parse(s) as CheckinRecord) : null);
export const parseDelivery = (s: unknown) => (typeof s === "string" && s ? (JSON.parse(s) as DeliveryRecord) : null);

/** Grava (ou corrige) o checklist de entrada. first = primeira vez (para avisar o cliente). */
export async function saveCheckin(db: D1Database, orderId: string, input: CheckinInput, actor = "painel") {
  const o = await db.prepare(
    "SELECT o.checkin, o.access_token, c.name, c.position FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?"
  ).bind(orderId).first<{ checkin: string | null; access_token: string | null; name: string; position: number }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const before = parseCheckin(o.checkin);
  // Guarda o nome de cada parte (a lista de partes é configurável e pode mudar depois)
  const defs = await getCheckinItems(db);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const items: CheckinInput["items"] = {};
  for (const [id, v] of Object.entries(input.items)) {
    const def = byId.get(id);
    if (!v) continue;
    if (!def && !before?.items[id]) throw new HttpError(422, "Parte do checklist que não existe mais. Recarregue a página.");
    items[id] = { status: v.status, note: v.note, label: def?.label ?? before?.items[id]?.label ?? id };
  }
  const rec: CheckinRecord = { ...input, items, at: before?.at ?? t, updated_at: t };
  const damages = Object.values(input.items).filter((i) => i?.status === "damage").length;
  const stmts = [
    db.prepare("UPDATE orders SET checkin = ?, checkin_at = ?, access_token = COALESCE(access_token, ?), updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(rec), rec.at, newAccessToken(), t, orderId),
    eventStmt(db, orderId, "checkin", { action: before ? "edited" : "created", damages, accessories: input.accessories.length }, actor, t),
  ];
  // Primeira entrada: sai de "Novo pedido" para "Bike na oficina" (só se ainda estiver antes dela no quadro)
  let movedTo: string | null = null;
  if (!before) {
    const to = await db.prepare("SELECT id, name, position FROM columns WHERE service_id IS NULL AND role = 'received'").first<{ id: string; name: string; position: number }>();
    if (to && o.position < to.position) { stmts.push(...moveStmts(db, orderId, o.name, to, actor, t)); movedTo = "received"; }
  }
  await db.batch(stmts);
  return { first: !before, movedTo };
}

/** Garantia padrão: a da última revisão aprovada do orçamento; recusado sem nada aprovado = 0 (nada foi feito); senão 90 dias. */
export async function defaultWarrantyDays(db: D1Database, orderId: string) {
  const d = await db.prepare("SELECT warranty_days FROM quotes WHERE order_id = ? AND status = 'approved' ORDER BY revision DESC LIMIT 1")
    .bind(orderId).first<number>("warranty_days");
  if (d != null) return d;
  const role = await db.prepare("SELECT c.role FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?").bind(orderId).first<string | null>("role");
  return role === "declined" ? 0 : WARRANTY_DEFAULT_DAYS;
}

/**
 * Registra a entrega: data, quem retirou, garantia. Move para a etapa "entregue" se o quadro tiver.
 * Devolve o papel da etapa para onde foi (para o e-mail), ou null.
 */
export async function saveDelivery(db: D1Database, orderId: string, input: DeliveryInput, actor = "painel") {
  const o = await db.prepare(
    "SELECT o.delivered_at, o.delivery, c.role, c.name FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?"
  ).bind(orderId).first<{ delivered_at: number | null; delivery: string | null; role: string | null; name: string }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const t = now();
  const at = o.delivered_at ?? t; // corrigir quem retirou não muda a data da entrega
  const rec: DeliveryRecord = { ...input, at, warranty_until: at + input.warranty_days * 86_400_000 };
  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE orders SET delivered_at = ?, warranty_until = ?, delivery = ?, updated_at = ? WHERE id = ?")
      .bind(at, rec.warranty_until, JSON.stringify(rec), t, orderId),
    eventStmt(db, orderId, "delivery", { action: o.delivered_at ? "edited" : "created", warranty_days: input.warranty_days, received_by: input.received_by }, actor, t),
    closePendingQuotes(db, orderId),
  ];
  let movedTo: string | null = null;
  if (o.role !== "done") {
    const to = await roleColumn(db, "done");
    if (to) { stmts.push(...moveStmts(db, orderId, o.name, to, actor, t)); movedTo = "done"; }
  }
  await db.batch(stmts);
  return { movedTo, delivery: rec };
}

/** Quando o pedido vai para "entregue" pelo quadro sem registro de entrega: a garantia começa assim mesmo. */
export async function deliveryOnDoneStmts(db: D1Database, orderId: string, customerName: string, t: number) {
  const o = await db.prepare("SELECT delivered_at FROM orders WHERE id = ?").bind(orderId).first<number | null>("delivered_at");
  if (o) return [];
  const days = await defaultWarrantyDays(db, orderId);
  const rec: DeliveryRecord = { received_by: customerName, notes: "", warranty_days: days, at: t, warranty_until: t + days * 86_400_000 };
  return [
    db.prepare("UPDATE orders SET delivered_at = ?, warranty_until = ?, delivery = ? WHERE id = ? AND delivered_at IS NULL")
      .bind(t, rec.warranty_until, JSON.stringify(rec), orderId),
    eventStmt(db, orderId, "delivery", { action: "created", warranty_days: days, received_by: customerName }, "painel", t),
    closePendingQuotes(db, orderId),
  ];
}

/** Bike entregue: um orçamento que ainda esperava resposta deixa de valer (o cliente não aprova depois da entrega). */
const closePendingQuotes = (db: D1Database, orderId: string) =>
  db.prepare("UPDATE quotes SET status = 'superseded' WHERE order_id = ? AND status = 'sent'").bind(orderId);

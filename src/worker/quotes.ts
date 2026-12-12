/**
 * Orçamento enviado ao cliente e a resposta dele (CDC arts. 39, VI e 40).
 * Usado pelo painel (enviar, registrar resposta dada por WhatsApp/telefone) e pela página do cliente (/acompanhar).
 */
import { quoteState, type Quote, type QuoteChannel, type QuoteDecisionInput, type QuoteLine } from "../shared/types";
import { HttpError, b64url, now, uuid } from "./http";
import { eventStmt } from "./routes/orders";

export type QuoteRow = {
  id: string; order_id: string; revision: number; lines: string; required_cents: number; total_cents: number; valid_until: number;
  starts_on: string; ends_on: string; payment_terms: string; warranty_days: number; notes: string; status: Quote["status"];
  sent_at: number; responded_at: number | null; response_channel: QuoteChannel | null; approved_line_ids: string | null;
  approved_cents: number | null; response_note: string;
};

export function toQuote(r: QuoteRow, at = now()): Quote {
  const q = {
    id: r.id, revision: r.revision, lines: JSON.parse(r.lines) as QuoteLine[], required_cents: r.required_cents, total_cents: r.total_cents,
    valid_until: r.valid_until, starts_on: r.starts_on, ends_on: r.ends_on, payment_terms: r.payment_terms, warranty_days: r.warranty_days,
    notes: r.notes, status: r.status, sent_at: r.sent_at, responded_at: r.responded_at, response_channel: r.response_channel,
    approved_line_ids: r.approved_line_ids ? (JSON.parse(r.approved_line_ids) as string[]) : null, approved_cents: r.approved_cents,
    response_note: r.response_note,
  };
  return { ...q, state: quoteState(q, at) };
}

export const quotesStmt = (db: D1Database, orderId: string) =>
  db.prepare("SELECT * FROM quotes WHERE order_id = ? ORDER BY revision DESC").bind(orderId);

/** Token do link do cliente: 18 bytes aleatórios (144 bits), em base64url. */
export const newAccessToken = () => b64url(crypto.getRandomValues(new Uint8Array(18)).buffer);

/** Etapa do quadro da oficina que tem esse papel (orçamento em avaliação, aprovado…). */
export const roleColumn = (db: D1Database, role: string) =>
  db.prepare("SELECT id, name FROM columns WHERE service_id IS NULL AND role = ?").bind(role).first<{ id: string; name: string }>();

/** Statements que movem o pedido para o topo de outra etapa, com o evento no histórico. */
export const moveStmts = (db: D1Database, orderId: string, from: string, to: { id: string; name: string }, actor: string, t: number) => [
  db.prepare("UPDATE orders SET column_id = ?1, position = (SELECT COALESCE(MIN(position), 1) - 1 FROM orders WHERE column_id = ?1), updated_at = ?2 WHERE id = ?3")
    .bind(to.id, t, orderId),
  eventStmt(db, orderId, "stage", { from, to: to.name, to_id: to.id }, actor, t),
];

/**
 * Aplica a resposta do cliente a uma revisão enviada.
 * Aprovar: obrigatórios + os opcionais escolhidos; os opcionais não escolhidos ficam como recusados (fora do total);
 * se o pedido está em "orçamento em avaliação", vai para a etapa de aprovado.
 * Recusar: registra e avisa; a bike não vai para "cancelado" sozinha, porque ainda precisa voltar ao cliente.
 * Devolve o papel da etapa para onde o pedido foi (para o e-mail), ou null.
 */
export async function applyDecision(
  db: D1Database, orderId: string, revision: number, input: QuoteDecisionInput,
  opts: { channel: QuoteChannel; actor: string; enforceValidity: boolean },
): Promise<{ movedTo: string | null; quote: Quote }> {
  const row = await db.prepare("SELECT * FROM quotes WHERE order_id = ? AND revision = ?").bind(orderId, revision).first<QuoteRow>();
  if (!row) throw new HttpError(404, "Orçamento não encontrado.");
  const t = now();
  const q = toQuote(row, t);
  if (q.status === "superseded") throw new HttpError(409, "Este orçamento foi substituído por uma revisão mais nova. Recarregue a página.");
  if (q.status !== "sent") throw new HttpError(409, "Este orçamento já foi respondido.");
  if (opts.enforceValidity && q.state === "expired") throw new HttpError(409, "Este orçamento venceu. Fale com a oficina para receber um atualizado.");

  const note = (input.note ?? "").trim().slice(0, 500);
  const stmts: D1PreparedStatement[] = [];
  let movedTo: string | null = null;

  if (input.decision === "approve") {
    const chosen = new Set(input.optional_ids ?? []);
    const approved = q.lines.filter((l) => !l.optional || chosen.has(l.id));
    const refused = q.lines.filter((l) => l.optional && !chosen.has(l.id));
    const cents = approved.reduce((s, l) => s + l.quantity * l.unit_cents, 0);
    stmts.push(
      db.prepare(
        "UPDATE quotes SET status = 'approved', responded_at = ?, response_channel = ?, approved_line_ids = ?, approved_cents = ?, response_note = ? WHERE id = ? AND status = 'sent'"
      ).bind(t, opts.channel, JSON.stringify(approved.map((l) => l.id)), cents, note, q.id),
      // Recomendado aprovado vira item combinado: numa revisão futura (aditivo) ele não aparece de novo como opcional
      ...approved.map((l) => db.prepare("UPDATE order_lines SET declined = 0, optional = 0 WHERE id = ? AND order_id = ?").bind(l.id, orderId)),
      ...refused.map((l) => db.prepare("UPDATE order_lines SET declined = 1 WHERE id = ? AND order_id = ?").bind(l.id, orderId)),
      db.prepare(
        "UPDATE orders SET total_cents = (SELECT SUM(quantity * unit_cents) FROM order_lines WHERE order_id = ?1 AND declined = 0), updated_at = ?2 WHERE id = ?1"
      ).bind(orderId, t),
      eventStmt(db, orderId, "quote", { revision, action: "approved", cents, total: q.total_cents, channel: opts.channel, ...(note && { note }) }, opts.actor, t),
    );
    // Sai de "orçamento em avaliação" para a etapa de aprovado (se o quadro tiver as duas)
    const o = await db.prepare("SELECT c.role, c.name FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?")
      .bind(orderId).first<{ role: string | null; name: string }>();
    if (o?.role === "quote_review" || o?.role === "waiting_customer") {
      const to = await roleColumn(db, "approved");
      if (to) { stmts.push(...moveStmts(db, orderId, o.name, to, opts.actor, t)); movedTo = "approved"; }
    }
  } else {
    stmts.push(
      db.prepare("UPDATE quotes SET status = 'rejected', responded_at = ?, response_channel = ?, response_note = ? WHERE id = ? AND status = 'sent'")
        .bind(t, opts.channel, note, q.id),
      db.prepare("UPDATE orders SET updated_at = ? WHERE id = ?").bind(t, orderId),
      eventStmt(db, orderId, "quote", { revision, action: "rejected", channel: opts.channel, ...(note && { note }) }, opts.actor, t),
    );
    // Recusar não é cancelar: a bike vai para "Recusado · devolver" (ainda precisa voltar ao cliente)
    const o = await db.prepare("SELECT c.role, c.name FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?")
      .bind(orderId).first<{ role: string | null; name: string }>();
    if (o && !["declined", "done", "canceled"].includes(o.role ?? "")) {
      const to = await roleColumn(db, "declined");
      if (to) { stmts.push(...moveStmts(db, orderId, o.name, to, opts.actor, t)); movedTo = "declined"; }
    }
  }
  await db.batch(stmts);
  const after = await db.prepare("SELECT * FROM quotes WHERE id = ?").bind(q.id).first<QuoteRow>();
  return { movedTo, quote: toQuote(after!, t) };
}

/** Cria a próxima revisão a partir dos itens atuais do pedido (os recusados ficam de fora). */
export async function createQuote(
  db: D1Database, orderId: string,
  terms: { valid_days: number; starts_on: string; ends_on: string; payment_terms: string; warranty_days: number; notes: string },
) {
  const o = await db.prepare(
    "SELECT o.access_token, c.role, c.name AS column_name FROM orders o JOIN columns c ON c.id = o.column_id WHERE o.id = ?"
  ).bind(orderId).first<{ access_token: string | null; role: string | null; column_name: string }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const { results: rows } = await db.prepare(
    "SELECT id, kind, description, quantity, unit_cents, optional, part_origin FROM order_lines WHERE order_id = ? AND declined = 0 ORDER BY position"
  ).bind(orderId).all<Omit<QuoteLine, "optional"> & { optional: number }>();
  if (!rows.length) throw new HttpError(422, "Adicione os itens do orçamento antes de enviar.");
  if (rows.every((l) => l.optional)) throw new HttpError(422, "Deixe ao menos um item obrigatório (o que o serviço precisa para ser feito).");
  if (terms.starts_on && terms.ends_on && terms.ends_on < terms.starts_on) throw new HttpError(422, "O término previsto vem antes do início.", { fields: { ends_on: "antes do início" } });

  const lines: QuoteLine[] = rows.map((l) => ({ ...l, optional: !!l.optional }));
  const sum = (ls: QuoteLine[]) => ls.reduce((s, l) => s + l.quantity * l.unit_cents, 0);
  const t = now();
  const token = o.access_token ?? newAccessToken();
  const last = await db.prepare("SELECT COALESCE(MAX(revision), 0) AS n FROM quotes WHERE order_id = ?").bind(orderId).first<number>("n");
  const revision = (last ?? 0) + 1;
  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE quotes SET status = 'superseded' WHERE order_id = ? AND status = 'sent'").bind(orderId),
    db.prepare(
      `INSERT INTO quotes (id, order_id, revision, lines, required_cents, total_cents, valid_until, starts_on, ends_on, payment_terms, warranty_days, notes, status, sent_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'sent',?)`
    ).bind(
      uuid(), orderId, revision, JSON.stringify(lines), sum(lines.filter((l) => !l.optional)), sum(lines),
      t + terms.valid_days * 86_400_000, terms.starts_on, terms.ends_on, terms.payment_terms, terms.warranty_days, terms.notes, t,
    ),
    db.prepare("UPDATE orders SET access_token = ?, updated_at = ? WHERE id = ?").bind(token, t, orderId),
    eventStmt(db, orderId, "quote", { revision, action: "sent", cents: sum(lines) }, "painel", t),
  ];
  // Entra em "orçamento em avaliação", se o quadro tiver essa etapa
  if (o.role !== "quote_review") {
    const to = await roleColumn(db, "quote_review");
    if (to) stmts.push(...moveStmts(db, orderId, o.column_name, to, "painel", t));
  }
  await db.batch(stmts);
  return { revision, token };
}

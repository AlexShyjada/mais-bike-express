/**
 * Documentos para imprimir ou salvar em PDF (Ctrl+P), no visual "ficha de oficina":
 *   entrada → comprovante de entrada: como a bike chegou, acessórios, relato do cliente, assinaturas.
 *   os      → ordem de serviço: entrada + orçamento aprovado + entrega e termo de garantia.
 * O painel abre com fotos da entrada; o cliente abre pelo link dele (sem fotos, que são só da equipe).
 */
import {
  addressText,
  ACCESSORIES, CHECKIN_ITEMS, CHECK_STATUS_LABELS, ORDER_LINE_KIND_LABELS, PART_ORIGIN_LABELS,
  type CheckinRecord, type DeliveryRecord, type QuoteLine,
} from "../shared/types";
import { SHOP } from "../shared/shop";
import { esc } from "./email/templates";
import { HttpError } from "./http";
import { parseCheckin, parseDelivery } from "./intake";
import { parseLogistics } from "./logistics";
import { toQuote, type QuoteRow } from "./quotes";

export type DocKind = "entrada" | "os";
const TZ = "America/Bahia";
const dt = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms);
const d = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(ms);
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const phone = (p: string) => { const x = p.replace(/^55/, ""); return x.length >= 10 ? `(${x.slice(0, 2)}) ${x.slice(2, -4)}-${x.slice(-4)}` : p; };

export async function renderDocument(db: D1Database, orderId: string, kind: DocKind, opts: { photos: boolean }) {
  const o = await db.prepare(
    `SELECT o.number, o.customer_name, o.customer_phone, o.customer_email, o.bike_label, o.created_at, o.checkin, o.delivery, o.logistics, b.serial
     FROM orders o LEFT JOIN bikes b ON b.id = o.bike_id WHERE o.id = ?`
  ).bind(orderId).first<{ number: number; customer_name: string; customer_phone: string; customer_email: string | null; bike_label: string; created_at: number; checkin: string | null; delivery: string | null; logistics: string | null; serial: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const [items, quotes, photos] = await db.batch([
    db.prepare("SELECT service_name FROM order_items WHERE order_id = ? ORDER BY position").bind(orderId),
    db.prepare("SELECT * FROM quotes WHERE order_id = ? AND status = 'approved' ORDER BY revision DESC").bind(orderId),
    db.prepare("SELECT id FROM uploads WHERE order_id = ? AND kind = 'entrada' ORDER BY created_at").bind(orderId),
  ]);
  const checkin = parseCheckin(o.checkin);
  const lg = parseLogistics(o.logistics);
  const delivery = parseDelivery(o.delivery);
  const approved = (quotes.results as QuoteRow[]).map((q) => toQuote(q));
  const services = (items.results as { service_name: string }[]).map((i) => i.service_name).join(", ");
  const photoIds = opts.photos ? (photos.results as { id: string }[]).map((p) => p.id) : [];

  const title = kind === "entrada" ? "Comprovante de entrada" : "Ordem de serviço";
  const head = `
    <header class="head">
      <div><div class="brand">${esc(SHOP.name)}</div><div class="muted">Oficina de bike em ${esc(SHOP.city)}${SHOP.whatsapp ? ` · WhatsApp ${esc(phone(SHOP.whatsapp))}` : ""}</div></div>
      <div class="num"><div class="label">${esc(title)}</div><div class="big">Nº ${esc(o.number)}</div></div>
    </header>
    <table class="kv">
      <tr><th>Cliente</th><td>${esc(o.customer_name)}</td><th>WhatsApp</th><td>${esc(phone(o.customer_phone))}</td></tr>
      <tr><th>Bike</th><td>${esc(o.bike_label || "—")}</td><th>Nº de série</th><td>${esc(o.serial || "—")}</td></tr>
      <tr><th>Serviço pedido</th><td>${esc(services || "—")}</td><th>Pedido em</th><td>${esc(dt(o.created_at))}</td></tr>
      ${checkin ? `<tr><th>Entrada da bike</th><td colspan="3">${esc(dt(checkin.at))}</td></tr>` : ""}
      ${lg.arrival === "pickup" || lg.return === "delivery" ? `<tr><th>Chegada</th><td>${esc(lg.arrival === "pickup" ? `Coleta: ${addressText(lg.pickup_address)}` : "Cliente trouxe")}</td><th>Volta</th><td>${esc(lg.return === "delivery" ? `Entrega: ${addressText(lg.delivery_address)}` : "Cliente retira")}</td></tr>` : ""}
    </table>`;

  const body = [checkinSection(checkin, photoIds)];
  if (kind === "os") body.push(quoteSection(approved), deliverySection(delivery));
  const signatures = kind === "entrada"
    ? sig(["Cliente (entregou a bike)", "Mais Bikexpress (recebeu)"])
    : delivery ? sig([lg.return === "delivery" ? "Cliente (recebeu a bike)" : "Cliente (retirou a bike)", "Mais Bikexpress (entregou)"]) : "";
  const legal = kind === "entrada"
    ? `<p class="small">A bike fica sob a guarda da oficina a partir desta data. Nenhum serviço é feito sem orçamento aprovado pelo cliente (CDC, arts. 39 e 40). As avarias marcadas acima já existiam na entrada.</p>`
    : "";

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} nº ${esc(o.number)} · ${esc(SHOP.name)}</title><style>${CSS}</style></head>
<body><main class="sheet">${head}${body.join("")}${legal}${signatures}
<p class="noprint"><button onclick="print()">Imprimir ou salvar em PDF</button></p></main></body></html>`;
}

function checkinSection(c: CheckinRecord | null, photoIds: string[]) {
  if (!c) return `<section><h2>Entrada da bike</h2><p class="muted">Checklist de entrada ainda não registrado.</p></section>`;
  const rows = CHECKIN_ITEMS.map((it) => {
    const v = c.items[it.id];
    if (!v) return "";
    return `<tr class="${v.status === "damage" ? "warn" : ""}"><td>${esc(it.label)}</td><td>${esc(CHECK_STATUS_LABELS[v.status])}</td><td>${esc(v.note)}</td></tr>`;
  }).join("");
  const acc = [...c.accessories.filter((a) => (ACCESSORIES as readonly string[]).includes(a)), ...(c.other_accessories ? [c.other_accessories] : [])];
  return `<section><h2>Entrada da bike</h2>
    ${c.customer_report ? `<h3>Relato do cliente</h3><p class="pre">${esc(c.customer_report)}</p>` : ""}
    <h3>Como a bike chegou</h3>
    <table class="list"><thead><tr><th>Parte</th><th>Estado</th><th>Observação</th></tr></thead><tbody>${rows || `<tr><td colspan="3">—</td></tr>`}</tbody></table>
    <h3>Acessórios deixados com a bike</h3><p>${acc.length ? esc(acc.join(", ")) : "Nenhum"}</p>
    ${c.notes ? `<h3>Observações</h3><p class="pre">${esc(c.notes)}</p>` : ""}
    ${photoIds.length ? `<div class="photos">${photoIds.map((id) => `<img src="/files/${esc(id)}" alt="Foto da entrada">`).join("")}</div>` : ""}
  </section>`;
}

function quoteSection(approved: ReturnType<typeof toQuote>[]) {
  const q = approved[0];
  if (!q) return `<section><h2>Serviço</h2><p class="muted">Ainda sem orçamento aprovado.</p></section>`;
  const ok = new Set(q.approved_line_ids ?? []);
  const lines = q.lines.filter((l) => ok.has(l.id));
  const row = (l: QuoteLine) => `<tr><td>${esc(ORDER_LINE_KIND_LABELS[l.kind])}</td><td>${esc(l.description)}${l.kind === "part" && l.part_origin ? ` <span class="muted">(${esc(PART_ORIGIN_LABELS[l.part_origin].toLowerCase())})</span>` : ""}</td><td class="r">${l.quantity}</td><td class="r">${esc(money(l.unit_cents))}</td><td class="r">${esc(money(l.quantity * l.unit_cents))}</td></tr>`;
  const sub = (k: QuoteLine["kind"]) => lines.filter((l) => l.kind === k).reduce((s, l) => s + l.quantity * l.unit_cents, 0);
  return `<section><h2>Serviço aprovado</h2>
    <p class="muted">Orçamento revisão ${q.revision}, aprovado ${esc(q.response_channel === "link" ? "pelo cliente no link" : `pelo cliente (${q.response_channel})`)} em ${esc(dt(q.responded_at!))}.</p>
    <table class="list"><thead><tr><th>Tipo</th><th>Descrição</th><th class="r">Qtd</th><th class="r">Unitário</th><th class="r">Total</th></tr></thead>
    <tbody>${lines.map(row).join("")}</tbody>
    <tfoot>
      <tr><td colspan="4">Peças</td><td class="r">${esc(money(sub("part")))}</td></tr>
      <tr><td colspan="4">Mão de obra</td><td class="r">${esc(money(sub("labor")))}</td></tr>
      ${sub("other") ? `<tr><td colspan="4">Outros</td><td class="r">${esc(money(sub("other")))}</td></tr>` : ""}
      <tr class="total"><td colspan="4">Total</td><td class="r">${esc(money(q.approved_cents ?? 0))}</td></tr>
    </tfoot></table>
    ${q.payment_terms ? `<p><b>Pagamento:</b> ${esc(q.payment_terms)}</p>` : ""}
  </section>`;
}

function deliverySection(dl: DeliveryRecord | null) {
  if (!dl) return `<section><h2>Entrega e garantia</h2><p class="muted">A bike ainda não foi entregue. A garantia começa na entrega.</p></section>`;
  return `<section><h2>Entrega e garantia</h2>
    <table class="kv">
      <tr><th>Entregue em</th><td>${esc(dt(dl.at))}</td><th>Retirada por</th><td>${esc(dl.received_by || "—")}</td></tr>
      <tr><th>Garantia</th><td colspan="3"><b>${dl.warranty_days ? `${dl.warranty_days} dias, até ${esc(d(dl.warranty_until))}` : "Sem garantia de serviço: a bike foi devolvida sem executar o orçamento."}</b></td></tr>
    </table>
    ${dl.notes ? `<p class="pre">${esc(dl.notes)}</p>` : ""}
    ${dl.warranty_days ? `<p class="small">Termo de garantia: o serviço executado tem garantia de ${dl.warranty_days} dias a partir da entrega (CDC, art. 26). Se notar algo errado no que foi feito, traga a bike: o reparo do próprio serviço é sem custo dentro do prazo. Peças novas seguem também a garantia do fabricante. Peças trazidas pelo cliente não têm garantia da oficina sobre a peça. A garantia não cobre queda, acidente ou desgaste natural de uso.</p>` : ""}
  </section>`;
}

const sig = (who: string[]) => `<div class="sigs">${who.map((w) => `<div><span></span>${esc(w)}</div>`).join("")}</div>`;

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#F4EFE6;color:#1D1B18;font:14px/1.45 "Helvetica Neue",Helvetica,Arial,sans-serif}
.sheet{max-width:820px;margin:24px auto;background:#FFFDF8;border:2px solid #1D1B18;padding:28px 32px}
.head{display:flex;justify-content:space-between;gap:16px;padding-bottom:14px;border-bottom:2px dashed #1D1B18;margin-bottom:14px}
.brand{font-weight:800;font-size:20px;letter-spacing:-.01em}.label{font:700 11px/1.3 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:#5E5850}
.num{text-align:right}.big{font:700 26px/1.1 ui-monospace,Menlo,monospace}.muted{color:#5E5850}.small{font-size:12px;color:#5E5850}
h2{font:700 12px/1.3 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;margin:22px 0 8px;padding-top:14px;border-top:2px dashed #1D1B18}
h3{font-size:13px;margin:12px 0 4px}p{margin:4px 0}.pre{white-space:pre-line}
table{width:100%;border-collapse:collapse}.kv th{width:16%;text-align:left;font:600 11px/1.3 ui-monospace,Menlo,monospace;text-transform:uppercase;color:#5E5850;padding:6px 8px 6px 0;vertical-align:top}
.kv td{padding:6px 12px 6px 0;vertical-align:top}.list th,.list td{border-bottom:1px solid #D9D1C3;padding:6px 8px 6px 0;text-align:left;vertical-align:top}
.list thead th{font:600 11px/1.3 ui-monospace,Menlo,monospace;text-transform:uppercase;color:#5E5850}.r{text-align:right!important;white-space:nowrap}
.list tr.warn td{font-weight:600}.list tfoot td{border:0;padding-top:4px}.list .total td{font-weight:800;font-size:16px;border-top:2px solid #1D1B18}
.photos{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}.photos img{width:100%;aspect-ratio:1;object-fit:cover;border:1px solid #1D1B18}
.sigs{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:48px}.sigs div{font-size:12px;color:#5E5850}.sigs span{display:block;border-top:1px solid #1D1B18;margin-bottom:4px}
.noprint{margin-top:24px}.noprint button{font:700 15px/1 inherit;padding:12px 18px;background:#C4EF3B;border:2px solid #1D1B18;cursor:pointer}
@media print{body{background:#fff}.sheet{border:0;margin:0;max-width:none;padding:0}.noprint{display:none}@page{margin:14mm}}
@media (max-width:600px){.sheet{margin:0;border:0;padding:18px}.kv th{width:30%}.kv tr{display:grid;grid-template-columns:30% 1fr}.photos{grid-template-columns:repeat(2,1fr)}.sigs{grid-template-columns:1fr}}
`;

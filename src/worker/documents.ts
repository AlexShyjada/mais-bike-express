/**
 * Documentos para imprimir ou salvar em PDF (Ctrl+P), na identidade do site (logo, Space Grotesk, preto e lime).
 * Fundo branco para imprimir bem; lime só como preenchimento com texto preto (selo do documento, total).
 *   entrada   → comprovante de entrada: como a bike chegou, acessórios, relato do cliente, assinaturas.
 *   os        → ordem de serviço: entrada + orçamento aprovado + entrega e termo de garantia.
 *   relatorio → relatório de serviço: checklist em semáforo, o que foi feito e o que recomendamos para a próxima.
 *   laudo     → laudo técnico (só serviço de diagnóstico): relato, constatação, testes, causa e recomendação.
 * O painel abre com fotos da entrada; o cliente abre pelo link dele (sem fotos, que são só da equipe).
 */
import { getCheckinItems } from "./settings";
import {
  addressText,
  ACCESSORIES, checkinRows, type CheckinItemDef, EXEC_STATUS_LABELS, PAYMENT_KIND_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, execProgress, CHECK_STATUS_LABELS, ORDER_LINE_KIND_LABELS, PART_ORIGIN_LABELS,
  type CheckinRecord, type DeliveryRecord, type DiagnosisRecord, type PaymentSummary, type QuoteLine,
} from "../shared/types";
import { SHOP } from "../shared/shop";
import { LOGO_BAR, LOGO_BIKEXPRESS, LOGO_MAIS, LOGO_VIEWBOX } from "../client/ui/logoPaths";
import { esc } from "./email/templates";
import { HttpError } from "./http";
import { parseCheckin, parseDelivery } from "./intake";
import { parseLogistics } from "./logistics";
import { toQuote, type QuoteRow } from "./quotes";
import { orderPayment } from "./loyalty";
import { LIGHT, parseDiagnosis, reportItems, reportSummary, type ReportItem } from "./reports";

/** Único script do documento: a CSP (security.ts) libera só ele, pelo hash. */
export const PRINT_JS = `document.getElementById("print").addEventListener("click",function(){print()});`;

export type DocKind = "entrada" | "os" | "relatorio" | "laudo";
export const docKind = (q?: string | null): DocKind => (q === "os" || q === "relatorio" || q === "laudo" ? q : "entrada");
const TITLES: Record<DocKind, string> = { entrada: "Comprovante de entrada", os: "Ordem de serviço", relatorio: "Relatório de serviço", laudo: "Laudo técnico" };
const TZ = "America/Bahia";
const dt = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms);
const d = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(ms);
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const phone = (p: string) => { const x = p.replace(/^55/, ""); return x.length >= 10 ? `(${x.slice(0, 2)}) ${x.slice(2, -4)}-${x.slice(-4)}` : p; };

export async function renderDocument(db: D1Database, orderId: string, kind: DocKind, opts: { photos: boolean }) {
  const o = await db.prepare(
    `SELECT o.number, o.customer_name, o.customer_phone, o.customer_email, o.bike_label, o.created_at, o.checkin, o.delivery, o.logistics, o.diagnosis, b.serial
     FROM orders o LEFT JOIN bikes b ON b.id = o.bike_id WHERE o.id = ?`
  ).bind(orderId).first<{ number: number; customer_name: string; customer_phone: string; customer_email: string | null; bike_label: string; created_at: number; checkin: string | null; delivery: string | null; logistics: string | null; diagnosis: string | null; serial: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const photoKind = kind === "relatorio" ? "saida" : "entrada";
  const [items, quotes, photos, declined] = await db.batch([
    db.prepare("SELECT service_name FROM order_items WHERE order_id = ? ORDER BY position").bind(orderId),
    db.prepare("SELECT * FROM quotes WHERE order_id = ? AND status = 'approved' ORDER BY revision DESC").bind(orderId),
    db.prepare("SELECT id FROM uploads WHERE order_id = ? AND kind = ? ORDER BY created_at").bind(orderId, photoKind),
    db.prepare("SELECT description FROM order_lines WHERE order_id = ? AND declined = 1 ORDER BY position").bind(orderId),
  ]);
  const checkin = parseCheckin(o.checkin);
  const lg = parseLogistics(o.logistics);
  const delivery = parseDelivery(o.delivery);
  const approved = (quotes.results as QuoteRow[]).map((q) => toQuote(q));
  const services = (items.results as { service_name: string }[]).map((i) => i.service_name).join(", ");
  const photoIds = opts.photos ? (photos.results as { id: string }[]).map((p) => p.id) : [];

  const title = TITLES[kind];
  const head = `
    <header class="head">
      <div class="brand">
        <svg class="logo" viewBox="${LOGO_VIEWBOX}" role="img" aria-label="${esc(SHOP.name)}"><path fill="#0B0B0B" d="${LOGO_MAIS}"/><path fill="#C4EF3B" d="${LOGO_BAR}"/><path fill="#0B0B0B" d="${LOGO_BIKEXPRESS}"/></svg>
        <div class="muted">Oficina de bike em ${esc(SHOP.city)}${SHOP.whatsapp ? ` · WhatsApp ${esc(phone(SHOP.whatsapp))}` : ""}${SHOP.instagram ? ` · @${esc(SHOP.instagram)}` : ""}</div>
      </div>
      <div class="num"><div class="doc-chip">${esc(title)}</div><div class="big">Nº ${esc(o.number)}</div></div>
    </header>
    <table class="kv">
      <tr><th>Cliente</th><td>${esc(o.customer_name)}</td><th>WhatsApp</th><td>${esc(phone(o.customer_phone))}</td></tr>
      <tr><th>Bike</th><td>${esc(o.bike_label || "—")}</td><th>Nº de série</th><td>${esc(o.serial || "—")}</td></tr>
      <tr><th>Serviço pedido</th><td>${esc(services || "—")}</td><th>Pedido em</th><td>${esc(dt(o.created_at))}</td></tr>
      ${checkin ? `<tr><th>Entrada da bike</th><td colspan="3">${esc(dt(checkin.at))}</td></tr>` : ""}
      ${lg.arrival === "pickup" || lg.return === "delivery" ? `<tr><th>Chegada</th><td>${esc(lg.arrival === "pickup" ? `Coleta: ${addressText(lg.pickup_address)}` : "Cliente trouxe")}</td><th>Volta</th><td>${esc(lg.return === "delivery" ? `Entrega: ${addressText(lg.delivery_address)}` : "Cliente retira")}</td></tr>` : ""}
    </table>`;

  const body: string[] = [];
  let signatures = "";
  let legal = "";
  if (kind === "entrada" || kind === "os") {
    body.push(checkinSection(checkin, photoIds, await getCheckinItems(db)));
    if (kind === "os") body.push(quoteSection(approved), paymentSection(await orderPayment(db, orderId)), deliverySection(delivery));
    signatures = kind === "entrada"
      ? sig(["Cliente (entregou a bike)", "Mais Bikexpress (recebeu)"])
      : delivery ? sig([lg.return === "delivery" ? "Cliente (recebeu a bike)" : "Cliente (retirou a bike)", "Mais Bikexpress (entregou)"]) : "";
    if (kind === "entrada") legal = `<p class="small">A bike fica sob a guarda da oficina a partir desta data. Nenhum serviço é feito sem orçamento aprovado pelo cliente (CDC, arts. 39 e 40). As avarias marcadas acima já existiam na entrada.</p>`;
  } else {
    const rItems = await reportItems(db, orderId);
    const declinedLines = (declined.results as { description: string }[]).map((r) => r.description);
    if (kind === "relatorio") {
      body.push(relatorioSection(rItems, approved[0] ?? null, declinedLines, photoIds));
      legal = `<p class="small">Verde: feito ou conferido, sem problema. Amarelo: funciona, mas pede atenção nas próximas semanas. Vermelho: precisa de troca ou conserto para pedalar com segurança. As recomendações não são cobradas sem um novo orçamento aprovado por você.</p>`;
    } else {
      const dg = parseDiagnosis(o.diagnosis);
      if (!dg) throw new HttpError(404, "O laudo ainda não foi escrito.");
      body.push(laudoSection(dg, checkin, rItems));
      signatures = sig([`${dg.technician || "Técnico responsável"} (Mais Bikexpress)`, "Cliente (ciente)"]);
      legal = `<p class="small">Este laudo descreve o estado da bike no dia da avaliação, com base em inspeção visual e nos testes listados. Não é orçamento: qualquer serviço só é feito depois que você aprovar o orçamento (CDC, arts. 39 e 40).</p>`;
    }
  }

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} nº ${esc(o.number)} · ${esc(SHOP.name)}</title><style>${CSS}</style></head>
<body><main class="sheet">${head}${body.join("")}${legal}${signatures}
<footer class="foot">${esc(SHOP.name)} · Oficina de bike em ${esc(SHOP.city)} · Emitido em ${esc(dt(Date.now()))}</footer>
<p class="noprint"><button id="print">Imprimir ou salvar em PDF</button></p></main><script>${PRINT_JS}</script></body></html>`;
}

function checkinSection(c: CheckinRecord | null, photoIds: string[], defs: CheckinItemDef[]) {
  if (!c) return `<section><h2>Entrada da bike</h2><p class="muted">Checklist de entrada ainda não registrado.</p></section>`;
  const rows = checkinRows(defs, c.items).map((v) =>
    `<tr class="${v.status === "damage" ? "warn" : ""}"><td>${esc(v.label)}</td><td>${esc(CHECK_STATUS_LABELS[v.status])}</td><td>${esc(v.note)}</td></tr>`
  ).join("");
  const acc = [...c.accessories.filter((a) => (ACCESSORIES as readonly string[]).includes(a)), ...(c.other_accessories ? [c.other_accessories] : [])];
  return `<section><h2>Entrada da bike</h2>
    ${c.customer_report ? `<h3>Relato do cliente</h3><p class="pre">${esc(c.customer_report)}</p>` : ""}
    <h3>Como a bike chegou</h3>
    <table class="list"><thead><tr><th>Parte</th><th>Estado</th><th>Observação</th></tr></thead><tbody>${rows || `<tr><td colspan="3">—</td></tr>`}</tbody></table>
    <h3>Acessórios deixados com a bike</h3><p>${acc.length ? esc(acc.join(", ")) : "Nenhum"}</p>
    ${c.notes ? `<h3>Observações</h3><p class="pre">${esc(c.notes)}</p>` : ""}
    ${photoIds.length ? `<div class="photos">${photoIds.map((id) => `<img src="/files/${esc(id)}?w=960" alt="Foto da entrada">`).join("")}</div>` : ""}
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

function paymentSection(p: PaymentSummary) {
  if (p.status === "none" && !p.entries.length) return "";
  const rows = p.entries.map((e) => `<tr><td>${esc(PAYMENT_KIND_LABELS[e.kind])}</td><td>${esc(PAYMENT_METHOD_LABELS[e.method])}${e.note ? ` <span class="muted">(${esc(e.note)})</span>` : ""}</td><td>${esc(d(e.at))}</td><td class="r">${e.kind === "refund" ? "− " : ""}${esc(money(e.amount_cents))}</td></tr>`).join("");
  return `<section><h2>Pagamento · ${esc(PAYMENT_STATUS_LABELS[p.status])}</h2>
    <table class="list">${rows ? `<thead><tr><th>Lançamento</th><th>Forma</th><th>Data</th><th class="r">Valor</th></tr></thead><tbody>${rows}</tbody>` : ""}
    <tfoot>
      ${p.discount_cents ? `<tr><td colspan="3">Desconto</td><td class="r">− ${esc(money(p.discount_cents))}</td></tr>` : ""}
      <tr><td colspan="3">Pago</td><td class="r">${esc(money(p.paid_cents))}</td></tr>
      <tr class="total"><td colspan="3">${p.balance_cents < 0 ? "Crédito do cliente" : "Falta pagar"}</td><td class="r">${esc(money(Math.abs(p.balance_cents)))}</td></tr>
    </tfoot></table>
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
    ${dl.warranty_days ? `<p class="small terms">Termo de garantia: o serviço executado tem garantia de ${dl.warranty_days} dias a partir da entrega (CDC, art. 26). Se notar algo errado no que foi feito, traga a bike: o reparo do próprio serviço é sem custo dentro do prazo. Peças novas seguem também a garantia do fabricante. Peças trazidas pelo cliente não têm garantia da oficina sobre a peça. A garantia não cobre queda, acidente ou desgaste natural de uso.</p>` : ""}
  </section>`;
}

const DOT: Record<"green" | "yellow" | "red", string> = { green: "Verde", yellow: "Amarelo", red: "Vermelho" };

function relatorioSection(items: ReportItem[], q: ReturnType<typeof toQuote> | null, declined: string[], photoIds: string[]) {
  const sum = reportSummary(items);
  const withList = items.filter((i) => i.checklist.length);
  const tables = withList.map((it) => {
    const rows = it.checklist.map((task, i) => {
      const t = it.execution?.tasks[i];
      const light = t?.status ? LIGHT[t.status] : null;
      return `<tr><td><span class="dot ${light ?? "none"}" aria-hidden="true"></span>${esc(task)}</td><td>${light ? `${esc(EXEC_STATUS_LABELS[t!.status!])} <span class="muted">(${DOT[light]})</span>` : `<span class="muted">Não conferido</span>`}</td><td>${esc(t?.note ?? "")}</td></tr>`;
    }).join("");
    return `<h3>${esc(it.service_name)}</h3><table class="list"><thead><tr><th>Item</th><th>Resultado</th><th>Observação</th></tr></thead><tbody>${rows}</tbody></table>`;
  }).join("");
  const ok = new Set(q?.approved_line_ids ?? []);
  const done = q ? q.lines.filter((l) => ok.has(l.id)) : [];
  const flagged = withList.flatMap((it) => it.checklist.flatMap((task, i) => {
    const t = it.execution?.tasks[i];
    return t?.status === "attention" || t?.status === "urgent" ? [{ light: LIGHT[t.status], text: `${task}${t.note ? `: ${t.note}` : ""}` }] : [];
  }));
  const recs = [...flagged.sort((a, b) => (a.light === "red" ? -1 : 0) - (b.light === "red" ? -1 : 0)), ...declined.map((d) => ({ light: "yellow" as const, text: `${d} (orçado e não aprovado desta vez)` }))];
  return `<section><h2>Resumo</h2>
    ${sum ? `<div class="lights"><div><span class="dot green"></span><b>${sum.green}</b> em ordem</div><div><span class="dot yellow"></span><b>${sum.yellow}</b> ${sum.yellow === 1 ? "pede" : "pedem"} atenção</div><div><span class="dot red"></span><b>${sum.red}</b> ${sum.red === 1 ? "urgente" : "urgentes"}</div></div>` : `<p class="muted">O checklist ainda não foi marcado pelo mecânico.</p>`}
  </section>
  ${tables ? `<section><h2>Checklist da revisão</h2>${tables}</section>` : ""}
  <section><h2>O que foi feito</h2>${done.length ? `<ul>${done.map((l) => `<li>${esc(l.description)}${l.quantity > 1 ? ` (${l.quantity}×)` : ""}</li>`).join("")}</ul>` : `<p class="muted">Sem orçamento aprovado.</p>`}</section>
  <section><h2>Recomendações para a próxima visita</h2>${recs.length ? `<ul class="recs">${recs.map((r) => `<li><span class="dot ${r.light}"></span>${esc(r.text)}</li>`).join("")}</ul>` : `<p>Nada pendente. A bike saiu em ordem.</p>`}</section>
  ${photoIds.length ? `<section><h2>Fotos da saída</h2><div class="photos">${photoIds.map((id) => `<img src="/files/${esc(id)}?w=960" alt="Foto da saída">`).join("")}</div></section>` : ""}`;
}

function laudoSection(dg: DiagnosisRecord, c: CheckinRecord | null, items: ReportItem[]) {
  const p = (h: string, v: string) => (v ? `<h3>${h}</h3><p class="pre">${esc(v)}</p>` : "");
  const checks = items.filter((i) => i.report_kind === "laudo" && execProgress(i.checklist, i.execution).done > 0).map((it) =>
    `<table class="list"><thead><tr><th>Item avaliado</th><th>Resultado</th><th>Observação</th></tr></thead><tbody>${it.checklist.map((task, i) => {
      const t = it.execution?.tasks[i];
      return `<tr><td><span class="dot ${t?.status ? LIGHT[t.status] : "none"}"></span>${esc(task)}</td><td>${t?.status ? esc(EXEC_STATUS_LABELS[t.status]) : `<span class="muted">—</span>`}</td><td>${esc(t?.note ?? "")}</td></tr>`;
    }).join("")}</tbody></table>`).join("");
  return `<section><h2>Avaliação</h2>
    <table class="kv"><tr><th>Avaliado em</th><td>${esc(dt(dg.at))}</td><th>Técnico</th><td>${esc(dg.technician || "—")}</td></tr></table>
    ${p("Relato do cliente", c?.customer_report ?? "")}
    ${p("Constatação", dg.findings)}
    ${p("Testes feitos", dg.tests)}
    ${checks ? `<h3>Itens avaliados</h3>${checks}` : ""}
    ${p("Causa provável", dg.cause)}
    ${p("Recomendação", dg.recommendation)}
  </section>`;
}

const sig = (who: string[]) => `<div class="sigs">${who.map((w) => `<div><span></span>${esc(w)}</div>`).join("")}</div>`;

const CSS = `
@font-face{font-family:"Space Grotesk";font-weight:500;font-display:swap;src:url(/fonts/space-grotesk-latin-500-normal.woff2) format("woff2")}
@font-face{font-family:"Space Grotesk";font-weight:700;font-display:swap;src:url(/fonts/space-grotesk-latin-700-normal.woff2) format("woff2")}
:root{--ink:#0B0B0B;--lime:#C4EF3B;--paper:#F4F5F0;--line:#E6E7E1;--muted:#5F6158;--display:"Space Grotesk",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",sans-serif}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
.sheet{max-width:840px;margin:32px auto;background:#fff;border-radius:24px;box-shadow:0 1px 0 rgba(0,0,0,.04),0 12px 32px rgba(0,0,0,.08);padding:36px 40px}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:20px;margin-bottom:20px;border-bottom:2px solid var(--ink)}
.logo{display:block;height:44px;width:auto;margin-bottom:8px}.num{text-align:right;display:grid;justify-items:end;gap:8px}
.doc-chip{display:inline-flex;align-items:center;min-height:28px;padding:0 12px;border-radius:999px;background:var(--lime);color:var(--ink);font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.big{font:700 32px/1 var(--display);letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.muted{color:var(--muted)}.small{font-size:12px;color:var(--muted)}
h2{display:flex;align-items:center;gap:10px;font:700 18px/1.25 var(--display);letter-spacing:-.01em;margin:28px 0 10px;padding-top:20px;border-top:1px solid var(--line);break-after:avoid}
h2::before{content:"";flex:none;width:18px;height:6px;border-radius:3px;background:var(--lime);box-shadow:inset 0 0 0 1px rgba(0,0,0,.14)}
h3{font-size:13px;font-weight:700;margin:14px 0 4px}p{margin:4px 0}.pre{white-space:pre-line}
table{width:100%;border-collapse:collapse}
.kv{border-collapse:separate;border-spacing:0;background:var(--paper);border-radius:16px;overflow:hidden}
.kv th{width:16%;text-align:left;font-size:12px;font-weight:600;color:var(--muted);padding:10px 8px 10px 16px;vertical-align:top}
.kv td{padding:10px 16px 10px 0;vertical-align:top;font-weight:500}.kv tr+tr th,.kv tr+tr td{border-top:1px solid #E6E7E1}
.list th,.list td{border-bottom:1px solid var(--line);padding:8px 10px 8px 0;text-align:left;vertical-align:top}
.list thead th{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);border-bottom:1.5px solid var(--ink)}
.r{text-align:right!important;white-space:nowrap;font-variant-numeric:tabular-nums}
.list tr.warn td{font-weight:700}.list tr.warn td:first-child{box-shadow:inset 3px 0 0 #D9442B;padding-left:10px}
.list tfoot td{border:0;padding-top:6px}
.list .total td{font:700 17px/1.3 var(--display);background:var(--lime);padding:10px 12px}.list .total td:first-child{border-radius:12px 0 0 12px}.list .total td:last-child{border-radius:0 12px 12px 0}
.photos{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px}.photos img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px}
.terms{margin-top:12px;padding:14px 16px;border-radius:16px;background:var(--paper);color:var(--ink)}
.sigs{display:grid;grid-template-columns:1fr 1fr;gap:48px;margin-top:56px;break-inside:avoid}.sigs div{font-size:12px;color:var(--muted)}.sigs span{display:block;border-top:1.5px solid var(--ink);margin-bottom:6px}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;border:1px solid var(--ink);margin-right:8px;vertical-align:baseline}
.dot.green{background:#3FA34D}.dot.yellow{background:#F2C230}.dot.red{background:#D9442B}.dot.none{background:transparent}
.lights{display:flex;gap:10px;flex-wrap:wrap;font-size:15px}.lights>div{display:inline-flex;align-items:center;gap:4px;padding:8px 14px;border-radius:999px;background:var(--paper)}.lights .dot{margin-right:4px}
.recs{list-style:none;padding:0}.recs li{padding:6px 0;border-bottom:1px solid var(--line)}ul{margin:4px 0;padding-left:20px}
.foot{margin-top:32px;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--muted)}
.noprint{margin-top:24px}.noprint button{font:700 16px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;min-height:52px;padding:0 24px;background:var(--lime);color:var(--ink);border:0;border-radius:999px;cursor:pointer}
.noprint button:hover{background:#B2DE24}.noprint button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
section,table{break-inside:auto}tr{break-inside:avoid}
@media print{body{background:#fff}.sheet{box-shadow:none;border-radius:0;margin:0;max-width:none;padding:0}.noprint{display:none}@page{margin:14mm}}
@media (max-width:600px){.sheet{margin:0;border-radius:0;box-shadow:none;padding:20px}.head{flex-direction:column}.num{text-align:left;justify-items:start}.logo{height:36px}
.kv th{width:auto}.kv tr{display:grid;grid-template-columns:34% 1fr}.photos{grid-template-columns:repeat(2,1fr)}.sigs{grid-template-columns:1fr}}
`;

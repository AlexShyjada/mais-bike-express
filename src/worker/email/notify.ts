/**
 * Quais e-mails o sistema manda e quando. Tudo roda em segundo plano (waitUntil): o pedido não espera o e-mail.
 *
 *   Pedido novo            → cliente (se deixou e-mail) + oficina (SHOP_NOTIFY_EMAIL)
 *   Pedido muda de etapa   → cliente, só nas etapas com papel definido (orçamento, em execução, pronta, entregue, cancelado)
 *   Horário confirmado/cancelado na agenda → cliente
 *   Orçamento enviado      → cliente, com o link para aprovar (etapa "orçamento em avaliação")
 *   Cliente respondeu ao orçamento pelo link → oficina
 *   Bike recebida (checklist de entrada salvo pela 1ª vez) → cliente, com o comprovante
 *   Entregue               → cliente, com a garantia e a OS
 */
import { getCheckinItems } from "../settings";
import { APPOINTMENT_KIND_LABELS, ARRIVAL_LABELS, RETURN_LABELS, addressText, cityLine, formatCep, streetLine, checkinRows, ORDER_LINE_KIND_LABELS, PART_ORIGIN_LABELS, type Answer, type AddressValue, type Quote, type QuoteLine } from "../../shared/types";
import { isEmail } from "../http";
import { parseCheckin, parseDelivery } from "../intake";
import { parseLogistics } from "../logistics";
import type { Env } from "../env";
import { mailEnabled, sendMail } from "./brevo";
import { render, whatsappLink, type Row } from "./templates";

const TZ = "America/Bahia";
const when = (ms: number) => {
  const d = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(ms);
  const h = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(ms);
  return `${d}, às ${h}`;
};
const dateOnly = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(ms);
const isoBr = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "");
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const phoneLabel = (p: string) => {
  const d = p.replace(/^55/, "");
  return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : p;
};

type OrderRow = {
  id: string; number: number; customer_name: string; customer_phone: string; customer_email: string | null;
  bike_label: string; total_cents: number | null; notes: string; logistics: string | null;
};
type ItemRow = { service_name: string; answers: string };
type ApptRow = { kind: keyof typeof APPOINTMENT_KIND_LABELS; starts_at: number; status: string };

async function load(env: Env, orderId: string) {
  const db = env.DB;
  const [order, item, appt] = await Promise.all([
    db.prepare("SELECT id, number, customer_name, customer_phone, customer_email, bike_label, total_cents, notes, logistics FROM orders WHERE id = ?").bind(orderId).first<OrderRow>(),
    // Todos os serviços da OS no nome ("Revisão + Troca de pneu"); respostas do principal
    db.prepare(
      `SELECT (SELECT group_concat(service_name, ' + ') FROM (SELECT service_name FROM order_items WHERE order_id = ?1 ORDER BY position)) AS service_name, answers
       FROM order_items WHERE order_id = ?1 ORDER BY position LIMIT 1`
    ).bind(orderId).first<ItemRow>(),
    db.prepare(
      `SELECT a.kind, a.starts_at, a.status FROM appointments a JOIN order_items i ON i.id = a.order_item_id
       WHERE i.order_id = ? AND a.status NOT IN ('canceled', 'rescheduled') ORDER BY a.starts_at DESC LIMIT 1`
    ).bind(orderId).first<ApptRow>(),
  ]);
  return order ? { order, item, appt } : null;
}

/** "Chegada" e "Volta" da OS, com endereço quando a equipe busca ou entrega. */
const logisticsRows = (o: OrderRow): Row[] => {
  const l = parseLogistics(o.logistics);
  if (l.arrival === "shop" && l.return === "shop") return [];
  return [
    ["Chegada", l.arrival === "pickup" ? `${ARRIVAL_LABELS.pickup}\n${addressText(l.pickup_address)}` : "Você traz na oficina"],
    ["Volta", l.return === "delivery" ? `${RETURN_LABELS.delivery}\n${addressText(l.delivery_address)}` : "Você retira na oficina"],
    ...(l.note ? [["Observação", l.note] as Row] : []),
  ];
};

const apptRow = (a: ApptRow | null): Row | null =>
  a ? [a.kind === "pickup" ? "Coleta" : APPOINTMENT_KIND_LABELS[a.kind], when(a.starts_at)] : null;

const answerText = (a: Answer): string => {
  const v = a.value;
  if (v == null || v === "") return "";
  if (a.type === "images") return Array.isArray(v) && v.length ? `${v.length} foto(s)` : "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") {
    const ad = v as AddressValue;
    return [streetLine(ad), ad.district, cityLine(ad), ad.cep && `CEP ${formatCep(ad.cep)}`, ad.reference && `Ref.: ${ad.reference}`].filter(Boolean).join("\n");
  }
  if (a.type === "phone") return phoneLabel(String(v));
  return String(v);
};

const customerTo = (o: OrderRow) => (o.customer_email && isEmail(o.customer_email) ? [{ email: o.customer_email, name: o.customer_name }] : []);
const shopTo = (env: Env) =>
  (env.SHOP_NOTIFY_EMAIL ?? "").split(/[,;\s]+/).map((s) => s.trim()).filter(isEmail).map((email) => ({ email }));
const replyToShop = (env: Env) => {
  const first = shopTo(env)[0];
  return first ? { email: first.email, name: "Mais Bikexpress" } : undefined;
};
const talkOutro = (number: number) => {
  const wa = whatsappLink(`Oi! Sobre o pedido nº ${number}`);
  return wa ? `Dúvidas? Responda este e-mail ou chame no WhatsApp: ${wa}` : "Dúvidas? É só responder este e-mail.";
};

// ---------- Pedido novo

export async function notifyNewOrder(env: Env, origin: string, orderId: string) {
  if (!mailEnabled(env)) return;
  const data = await load(env, orderId);
  if (!data) return;
  const { order: o, item, appt } = data;
  const service = item?.service_name ?? "Serviço";
  const answers = item ? (JSON.parse(item.answers) as Answer[]) : [];
  const ap = apptRow(appt);

  const toCustomer = customerTo(o);
  if (toCustomer.length) {
    const wa = whatsappLink(`Oi! Sobre o pedido nº ${o.number}`);
    const m = render({
      origin,
      preheader: appt ? `${service}: ${when(appt.starts_at)}.` : `${service}: a gente já está olhando.`,
      badge: "PEDIDO RECEBIDO",
      title: `Recebemos seu pedido, ${firstName(o.customer_name)}!`,
      intro: [
        appt
          ? appt.kind === "pickup"
            ? "Seu horário de coleta está reservado. A equipe confirma com você antes de sair para buscar a bike."
            : "Seu horário está reservado. Se precisar mudar, fale com a gente."
          : "A equipe vai olhar o pedido e falar com você pelo WhatsApp em breve.",
      ],
      number: o.number,
      rows: [["Serviço", service], ["Bike", o.bike_label], ...(ap ? [ap] : []), ...logisticsRows(o)],
      cta: wa ? { label: "Falar no WhatsApp", href: wa } : undefined,
      outro: ["Guarde o número do pedido: ele ajuda a gente a achar sua bike rapidinho."],
    });
    await sendMail(env, { to: toCustomer, replyTo: replyToShop(env), subject: `Pedido nº ${o.number} recebido · Mais Bikexpress`, tag: "pedido-recebido", ...m });
  }

  const toShop = shopTo(env);
  if (toShop.length) {
    const m = render({
      origin,
      preheader: `${o.customer_name} · ${service}${appt ? ` · ${when(appt.starts_at)}` : ""}`,
      badge: "PEDIDO NOVO",
      title: `${service} · ${o.customer_name}`,
      intro: ["Chegou um pedido pelo site."],
      number: o.number,
      rows: [
        ["Cliente", o.customer_name],
        ["WhatsApp", phoneLabel(o.customer_phone)],
        ["E-mail", o.customer_email ?? ""],
        ["Bike", o.bike_label],
        ...(ap ? [ap] : []),
        ...logisticsRows(o),
        ...answers.map((a): Row => [a.label, answerText(a)]),
      ],
      cta: { label: "Abrir no painel", href: `${origin}/painel/` },
    });
    await sendMail(env, {
      to: toShop,
      replyTo: o.customer_email && isEmail(o.customer_email) ? { email: o.customer_email, name: o.customer_name } : undefined,
      subject: `Pedido nº ${o.number}: ${service} · ${o.customer_name}`,
      tag: "pedido-novo-oficina",
      ...m,
    });
  }
}

// ---------- Mudança de etapa (papel da coluna no quadro)

type StageCopy = { badge: string; subject: string; title: (n: string) => string; intro: string };
const STAGES: Record<string, StageCopy> = {
  quote_review: {
    badge: "ORÇAMENTO PRONTO",
    subject: "Seu orçamento está pronto",
    title: (n) => `${n}, seu orçamento está pronto`,
    intro: "Confira os itens e aprove pelo link, ou chame a gente para tirar dúvidas. Só começamos o serviço depois do seu ok.",
  },
  approved: {
    badge: "EM EXECUÇÃO",
    subject: "Começamos o serviço na sua bike",
    title: (n) => `Mãos à obra, ${n}!`,
    intro: "Sua bike já está na bancada. A gente avisa quando ficar pronta.",
  },
  waiting_parts: {
    badge: "AGUARDANDO PEÇA",
    subject: "Estamos esperando uma peça",
    title: (n) => `${n}, falta só uma peça`,
    intro: "Uma peça da sua bike está a caminho. Assim que chegar, a gente continua o serviço e avisa.",
  },
  declined: {
    badge: "SEM SERVIÇO",
    subject: "Combinado: sua bike volta sem o serviço",
    title: (n) => `Tudo certo, ${n}`,
    intro: "Registramos que você não quer seguir com o orçamento. Combine com a gente a retirada da bike pelo WhatsApp ou respondendo este e-mail.",
  },
  ready: {
    badge: "BIKE PRONTA",
    subject: "Sua bike está pronta",
    title: (n) => `${n}, sua bike está pronta!`,
    intro: "Pode vir buscar quando quiser no horário da oficina, ou combine a entrega com a gente.",
  },
  done: {
    badge: "ENTREGUE",
    subject: "Obrigado pela confiança",
    title: (n) => `Valeu, ${n}!`,
    intro: "Sua bike foi entregue. Bom pedal! Se notar qualquer coisa estranha nos próximos dias, fale com a gente.",
  },
  canceled: {
    badge: "PEDIDO CANCELADO",
    subject: "Seu pedido foi cancelado",
    title: () => "Pedido cancelado",
    intro: "Seu pedido foi cancelado. Se foi engano ou quiser remarcar, é só responder este e-mail.",
  },
};

export const STAGE_ROLES_WITH_EMAIL = Object.keys(STAGES);

export async function notifyStage(env: Env, origin: string, orderId: string, role: string | null) {
  const copy = role ? STAGES[role] : undefined;
  if (!copy || !mailEnabled(env)) return;
  const data = await load(env, orderId);
  if (!data) return;
  const { order: o, item, appt } = data;
  const to = customerTo(o);
  if (!to.length) return;

  const rows: Row[] = [["Serviço", item?.service_name ?? ""], ["Bike", o.bike_label]];
  let cta: { label: string; href: string } | undefined;
  if (role === "quote_review") {
    // Com orçamento enviado pelo painel: os itens daquela revisão, prazos, validade e o link para aprovar
    const q = await env.DB.prepare(
      "SELECT q.lines, q.required_cents, q.total_cents, q.valid_until, q.starts_on, q.ends_on, q.payment_terms, q.warranty_days, o.access_token FROM quotes q JOIN orders o ON o.id = q.order_id WHERE q.order_id = ? AND q.status = 'sent' ORDER BY q.revision DESC LIMIT 1"
    ).bind(orderId).first<Pick<Quote, "required_cents" | "total_cents" | "valid_until" | "starts_on" | "ends_on" | "payment_terms" | "warranty_days"> & { lines: string; access_token: string }>();
    if (q) {
      const lines = JSON.parse(q.lines) as QuoteLine[];
      rows.push(...quoteRows(lines));
      rows.push([q.required_cents < q.total_cents ? "Total (sem os recomendados)" : "Total", money(q.required_cents), "total"]);
      if (q.starts_on || q.ends_on) rows.push(["Previsão", [q.starts_on && `início ${isoBr(q.starts_on)}`, q.ends_on && `pronta ${isoBr(q.ends_on)}`].filter(Boolean).join(" · ")]);
      rows.push(["Pagamento", q.payment_terms], ["Garantia", `${q.warranty_days} dias a partir da entrega`], ["Válido até", dateOnly(q.valid_until)]);
      cta = { label: "Ver e aprovar orçamento", href: `${origin}/acompanhar?c=${q.access_token}` };
    } else {
      const { results: lines } = await env.DB.prepare(
        "SELECT description, quantity, unit_cents FROM order_lines WHERE order_id = ? AND declined = 0 ORDER BY position"
      ).bind(orderId).all<{ description: string; quantity: number; unit_cents: number }>();
      for (const l of lines) rows.push([l.quantity > 1 ? `${l.quantity}× ${l.description}` : l.description, money(l.quantity * l.unit_cents), true]);
      if (o.total_cents != null) rows.push(["Total", money(o.total_cents), "total"]);
    }
  }
  if (role === "done") {
    const r = await env.DB.prepare("SELECT delivery, access_token FROM orders WHERE id = ?").bind(orderId).first<{ delivery: string | null; access_token: string | null }>();
    const dl = parseDelivery(r?.delivery);
    if (dl) rows.push(["Entregue em", dateOnly(dl.at)], ...(dl.warranty_days ? [["Garantia do serviço", `${dl.warranty_days} dias, até ${dateOnly(dl.warranty_until)}`] as Row] : []));
    if (r?.access_token) cta = { label: "Ver ordem de serviço e garantia", href: `${origin}/acompanhar?c=${r.access_token}` };
  }
  // Só mostra o horário se ele ainda vai acontecer (ex.: coleta ou entrega marcada)
  const ap = role !== "canceled" && appt && appt.starts_at > Date.now() ? apptRow(appt) : null;
  if (ap) rows.push(ap);
  // Bike pronta com entrega: a equipe combina o horário (em vez de "pode vir buscar")
  const lg = parseLogistics(o.logistics);
  const intro = role === "ready" && lg.return === "delivery"
    ? `A equipe vai combinar com você o horário da entrega em ${addressText(lg.delivery_address) || "seu endereço"}.`
    : role === "declined" && lg.return === "delivery"
      ? "Registramos que você não quer seguir com o orçamento. A equipe vai combinar com você o horário para devolver a bike."
      : copy.intro;

  const m = render({
    origin,
    preheader: intro,
    badge: copy.badge,
    title: copy.title(firstName(o.customer_name)),
    intro: [intro],
    number: o.number,
    rows,
    cta,
    outro: [talkOutro(o.number)],
  });
  await sendMail(env, { to, replyTo: replyToShop(env), subject: `${copy.subject} · pedido nº ${o.number}`, tag: `etapa-${role}`, ...m });
}

/** Itens do orçamento agrupados como pede o art. 40 (peças, mão de obra, outros), recomendados marcados. */
function quoteRows(lines: QuoteLine[]): Row[] {
  const out: Row[] = [];
  for (const kind of ["part", "labor", "other"] as const) {
    for (const l of lines.filter((x) => x.kind === kind)) {
      const origin = l.kind === "part" && l.part_origin ? ` (${PART_ORIGIN_LABELS[l.part_origin].toLowerCase()})` : "";
      const label = `${ORDER_LINE_KIND_LABELS[kind]}: ${l.quantity > 1 ? `${l.quantity}× ` : ""}${l.description}${origin}${l.optional ? " · recomendado, opcional" : ""}`;
      out.push([label, money(l.quantity * l.unit_cents), true]);
    }
  }
  return out;
}

// ---------- O cliente respondeu ao orçamento pelo link → oficina

export async function notifyQuoteResponse(env: Env, origin: string, orderId: string, q: Quote) {
  if (!mailEnabled(env)) return;
  const toShop = shopTo(env);
  if (!toShop.length) return;
  const data = await load(env, orderId);
  if (!data) return;
  const o = data.order;
  const approved = q.status === "approved";
  const partial = approved && q.approved_cents != null && q.approved_cents < q.total_cents;
  const refused = approved ? q.lines.filter((l) => !(q.approved_line_ids ?? []).includes(l.id)) : [];
  const verb = !approved ? "recusou" : partial ? "aprovou em parte" : "aprovou";
  const m = render({
    origin,
    preheader: `${o.customer_name} ${verb} o orçamento (revisão ${q.revision}).`,
    badge: !approved ? "ORÇAMENTO RECUSADO" : "ORÇAMENTO APROVADO",
    title: `${o.customer_name} ${verb} o orçamento`,
    intro: [
      !approved
        ? "O pedido foi para a etapa de recusados: combine a devolução da bike com o cliente e registre a entrega no painel."
        : partial ? "Os itens recomendados que o cliente não marcou ficaram fora do total." : "Pode começar o serviço.",
    ],
    number: o.number,
    rows: [
      ["Bike", o.bike_label],
      ["Revisão", String(q.revision)],
      ...(approved ? [["Aprovado", money(q.approved_cents ?? 0)] as Row] : []),
      ...(refused.length ? [["Não aprovados", refused.map((l) => l.description).join("\n")] as Row] : []),
      ["Motivo / observação", q.response_note],
    ],
    cta: { label: "Abrir no painel", href: `${origin}/painel/` },
  });
  await sendMail(env, {
    to: toShop,
    replyTo: o.customer_email && isEmail(o.customer_email) ? { email: o.customer_email, name: o.customer_name } : undefined,
    subject: `Pedido nº ${o.number}: orçamento ${!approved ? "recusado" : partial ? "aprovado em parte" : "aprovado"} · ${o.customer_name}`,
    tag: approved ? "orcamento-aprovado-oficina" : "orcamento-recusado-oficina",
    ...m,
  });
}

// ---------- Bike recebida na oficina → cliente (comprovante de entrada)

export async function notifyCheckin(env: Env, origin: string, orderId: string) {
  if (!mailEnabled(env)) return;
  const data = await load(env, orderId);
  if (!data) return;
  const { order: o, item } = data;
  const to = customerTo(o);
  if (!to.length) return;
  const r = await env.DB.prepare("SELECT checkin, access_token FROM orders WHERE id = ?").bind(orderId).first<{ checkin: string | null; access_token: string | null }>();
  const ck = parseCheckin(r?.checkin);
  if (!ck) return;
  const damages = checkinRows(await getCheckinItems(env.DB), ck.items).filter((i) => i.status === "damage")
    .map((i) => [i.label, i.note].filter(Boolean).join(": "));
  const acc = [...ck.accessories, ...(ck.other_accessories ? [ck.other_accessories] : [])];
  const intro = "Sua bike chegou à oficina. Anotamos como ela chegou e o que ficou com ela. Confira e, se algo estiver diferente, fale com a gente.";
  const m = render({
    origin,
    preheader: intro,
    badge: "BIKE RECEBIDA",
    title: `${firstName(o.customer_name)}, recebemos sua bike`,
    intro: [intro, "Nenhum serviço é feito sem o seu ok no orçamento."],
    number: o.number,
    rows: [
      ["Serviço", item?.service_name ?? ""],
      ["Bike", o.bike_label],
      ["Recebida em", when(ck.at)],
      ["Avarias que já existiam", damages.join("\n") || "Nenhuma anotada"],
      ["Ficou com a bike", acc.join(", ") || "Nenhum acessório"],
      ["O que você contou", ck.customer_report],
    ],
    cta: r?.access_token ? { label: "Ver comprovante de entrada", href: `${origin}/acompanhar?c=${r.access_token}` } : undefined,
    outro: [talkOutro(o.number)],
  });
  await sendMail(env, { to, replyTo: replyToShop(env), subject: `Recebemos sua bike · pedido nº ${o.number}`, tag: "entrada", ...m });
}

// ---------- Horário confirmado ou cancelado pela equipe

export async function notifyAppointment(env: Env, origin: string, orderId: string, appt: ApptRow) {
  if (!mailEnabled(env) || !["confirmed", "canceled"].includes(appt.status)) return;
  const data = await load(env, orderId);
  if (!data) return;
  const to = customerTo(data.order);
  if (!to.length) return;
  const o = data.order;
  const label = appt.kind === "pickup" ? "coleta" : APPOINTMENT_KIND_LABELS[appt.kind].toLowerCase();
  const confirmed = appt.status === "confirmed";
  const m = render({
    origin,
    preheader: `${confirmed ? "Confirmado" : "Cancelado"}: ${when(appt.starts_at)}.`,
    badge: confirmed ? "HORÁRIO CONFIRMADO" : "HORÁRIO CANCELADO",
    title: confirmed ? `${firstName(o.customer_name)}, sua ${label} está confirmada` : `Sua ${label} foi cancelada`,
    intro: [
      confirmed
        ? appt.kind === "pickup" ? "Deixe a bike pronta para a equipe buscar no horário abaixo."
          : appt.kind === "delivery" ? "A equipe leva a sua bike no horário abaixo. Deixe alguém para receber."
          : "Te esperamos no horário abaixo."
        : "Esse horário não vai mais acontecer. Responda este e-mail para marcar outro.",
    ],
    number: o.number,
    rows: [["Serviço", data.item?.service_name ?? ""], ["Bike", o.bike_label], [label[0].toUpperCase() + label.slice(1), when(appt.starts_at)]],
    outro: [talkOutro(o.number)],
  });
  await sendMail(env, {
    to, replyTo: replyToShop(env),
    subject: `${confirmed ? "Confirmado" : "Cancelado"}: ${label} do pedido nº ${o.number}`,
    tag: `agenda-${appt.status}`, ...m,
  });
}

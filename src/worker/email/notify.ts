/**
 * Quais e-mails o sistema manda e quando. Tudo roda em segundo plano (waitUntil): o pedido não espera o e-mail.
 *
 *   Pedido novo            → cliente (se deixou e-mail) + oficina (SHOP_NOTIFY_EMAIL)
 *   Pedido muda de etapa   → cliente, só nas etapas com papel definido (orçamento, em execução, pronta, entregue, cancelado)
 *   Horário confirmado/cancelado na agenda → cliente
 */
import { APPOINTMENT_KIND_LABELS, type Answer, type AddressValue } from "../../shared/types";
import { isEmail } from "../http";
import type { Env } from "../env";
import { mailEnabled, sendMail } from "./brevo";
import { render, whatsappLink, type Row } from "./templates";

const TZ = "America/Bahia";
const when = (ms: number) => {
  const d = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(ms);
  const h = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(ms);
  return `${d}, às ${h}`;
};
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const phoneLabel = (p: string) => {
  const d = p.replace(/^55/, "");
  return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : p;
};

type OrderRow = {
  id: string; number: number; customer_name: string; customer_phone: string; customer_email: string | null;
  bike_label: string; total_cents: number | null; notes: string;
};
type ItemRow = { service_name: string; answers: string };
type ApptRow = { kind: keyof typeof APPOINTMENT_KIND_LABELS; starts_at: number; status: string };

async function load(env: Env, orderId: string) {
  const db = env.DB;
  const [order, item, appt] = await Promise.all([
    db.prepare("SELECT id, number, customer_name, customer_phone, customer_email, bike_label, total_cents, notes FROM orders WHERE id = ?").bind(orderId).first<OrderRow>(),
    db.prepare("SELECT service_name, answers FROM order_items WHERE order_id = ? ORDER BY position LIMIT 1").bind(orderId).first<ItemRow>(),
    db.prepare(
      `SELECT a.kind, a.starts_at, a.status FROM appointments a JOIN order_items i ON i.id = a.order_item_id
       WHERE i.order_id = ? AND a.status NOT IN ('canceled', 'rescheduled') ORDER BY a.starts_at DESC LIMIT 1`
    ).bind(orderId).first<ApptRow>(),
  ]);
  return order ? { order, item, appt } : null;
}

const apptRow = (a: ApptRow | null): Row | null =>
  a ? [a.kind === "pickup" ? "Coleta" : APPOINTMENT_KIND_LABELS[a.kind], when(a.starts_at)] : null;

const answerText = (a: Answer): string => {
  const v = a.value;
  if (v == null || v === "") return "";
  if (a.type === "images") return Array.isArray(v) && v.length ? `${v.length} foto(s)` : "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") {
    const ad = v as AddressValue;
    return [ad.street, ad.district, ad.reference && `Ref.: ${ad.reference}`].filter(Boolean).join("\n");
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
      rows: [["Serviço", service], ["Bike", o.bike_label], ...(ap ? [ap] : [])],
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
    intro: "Confira os itens abaixo e responda aprovando, ou chame a gente para tirar dúvidas. Só começamos o serviço depois do seu ok.",
  },
  approved: {
    badge: "EM EXECUÇÃO",
    subject: "Começamos o serviço na sua bike",
    title: (n) => `Mãos à obra, ${n}!`,
    intro: "Sua bike já está na bancada. A gente avisa quando ficar pronta.",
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
  if (role === "quote_review") {
    const { results: lines } = await env.DB.prepare(
      "SELECT description, quantity, unit_cents FROM order_lines WHERE order_id = ? ORDER BY position"
    ).bind(orderId).all<{ description: string; quantity: number; unit_cents: number }>();
    for (const l of lines) rows.push([l.quantity > 1 ? `${l.quantity}× ${l.description}` : l.description, money(l.quantity * l.unit_cents), true]);
    if (o.total_cents != null) rows.push(["Total", money(o.total_cents), "total"]);
  }
  // Só mostra o horário se ele ainda vai acontecer (ex.: coleta ou entrega marcada)
  const ap = role !== "canceled" && appt && appt.starts_at > Date.now() ? apptRow(appt) : null;
  if (ap) rows.push(ap);

  const m = render({
    origin,
    preheader: copy.intro,
    badge: copy.badge,
    title: copy.title(firstName(o.customer_name)),
    intro: [copy.intro],
    number: o.number,
    rows,
    outro: [talkOutro(o.number)],
  });
  await sendMail(env, { to, replyTo: replyToShop(env), subject: `${copy.subject} · pedido nº ${o.number}`, tag: `etapa-${role}`, ...m });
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
        ? appt.kind === "pickup" ? "Deixe a bike pronta para a equipe buscar no horário abaixo." : "Te esperamos no horário abaixo."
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

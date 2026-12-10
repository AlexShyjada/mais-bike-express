const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });
const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" });
const longDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long" });
const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });

export const fmtDate = (ms: number) => dateFmt.format(new Date(ms));
export const fmtDateTime = (ms: number) => dateTimeFmt.format(new Date(ms));

/** "2027-02-15" → "15 de fevereiro de 2027" (sem problemas de fuso) */
export function fmtIsoDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return longDate.format(new Date(y, m - 1, d));
}

export function relTime(ms: number) {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "agora";
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), "minute");
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), "hour");
  if (diff < 86400 * 7) return rtf.format(-Math.round(diff / 86400), "day");
  return fmtDate(ms);
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const moneyFine = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Centavos → "R$ 12,50". Valores menores que 1 centavo mostram até 4 casas (custo por folha, por ml…). */
export const fmtMoney = (cents: number) => (cents > 0 && cents < 1 ? moneyFine : money).format(cents / 100);

/** Centavos → "12,50" para o campo de texto. */
export const centsToInput = (cents: number) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");

/** "1.234,5" / "1234.50" / "R$ 12" → centavos. Vazio → 0. Inválido → null. */
export function parseMoney(s: string): number | null {
  let v = s.replace(/[^\d,.-]/g, "");
  if (!v) return 0;
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  else if ((v.match(/\./g) ?? []).length > 1 || /\.\d{3}$/.test(v)) v = v.replace(/\./g, "");
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

const int = new Intl.NumberFormat("pt-BR");
export const fmtInt = (n: number) => int.format(n);

// Horários da agenda sempre no fuso da oficina (Salvador), mesmo se o aparelho estiver em outro
export const SHOP_TZ = "America/Bahia";
const slotDay = new Intl.DateTimeFormat("pt-BR", { timeZone: SHOP_TZ, weekday: "short", day: "2-digit", month: "2-digit" });
const slotTime = new Intl.DateTimeFormat("pt-BR", { timeZone: SHOP_TZ, hour: "2-digit", minute: "2-digit" });
/** ms → "sex., 11/12 · 08:00" */
export const fmtSlot = (ms: number) => `${slotDay.format(new Date(ms))} · ${slotTime.format(new Date(ms))}`;
export const fmtTime = (ms: number) => slotTime.format(new Date(ms));
/** Link do WhatsApp para um número com DDI. */
export const waLink = (e164: string, text?: string) => `https://wa.me/${e164}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

// ---------- Datas da agenda (dia local da oficina, UTC−3 fixo)
const SHOP_OFFSET = "-03:00";
/** 'AAAA-MM-DD' → meia-noite em Salvador, em ms. */
export const shopDayStart = (date: string) => Date.parse(`${date}T00:00:00${SHOP_OFFSET}`);
/** 'AAAA-MM-DD' + minutos → ms. */
export const shopMs = (date: string, min: number) => shopDayStart(date) + min * 60_000;
/** Hoje em Salvador, 'AAAA-MM-DD'. */
export const shopToday = (ms = Date.now()) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
export const addDaysIso = (date: string, n: number) => {
  const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
export const weekdayIso = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();
const longDay = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const shortDay = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
/** '2026-12-11' → "sexta-feira, 11 de dezembro" */
export const fmtDayLong = (date: string) => longDay.format(new Date(date + "T12:00:00Z"));
/** '2026-12-11' → "sex., 11 de dez." */
export const fmtDayShort = (date: string) => shortDay.format(new Date(date + "T12:00:00Z"));
/** 480 → "8:00" (sem zero à esquerda, como na agenda do iOS) */
export const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
/** "08:30" ↔ 510 para <input type="time"> */
export const minToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const timeToMin = (s: string) => { const [h, m] = s.split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN; };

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

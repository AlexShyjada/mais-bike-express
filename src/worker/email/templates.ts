/**
 * E-mails no visual da marca: cabeçalho preto com o logo, ficha de oficina em papel creme,
 * faixa lime com texto em tinta (lime nunca vira cor de texto sobre fundo claro).
 * HTML de e-mail: tabelas, estilos inline, fontes do sistema (Space Grotesk não carrega na maioria dos clientes).
 */
import { SHOP } from "../../shared/shop";

const INK = "#1D1B18";
const PAPER = "#F4EFE6";
const LIME = "#C4EF3B";
const MUTED = "#5E5850";
const LINE = "#D9D1C3";
const SANS = "'Space Grotesk', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', SFMono-Regular, Menlo, Consolas, monospace";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** [rótulo, valor, item?]: item = linha de orçamento (rótulo em texto normal, não em caixa alta). */
export type Row = [label: string, value: string, item?: boolean | "total"];

export interface Layout {
  origin: string;
  /** Texto curto que aparece na caixa de entrada, depois do assunto. */
  preheader: string;
  /** Rótulo da faixa lime (ex.: "PEDIDO RECEBIDO"). */
  badge: string;
  title: string;
  /** Parágrafos (texto puro, escapado aqui). */
  intro: string[];
  number?: number;
  rows?: Row[];
  cta?: { label: string; href: string };
  /** Parágrafos depois da ficha. */
  outro?: string[];
}

export const whatsappLink = (text: string) =>
  SHOP.whatsapp ? `https://wa.me/${SHOP.whatsapp}?text=${encodeURIComponent(text)}` : null;

export function render(l: Layout): { html: string; text: string } {
  const p = (t: string) => `<p style="margin:0 0 14px;font:16px/1.55 ${SANS};color:${INK};">${esc(t)}</p>`;
  const rows = (l.rows ?? []).filter(([, v]) => v);
  const ticket = rows.length || l.number
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${INK};background:#FFFDF8;margin:8px 0 20px;">
        ${l.number ? `<tr><td colspan="2" style="padding:12px 16px;border-bottom:1px dashed ${INK};font:700 12px/1 ${MONO};letter-spacing:.08em;color:${INK};">ORDEM DE SERVIÇO&nbsp;&nbsp;Nº ${esc(l.number)}</td></tr>` : ""}
        ${rows.map(([k, v, item], i) => {
          const top = i ? `border-top:1px solid ${LINE};` : "";
          if (item) {
            // Linha de orçamento: descrição à esquerda, valor à direita (tabela própria para não herdar a largura das colunas)
            const w = item === "total" ? "700" : "400";
            return `<tr><td colspan="2" style="padding:10px 16px;${top}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
              <td valign="top" style="font:${w} 15px/1.45 ${SANS};color:${INK};">${esc(k)}</td>
              <td valign="top" align="right" style="white-space:nowrap;padding-left:12px;font:${w} 15px/1.45 ${MONO};color:${INK};">${esc(v)}</td>
            </tr></table></td></tr>`;
          }
          return `<tr>
          <td valign="top" style="padding:10px 16px;width:34%;font:600 11px/1.4 ${MONO};letter-spacing:.06em;text-transform:uppercase;color:${MUTED};${top}">${esc(k)}</td>
          <td valign="top" style="padding:10px 16px;font:15px/1.45 ${SANS};color:${INK};${top}">${esc(v).replace(/\n/g, "<br>")}</td>
        </tr>`;
        }).join("")}
      </table>`
    : "";
  const cta = l.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;"><tr>
        <td style="background:${LIME};border:2px solid ${INK};box-shadow:4px 4px 0 ${INK};">
          <a href="${esc(l.cta.href)}" style="display:inline-block;padding:13px 22px;font:700 15px/1 ${SANS};color:${INK};text-decoration:none;">${esc(l.cta.label)}</a>
        </td></tr></table>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(l.title)}</title></head>
<body style="margin:0;padding:0;background:${PAPER};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(l.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="background:#000;padding:22px 24px;">
      <img src="${esc(l.origin)}/brand/logo-email.png" width="150" height="51" alt="Mais Bikexpress" style="display:block;border:0;width:150px;height:auto;">
    </td></tr>
    <tr><td style="background:${LIME};padding:9px 24px;border-bottom:2px solid ${INK};font:700 12px/1 ${MONO};letter-spacing:.12em;color:${INK};">${esc(l.badge)}</td></tr>
    <tr><td style="background:${PAPER};padding:28px 24px 8px;">
      <h1 style="margin:0 0 16px;font:700 24px/1.25 ${SANS};color:${INK};">${esc(l.title)}</h1>
      ${l.intro.map(p).join("")}
      ${ticket}
      ${cta}
      ${(l.outro ?? []).map(p).join("")}
    </td></tr>
    <tr><td style="padding:18px 24px 8px;border-top:1px dashed ${INK};font:13px/1.5 ${SANS};color:${MUTED};">
      ${esc(SHOP.name)} · Oficina de bike em ${esc(SHOP.city)}<br>
      <a href="https://instagram.com/${esc(SHOP.instagram)}" style="color:${INK};">@${esc(SHOP.instagram)}</a>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const text = [
    l.title,
    "",
    ...l.intro,
    "",
    ...(l.number ? [`Ordem de serviço nº ${l.number}`] : []),
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(l.cta ? ["", `${l.cta.label}: ${l.cta.href}`] : []),
    ...(l.outro?.length ? ["", ...l.outro] : []),
    "",
    `${SHOP.name} · Oficina de bike em ${SHOP.city} · instagram.com/${SHOP.instagram}`,
  ].join("\n");

  return { html, text };
}

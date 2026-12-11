/**
 * Envio de e-mail transacional pela API HTTP do Brevo (plano grátis: 300 e-mails por dia, sem cartão).
 *   https://developers.brevo.com/reference/sendtransacemail
 *
 * Sem BREVO_API_KEY ou MAIL_FROM o envio é ignorado em silêncio: o sistema funciona igual, só não manda e-mail.
 * Uma falha no envio nunca derruba o pedido: fica só no log do Worker.
 */
import type { Env } from "../env";

export interface Mail {
  to: { email: string; name?: string }[];
  subject: string;
  html: string;
  text: string;
  replyTo?: { email: string; name?: string };
  /** Aparece nos relatórios do Brevo (ex.: "pedido-novo"). */
  tag: string;
}

export const mailEnabled = (env: Env) => Boolean(env.BREVO_API_KEY && env.MAIL_FROM);

export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  if (!mailEnabled(env) || !mail.to.length) return false;
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || "Mais Bikexpress" },
        to: mail.to,
        ...(mail.replyTo && { replyTo: mail.replyTo }),
        subject: mail.subject,
        htmlContent: mail.html,
        textContent: mail.text,
        tags: [mail.tag],
      }),
    });
    if (!res.ok) {
      // 401: chave errada ou IP bloqueado (Brevo → Security → Authorized IPs); 400: remetente não verificado
      console.error(`Brevo ${res.status} (${mail.tag}):`, (await res.text()).slice(0, 500));
      return false;
    }
    return true;
  } catch (e) {
    console.error(`Brevo falhou (${mail.tag}):`, e);
    return false;
  }
}

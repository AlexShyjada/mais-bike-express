/** E-mails de acesso ao painel: redefinir senha e convite para criar a senha. */
import type { Env } from "../env";
import { sendMail } from "./brevo";
import { render } from "./templates";

export const passwordLink = (origin: string, token: string) => `${origin}/painel/nova-senha?token=${encodeURIComponent(token)}`;

export async function sendPasswordLink(
  env: Env, origin: string,
  to: { email: string; name: string },
  purpose: "reset" | "invite", token: string, hours: number, invitedBy?: string,
) {
  const href = passwordLink(origin, token);
  const first = to.name.trim().split(/\s+/)[0] || to.name;
  const prazo = hours >= 24 ? `${Math.round(hours / 24)} dias` : hours === 1 ? "1 hora" : `${hours} horas`;
  const l = purpose === "reset"
    ? render({
        origin,
        preheader: "Use o link para criar uma senha nova. Ele vale por " + prazo + ".",
        badge: "REDEFINIR SENHA",
        title: `${first}, vamos criar uma senha nova`,
        intro: [
          "Alguém pediu para redefinir a senha do painel da Mais Bikexpress com este e-mail.",
          `Clique no botão para escolher a nova senha. O link vale por ${prazo} e só funciona uma vez.`,
        ],
        cta: { label: "Criar nova senha", href },
        outro: ["Se não foi você, ignore este e-mail: sua senha atual continua valendo."],
      })
    : render({
        origin,
        preheader: "Crie sua senha para entrar no painel da oficina.",
        badge: "CONVITE PARA O PAINEL",
        title: `${first}, seu acesso ao painel está pronto`,
        intro: [
          `${invitedBy ? invitedBy + " liberou" : "Liberaram"} seu acesso ao painel da Mais Bikexpress: pedidos, agenda e serviços da oficina.`,
          `Crie sua senha pelo botão abaixo. O link vale por ${prazo}.`,
        ],
        cta: { label: "Criar minha senha", href },
        outro: [`Depois é só entrar em ${origin}/painel com este e-mail e a senha que você criou.`],
      });
  const ok = await sendMail(env, {
    to: [{ email: to.email, name: to.name }],
    subject: purpose === "reset" ? "Redefinir sua senha do painel" : "Seu acesso ao painel da Mais Bikexpress",
    tag: purpose === "reset" ? "senha-redefinir" : "senha-convite",
    ...l,
  });
  // Sem Brevo rodando local, o link aparece no terminal para dar para testar.
  // Em produção nunca: o log do Worker fica guardado na Cloudflare e o link vale como senha.
  if (!ok && !env.BREVO_API_KEY && isLocal(origin)) console.log(`[sem e-mail] link de ${purpose} para ${to.email}: ${href}`);
  return ok;
}

function isLocal(origin: string) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

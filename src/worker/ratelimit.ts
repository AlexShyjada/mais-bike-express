/**
 * Limite de tentativas nas rotas de acesso (login, primeiro acesso, esqueci a senha).
 * Conta linhas na tabela auth_attempts dentro de uma janela de tempo. Não é exato sob
 * muitas requisições simultâneas (D1 não tem contador atômico barato), mas corta força bruta:
 * com 8 tentativas por e-mail a cada 15 min, adivinhar uma senha de 8+ caracteres leva séculos.
 */
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./env";
import { ipHash } from "./auth";
import { mailEnabled } from "./email/brevo";
import { HttpError, now } from "./http";

export const MIN = 60_000;

export type Limit = { key: string; max: number; windowMs: number };

/** true se alguma das chaves já passou do limite. */
export async function limited(db: D1Database, limits: Limit[]) {
  if (!limits.length) return false;
  const t = now();
  const rows = await db.batch(limits.map((l) =>
    db.prepare("SELECT COUNT(*) AS n FROM auth_attempts WHERE key = ? AND at > ?").bind(l.key, t - l.windowMs)));
  return rows.some((r, i) => ((r.results[0] as { n: number } | undefined)?.n ?? 0) >= limits[i].max);
}

/** Registra uma tentativa em cada chave. */
export async function hit(db: D1Database, keys: string[]) {
  const t = now();
  await db.batch(keys.map((k) => db.prepare("INSERT INTO auth_attempts (key, at) VALUES (?, ?)").bind(k, t)));
}

/** Zera as tentativas de uma chave (ex.: login certo libera o e-mail). */
export async function clear(db: D1Database, key: string) {
  await db.prepare("DELETE FROM auth_attempts WHERE key = ?").bind(key).run();
}

/** Cron: tentativas antigas não servem para nada. */
export async function forgetOldAttempts(db: D1Database) {
  await db.prepare("DELETE FROM auth_attempts WHERE at < ?").bind(now() - 24 * 60 * MIN).run();
}

// ---------- Rotas de acesso: limites e o middleware que os aplica

const LIMITS = {
  // erros por e-mail e por aparelho/rede a cada 15 min
  login: { perKey: 8, perIp: 30, windowMs: 15 * MIN },
  // senha de instalação errada: por aparelho a cada 15 min, e no total por hora (contra muitos IPs)
  setup: { perIp: 5, global: 30, windowMs: 15 * MIN },
  // pedidos de "esqueci a senha" por aparelho por hora
  forgot: { perIp: 10, windowMs: 60 * MIN },
};
const TOO_MANY = {
  login: "Muitas tentativas. Espere 15 minutos ou use “Esqueci a senha”.",
  setup: "Muitas tentativas. Espere um pouco e tente de novo.",
};
const MAX_PASSWORD = 200;

/**
 * Antes da rota: recusa (429) quem passou do limite e senha gigante (PBKDF2 em texto enorme custa CPU).
 * Depois da rota: conta a tentativa errada (401) e, no login certo, zera o contador do e-mail.
 * "esqueci a senha" no limite responde o mesmo sucesso de sempre, só que sem mandar e-mail.
 */
export function attemptLimit(route: "login" | "setup" | "forgot"): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const db = c.env.DB;
    let body: { email?: unknown; password?: unknown; setup_password?: unknown } = {};
    try { body = await c.req.json(); } catch { /* parseBody da rota responde 400 */ }
    for (const f of [body.password, body.setup_password]) {
      if (typeof f === "string" && f.length > MAX_PASSWORD) throw new HttpError(422, "Senha longa demais.");
    }
    const ip = `${route}-ip:${await ipHash(c)}`;
    const email = typeof body.email === "string" ? `${route}-email:${body.email.trim().toLowerCase()}` : null;

    if (route === "login") {
      const l = LIMITS.login;
      const keys = [ip, ...(email ? [email] : [])];
      if (await limited(db, [{ key: ip, max: l.perIp, windowMs: l.windowMs }, ...(email ? [{ key: email, max: l.perKey, windowMs: l.windowMs }] : [])])) {
        throw new HttpError(429, TOO_MANY.login);
      }
      await next();
      if (c.res.status === 401) await hit(db, keys);
      else if (c.res.ok && email) await clear(db, email);
      return;
    }
    if (route === "setup") {
      const l = LIMITS.setup;
      if (await limited(db, [{ key: ip, max: l.perIp, windowMs: l.windowMs }, { key: "setup", max: l.global, windowMs: 60 * MIN }])) {
        throw new HttpError(429, TOO_MANY.setup);
      }
      await next();
      if (c.res.status === 401) await hit(db, [ip, "setup"]);
      return;
    }
    const l = LIMITS.forgot;
    if (await limited(db, [{ key: ip, max: l.perIp, windowMs: l.windowMs }])) {
      await new Promise((r) => setTimeout(r, 400));
      return c.json({ ok: true, mail: mailEnabled(c.env) });
    }
    await hit(db, [ip]);
    await next();
  };
}

/**
 * Acesso ao painel (cada pessoa com e-mail e senha):
 *   GET  /api/auth/state        { setup }: true enquanto ninguém tem senha (primeiro acesso)
 *   POST /api/auth/setup        primeira conta (Adm Master da plataforma), liberada pela senha de instalação (ADMIN_PASSWORD)
 *   POST /api/auth/login        e-mail + senha
 *   POST /api/auth/logout
 *   GET  /api/auth/me           quem está logado
 *   POST /api/auth/forgot       manda o link de redefinição (responde igual exista ou não o e-mail)
 *   GET  /api/auth/token        confere o link antes de mostrar o formulário
 *   POST /api/auth/reset        grava a senha nova pelo link e já entra
 *   POST /api/auth/password     troca a senha estando logado
 */
import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { canManageTeam, type SessionUser, type StaffRole } from "../../shared/types";
import type { AppEnv } from "../env";
import { endSession, requireAdmin, setupPasswordMatches, startSession } from "../auth";
import { mailEnabled } from "../email/brevo";
import { passwordLink, sendPasswordLink } from "../email/access";
import { HttpError, now, parseBody, uuid } from "../http";
import { hashPassword, newToken, passwordProblem, tokenHash, verifyPassword } from "../password";
import { attemptLimit } from "../ratelimit";

export const authApi = new Hono<AppEnv>();

export const RESET_HOURS = 1;
export const INVITE_HOURS = 72;
/** Link de redefinição copiado pelo dono(a) para mandar por WhatsApp. */
export const RESET_LINK_HOURS = 24;
const MAX_LINKS_PER_HOUR = 3;
/** Hash de mentira: com e-mail inexistente a resposta demora o mesmo que com senha errada. */
const DUMMY_HASH = "100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const email = z.string().trim().toLowerCase().email("Digite um e-mail válido.").max(200);
const slow = () => new Promise((r) => setTimeout(r, 400));
const origin = (url: string) => new URL(url).origin;

type UserRow = { id: string; name: string; email: string; role: StaffRole; platform_admin: number; password_hash: string | null };
const publicUser = (u: UserRow): SessionUser => ({ id: u.id, name: u.name, email: u.email, role: u.role, admin: !!u.platform_admin });

async function needsSetup(db: D1Database) {
  const row = await db.prepare("SELECT 1 FROM users WHERE password_hash IS NOT NULL AND active = 1 LIMIT 1").first();
  return !row;
}

function checkPassword(password: string, mail?: string) {
  const problem = passwordProblem(password, mail);
  if (problem) throw new HttpError(422, problem, { fields: { password: problem } });
}

authApi.get("/state", async (c) => c.json({ setup: await needsSetup(c.env.DB), mail: mailEnabled(c.env) }));

authApi.post("/setup", attemptLimit("setup"), async (c) => {
  const b = await parseBody(c, z.object({
    setup_password: z.string(),
    name: z.string().trim().min(2, "Digite seu nome.").max(80),
    email,
    password: z.string(),
  }));
  const db = c.env.DB;
  if (!(await needsSetup(db))) throw new HttpError(409, "O primeiro acesso já foi feito. Entre com seu e-mail e senha.");
  if (!(await setupPasswordMatches(b.setup_password, c.env))) {
    await slow();
    throw new HttpError(401, "Senha de instalação incorreta.", { fields: { setup_password: "Senha de instalação incorreta." } });
  }
  checkPassword(b.password, b.email);
  const hash = await hashPassword(b.password);
  const t = now();
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(b.email).first<{ id: string }>();
  const id = existing?.id ?? uuid();
  if (existing) {
    await db.prepare("UPDATE users SET name = ?, password_hash = ?, platform_admin = 1, active = 1, last_login_at = ?, updated_at = ? WHERE id = ?")
      .bind(b.name, hash, t, t, id).run();
  } else {
    await db.prepare("INSERT INTO users (id, name, email, password_hash, role, platform_admin, active, created_at, updated_at, last_login_at) VALUES (?,?,?,?,'staff',1,1,?,?,?)")
      .bind(id, b.name, b.email, hash, t, t, t).run();
  }
  await startSession(c, { id, password_hash: hash });
  const user = await db.prepare("SELECT id, name, email, role, platform_admin, password_hash FROM users WHERE id = ?").bind(id).first<UserRow>();
  return c.json({ user: publicUser(user!) }, 201);
});

authApi.post("/login", attemptLimit("login"), async (c) => {
  const b = await parseBody(c, z.object({ email, password: z.string().min(1, "Digite a senha.") }));
  const user = await c.env.DB.prepare("SELECT id, name, email, role, platform_admin, password_hash FROM users WHERE email = ? AND active = 1")
    .bind(b.email).first<UserRow>();
  const ok = await verifyPassword(b.password, user?.password_hash ?? DUMMY_HASH);
  if (!user?.password_hash || !ok) {
    await slow(); // desacelera força bruta
    throw new HttpError(401, "E-mail ou senha incorretos.");
  }
  await c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(now(), user.id).run();
  await startSession(c, { id: user.id, password_hash: user.password_hash });
  return c.json({ user: publicUser(user) });
});

authApi.post("/logout", (c) => {
  endSession(c);
  return c.json({ ok: true });
});

/** Só o Adm Master e o dono(a) gerenciam a equipe e os acessos. */
export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!canManageTeam(c.get("user"))) throw new HttpError(403, "Só o Adm Master ou o dono(a) da oficina pode fazer isso.");
  await next();
};

authApi.get("/me", requireAdmin, (c) => c.json({ user: c.get("user") }));

/**
 * Cria o link (convite ou redefinição). deliver "email" manda pelo Brevo; "link" devolve o endereço
 * para o dono(a) mandar por WhatsApp (vale mais tempo, porque a pessoa pode demorar a abrir).
 * Só o link mais novo de cada pessoa vale. Devolve limited se passou do limite da última hora
 * (3 pelo "esqueci a senha"; quem gerencia a equipe tem mais folga).
 */
export async function issuePasswordLink(
  env: AppEnv["Bindings"], url: string, user: { id: string; name: string; email: string },
  purpose: "reset" | "invite", opts: { invitedBy?: string; deliver?: "email" | "link"; maxPerHour?: number } = {},
) {
  const db = env.DB;
  const t = now();
  const deliver = opts.deliver ?? "email";
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM password_tokens WHERE user_id = ? AND created_at > ?")
    .bind(user.id, t - 60 * 60 * 1000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= (opts.maxPerHour ?? MAX_LINKS_PER_HOUR)) return { sent: false, limited: true, link: null, hours: 0 };
  const hours = purpose === "invite" ? INVITE_HOURS : deliver === "link" ? RESET_LINK_HOURS : RESET_HOURS;
  const token = await newToken();
  await db.batch([
    db.prepare("UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(t, user.id),
    db.prepare("INSERT INTO password_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?,?,?,?,?)")
      .bind(token.hash, user.id, purpose, t + hours * 60 * 60 * 1000, t),
    db.prepare("DELETE FROM password_tokens WHERE expires_at < ?").bind(t - 7 * 24 * 60 * 60 * 1000),
  ]);
  if (deliver === "link") return { sent: false, limited: false, link: passwordLink(origin(url), token.raw), hours };
  const sent = await sendPasswordLink(env, origin(url), user, purpose, token.raw, hours, opts.invitedBy);
  return { sent, limited: false, link: null, hours };
}

authApi.post("/forgot", attemptLimit("forgot"), async (c) => {
  const b = await parseBody(c, z.object({ email }));
  const user = await c.env.DB.prepare("SELECT id, name, email FROM users WHERE email = ? AND active = 1 AND email NOT LIKE '%.invalid'")
    .bind(b.email).first<{ id: string; name: string; email: string }>();
  if (user) await issuePasswordLink(c.env, c.req.url, user, "reset");
  else await slow();
  // Mesma resposta exista ou não o e-mail: a tela não revela quem tem conta
  return c.json({ ok: true, mail: mailEnabled(c.env) });
});

async function findToken(db: D1Database, raw: string) {
  if (!raw || raw.length > 100) return null;
  return db.prepare(
    `SELECT t.token_hash, t.purpose, t.expires_at, t.used_at, u.id, u.name, u.email, u.role, u.platform_admin, u.password_hash
     FROM password_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND u.active = 1`
  ).bind(await tokenHash(raw)).first<UserRow & { token_hash: string; purpose: "reset" | "invite"; expires_at: number; used_at: number | null }>();
}

const LINK_GONE = "Este link expirou ou já foi usado. Peça um novo.";

authApi.get("/token", async (c) => {
  const row = await findToken(c.env.DB, c.req.query("token") ?? "");
  if (!row || row.used_at || row.expires_at < now()) throw new HttpError(410, LINK_GONE);
  return c.json({ purpose: row.purpose, name: row.name, email: row.email });
});

authApi.post("/reset", async (c) => {
  const b = await parseBody(c, z.object({ token: z.string(), password: z.string() }));
  const db = c.env.DB;
  const row = await findToken(db, b.token);
  if (!row || row.used_at || row.expires_at < now()) throw new HttpError(410, LINK_GONE);
  checkPassword(b.password, row.email);
  const hash = await hashPassword(b.password);
  const t = now();
  // Marca o link como usado na mesma escrita: dois envios ao mesmo tempo não passam os dois
  const used = await db.prepare("UPDATE password_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").bind(t, row.token_hash).run();
  if (!used.meta.changes) throw new HttpError(410, LINK_GONE);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?, last_login_at = ?, updated_at = ? WHERE id = ?").bind(hash, t, t, row.id),
    db.prepare("UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(t, row.id),
  ]);
  await startSession(c, { id: row.id, password_hash: hash });
  return c.json({ user: publicUser(row) });
});

authApi.post("/password", requireAdmin, async (c) => {
  const b = await parseBody(c, z.object({ current: z.string().max(200), password: z.string() }));
  const me = c.get("user");
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(me.id).first<{ password_hash: string }>();
  if (!(await verifyPassword(b.current, row?.password_hash))) {
    await slow();
    throw new HttpError(422, "Senha atual incorreta.", { fields: { current: "Senha atual incorreta." } });
  }
  checkPassword(b.password, me.email);
  const hash = await hashPassword(b.password);
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(hash, now(), me.id).run();
  await startSession(c, { id: me.id, password_hash: hash }); // este aparelho continua logado; os outros saem
  return c.json({ ok: true });
});

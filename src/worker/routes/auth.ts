/**
 * Acesso ao painel (cada pessoa com e-mail e senha):
 *   GET  /api/auth/state        { setup }: true enquanto ninguém tem senha (primeiro acesso)
 *   POST /api/auth/setup        primeira conta, liberada pela senha de instalação (secret ADMIN_PASSWORD)
 *   POST /api/auth/login        e-mail + senha
 *   POST /api/auth/logout
 *   GET  /api/auth/me           quem está logado
 *   POST /api/auth/forgot       manda o link de redefinição (responde igual exista ou não o e-mail)
 *   GET  /api/auth/token        confere o link antes de mostrar o formulário
 *   POST /api/auth/reset        grava a senha nova pelo link e já entra
 *   POST /api/auth/password     troca a senha estando logado
 */
import { Hono } from "hono";
import { z } from "zod";
import type { StaffRole } from "../../shared/types";
import type { AppEnv } from "../env";
import { endSession, ipHash, requireAdmin, setupPasswordMatches, startSession } from "../auth";
import { mailEnabled } from "../email/brevo";
import { sendPasswordLink } from "../email/access";
import { HttpError, now, parseBody, uuid } from "../http";
import { hashPassword, newToken, passwordProblem, tokenHash, verifyPassword } from "../password";
import { MIN, clear, hit, limited } from "../ratelimit";

export const authApi = new Hono<AppEnv>();

export const RESET_HOURS = 1;
export const INVITE_HOURS = 72;
const MAX_LINKS_PER_HOUR = 3;
/** Hash de mentira: com e-mail inexistente a resposta demora o mesmo que com senha errada. */
const DUMMY_HASH = "100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const email = z.string().trim().toLowerCase().email("Digite um e-mail válido.").max(200);
const slow = () => new Promise((r) => setTimeout(r, 400));
const origin = (url: string) => new URL(url).origin;

// Limites contra força bruta (contados em auth_attempts; ver ratelimit.ts)
const LOGIN_PER_EMAIL = 8; // erros por e-mail a cada 15 min
const LOGIN_PER_IP = 30; // erros por aparelho/rede a cada 15 min
const SETUP_PER_IP = 5; // senha de instalação errada por aparelho a cada 15 min
const SETUP_GLOBAL = 30; // senha de instalação errada no total por hora (contra muitos IPs)
const FORGOT_PER_IP = 10; // pedidos de "esqueci a senha" por aparelho por hora
const TOO_MANY_LOGIN = "Muitas tentativas. Espere 15 minutos ou use “Esqueci a senha”.";
const TOO_MANY = "Muitas tentativas. Espere um pouco e tente de novo.";

type UserRow = { id: string; name: string; email: string; role: StaffRole; password_hash: string | null };
const publicUser = (u: UserRow) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

async function needsSetup(db: D1Database) {
  const row = await db.prepare("SELECT 1 FROM users WHERE password_hash IS NOT NULL AND active = 1 LIMIT 1").first();
  return !row;
}

function checkPassword(password: string, mail?: string) {
  const problem = passwordProblem(password, mail);
  if (problem) throw new HttpError(422, problem, { fields: { password: problem } });
}

authApi.get("/state", async (c) => c.json({ setup: await needsSetup(c.env.DB), mail: mailEnabled(c.env) }));

authApi.post("/setup", async (c) => {
  const b = await parseBody(c, z.object({
    setup_password: z.string(),
    name: z.string().trim().min(2, "Digite seu nome.").max(80),
    email,
    password: z.string(),
  }));
  const db = c.env.DB;
  if (!(await needsSetup(db))) throw new HttpError(409, "O primeiro acesso já foi feito. Entre com seu e-mail e senha.");
  const ipKey = `setup-ip:${await ipHash(c)}`;
  if (await limited(db, [{ key: ipKey, max: SETUP_PER_IP, windowMs: 15 * MIN }, { key: "setup", max: SETUP_GLOBAL, windowMs: 60 * MIN }])) {
    throw new HttpError(429, TOO_MANY);
  }
  if (!(await setupPasswordMatches(b.setup_password, c.env))) {
    await hit(db, [ipKey, "setup"]);
    await slow();
    throw new HttpError(401, "Senha de instalação incorreta.", { fields: { setup_password: "Senha de instalação incorreta." } });
  }
  checkPassword(b.password, b.email);
  const hash = await hashPassword(b.password);
  const t = now();
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(b.email).first<{ id: string }>();
  const id = existing?.id ?? uuid();
  if (existing) {
    await db.prepare("UPDATE users SET name = ?, password_hash = ?, role = 'owner', active = 1, last_login_at = ?, updated_at = ? WHERE id = ?")
      .bind(b.name, hash, t, t, id).run();
  } else {
    await db.prepare("INSERT INTO users (id, name, email, password_hash, role, active, created_at, updated_at, last_login_at) VALUES (?,?,?,?,'owner',1,?,?,?)")
      .bind(id, b.name, b.email, hash, t, t, t).run();
  }
  await startSession(c, { id, password_hash: hash });
  return c.json({ user: { id, name: b.name, email: b.email, role: "owner" as StaffRole } }, 201);
});

authApi.post("/login", async (c) => {
  const b = await parseBody(c, z.object({ email, password: z.string().min(1, "Digite a senha.").max(200) }));
  const db = c.env.DB;
  const keys = [`login-ip:${await ipHash(c)}`, `login-email:${b.email}`];
  if (await limited(db, [{ key: keys[0], max: LOGIN_PER_IP, windowMs: 15 * MIN }, { key: keys[1], max: LOGIN_PER_EMAIL, windowMs: 15 * MIN }])) {
    throw new HttpError(429, TOO_MANY_LOGIN);
  }
  const user = await c.env.DB.prepare("SELECT id, name, email, role, password_hash FROM users WHERE email = ? AND active = 1")
    .bind(b.email).first<UserRow>();
  const ok = await verifyPassword(b.password, user?.password_hash ?? DUMMY_HASH);
  if (!user?.password_hash || !ok) {
    await hit(db, keys);
    await slow(); // desacelera força bruta
    throw new HttpError(401, "E-mail ou senha incorretos.");
  }
  await c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(now(), user.id).run();
  await clear(db, keys[1]);
  await startSession(c, { id: user.id, password_hash: user.password_hash });
  return c.json({ user: publicUser(user) });
});

authApi.post("/logout", (c) => {
  endSession(c);
  return c.json({ ok: true });
});

authApi.get("/me", requireAdmin, (c) => c.json({ user: c.get("user") }));

/** Cria o link (convite ou redefinição) e manda por e-mail. Devolve false se passou do limite. */
export async function issuePasswordLink(
  env: AppEnv["Bindings"], url: string, user: { id: string; name: string; email: string },
  purpose: "reset" | "invite", invitedBy?: string,
) {
  const db = env.DB;
  const t = now();
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM password_tokens WHERE user_id = ? AND created_at > ?")
    .bind(user.id, t - 60 * 60 * 1000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_LINKS_PER_HOUR) return { sent: false, limited: true };
  const hours = purpose === "reset" ? RESET_HOURS : INVITE_HOURS;
  const token = await newToken();
  await db.batch([
    // Só o link mais novo vale
    db.prepare("UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(t, user.id),
    db.prepare("INSERT INTO password_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?,?,?,?,?)")
      .bind(token.hash, user.id, purpose, t + hours * 60 * 60 * 1000, t),
    db.prepare("DELETE FROM password_tokens WHERE expires_at < ?").bind(t - 7 * 24 * 60 * 60 * 1000),
  ]);
  const sent = await sendPasswordLink(env, origin(url), user, purpose, token.raw, hours, invitedBy);
  return { sent, limited: false };
}

authApi.post("/forgot", async (c) => {
  const b = await parseBody(c, z.object({ email }));
  const ipKey = `forgot-ip:${await ipHash(c)}`;
  // Mesma resposta de sucesso mesmo no limite: não dá pistas, só para de mandar e-mails
  if (await limited(c.env.DB, [{ key: ipKey, max: FORGOT_PER_IP, windowMs: 60 * MIN }])) {
    await slow();
    return c.json({ ok: true, mail: mailEnabled(c.env) });
  }
  await hit(c.env.DB, [ipKey]);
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
    `SELECT t.token_hash, t.purpose, t.expires_at, t.used_at, u.id, u.name, u.email, u.role, u.password_hash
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

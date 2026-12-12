/**
 * Sessão do painel por pessoa: cookie "uid.exp.assinatura" (HMAC com SESSION_SECRET).
 * A assinatura também cobre o hash da senha atual: trocar a senha (ou redefinir pelo e-mail)
 * encerra as sessões abertas em outros aparelhos.
 */
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { StaffRole } from "../shared/types";
import type { AppEnv, Env, SessionUser } from "./env";
import { HttpError, b64url, b64urlDecode, now, sha256 } from "./http";

const COOKIE = "maisbike_session";
const TTL_S = 60 * 60 * 24 * 14; // 14 dias
const enc = new TextEncoder();

async function hmacKey(env: Env) {
  const secret = env.SESSION_SECRET || env.ADMIN_PASSWORD;
  if (!secret) throw new HttpError(500, "Configure SESSION_SECRET (wrangler secret put SESSION_SECRET).");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Senha de instalação (secret ADMIN_PASSWORD): só serve para criar a primeira conta. */
export async function setupPasswordMatches(input: string, env: Env) {
  if (!env.ADMIN_PASSWORD) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(input)),
    crypto.subtle.digest("SHA-256", enc.encode(env.ADMIN_PASSWORD)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

const payload = (uid: string, exp: string, passwordHash: string) => enc.encode(`${uid}.${exp}.${passwordHash}`);

export async function startSession(c: Context<AppEnv>, user: { id: string; password_hash: string }) {
  const exp = String(Math.floor(now() / 1000) + TTL_S);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(c.env), payload(user.id, exp, user.password_hash));
  setCookie(c, COOKIE, `${user.id}.${exp}.${b64url(sig)}`, {
    path: "/",
    httpOnly: true,
    sameSite: "Strict",
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: TTL_S,
  });
}

export function endSession(c: Context<AppEnv>) {
  deleteCookie(c, COOKIE, { path: "/" });
}

async function sessionUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const value = getCookie(c, COOKIE);
  if (!value) return null;
  const [uid, exp, sig] = value.split(".");
  if (!uid || !exp || !sig || Number(exp) * 1000 < now()) return null;
  const row = await c.env.DB.prepare("SELECT id, name, email, role, platform_admin, password_hash FROM users WHERE id = ? AND active = 1")
    .bind(uid).first<{ id: string; name: string; email: string; role: StaffRole; platform_admin: number; password_hash: string | null }>();
  if (!row?.password_hash) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(c.env), b64urlDecode(sig), payload(uid, exp, row.password_hash));
    return ok ? { id: row.id, name: row.name, email: row.email, role: row.role, admin: !!row.platform_admin } : null;
  } catch {
    return null;
  }
}

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await sessionUser(c);
  if (!user) throw new HttpError(401, "Faça login para continuar.");
  c.set("user", user);
  await next();
};

/** Hash do IP (não guardamos o IP em si) para limitar abuso no formulário público. */
export async function ipHash(c: Context<AppEnv>) {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  return (await sha256(`${ip}|${c.env.SESSION_SECRET ?? c.env.ADMIN_PASSWORD}`)).slice(0, 22);
}

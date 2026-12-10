import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, Env } from "./env";
import { HttpError, b64url, b64urlDecode, now, sha256 } from "./http";

const COOKIE = "maisbike_session";
const TTL_S = 60 * 60 * 24 * 14; // 14 dias
const enc = new TextEncoder();

async function hmacKey(env: Env) {
  const secret = env.SESSION_SECRET || env.ADMIN_PASSWORD;
  if (!secret) throw new HttpError(500, "Configure ADMIN_PASSWORD (wrangler secret put ADMIN_PASSWORD).");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function passwordMatches(input: string, env: Env) {
  if (!env.ADMIN_PASSWORD) throw new HttpError(500, "ADMIN_PASSWORD não configurada.");
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(input)),
    crypto.subtle.digest("SHA-256", enc.encode(env.ADMIN_PASSWORD)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export async function startSession(c: Context<AppEnv>) {
  const exp = String(Math.floor(now() / 1000) + TTL_S);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(c.env), enc.encode(exp));
  setCookie(c, COOKIE, `${exp}.${b64url(sig)}`, {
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

async function isAuthenticated(c: Context<AppEnv>) {
  const value = getCookie(c, COOKIE);
  if (!value) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig || Number(exp) * 1000 < now()) return false;
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(c.env), b64urlDecode(sig), enc.encode(exp));
  } catch {
    return false;
  }
}

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!(await isAuthenticated(c))) throw new HttpError(401, "Faça login para continuar.");
  await next();
};

/** Hash do IP (não guardamos o IP em si) para limitar abuso no formulário público. */
export async function ipHash(c: Context<AppEnv>) {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  return (await sha256(`${ip}|${c.env.SESSION_SECRET ?? c.env.ADMIN_PASSWORD}`)).slice(0, 22);
}

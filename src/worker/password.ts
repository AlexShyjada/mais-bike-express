/**
 * Senhas: PBKDF2-SHA256 com sal aleatório, formato "iter$sal$hash" (base64url).
 * 100 mil iterações é o máximo que o Workers aceita no PBKDF2.
 */
import { b64url, b64urlDecode } from "./http";

const ITER = 100_000;
const enc = new TextEncoder();

async function derive(password: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256);
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${ITER}$${b64url(salt.buffer)}$${b64url(await derive(password, salt, ITER))}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined) {
  if (!stored) return false;
  const [iter, salt, hash] = stored.split("$");
  if (!iter || !salt || !hash) return false;
  const got = await derive(password, b64urlDecode(salt), Number(iter));
  const want = b64urlDecode(hash);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

/** Regras mostradas na tela: 8+ caracteres, não pode ser só números nem igual ao e-mail. */
export function passwordProblem(password: string, email?: string) {
  if (password.length < 8) return "Use pelo menos 8 caracteres.";
  if (password.length > 200) return "Senha longa demais.";
  if (/^\d+$/.test(password)) return "Misture letras e números.";
  if (email && password.toLowerCase() === email.toLowerCase()) return "A senha não pode ser o seu e-mail.";
  return null;
}

/** Token de link (32 bytes) e o hash que vai para o banco. */
export async function newToken() {
  const raw = b64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  return { raw, hash: await tokenHash(raw) };
}
export async function tokenHash(raw: string) {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(raw)));
}

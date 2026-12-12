/**
 * Limite de tentativas nas rotas de acesso (login, primeiro acesso, esqueci a senha).
 * Conta linhas na tabela auth_attempts dentro de uma janela de tempo. Não é exato sob
 * muitas requisições simultâneas (D1 não tem contador atômico barato), mas corta força bruta:
 * com 8 tentativas por e-mail a cada 15 min, adivinhar uma senha de 8+ caracteres leva séculos.
 */
import { now } from "./http";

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

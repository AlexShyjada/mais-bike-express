/**
 * Mais Bike — API (Hono) rodando em Cloudflare Workers, com D1 e R2.
 * Site público: a home e as páginas de serviço passam por aqui (site.ts) para entrar o catálogo do banco;
 * o resto do site e o sistema (/painel) são assets estáticos.
 */
import { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { HttpError, now, parseBody } from "./http";
import { endSession, passwordMatches, requireAdmin, startSession } from "./auth";
import { loginSchema } from "./schemas";
import { THUMB_WIDTHS, deleteFiles, getFile, storageStatus } from "./storage";
import { columns } from "./routes/columns";
import { followUpsApi, metricsApi } from "./routes/loyalty";
import { publicApi } from "./routes/public";
import { appointments, orders } from "./routes/orders";
import { calendars, services } from "./routes/services";
import { agenda, exceptions, team, timeOff } from "./routes/team";
import { site } from "./site";

const ORPHAN_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, details: err.details }, err.status as 400);
  console.error(err);
  return c.json({ error: "Erro interno. Tente novamente." }, 500);
});
app.notFound((c) => c.json({ error: "Rota não encontrada." }, 404));

// CSRF: requisições que alteram dados precisam vir da mesma origem
app.use("*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin) throw new HttpError(403, "Origem não permitida.");
  }
  await next();
  c.header("x-content-type-options", "nosniff");
});

// Site público com o catálogo do banco: home, /servicos e /servicos/:slug
app.route("/", site);

// Sistema (SPA React): qualquer rota em /painel/* devolve painel.html; o React Router cuida do resto.
app.get("/painel/*", async (c) => {
  const url = new URL(c.req.url);
  // Arquivos estáticos do painel (ex.: /painel/sw.js) passam direto
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return c.env.ASSETS.fetch(c.req.raw);
  return c.env.ASSETS.fetch(new Request(new URL("/painel", c.req.url), { headers: c.req.raw.headers }));
});

// ---------- Autenticação
app.post("/api/auth/login", async (c) => {
  const { password } = await parseBody(c, loginSchema);
  if (!(await passwordMatches(password, c.env))) {
    await new Promise((r) => setTimeout(r, 600)); // desacelera força bruta
    throw new HttpError(401, "Senha incorreta.");
  }
  await startSession(c);
  return c.json({ ok: true });
});
app.post("/api/auth/logout", (c) => {
  endSession(c);
  return c.json({ ok: true });
});
app.get("/api/auth/me", requireAdmin, (c) => c.json({ ok: true }));

// ---------- Público (formulário de pedido)
app.route("/api/public", publicApi);

// ---------- Admin
const admin = new Hono<AppEnv>();
admin.use("*", requireAdmin);
admin.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store"); // fotos do estoque definem o próprio cache
});
admin.route("/columns", columns);
admin.route("/orders", orders);
admin.route("/appointments", appointments);
admin.route("/services", services);
admin.route("/calendars", calendars);
admin.route("/agenda", agenda);
admin.route("/team", team);
admin.route("/time-off", timeOff);
admin.route("/exceptions", exceptions);
admin.route("/follow-ups", followUpsApi);
admin.route("/metrics", metricsApi);
admin.get("/storage", async (c) => c.json(await storageStatus(c.env)));
app.route("/api", admin);

// Imagens (somente admin)
app.get("/files/:id", requireAdmin, async (c) => {
  const row = await c.env.DB.prepare("SELECT * FROM uploads WHERE id = ?").bind(c.req.param("id"))
    .first<{ r2_key: string; content_type: string; size: number; filename: string }>();
  if (!row) throw new HttpError(404, "Arquivo não encontrado.");
  // ?w=480|960: miniatura otimizada (só na Cloudinary; nos outros armazenamentos vem a foto inteira)
  const w = Number(c.req.query("w"));
  const width = THUMB_WIDTHS.find((x) => x === w);
  const obj = await getFile(c.env, row.r2_key, { width, accept: c.req.header("accept") });
  if (!obj) throw new HttpError(404, "Arquivo não encontrado.");
  const filename = (row.filename || "imagem").replace(/[^\w.\- ]/g, "_");
  const size = obj.contentType ? obj.size : (obj.size || row.size);
  return new Response(obj.body, {
    headers: {
      "content-type": obj.contentType ?? row.content_type,
      ...(size ? { "content-length": String(size) } : {}),
      // A foto de um id nunca muda: o navegador pode guardar por uma semana sem perguntar de novo
      "cache-control": "private, max-age=604800, immutable",
      ...(obj.contentType ? { vary: "Accept" } : {}),
      "content-disposition": `inline; filename="${filename}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      etag: obj.etag,
    },
  });
});

async function cleanupOrphanUploads(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT id, r2_key FROM uploads WHERE order_id IS NULL AND created_at < ? LIMIT 500"
  ).bind(now() - ORPHAN_UPLOAD_TTL_MS).all<{ id: string; r2_key: string }>();
  if (!results.length) return;
  await deleteFiles(env, results.map((r) => r.r2_key));
  await env.DB.batch(results.map((r) => env.DB.prepare("DELETE FROM uploads WHERE id = ?").bind(r.id)));
}

/** LGPD: o hash de IP só serve para limitar abuso; depois de 30 dias não tem por que guardar. */
const IP_RETENTION_MS = 30 * 86_400_000;
async function forgetOldIps(env: Env) {
  const before = now() - IP_RETENTION_MS;
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET ip_hash = '' WHERE ip_hash != '' AND created_at < ?").bind(before),
    env.DB.prepare("UPDATE uploads SET ip_hash = '' WHERE ip_hash != '' AND created_at < ?").bind(before),
  ]);
}

export default {
  fetch: app.fetch,
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanupOrphanUploads(env));
    ctx.waitUntil(forgetOldIps(env));
  },
} satisfies ExportedHandler<Env>;

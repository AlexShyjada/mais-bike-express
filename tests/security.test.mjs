/**
 * Testes de segurança (node --test). Sobe o Worker já compilado (vite preview, D1 local) e confere:
 * cabeçalhos (CSP, HSTS, anti-iframe), bloqueio de CSRF, limite de tentativas no login, no primeiro
 * acesso e no "esqueci a senha", e que a CSP bate com os scripts que as páginas realmente têm.
 *
 *   npm run build && npx wrangler d1 migrations apply mais-bike --local && npm run test:security
 *
 * Precisa de .dev.vars com ADMIN_PASSWORD e SESSION_SECRET (valores de teste).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const PORT = 8799;
const BASE = `http://localhost:${PORT}`;
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
let server;

before(async () => {
  server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { stdio: "ignore", detached: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/auth/state`)).ok) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("o servidor de teste não subiu");
});
after(() => { try { process.kill(-server.pid); } catch { /* já saiu */ } });

const post = (path, body, headers = {}) => fetch(BASE + path, {
  method: "POST", headers: { "content-type": "application/json", origin: BASE, ...headers }, body: JSON.stringify(body),
});

// ---------- Cabeçalhos
const securityTs = read("src/worker/security.ts");
const pageCsp = () => {
  const block = securityTs.match(/PAGE_CSP = \[([\s\S]*?)\]\.join/)[1];
  return [...block.matchAll(/["`]([^"`]+)["`]/g)].map((m) => m[1].replace("${CEP_APIS}", "https://viacep.com.br https://brasilapi.com.br")).join("; ");
};

test("páginas do Worker têm CSP, HSTS e bloqueio de iframe", async () => {
  for (const path of ["/", "/servicos", "/painel", "/painel/login"]) {
    const r = await fetch(BASE + path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get("content-security-policy"), pageCsp(), path);
    assert.match(r.headers.get("strict-transport-security") ?? "", /max-age=31536000/, path);
    assert.equal(r.headers.get("x-frame-options"), "DENY", path);
    assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin", path);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", path);
  }
});

test("respostas da API também levam os cabeçalhos (inclusive erros)", async () => {
  const r = await fetch(`${BASE}/api/orders`);
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("strict-transport-security") ?? "", /max-age/);
});

test("public/_headers é igual ao security.ts", () => {
  const h = read("public/_headers");
  assert.ok(h.includes(`Content-Security-Policy: ${pageCsp()}`), "CSP diferente entre _headers e security.ts");
  for (const [k, v] of [...securityTs.matchAll(/"([a-z-]+)": "([^"]+)"/g)].map((m) => [m[1], m[2]])) {
    assert.ok(h.toLowerCase().includes(`${k}: ${v}`.toLowerCase()), `_headers sem ${k}`);
  }
});

test("HTML compilado não tem script inline executável (a CSP bloquearia)", () => {
  const dir = new URL("../dist/client/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
    const html = readFileSync(new URL(f, dir), "utf8");
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
      assert.ok(/\bsrc=/.test(tag) || /application\/ld\+json/.test(tag), `${f}: ${tag}`);
    }
    assert.doesNotMatch(html, /\son[a-z]+=["']/i, `${f}: atributo de evento inline`);
  }
});

test("a CSP dos documentos libera exatamente o script do botão Imprimir", () => {
  const js = read("src/worker/documents.ts").match(/PRINT_JS = `([^`]+)`/)[1];
  const hash = createHash("sha256").update(js).digest("base64");
  assert.ok(securityTs.includes(`'sha256-${hash}'`), `atualize o hash em DOC_CSP: sha256-${hash}`);
  assert.doesNotMatch(read("src/worker/documents.ts"), /\sonclick=/);
});

// ---------- CSRF
test("POST de outro site é recusado (Origin)", async () => {
  const r = await post("/api/auth/login", { email: "a@b.com", password: "x" }, { origin: "https://site-malicioso.example" });
  assert.equal(r.status, 403);
});

test("POST de outro site sem Origin é recusado (Sec-Fetch-Site)", async () => {
  const r = await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { "sec-fetch-site": "cross-site" } });
  assert.equal(r.status, 403);
});

// ---------- Limites de tentativas
test("login: depois de várias senhas erradas no mesmo e-mail, responde 429", async () => {
  const email = `ataque-${randomUUID()}@teste.com`;
  const statuses = [];
  for (let i = 0; i < 9; i++) {
    const r = await post("/api/auth/login", { email, password: `errada-${i}` });
    statuses.push(r.status);
    if (r.status === 429) break;
  }
  assert.equal(statuses.at(-1), 429, `esperava 429, veio ${statuses}`);
  assert.ok(statuses.slice(0, -1).every((s) => s === 401), String(statuses));
});

test("login: senha gigante é recusada antes do PBKDF2", async () => {
  const r = await post("/api/auth/login", { email: "a@b.com", password: "x".repeat(10_000) });
  assert.equal(r.status, 422);
});

test("primeiro acesso: senha de instalação errada várias vezes responde 429", async (t) => {
  const state = await (await fetch(`${BASE}/api/auth/state`)).json();
  if (!state.setup) return t.skip("banco local já passou do primeiro acesso");
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await post("/api/auth/setup", { setup_password: `chute-${i}`, name: "Teste", email: "dono@teste.com", password: "senhaforte123" });
    statuses.push(r.status);
    if (r.status === 429) break;
  }
  assert.equal(statuses.at(-1), 429, String(statuses));
});

test("esqueci a senha: sempre a mesma resposta, mesmo passando do limite", async () => {
  for (let i = 0; i < 12; i++) {
    const r = await post("/api/auth/forgot", { email: `ninguem-${i}@teste.com` });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
  }
});

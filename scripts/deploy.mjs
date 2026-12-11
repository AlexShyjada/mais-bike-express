#!/usr/bin/env node
/**
 * Deploy completo na conta Cloudflare do dono, só com um API token.
 * Roda no GitHub Actions (.github/workflows/deploy.yml), mas também no computador:
 *   CLOUDFLARE_API_TOKEN=... ADMIN_PASSWORD=... node scripts/deploy.mjs
 *
 * O que faz, sempre de forma idempotente (pode rodar quantas vezes quiser):
 *  1. Descobre a conta pelo token (ou usa CLOUDFLARE_ACCOUNT_ID, se houver mais de uma).
 *  2. Cria o banco D1 "mais-bike" e o bucket R2 "mais-bike-uploads" se ainda não existirem.
 *  3. Coloca o id do D1 (e o domínio, se CUSTOM_DOMAIN estiver definido) no wrangler.jsonc
 *     SÓ na cópia de trabalho do deploy: nada disso é commitado.
 *  4. Build, migrações do D1 e deploy do Worker.
 *  5. Secrets do Worker: ADMIN_PASSWORD (se informado) e SESSION_SECRET (gerado uma vez).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const DB_NAME = "mais-bike";
const BUCKET = "mais-bike-uploads";
const WORKER = "mais-bike";
const CONFIG = "wrangler.jsonc";

const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) fail("Falta o secret CLOUDFLARE_API_TOKEN.");

function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}
function step(msg) {
  console.log(`\n▸ ${msg}`);
}
function wrangler(args, { input, quiet } = {}) {
  return execFileSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    input,
    stdio: [input ? "pipe" : "inherit", quiet ? "pipe" : "pipe", "inherit"],
    env: process.env,
  });
}
async function cf(path) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await r.json().catch(() => ({}));
  if (body.errors?.some((e) => e.code === 10042) || /enable R2/i.test(JSON.stringify(body.errors ?? ""))) {
    // R2 precisa ser ativado uma vez no painel (mesmo no plano gratuito); o token não consegue fazer isso
    fail("O R2 ainda não está ativado nesta conta. No painel da Cloudflare, abra R2 Object Storage e conclua a ativação " +
      "(é grátis até 10 GB por mês, mas a Cloudflare pede um cartão). Depois rode o deploy de novo.");
  }
  if (!r.ok || !body.success) {
    const err = body.errors?.map((e) => e.message).join("; ") || r.statusText;
    fail(`A API da Cloudflare recusou ${path}: ${err}. Confira as permissões do token (ver README).`);
  }
  return body.result;
}

// 1. Conta
step("Conferindo o token e a conta");
if (!process.env.CLOUDFLARE_ACCOUNT_ID) {
  const accounts = await cf("/accounts?per_page=50");
  if (accounts.length === 0) fail("O token não dá acesso a nenhuma conta. Inclua as permissões de conta (Account) no token.");
  if (accounts.length > 1) {
    fail(`O token vê ${accounts.length} contas (${accounts.map((a) => a.name).join(", ")}). ` +
      "Crie o token só para a conta da Mais Bike, ou adicione o secret CLOUDFLARE_ACCOUNT_ID.");
  }
  process.env.CLOUDFLARE_ACCOUNT_ID = accounts[0].id;
  console.log(`  Conta: ${accounts[0].name}`);
}
const account = process.env.CLOUDFLARE_ACCOUNT_ID;

// 2. D1 e R2
step(`Banco D1 "${DB_NAME}"`);
const findDb = async () => (await cf(`/accounts/${account}/d1/database?name=${DB_NAME}&per_page=100`)).find((d) => d.name === DB_NAME);
let db = await findDb();
if (!db) {
  console.log("  Não existe: criando.");
  wrangler(["d1", "create", DB_NAME]);
  db = await findDb();
  if (!db) fail("Criei o D1, mas não consegui encontrá-lo depois.");
} else console.log("  Já existe.");
const dbId = db.uuid;

step(`Bucket R2 "${BUCKET}"`);
const buckets = (await cf(`/accounts/${account}/r2/buckets?per_page=1000`)).buckets ?? [];
if (!buckets.some((b) => b.name === BUCKET)) {
  console.log("  Não existe: criando.");
  wrangler(["r2", "bucket", "create", BUCKET]);
} else console.log("  Já existe.");

// 3. Config da cópia de trabalho
step("Preparando o wrangler.jsonc do deploy");
let config = readFileSync(CONFIG, "utf8");
config = config.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${dbId}"`);
let domain = (process.env.CUSTOM_DOMAIN ?? "").trim().toLowerCase();
if (domain) {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) fail(`Domínio inválido: ${domain}`);
  // O domínio só funciona se a zona estiver nesta conta e o token puder vê-la (permissões de zona).
  // Sem isso, publica no *.workers.dev em vez de falhar o deploy inteiro.
  const zr = await fetch(`https://api.cloudflare.com/client/v4/zones?account.id=${account}&per_page=50`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json()).catch(() => ({}));
  const zones = zr.success ? zr.result : [];
  const zone = zones.find((z) => domain === z.name || domain.endsWith(`.${z.name}`));
  if (!zone) {
    console.log(`  ⚠ A zona de ${domain} não está nesta conta (ou o token não tem permissões de zona).`);
    console.log("    Publicando só no endereço *.workers.dev. Depois de adicionar o domínio na Cloudflare e as");
    console.log("    permissões de zona no token (ver README), rode o deploy de novo.");
    domain = "";
  }
}
if (domain) {
  config = config.replace(/\n}\s*$/, `,\n  "routes": [{ "pattern": "${domain}", "custom_domain": true }]\n}\n`);
  console.log(`  Domínio: https://${domain}`);
}
writeFileSync(CONFIG, config);

// 4. Migrações, build, deploy
// Migrações antes do build: o build do Vite gera outra config de deploy, e as migrações usam o wrangler.jsonc
step("Migrações do D1");
console.log(wrangler(["d1", "migrations", "apply", DB_NAME, "--remote", "--config", CONFIG], { input: "y\n" }));
step("Build");
execFileSync("npm", ["run", "build"], { stdio: "inherit" });
step("Deploy do Worker");
console.log(wrangler(["deploy"]));

// 5. Secrets
step("Secrets do Worker");
const listOut = wrangler(["secret", "list", "--name", WORKER, "--format", "json"], { quiet: true });
const existing = JSON.parse(listOut.match(/\[[\s\S]*\]/)?.[0] ?? "[]").map((s) => s.name);
if (!existing.includes("SESSION_SECRET")) {
  wrangler(["secret", "put", "SESSION_SECRET", "--name", WORKER], { input: randomBytes(32).toString("base64url") });
  console.log("  SESSION_SECRET gerado.");
}
if (process.env.ADMIN_PASSWORD) {
  wrangler(["secret", "put", "ADMIN_PASSWORD", "--name", WORKER], { input: process.env.ADMIN_PASSWORD });
  console.log("  ADMIN_PASSWORD atualizado.");
} else if (!existing.includes("ADMIN_PASSWORD")) {
  fail("O site está no ar, mas o painel não tem senha. Adicione o secret ADMIN_PASSWORD no GitHub e rode o deploy de novo.");
}

console.log(`\n✔ No ar${domain ? `: https://${domain}` : " (endereço *.workers.dev acima)"}. Painel em /painel.\n`);

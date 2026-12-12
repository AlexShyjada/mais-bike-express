#!/usr/bin/env node
/**
 * Deploy completo na conta Cloudflare do dono, só com um API token.
 * Roda no GitHub Actions (.github/workflows/deploy.yml), mas também no computador:
 *   CLOUDFLARE_API_TOKEN=... ADMIN_PASSWORD=... node scripts/deploy.mjs
 *
 * O que faz, sempre de forma idempotente (pode rodar quantas vezes quiser):
 *  1. Descobre a conta pelo token (ou usa CLOUDFLARE_ACCOUNT_ID, se houver mais de uma).
 *  2. Cria o banco D1 "mais-bike" e o bucket R2 "mais-bike-uploads" se ainda não existirem
 *     (sem R2 ativado na conta, segue sem ele e as fotos ficam no D1).
 *  3. Coloca o id do D1 (e o domínio, se CUSTOM_DOMAIN estiver definido) no wrangler.jsonc
 *     SÓ na cópia de trabalho do deploy: nada disso é commitado.
 *  4. Build, migrações do D1 e deploy do Worker.
 *  5. Secrets do Worker: ADMIN_PASSWORD (se informado), SESSION_SECRET (gerado uma vez) e os do e-mail (Brevo), se informados.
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
// O R2 precisa ser ativado uma vez no painel, e a Cloudflare pede um cartão para isso (mesmo no uso grátis).
// Sem R2, o sistema guarda as fotos no próprio D1 (src/worker/storage.ts) e o deploy segue.
const r2 = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets?per_page=1000`, {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json()).catch(() => ({}));
let useR2 = true;
if (!r2.success) {
  const disabled = r2.errors?.some((e) => e.code === 10042) || /enable R2/i.test(JSON.stringify(r2.errors ?? ""));
  if (!disabled) fail(`A API da Cloudflare recusou o R2: ${r2.errors?.map((e) => e.message).join("; ") || "erro"}. Confira as permissões do token.`);
  useR2 = false;
  console.log("  R2 não está ativado nesta conta: as fotos vão ficar guardadas no D1.");
  console.log("  (Para usar o R2 depois, ative-o no painel e rode o deploy de novo. As fotos antigas continuam funcionando.)");
} else if (!(r2.result?.buckets ?? []).some((b) => b.name === BUCKET)) {
  console.log("  Não existe: criando.");
  wrangler(["r2", "bucket", "create", BUCKET]);
} else console.log("  Já existe.");

// 3. Config da cópia de trabalho
step("Preparando o wrangler.jsonc do deploy");
let config = readFileSync(CONFIG, "utf8");
config = config.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${dbId}"`);
if (!useR2) config = config.replace(/^\s*"r2_buckets":.*\n/m, "");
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
// Conta nova não tem subdomínio workers.dev, e o wrangler não cria um fora do modo interativo
step("Subdomínio workers.dev");
const auth = { Authorization: `Bearer ${token}`, "content-type": "application/json" };
const sub = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, { headers: auth })
  .then((r) => r.json()).catch(() => ({}));
if (sub.success && sub.result?.subdomain) console.log(`  ${sub.result.subdomain}.workers.dev`);
else {
  let ok = false;
  for (const name of [process.env.WORKERS_SUBDOMAIN, "maisbikexpress", `maisbikexpress-${randomBytes(2).toString("hex")}`].filter(Boolean)) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, {
      method: "PUT", headers: auth, body: JSON.stringify({ subdomain: name }),
    }).then((r) => r.json()).catch(() => ({}));
    if (r.success) { console.log(`  Criado: ${name}.workers.dev`); ok = true; break; }
    console.log(`  ${name} não deu: ${r.errors?.map((e) => e.message).join("; ") || "erro"}`);
  }
  if (!ok) fail("Não consegui criar o subdomínio workers.dev. No painel, abra Workers e Pages uma vez para a Cloudflare criar um, e rode o deploy de novo.");
}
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
if (process.env.CLOUDINARY_URL) {
  // Aceita o texto como o painel da Cloudinary mostra, com ou sem "CLOUDINARY_URL=" e aspas na frente
  const url = process.env.CLOUDINARY_URL.trim().replace(/^CLOUDINARY_URL\s*=\s*/i, "").replace(/^["']|["']$/g, "").trim();
  if (/<|>|\*{3}/.test(url)) {
    fail("O secret CLOUDINARY_URL ainda tem o segredo escondido (<your_api_secret> ou ****). No painel da Cloudinary, " +
      "em Settings → API Keys, clique no olho para mostrar o API Secret e copie a linha inteira de novo.");
  }
  if (!/^cloudinary:\/\/[^:]+:[^@]+@.+$/.test(url)) {
    fail("O secret CLOUDINARY_URL não está no formato cloudinary://<api_key>:<api_secret>@<cloud_name>. Copie a \"API environment variable\" do painel da Cloudinary.");
  }
  wrangler(["secret", "put", "CLOUDINARY_URL", "--name", WORKER], { input: url });
  console.log("  CLOUDINARY_URL atualizado: as fotos novas vão para a Cloudinary.");
}
// E-mail pelo Brevo: a chave é secret do GitHub; remetente e destinatário são variables (não são sigilosos)
for (const name of ["BREVO_API_KEY", "MAIL_FROM", "MAIL_FROM_NAME", "SHOP_NOTIFY_EMAIL"]) {
  const value = process.env[name]?.trim();
  if (!value) continue;
  if (name === "BREVO_API_KEY" && !/^xkeysib-/.test(value)) {
    fail("O secret BREVO_API_KEY não parece uma chave de API do Brevo (começa com xkeysib-). Gere em Brevo → SMTP & API → API keys. Não use a chave SMTP.");
  }
  wrangler(["secret", "put", name, "--name", WORKER], { input: value });
  console.log(`  ${name} atualizado.`);
}
if (!process.env.BREVO_API_KEY && !existing.includes("BREVO_API_KEY")) {
  console.log("  Sem BREVO_API_KEY: o sistema funciona, mas não manda e-mails.");
}
if (process.env.ADMIN_PASSWORD) {
  wrangler(["secret", "put", "ADMIN_PASSWORD", "--name", WORKER], { input: process.env.ADMIN_PASSWORD });
  console.log("  ADMIN_PASSWORD atualizado.");
} else if (!existing.includes("ADMIN_PASSWORD")) {
  fail("O site está no ar, mas o painel não tem senha de instalação (primeiro acesso). Adicione o secret ADMIN_PASSWORD no GitHub e rode o deploy de novo.");
}

console.log(`\n✔ No ar${domain ? `: https://${domain}` : " (endereço *.workers.dev acima)"}. Painel em /painel.\n`);

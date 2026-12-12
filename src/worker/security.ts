/**
 * Cabeçalhos de segurança de tudo que passa pelo Worker. As páginas estáticas que não passam por
 * aqui (/pedido, /acompanhar, arquivos) recebem os mesmos cabeçalhos pelo public/_headers:
 * mantenha os dois iguais (o teste tests/security.test.mjs confere).
 */
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./env";

/** Busca de CEP é feita pelo navegador (src/client/lib/cep.ts). */
const CEP_APIS = "https://viacep.com.br https://brasilapi.com.br";

export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${CEP_APIS}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Documentos imprimíveis: só o script do botão Imprimir (hash de PRINT_JS em documents.ts) e as fotos. */
export const DOC_CSP = [
  "default-src 'none'",
  "script-src 'sha256-zvhbLeXHp0i8wAgJMSa8/fRYHEg8+OEmsi9M1GDdO0Q='",
  "style-src 'unsafe-inline'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

export const COMMON_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  // Links com token (/acompanhar?c=, /painel/nova-senha?token=) não vazam para outros sites
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(), microphone=(), payment=(), usb=(), interest-cohort=()",
  "cross-origin-opener-policy": "same-origin",
};

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const isDoc = /\/documento$/.test(c.req.path);
  for (const [k, v] of Object.entries(COMMON_HEADERS)) {
    if (k === "x-frame-options" && isDoc) c.header(k, "SAMEORIGIN");
    else if (!c.res.headers.has(k)) c.header(k, v);
  }
  const type = c.res.headers.get("content-type") ?? "";
  if (type.startsWith("text/html") && !c.res.headers.has("content-security-policy")) {
    c.header("content-security-policy", isDoc ? DOC_CSP : PAGE_CSP);
  }
};

/**
 * CSRF: o cookie já é SameSite=Strict; além disso, quem altera dados precisa vir da mesma origem.
 * Sem o cabeçalho Origin (navegadores antigos), vale o Sec-Fetch-Site.
 */
export function crossSite(method: string, url: string, origin: string | undefined, fetchSite: string | undefined) {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return false;
  if (origin) return origin !== new URL(url).origin;
  return fetchSite === "cross-site" || fetchSite === "same-site";
}

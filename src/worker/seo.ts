/**
 * SEO do site público: dados da oficina (site_settings), tags do <head>, dados estruturados
 * (schema.org em JSON-LD), robots.txt e sitemap.xml.
 *   GET /robots.txt            libera o site, bloqueia painel/API/página do cliente, aponta o sitemap
 *   GET /sitemap.xml           home, /servicos, cada serviço publicado e /pedido
 *   GET /api/site-info         (admin) dados da oficina para o site e o Google
 *   PUT /api/site-info         (admin) salva
 * Nada aqui inventa dado: endereço, bairros, horário e Perfil no Google só entram se a oficina preencher.
 */
import { Hono } from "hono";
import { EMPTY_SITE_INFO, parseSiteInfo, type SiteInfo } from "../shared/types";
import { SHOP } from "../shared/shop";
import type { AppEnv, Env } from "./env";
import { now, parseBody } from "./http";
import { siteInfoSchema } from "./schemas";

// ---------- dados da oficina

export async function loadSiteInfo(env: Env): Promise<SiteInfo> {
  try {
    const row = await env.DB.prepare("SELECT value FROM site_settings WHERE key = 'site'").first<{ value: string }>();
    return parseSiteInfo(row?.value);
  } catch (e) {
    console.error(e); // tabela ainda não migrada: site segue sem os dados extras
    return EMPTY_SITE_INFO;
  }
}

/** Endereço principal do site: o configurado no painel ou, se vazio, o endereço em que foi aberto. */
export const siteOrigin = (info: SiteInfo, reqUrl: string) => info.site_url || new URL(reqUrl).origin;

/** Endereço completo em uma linha (só quando a oficina escolheu mostrar). */
export function addressLine(info: SiteInfo) {
  if (!info.show_address || !info.street) return null;
  return [info.street, info.district, `${SHOP.city}, BA`].filter(Boolean).join(" · ");
}

// ---------- <head>

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

export { metaDescription } from "../shared/seo";

export function headTags(o: {
  title: string; description: string; canonical: string; image: string; imageAlt?: string;
  info: SiteInfo; type?: "website" | "article"; noindex?: boolean;
}) {
  const tags = [
    o.noindex ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${esc(o.canonical)}">`,
    `<meta property="og:site_name" content="${esc(SHOP.name)}">`,
    `<meta property="og:locale" content="pt_BR">`,
    `<meta property="og:type" content="${o.type ?? "website"}">`,
    `<meta property="og:title" content="${esc(o.title)}">`,
    `<meta property="og:description" content="${esc(o.description)}">`,
    `<meta property="og:url" content="${esc(o.canonical)}">`,
    `<meta property="og:image" content="${esc(o.image)}">`,
    o.imageAlt ? `<meta property="og:image:alt" content="${esc(o.imageAlt)}">` : "",
    `<meta name="twitter:card" content="summary_large_image">`,
    o.info.google_verification ? `<meta name="google-site-verification" content="${esc(o.info.google_verification)}">` : "",
  ];
  return tags.filter(Boolean).join("");
}

export const jsonLdScript = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

// ---------- dados estruturados (schema.org)

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Horário de atendimento informado no painel, agrupado por horário igual. */
export function hoursLd(info: SiteInfo) {
  const groups = new Map<string, number[]>();
  for (const h of [...info.hours].sort((a, b) => a.weekday - b.weekday)) {
    const k = `${h.opens}-${h.closes}`;
    groups.set(k, [...(groups.get(k) ?? []), h.weekday]);
  }
  return [...groups].map(([k, days]) => {
    const [opens, closes] = k.split("-");
    return { "@type": "OpeningHoursSpecification", dayOfWeek: days.map((d) => `https://schema.org/${DAYS[d]}`), opens, closes };
  });
}

/** "+55 71 99949-0335" a partir de "5571999490335". */
const phone = (digits: string) =>
  digits.length === 13 ? `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}` : `+${digits}`;

export const shopId = (origin: string) => `${origin}/#oficina`;

/** A oficina como negócio local (BikeStore é um LocalBusiness). */
export function shopLd(origin: string, info: SiteInfo) {
  const hours = hoursLd(info);
  const sameAs = [
    SHOP.instagram ? `https://www.instagram.com/${SHOP.instagram}/` : "",
    info.google_profile_url,
  ].filter(Boolean);
  const showStreet = info.show_address && info.street;
  return {
    "@type": "BikeStore",
    "@id": shopId(origin),
    name: SHOP.name,
    description: `Oficina de bike em ${SHOP.city} com coleta e entrega: revisão, freios, câmbio, rodas, suspensão e montagem.`,
    url: `${origin}/`,
    logo: `${origin}/icons/icon-512.png`,
    image: `${origin}/site/fotos/oficina-1600.webp`,
    ...(SHOP.whatsapp && { telephone: phone(SHOP.whatsapp) }),
    address: {
      "@type": "PostalAddress",
      ...(showStreet && { streetAddress: info.street }),
      ...(showStreet && info.postal_code && { postalCode: info.postal_code }),
      addressLocality: SHOP.city, addressRegion: "BA", addressCountry: "BR",
    },
    areaServed: [
      { "@type": "City", name: SHOP.city },
      ...info.areas.map((a) => ({ "@type": "Place", name: `${a}, ${SHOP.city} - BA` })),
    ],
    ...(info.google_profile_url && { hasMap: info.google_profile_url }),
    ...(hours.length && { openingHoursSpecification: hours }),
    ...(sameAs.length && { sameAs }),
  };
}

export function breadcrumbLd(items: [name: string, url: string][]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
  };
}

export function faqLd(faq: { q: string; a: string }[], id?: string) {
  return {
    "@type": "FAQPage", ...(id && { "@id": id }),
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

export const graph = (...nodes: (object | null | false | undefined)[]) =>
  ({ "@context": "https://schema.org", "@graph": nodes.filter(Boolean) });

// ---------- robots.txt e sitemap.xml

export const seo = new Hono<AppEnv>();

const textResponse = (body: string, type: string) =>
  new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=3600" } });

seo.get("/robots.txt", async (c) => {
  const origin = siteOrigin(await loadSiteInfo(c.env), c.req.url);
  return textResponse([
    "User-agent: *",
    "Allow: /",
    "Disallow: /painel",
    "Disallow: /api/",
    "Disallow: /files/",
    "Disallow: /acompanhar",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n"), "text/plain");
});

seo.get("/sitemap.xml", async (c) => {
  const origin = siteOrigin(await loadSiteInfo(c.env), c.req.url);
  const { results } = await c.env.DB.prepare(
    `SELECT s.slug, v.published_at FROM services s JOIN service_versions v ON v.id = s.current_version_id
     WHERE s.archived_at IS NULL AND v.published_at IS NOT NULL ORDER BY s.position, v.name`
  ).all<{ slug: string; published_at: number }>();
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const newest = results.reduce((m, r) => Math.max(m, r.published_at), 0);
  const urls: [string, number | null][] = [
    ["/", newest || null],
    ["/servicos", newest || null],
    ...results.map((r) => [`/servicos/${encodeURIComponent(r.slug)}`, r.published_at] as [string, number]),
    ["/pedido", null],
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([path, at]) => `  <url><loc>${esc(origin + path)}</loc>${at ? `<lastmod>${day(at)}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
  return textResponse(body, "application/xml");
});

// ---------- painel: dados da oficina

export const siteInfoApi = new Hono<AppEnv>();

siteInfoApi.get("/", async (c) => c.json(await loadSiteInfo(c.env)));

siteInfoApi.put("/", async (c) => {
  const info = await parseBody(c, siteInfoSchema);
  await c.env.DB.prepare(
    "INSERT INTO site_settings (key, value, updated_at) VALUES ('site', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(JSON.stringify(info), now()).run();
  return c.json(info);
});

/**
 * Site público com dados do catálogo (D1), montado no Worker a partir dos HTML que o Vite gera:
 *   GET /                    index.html + cartões dos serviços em destaque e o total de serviços
 *   GET /servicos            pagina.html + todos os serviços por categoria
 *   GET /servicos/:slug      pagina.html + página do serviço (conteúdo preenchido no cadastro do serviço)
 * O conteúdo vem da VERSÃO PUBLICADA de cada serviço; arquivar tira a página do ar (404).
 * Se o banco falhar, a home sai com o conteúdo estático de reserva que já está no index.html.
 */
import { Hono } from "hono";
import {
  CATEGORY_ICONS, DEFAULT_CATEGORY_ICON, SITE_PHOTOS,
  type PublicService, type Question, type SitePhoto,
} from "../shared/types";
import { SHOP } from "../shared/shop";
import type { AppEnv, Env } from "./env";
import { VERSION_SELECT, toPublic, type VersionRow } from "./routes/public";
import {
  addressLine, breadcrumbLd, faqLd, graph, headTags, jsonLdScript, loadSiteInfo, metaDescription, shopId, shopLd, siteOrigin,
} from "./seo";
import type { SiteInfo } from "../shared/types";
import { serviceFallbackDescription, serviceTitle } from "../shared/seo";

export const site = new Hono<AppEnv>();

// ---------- utilidades de HTML

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const icon = (name: string, cls = "i") => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

const photoAlt = (id: SitePhoto) => SITE_PHOTOS.find((p) => p.id === id)?.alt ?? "";

/** <img> responsivo: public/site/fotos/<id>-800.webp e -1600.webp */
function photo(id: SitePhoto, sizes: string, opts: { eager?: boolean; alt?: string; cls?: string } = {}) {
  const base = `/site/fotos/${id}`;
  return `<img src="${base}-800.webp" srcset="${base}-800.webp 800w, ${base}-1600.webp 1600w" sizes="${sizes}" width="1600" height="1200"`
    + ` alt="${esc(opts.alt ?? photoAlt(id))}"${opts.cls ? ` class="${opts.cls}"` : ""}`
    + (opts.eager ? ` fetchpriority="high"` : ` loading="lazy" decoding="async"`) + ">";
}

const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: cents % 100 ? 2 : 0 });
const priceLabel = (s: PublicService) => (s.price_from_cents == null ? "Sob orçamento" : `A partir de ${money(s.price_from_cents)}`);
const priceHtml = (s: PublicService) =>
  s.price_from_cents == null ? `<span class="price">Valor<strong>Sob orçamento</strong></span>`
    : `<span class="price">A partir de<strong>${money(s.price_from_cents)}</strong></span>`;

const duration = (min: number) => (min % 60 === 0 ? `${min / 60}h` : min > 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}` : `${min} min`);
function scheduleLabel(s: PublicService) {
  if (s.scheduling_mode !== "slot") return "Deixe a bike na oficina";
  return s.appointment_kind === "pickup" ? "Você escolhe o horário da coleta" : "Você escolhe dia e horário";
}

const whatsappUrl = (text: string) => (SHOP.whatsapp ? `https://wa.me/${SHOP.whatsapp}?text=${encodeURIComponent(text)}` : null);

// ---------- dados

/** Categoria como o site usa (cadastrada no painel, tabela service_categories). */
type SiteCategory = { id: string; label: string; icon: string };
type SiteService = PublicService & { cat: SiteCategory };

async function loadCatalog(env: Env): Promise<{ services: SiteService[]; categories: SiteCategory[] }> {
  const [svc, cats] = await env.DB.batch([
    env.DB.prepare(VERSION_SELECT + " ORDER BY s.position, v.name"),
    env.DB.prepare("SELECT id, label, icon FROM service_categories ORDER BY position, label"),
  ]);
  const categories = (cats.results as SiteCategory[]).map((c) => ({
    ...c, icon: CATEGORY_ICONS.some((i) => i.id === c.icon) ? c.icon : DEFAULT_CATEGORY_ICON,
  }));
  // Serviço sem categoria (ou com uma que sumiu) cai na primeira da lista
  const fallback: SiteCategory = categories[0] ?? { id: "servicos", label: "Serviços", icon: DEFAULT_CATEGORY_ICON };
  const services = (svc.results as VersionRow[]).map((r) => {
    const s = toPublic(r);
    return { ...s, cat: categories.find((c) => c.id === s.category_id) ?? fallback };
  });
  return { services, categories };
}
const loadServices = async (env: Env) => (await loadCatalog(env)).services;

// ---------- pedaços

export function serviceCard(s: SiteService, level: "h3" | "h2" = "h3") {
  const href = `/servicos/${encodeURIComponent(s.slug)}`;
  return `<li class="svc" data-reveal>
  <div class="svc-media">${photo(s.page.photo, "(min-width: 1024px) 380px, (min-width: 640px) 46vw, 92vw", { alt: "" })}
    <span class="svc-icon">${icon(s.cat.icon)}</span></div>
  <div class="svc-body">
    <${level}><a class="svc-link" href="${href}">${esc(s.name)}</a></${level}>
    ${s.description ? `<p>${esc(s.description)}</p>` : ""}
    <div class="svc-foot">${priceHtml(s)}<span class="arrow-dot" aria-hidden="true">${icon("arrow")}</span></div>
  </div>
</li>`;
}

/** Casca das páginas internas: <title>, descrição, tags para Google/redes (seo.ts) e JSON-LD. */
function shell(html: string, opts: {
  title: string; description: string; canonical: string; main: string; bodyClass?: string; jsonLd?: unknown; current?: string;
  info: SiteInfo; image: string; imageAlt?: string; noindex?: boolean;
}) {
  const head = headTags(opts) + (opts.jsonLd ? jsonLdScript(opts.jsonLd) : "");
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(opts.title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(opts.description)}">`)
    .replace("<!--slot:head-->", head)
    .replace("<!--slot:main-->", opts.main);
  if (opts.bodyClass) out = out.replace("<body", `<body class="${opts.bodyClass}"`);
  if (opts.current) out = out.replace(`href="${opts.current}"`, `href="${opts.current}" aria-current="page"`);
  return out;
}

async function template(c: { env: Env; req: { url: string; raw: Request } }, path: string) {
  const res = await c.env.ASSETS.fetch(new Request(new URL(path, c.req.url), { headers: { accept: "text/html" } }));
  return res.text();
}

const htmlResponse = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, stale-while-revalidate=600", "x-content-type-options": "nosniff" },
  });

// ---------- Home: injeta os serviços em destaque

site.get("/", async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  let services: SiteService[];
  try { services = await loadServices(c.env); } catch (e) { console.error(e); return withHomeSeo(c, res); }
  if (!services.length) return withHomeSeo(c, res);
  const featured = services.filter((s) => s.page.featured);
  const cards = (featured.length >= 3 ? featured : services).slice(0, 6).map((s) => serviceCard(s)).join("");
  const rewritten = new HTMLRewriter()
    .on('[data-slot="servicos-destaque"]', { element: (el) => { el.setInnerContent(cards, { html: true }); } })
    .on('[data-slot="servicos-total"]', { element: (el) => { el.setInnerContent(`+${services.length}`); } })
    .transform(await withHomeSeo(c, res));
  const headers = new Headers(rewritten.headers);
  headers.set("cache-control", "public, max-age=60, stale-while-revalidate=600");
  return new Response(rewritten.body, { status: rewritten.status, headers });
});

/**
 * Home: troca as tags estáticas do index.html pelas do endereço principal (canonical, Open Graph,
 * verificação do Search Console), monta os dados estruturados da oficina e as perguntas frequentes
 * (lidas do próprio HTML, para não ter duas cópias do texto) e preenche endereço e bairros atendidos.
 */
async function withHomeSeo(c: { env: Env; req: { url: string } }, res: Response) {
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const info = await loadSiteInfo(c.env);
  const origin = siteOrigin(info, c.req.url);
  const address = addressLine(info);
  let title = "", description = "";
  const faq: { q: string; a: string }[] = [];
  let buf = "";
  const collect = (done: (t: string) => void) => ({
    text(t: Text) { buf += t.text; if (t.lastInTextNode) { /* continua até o fim do elemento */ } },
    element(el: Element) { buf = ""; el.onEndTag(() => { done(decode(buf).replace(/\s+/g, " ").trim()); buf = ""; }); },
  });
  return new HTMLRewriter()
    .on("head title", collect((t) => { title = t; }))
    .on('head meta[name="description"]', { element: (el) => { description = decode(el.getAttribute("content") ?? ""); } })
    .on('head meta[property^="og:"]', { element: (el) => { el.remove(); } })
    .on('head script[type="application/ld+json"]', { element: (el) => { el.remove(); } })
    .on("head", {
      element: (el) => {
        el.onEndTag((end) => {
          end.before(headTags({ title, description, canonical: `${origin}/`, image: `${origin}/site/fotos/oficina-1600.webp`, info })
            + jsonLdScript(graph(
              { "@type": "WebSite", "@id": `${origin}/#site`, url: `${origin}/`, name: SHOP.name, inLanguage: "pt-BR", publisher: { "@id": shopId(origin) } },
              shopLd(origin, info),
            )), { html: true });
        });
      },
    })
    .on("#duvidas details summary", collect((q) => { faq.push({ q, a: "" }); }))
    .on("#duvidas details p", collect((a) => { const last = faq[faq.length - 1]; if (last && !last.a) last.a = a; }))
    .on('[data-slot="endereco"]', { element: (el) => { if (address) el.setInnerContent(address); } })
    .on('[data-slot="bairros"]', {
      element: (el) => {
        if (!info.areas.length) return;
        el.removeAttribute("hidden");
        el.setInnerContent(`<p class="areas-title">Bairros atendidos</p><ul class="clean chip-row">${info.areas.map((a) => `<li class="chip">${icon("pin")}${esc(a)}</li>`).join("")}</ul>`, { html: true });
      },
    })
    .on("body", {
      element: (el) => {
        el.onEndTag((end) => {
          const items = faq.filter((f) => f.q && f.a);
          if (items.length) end.before(jsonLdScript(graph(faqLd(items, `${origin}/#duvidas`))), { html: true });
        });
      },
    })
    .transform(res);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k: string) => ENTITIES[k]);

// A casca das páginas internas não deve ser aberta sozinha
site.get("/pagina", (c) => c.redirect("/servicos", 301));
site.get("/pagina.html", (c) => c.redirect("/servicos", 301));

// ---------- /servicos

site.get("/servicos", async (c) => {
  const [html, { services, categories }] = await Promise.all([template(c, "/pagina"), loadCatalog(c.env)]);
  const info = await loadSiteInfo(c.env);
  const origin = siteOrigin(info, c.req.url);
  const groups = categories.map((cat) => ({ cat, list: services.filter((s) => s.cat.id === cat.id) })).filter((g) => g.list.length);
  const main = `
<section class="page-hero on-dark">
  <div class="wrap">
    <nav class="crumbs" aria-label="Você está em"><a href="/">Início</a>${icon("chev")}<span aria-current="page">Serviços</span></nav>
    <p class="eyebrow">${services.length} serviços</p>
    <h1>Tudo que a sua bike precisa, <em>num lugar só</em>.</h1>
    <p class="lede">Escolha o serviço para ver o que está incluso, o prazo e o valor inicial. O orçamento final sai depois da avaliação, antes de qualquer troca de peça.</p>
  </div>
</section>
<div class="wrap">
  <nav class="cat-nav" aria-label="Categorias">${groups.map((g) => `<a href="#${g.cat.id}">${icon(g.cat.icon)}${esc(g.cat.label)}</a>`).join("")}</nav>
  ${groups.map((g) => `
  <section class="cat-block" id="${g.cat.id}" aria-labelledby="h-${g.cat.id}">
    <h2 id="h-${g.cat.id}"><span class="why-icon">${icon(g.cat.icon)}</span>${esc(g.cat.label)}</h2>
    <ul class="svc-grid">${g.list.map((s) => serviceCard(s, "h3")).join("")}</ul>
  </section>`).join("")}
  ${services.length ? "" : `<p class="empty">Nenhum serviço publicado ainda.</p>`}
</div>
${finalCta()}`;
  return htmlResponse(shell(html, {
    title: `Serviços de oficina de bike em ${SHOP.city} | ${SHOP.name}`,
    description: `Revisão, freios, câmbio, rodas, suspensão, montagem, lavagem, bike fit, coleta e entrega em ${SHOP.city}. Veja preços e peça online.`,
    canonical: `${origin}/servicos`, main, bodyClass: "page-dark-top", current: "/servicos",
    info, image: `${origin}/site/fotos/oficina-1600.webp`,
    jsonLd: graph(
      {
        "@type": "CollectionPage", "@id": `${origin}/servicos`, url: `${origin}/servicos`, name: `Serviços da ${SHOP.name}`, inLanguage: "pt-BR",
        about: { "@id": shopId(origin) },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: services.map((s, i) => ({ "@type": "ListItem", position: i + 1, url: `${origin}/servicos/${s.slug}`, name: s.name })),
        },
      },
      breadcrumbLd([["Início", `${origin}/`], ["Serviços", `${origin}/servicos`]]),
    ),
  }));
});

// ---------- /servicos/:slug

site.get("/servicos/:slug", async (c) => {
  const slug = c.req.param("slug");
  const [html, services] = await Promise.all([template(c, "/pagina"), loadServices(c.env)]);
  const info = await loadSiteInfo(c.env);
  const origin = siteOrigin(info, c.req.url);
  const s = services.find((x) => x.slug === slug);
  if (!s) return htmlResponse(shell(html, {
    title: `Serviço não encontrado | ${SHOP.name}`, description: "", canonical: `${origin}/servicos`, main: notFound(), bodyClass: "page-dark-top",
    info, image: `${origin}/site/fotos/oficina-1600.webp`, noindex: true,
  }), 404);

  const p = s.page;
  const order = `/pedido?servico=${encodeURIComponent(s.slug)}`;
  const wa = whatsappUrl(`Olá! Quero saber mais sobre: ${s.name}`);
  const intro = (p.intro || s.description).split(/\n{2,}/).map((t) => t.trim()).filter(Boolean);
  const related = services.filter((x) => x.slug !== s.slug && x.cat.id === s.cat.id).slice(0, 3);
  const more = related.length < 3 ? services.filter((x) => x.slug !== s.slug && !related.includes(x) && x.page.featured).slice(0, 3 - related.length) : [];
  const asks = s.questions.filter((q) => !q.show_if);

  const facts: [string, string, string][] = [
    ["tag", "Valor", priceLabel(s).replace("A partir de ", "a partir de ")],
    ...(p.turnaround ? [["clock", "Prazo", p.turnaround] as [string, string, string]] : []),
    ["calendar", "Agendamento", s.scheduling_mode === "slot" ? (s.appointment_kind === "pickup" ? "Horário da coleta" : "Dia e horário") : "Sem agendar"],
    ...(s.scheduling_mode === "slot" && s.duration_min ? [["timer", "Duração", duration(s.duration_min)] as [string, string, string]] : []),
  ];

  const main = `
<section class="svc-hero on-dark">
  <div class="wrap">
    <nav class="crumbs" aria-label="Você está em"><a href="/">Início</a>${icon("chev")}<a href="/servicos">Serviços</a>${icon("chev")}<a href="/servicos#${s.cat.id}">${esc(s.cat.label)}</a></nav>
    <div class="svc-hero-grid">
      <div>
        <p class="eyebrow">${esc(s.cat.label)}</p>
        <h1>${esc(p.headline || s.name)}</h1>
        ${intro.map((t) => `<p class="lede">${esc(t)}</p>`).join("")}
        <div class="chip-row">
          <span class="chip chip-lime">${icon("tag")}${esc(priceLabel(s))}</span>
          ${p.turnaround ? `<span class="chip">${icon("clock")}${esc(p.turnaround)}</span>` : ""}
          <span class="chip">${icon("calendar")}${esc(scheduleLabel(s))}</span>
        </div>
        <div class="cta">
          <a class="btn" href="${order}">Pedir este serviço ${icon("arrow")}</a>
          ${wa ? `<a class="btn btn-ghost" href="${wa}" target="_blank" rel="noopener">${icon("whatsapp", "i i-fill")}Tirar dúvida no WhatsApp</a>` : ""}
        </div>
      </div>
      <figure class="svc-hero-media">${photo(p.photo, "(min-width: 950px) 46vw, 92vw", { eager: true })}<span class="svc-icon">${icon(s.cat.icon)}</span></figure>
    </div>
  </div>
</section>

<div class="wrap">
  <div class="detail">
    <div class="detail-main">
      ${p.includes.length ? `<section aria-labelledby="h-inclui"><p class="eyebrow">O que está incluso</p><h2 id="h-inclui">O que a gente faz na sua bike</h2>
        <ul class="include-grid">${p.includes.map((i) => `<li><span class="check">${icon("check")}</span>${esc(i)}</li>`).join("")}</ul></section>` : ""}
      <section aria-labelledby="h-como"><p class="eyebrow">Como funciona</p><h2 id="h-como">Do pedido à bike pronta</h2>
        <ol class="mini-steps">
          <li><strong>Peça pelo site</strong><span>Seus dados, a bike e ${asks.length ? "algumas perguntas rápidas" : "pronto"}${s.scheduling_mode === "slot" ? ", e o horário" : ""}.</span></li>
          <li><strong>${s.appointment_kind === "pickup" && s.scheduling_mode === "slot" ? "A gente busca" : "Avaliação e orçamento"}</strong><span>${s.appointment_kind === "pickup" && s.scheduling_mode === "slot" ? "No horário marcado, no seu endereço." : "Você aprova antes de qualquer troca de peça."}</span></li>
          <li><strong>Bike pronta</strong><span>Avisamos cada etapa pelo WhatsApp${p.turnaround ? ` · ${esc(p.turnaround.toLowerCase())}` : ""}.</span></li>
        </ol>
      </section>
      ${asks.length ? `<section aria-labelledby="h-perg"><p class="eyebrow">No pedido</p><h2 id="h-perg">O que vamos te perguntar</h2>
        <ul class="ask-list">${asks.map((q) => `<li>${icon(askIcon(q))}<span>${esc(q.label)}</span><small>${q.required ? "Obrigatória" : "Opcional"}</small></li>`).join("")}</ul></section>` : ""}
      ${p.faq.length ? `<section aria-labelledby="h-faq"><p class="eyebrow">Dúvidas</p><h2 id="h-faq">Perguntas frequentes</h2>
        <div class="faq">${p.faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("")}</div></section>` : ""}
    </div>
    <aside class="aside" aria-labelledby="h-resumo">
      <h2 id="h-resumo">${esc(s.name)}</h2>
      <dl>${facts.map(([ic, k, v]) => `<div><dt>${icon(ic)}${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      <a class="btn" href="${order}">Pedir este serviço</a>
      ${wa ? `<a class="btn btn-ghost" href="${wa}" target="_blank" rel="noopener">${icon("whatsapp", "i i-fill")}WhatsApp</a>` : ""}
      <small>O valor final sai no orçamento, depois da avaliação.</small>
    </aside>
  </div>
</div>

${related.length + more.length ? `<section class="section" aria-labelledby="h-rel"><div class="wrap">
  <div class="section-head section-head-split"><div><p class="eyebrow">Combine com</p><h2 class="h-section" id="h-rel">Outros serviços</h2></div>
  <a class="btn btn-ink" href="/servicos">Ver todos os serviços</a></div>
  <ul class="svc-grid">${[...related, ...more].map((x) => serviceCard(x)).join("")}</ul></div></section>` : ""}
${finalCta()}
<div class="sticky-cta">${priceHtml(s)}<a class="btn" href="${order}">Pedir serviço</a></div>`;

  const url = `${origin}/servicos/${s.slug}`;
  return htmlResponse(shell(html, {
    title: p.seo_title || serviceTitle(s.name),
    description: metaDescription(p.seo_description || p.intro || s.description || serviceFallbackDescription(s.name)),
    canonical: url, main, bodyClass: "page-dark-top has-sticky-cta", current: "/servicos",
    info, image: `${origin}/site/fotos/${p.photo}-1600.webp`, imageAlt: photoAlt(p.photo),
    jsonLd: graph(
      {
        "@type": "Service", "@id": `${url}#servico`, url, name: s.name,
        description: metaDescription(p.intro || s.description, 500),
        serviceType: s.cat.label,
        image: `${origin}/site/fotos/${p.photo}-1600.webp`,
        provider: shopLd(origin, info),
        areaServed: [{ "@type": "City", name: SHOP.city }, ...info.areas.map((a) => ({ "@type": "Place", name: `${a}, ${SHOP.city} - BA` }))],
        ...(s.price_from_cents != null && {
          offers: {
            "@type": "Offer", url: `${origin}${order}`, availability: "https://schema.org/InStock",
            priceSpecification: { "@type": "PriceSpecification", priceCurrency: "BRL", minPrice: (s.price_from_cents / 100).toFixed(2) },
          },
        }),
      },
      breadcrumbLd([["Início", `${origin}/`], ["Serviços", `${origin}/servicos`], [s.name, url]]),
      p.faq.length > 0 && faqLd(p.faq, `${url}#duvidas`),
    ),
  }));
});

function askIcon(q: Question) {
  if (q.type === "images") return "camera";
  if (q.type === "address") return "pin";
  if (q.type === "date") return "calendar";
  if (q.type === "long_text" || q.type === "short_text") return "chat";
  return "list";
}

function finalCta() {
  const wa = whatsappUrl("Olá! Quero um orçamento para a minha bike.");
  return `<div class="wrap" style="margin-top:var(--section-y)"><section class="final on-dark" aria-labelledby="h-final">
  ${photo("oficina", "100vw", { alt: "" })}
  <p class="eyebrow">Pronto para pedalar?</p>
  <h2 id="h-final">Sua bike <em>em dia</em>, sem dor de cabeça.</h2>
  <p class="lede">Peça pelo site em poucos minutos. Se preferir, a gente busca a bike no seu endereço.</p>
  <div class="cta"><a class="btn" href="/pedido">Pedir serviço</a>${wa ? `<a class="btn btn-light" href="${wa}" target="_blank" rel="noopener">${icon("whatsapp", "i i-fill")}Chamar no WhatsApp</a>` : `<a class="btn btn-light" href="/servicos">Ver serviços</a>`}</div>
</section></div>`;
}

function notFound() {
  return `<section class="page-hero on-dark"><div class="wrap">
  <p class="eyebrow">Erro 404</p><h1>Esse serviço <em>saiu da oficina</em>.</h1>
  <p class="lede">Ele pode ter mudado de nome ou não ser mais oferecido. Veja a lista atualizada.</p>
  <div class="cta"><a class="btn" href="/servicos">Ver serviços</a><a class="btn btn-ghost" href="/">Ir para o início</a></div>
</div></section>`;
}


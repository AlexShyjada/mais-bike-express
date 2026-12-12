import { z } from "zod";
import { CHOICE_TYPES, COLUMN_COLORS, EMPTY_PAGE, QUESTION_TYPES, SERVICE_CATEGORIES, SITE_PHOTOS } from "../shared/types";

const text = (max: number) => z.string().trim().max(max);

export const questionSchema = z
  .object({
    id: z.string().regex(/^[\w-]{1,64}$/).optional(),
    type: z.enum(QUESTION_TYPES),
    label: text(300).min(1, "toda pergunta precisa de um texto."),
    help: text(600).default(""),
    required: z.boolean().default(false),
    config: z
      .object({
        choices: z.array(text(200)).max(50).optional(),
        max_files: z.coerce.number().int().optional(),
        allow_other: z.boolean().optional(),
      })
      .default({}),
    show_if: z.object({ question_id: z.string().regex(/^[\w-]{1,64}$/), equals: z.array(text(200)).min(1).max(50) }).optional(),
  })
  .transform((q, ctx) => {
    const config: { choices?: string[]; max_files?: number; allow_other?: boolean } = {};
    if (CHOICE_TYPES.includes(q.type)) {
      const choices = [...new Set((q.config.choices ?? []).filter(Boolean))];
      if (!choices.length) {
        ctx.addIssue({ code: "custom", message: `“${q.label}” precisa de ao menos uma opção.` });
        return z.NEVER;
      }
      config.choices = choices;
      if (q.config.allow_other) config.allow_other = true;
    }
    if (q.type === "images") config.max_files = Math.min(Math.max(q.config.max_files ?? 5, 1), 20);
    return { id: q.id ?? crypto.randomUUID(), type: q.type, label: q.label, help: q.help, required: q.required, config, ...(q.show_if && { show_if: q.show_if }) };
  });

export const columnSchema = z.object({
  name: text(60).min(1, "Dê um nome para a etapa."),
  color: z.enum(COLUMN_COLORS).catch("gray"),
});

export const columnOrderSchema = z.object({ order: z.array(z.string()).max(200) });

export const moveSchema = z.object({
  column_id: z.string().min(1),
  index: z.number().int().min(0),
});

/** Conteúdo da página do serviço no site (/servicos/:slug). */
export const pageSchema = z
  .object({
    category: z.enum(SERVICE_CATEGORIES.map((c) => c.id) as [string, ...string[]]).catch(EMPTY_PAGE.category),
    photo: z.enum(SITE_PHOTOS.map((p) => p.id) as [string, ...string[]]).catch(EMPTY_PAGE.photo),
    headline: text(120).default(""),
    intro: text(2000).default(""),
    includes: z.array(text(160)).max(20).default([]).transform((l) => l.filter(Boolean)),
    turnaround: text(80).default(""),
    featured: z.boolean().default(false),
    seo_title: text(70).optional(),
    seo_description: text(170).optional(),
    faq: z
      .array(z.object({ q: text(200), a: text(1000) }))
      .max(12)
      .default([])
      .transform((l) => l.filter((f) => f.q && f.a)),
  })
  .default(EMPTY_PAGE) as unknown as z.ZodType<import("../shared/types").ServicePage>;

/** Dados da oficina para o site e o Google (painel › Serviços › Site e Google). */
export const siteInfoSchema = z.object({
  site_url: text(120).default("").transform((u) => u.replace(/\/+$/, "")).refine((u) => !u || /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(u), "Use só o endereço, ex.: https://maisbikexpress.com.br"),
  street: text(120).default(""),
  district: text(80).default(""),
  postal_code: text(9).default("").refine((v) => !v || /^\d{5}-?\d{3}$/.test(v), "CEP com 8 números, ex.: 40000-000"),
  show_address: z.boolean().default(false),
  areas: z.array(text(60)).max(60).default([]).transform((l) => [...new Set(l.filter(Boolean))]),
  google_profile_url: text(300).default("").refine((u) => !u || /^https:\/\//.test(u), "Cole o link completo, começando com https://"),
  hours: z.array(z.object({
    weekday: z.number().int().min(0).max(6),
    opens: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário no formato 08:00"),
    closes: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário no formato 18:00"),
  }).refine((h) => h.closes > h.opens, "O horário de fechar precisa ser depois do de abrir")).max(14).default([]),
  // Aceita a tag inteira colada do Search Console e guarda só o código
  google_verification: text(300).default("").transform((v) => (v.match(/content=["']([^"']+)["']/)?.[1] ?? v).trim())
    .refine((v) => !v || /^[\w-]{10,100}$/.test(v), "Cole a tag ou o código que o Search Console mostrou"),
});

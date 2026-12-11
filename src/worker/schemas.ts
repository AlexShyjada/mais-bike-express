import { z } from "zod";
import { CHOICE_TYPES, COLUMN_COLORS, EMPTY_PAGE, QUESTION_TYPES, SERVICE_CATEGORIES, SITE_PHOTOS, STOCK_KINDS } from "../shared/types";

const text = (max: number) => z.string().trim().max(max);

export const loginSchema = z.object({ password: z.string() });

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
      })
      .default({}),
    show_if: z.object({ question_id: z.string().regex(/^[\w-]{1,64}$/), equals: z.array(text(200)).min(1).max(50) }).optional(),
  })
  .transform((q, ctx) => {
    const config: { choices?: string[]; max_files?: number } = {};
    if (CHOICE_TYPES.includes(q.type)) {
      const choices = [...new Set((q.config.choices ?? []).filter(Boolean))];
      if (!choices.length) {
        ctx.addIssue({ code: "custom", message: `“${q.label}” precisa de ao menos uma opção.` });
        return z.NEVER;
      }
      config.choices = choices;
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

const count = (label: string) =>
  z.coerce.number({ error: `${label}: informe um número.` }).int(`${label}: use um número inteiro.`).min(0, `${label} não pode ser negativo.`).max(10_000_000);

export const stockItemSchema = z
  .object({
    name: text(120).min(1, "Informe o nome do item."),
    kind: z.enum(STOCK_KINDS, { error: "Escolha entre insumo e bem durável." }),
    quantity: count("Quantidade"),
    used: count("Usados"),
    price_cents: count("Valor"),
    payback_uses: z.coerce.number().int().min(1, "Em quantos usos o item se paga? Use 1 ou mais.").max(10_000_000).nullable().default(null),
  })
  .transform((o, ctx) => {
    if (o.kind === "supply") {
      if (o.quantity < 1) ctx.addIssue({ code: "custom", message: "Informe a quantidade total do pacote." });
      if (o.used > o.quantity) ctx.addIssue({ code: "custom", message: "Usados não pode passar da quantidade total." });
      return { ...o, payback_uses: null };
    }
    if (o.quantity < 1) ctx.addIssue({ code: "custom", message: "Informe a quantidade (1 ou mais)." });
    if (o.payback_uses == null) ctx.addIssue({ code: "custom", message: "Informe em quantos usos o item precisa se pagar." });
    return o;
  });

export const stockUseSchema = z.object({ delta: z.number().int().min(-1000).max(1000) });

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
    faq: z
      .array(z.object({ q: text(200), a: text(1000) }))
      .max(12)
      .default([])
      .transform((l) => l.filter((f) => f.q && f.a)),
  })
  .default(EMPTY_PAGE) as unknown as z.ZodType<import("../shared/types").ServicePage>;

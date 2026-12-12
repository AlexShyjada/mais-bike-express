/** Configurações gerais da oficina (tabela settings). Hoje: partes do checklist de entrada. */
import { Hono } from "hono";
import { z } from "zod";
import { CHECKIN_ITEMS, type CheckinItemDef } from "../shared/types";
import type { AppEnv } from "./env";
import { now, parseBody } from "./http";

export async function getCheckinItems(db: D1Database): Promise<CheckinItemDef[]> {
  const v = await db.prepare("SELECT value FROM settings WHERE key = 'checkin_items'").first<string>("value").catch(() => null);
  if (!v) return CHECKIN_ITEMS;
  try {
    const list = JSON.parse(v) as CheckinItemDef[];
    return Array.isArray(list) && list.length ? list.map((d) => ({ ...{ hint: "", default_status: "ok" as const, archived: false }, ...(d as Partial<CheckinItemDef>) }) as CheckinItemDef) : CHECKIN_ITEMS;
  } catch {
    return CHECKIN_ITEMS;
  }
}

const itemsSchema = z.object({
  items: z.array(z.object({
    id: z.string().regex(/^[\w-]{1,40}$/).optional(),
    label: z.string().trim().min(1, "Toda parte precisa de um nome.").max(60),
    hint: z.string().trim().max(80).default(""),
    default_status: z.enum(["ok", "na"]).default("ok"),
    archived: z.boolean().default(false),
  })).max(40),
}).superRefine((b, ctx) => {
  if (!b.items.some((i) => !i.archived)) ctx.addIssue({ code: "custom", message: "Deixe ao menos uma parte no checklist." });
  const names = b.items.filter((i) => !i.archived).map((i) => i.label.toLowerCase());
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) ctx.addIssue({ code: "custom", message: `A parte “${dup}” está repetida.` });
});

export const settingsApi = new Hono<AppEnv>();

settingsApi.get("/checkin-items", async (c) => c.json(await getCheckinItems(c.env.DB)));

settingsApi.put("/checkin-items", async (c) => {
  const { items } = await parseBody(c, itemsSchema);
  const before = await getCheckinItems(c.env.DB);
  // Partes removidas da lista viram "arquivadas": os registros antigos continuam com o nome
  const ids = new Set(items.map((i) => i.id).filter(Boolean));
  const kept = before.filter((d) => !ids.has(d.id)).map((d) => ({ ...d, archived: true }));
  const list: CheckinItemDef[] = [
    ...items.map((i) => ({ id: i.id ?? `p-${crypto.randomUUID().slice(0, 8)}`, label: i.label, hint: i.hint, default_status: i.default_status, archived: i.archived })),
    ...kept,
  ];
  await c.env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('checkin_items', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(JSON.stringify(list), now()).run();
  return c.json(list);
});

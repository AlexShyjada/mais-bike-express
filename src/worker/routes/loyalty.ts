/**
 * Lembretes e métricas da oficina (etapa 7).
 *   GET  /api/follow-ups                 lembretes vencidos: bikes esperando retirada, recomendações pendentes, revisão periódica
 *   POST /api/follow-ups                 registra o que a equipe fez { order_id, kind, action: contacted|snoozed|dismissed, days? }
 *   GET  /api/follow-ups/returns         aba Retornos: clientes com itens em atenção/urgente e a data de voltar
 *   GET  /api/metrics?dias=30|90|365     números do período
 */
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { parseBody } from "../http";
import { followUpSchema, followUps, metrics, recordFollowUp, returns } from "../loyalty";

export const followUpsApi = new Hono<AppEnv>();
followUpsApi.get("/", async (c) => c.json(await followUps(c.env.DB)));
followUpsApi.get("/returns", async (c) => c.json(await returns(c.env.DB)));
followUpsApi.post("/", async (c) => c.json(await recordFollowUp(c.env.DB, await parseBody(c, followUpSchema), "painel")));

export const metricsApi = new Hono<AppEnv>();
metricsApi.get("/", async (c) => {
  const d = Number(c.req.query("dias"));
  return c.json(await metrics(c.env.DB, [7, 30, 90, 365].includes(d) ? d : 30));
});

/**
 * Relatório de serviço (semáforo) e laudo técnico.
 * Relatório: o checklist de execução de cada serviço em verde (feito/ok), amarelo (atenção) e vermelho (urgente),
 *   as peças e serviços executados e as recomendações para a próxima visita (inspeção digital).
 * Laudo: só para o serviço de diagnóstico (report_kind = 'laudo'): relato do cliente, constatação, testes,
 *   causa provável e recomendação, assinado pelo técnico.
 */
import { z } from "zod";
import { execProgress, parsePage, type DiagnosisRecord, type ExecStatus, type ExecutionRecord, type ReportKind } from "../shared/types";
import { HttpError, now } from "./http";
import { eventStmt, parseExecution } from "./routes/orders";

export const parseDiagnosis = (s: unknown): DiagnosisRecord | null => {
  if (typeof s !== "string" || !s) return null;
  try { return JSON.parse(s) as DiagnosisRecord; } catch { return null; }
};

export const diagnosisSchema = z.object({
  findings: z.string().trim().min(1, "Escreva o que a oficina constatou.").max(3000),
  tests: z.string().trim().max(2000).default(""),
  cause: z.string().trim().max(2000).default(""),
  recommendation: z.string().trim().max(2000).default(""),
  technician: z.string().trim().max(120).default(""),
});

export async function saveDiagnosis(db: D1Database, orderId: string, input: z.infer<typeof diagnosisSchema>) {
  const o = await db.prepare("SELECT diagnosis FROM orders WHERE id = ?").bind(orderId).first<{ diagnosis: string | null }>();
  if (!o) throw new HttpError(404, "Pedido não encontrado.");
  const before = parseDiagnosis(o.diagnosis);
  const t = now();
  const rec: DiagnosisRecord = { ...input, at: before?.at ?? t, updated_at: t };
  await db.batch([
    db.prepare("UPDATE orders SET diagnosis = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(rec), t, orderId),
    eventStmt(db, orderId, "diagnosis", { action: before ? "edited" : "created" }, "painel", t),
  ]);
  return rec;
}

export type ReportItem = { service_name: string; checklist: string[]; execution: ExecutionRecord | null; report_kind: ReportKind };

export async function reportItems(db: D1Database, orderId: string): Promise<ReportItem[]> {
  const { results } = await db.prepare(
    `SELECT i.service_name, i.execution, v.checklist, v.report_kind FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
     WHERE i.order_id = ? ORDER BY i.position`
  ).bind(orderId).all<{ service_name: string; execution: string | null; checklist: string; report_kind: ReportKind }>();
  return results.map((r) => ({ service_name: r.service_name, checklist: JSON.parse(r.checklist || "[]") as string[], execution: parseExecution(r.execution), report_kind: r.report_kind }));
}

export const LIGHT: Record<ExecStatus, "green" | "yellow" | "red"> = { done: "green", ok: "green", attention: "yellow", urgent: "red" };

/** Contagem do semáforo; null se nenhuma tarefa foi marcada (não há relatório ainda). */
export function reportSummary(items: ReportItem[]) {
  const out = { green: 0, yellow: 0, red: 0 };
  let marked = 0;
  for (const it of items) {
    if (!execProgress(it.checklist, it.execution).done) continue;
    it.checklist.forEach((_, i) => {
      const st = it.execution?.tasks[i]?.status;
      if (st) { out[LIGHT[st]]++; marked++; }
    });
  }
  return marked ? out : null;
}

export const hasLaudo = (items: ReportItem[], diagnosis: DiagnosisRecord | null) => !!diagnosis && items.some((i) => i.report_kind === "laudo");

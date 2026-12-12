/**
 * Métricas da oficina (etapa 7): volume, aprovação de orçamentos, ticket médio, caixa e tempo em cada etapa.
 * Números grandes primeiro (o que a dona olha), detalhe embaixo. Todo gráfico tem o valor escrito ao lado.
 */
import { useState } from "react";
import { fmtMoney } from "../../lib/format";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Sheet } from "../../ui/Sheet";
import { useMetrics } from "../queries";
import { Seg } from "./Logistics";
import s from "./Orders.module.css";

const PERIODS: [string, string][] = [["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"], ["365", "1 ano"]];
const dur = (h: number) => (h < 1 ? "< 1 h" : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`);
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function MetricsSheet({ onClose }: { onClose: () => void }) {
  const [days, setDays] = useState("30");
  const q = useMetrics(Number(days));
  const m = q.data;
  const maxStage = Math.max(1, ...(m?.stage_times.map((t) => t.avg_hours) ?? []));
  const maxSvc = Math.max(1, ...(m?.top_services.map((t) => t.count) ?? []));

  return (
    <Sheet title="Métricas da oficina" onClose={onClose}>
      <div className={s.metrics}>
        <Seg label="Período" name="metrics-days" value={days} onChange={setDays} options={PERIODS} />
        {q.isPending ? <Skeleton style={{ height: 320 }} />
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : m && (
            <>
              <dl className={s.kpis}>
                <Kpi label="Pedidos novos" value={String(m.orders_created)} />
                <Kpi label="Bikes entregues" value={String(m.orders_delivered)} />
                <Kpi label="Orçamentos aprovados" value={m.approval_rate == null ? "—" : pct(m.approval_rate)}
                  note={m.approval_rate == null ? "Nenhum orçamento respondido" : `${m.quotes_approved + m.quotes_partial} de ${m.quotes_approved + m.quotes_partial + m.quotes_declined} respondidos${m.quotes_partial ? ` · ${m.quotes_partial} em parte` : ""}`} />
                <Kpi label="Ticket médio" value={m.avg_ticket_cents == null ? "—" : fmtMoney(m.avg_ticket_cents)} note="Aprovado nas bikes entregues" />
                <Kpi label="Recebido" value={fmtMoney(m.received_cents)} note="Sinais e pagamentos lançados" />
                <Kpi label="A receber" value={fmtMoney(m.receivable_cents)} note="Saldo das OS em aberto (qualquer data)" />
                <Kpi label="Tempo na oficina" value={m.avg_turnaround_hours == null ? "—" : dur(m.avg_turnaround_hours)} note="Da entrada à entrega, em média" />
              </dl>

              <section className={s.block} aria-labelledby="m-stages">
                <h3 id="m-stages" className={s.blockTitle}>Tempo médio em cada etapa</h3>
                {!m.stage_times.length ? <p className={s.muted}>Ainda não há pedidos que mudaram de etapa no período.</p> : (
                  <>
                    <p className={s.muted}>Onde a bike fica parada. Conta só a passagem completa pela etapa.</p>
                    <ul className={s.bars}>
                      {m.stage_times.map((t) => (
                        <li key={t.column_id}>
                          <span className={s.barLabel}>{t.name}</span>
                          <span className={s.barTrack} aria-hidden="true"><span style={{ width: `${Math.max(2, (t.avg_hours / maxStage) * 100)}%` }} /></span>
                          <span className={s.barValue}>{dur(t.avg_hours)}<span className={s.muted}> · {t.samples}</span></span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>

              <section className={s.block} aria-labelledby="m-svc">
                <h3 id="m-svc" className={s.blockTitle}>Serviços mais pedidos</h3>
                {!m.top_services.length ? <p className={s.muted}>Nenhum pedido no período.</p> : (
                  <ul className={s.bars}>
                    {m.top_services.map((t) => (
                      <li key={t.name}>
                        <span className={s.barLabel}>{t.name}</span>
                        <span className={s.barTrack} aria-hidden="true"><span style={{ width: `${(t.count / maxSvc) * 100}%` }} /></span>
                        <span className={s.barValue}>{t.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
      </div>
    </Sheet>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={s.kpi}>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <dd className={s.kpiNote}>{note}</dd>}
    </div>
  );
}

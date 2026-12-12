/**
 * Checklist de execução: o "O que inclui" de cada serviço da OS, que o mecânico marca no celular.
 * Cada tarefa: Feito, OK (conferido), Atenção ou Urgente, com nota. Atenção/Urgente pode virar item do
 * orçamento (aditivo: a oficina envia nova revisão e o cliente aprova antes de executar, CDC art. 39 VI).
 */
import { useEffect, useState } from "react";
import {
  EXEC_STATUSES, EXEC_STATUS_LABELS, execProgress,
  type Column, type ExecStatus, type ExecTask, type OrderDetail,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { Button, buttonClass } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Input } from "../../ui/Field";
import { useToast } from "../../ui/Toast";
import { useSaveExecution, useSaveOrderLines, useUpdateOrder } from "../queries";
import s from "./Orders.module.css";

type Item = OrderDetail["items"][number];
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function ExecutionBlock({ o, columns }: { o: OrderDetail; columns: Column[] }) {
  const items = o.items.filter((i) => i.checklist.length);
  const update = useUpdateOrder();
  const toast = useToast();
  if (!items.length) return null;
  const total = items.reduce((acc, i) => { const p = execProgress(i.checklist, i.execution); return { done: acc.done + p.done, total: acc.total + p.total }; }, { done: 0, total: 0 });
  const current = columns.find((c) => c.id === o.column_id);
  const qc = columns.find((c) => c.role === "qc") ?? columns.find((c) => c.role === "ready");
  const canAdvance = total.done === total.total && current?.role === "approved" && qc;

  return (
    <section className={s.block} aria-labelledby="d-exec">
      <div className={s.blockHead}>
        <h3 id="d-exec" className={s.blockTitle}>Checklist do mecânico</h3>
        <span className={s.execCount} aria-label={`${total.done} de ${total.total} tarefas marcadas`}>{total.done}/{total.total}</span>
      </div>
      <p className={s.muted}>Marque cada item do serviço. “Atenção” e “Urgente” aparecem para o cliente no relatório, podem virar item do orçamento e entram em Clientes › Precisam voltar, com a data para o cliente voltar.</p>
      {items.map((it) => <ItemChecklist key={it.id} o={o} it={it} showName={o.items.length > 1} />)}
      {(canAdvance || total.done > 0) && (
        <div className={s.actions}>
          {total.done > 0 && (
            <a className={buttonClass({ variant: "outline", size: "sm" })} href={`/api/orders/${o.id}/documento?tipo=relatorio`} target="_blank" rel="noopener">
              <Icon name="download" size={16} />Ver relatório do cliente
            </a>
          )}
          {canAdvance && (
            <Button icon="check" disabled={update.isPending}
              onClick={() => update.mutate({ id: o.id, column_id: qc!.id }, { onSuccess: () => toast(`Pedido em “${qc!.name}”.`), onError: (e) => toast(errorMessage(e), { type: "error" }) })}>
              Tudo marcado · mover para {qc!.name}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function ItemChecklist({ o, it, showName }: { o: OrderDetail; it: Item; showName: boolean }) {
  const save = useSaveExecution();
  const lines = useSaveOrderLines();
  const toast = useToast();
  // Estado local para a marcação responder na hora (salva a cada toque; a nota salva ao sair do campo)
  const [tasks, setTasks] = useState<Record<string, ExecTask>>(it.execution?.tasks ?? {});
  useEffect(() => setTasks(it.execution?.tasks ?? {}), [it.execution?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = execProgress(it.checklist, { tasks, updated_at: 0 });

  const persist = (next: Record<string, ExecTask>) => {
    setTasks(next);
    save.mutate({ orderId: o.id, itemId: it.id, tasks: next }, { onError: (e) => toast(errorMessage(e), { type: "error" }) });
  };
  const setTask = (i: number, patch: Partial<ExecTask>, persistNow = true) => {
    const base: ExecTask = tasks[i] ?? { status: null, note: "" };
    const next = { ...tasks, [i]: { ...base, ...patch } };
    if (persistNow) persist(next); else setTasks(next);
  };

  const inQuote = (label: string) => o.lines.some((l) => l.description.startsWith(label));
  const addToQuote = (i: number) => {
    const t = tasks[i];
    const desc = `${it.checklist[i]}${t?.note ? `: ${t.note}` : ""}`.slice(0, 160);
    lines.mutate({
      orderId: o.id,
      lines: [...o.lines, { kind: "labor", description: desc, quantity: 1, unit_cents: 0, optional: t?.status !== "urgent", part_origin: "" }],
    }, {
      onSuccess: () => toast("Item no orçamento. Ponha o valor em Orçamento e envie a nova revisão para o cliente aprovar."),
      onError: (e) => toast(errorMessage(e), { type: "error" }),
    });
  };

  return (
    <div className={s.execItem}>
      {showName && <p className={s.execName}>{it.service_name} <span className={s.muted}>· {p.done} de {p.total}</span></p>}
      <div className={s.execBar} role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-label={`${it.service_name}: ${p.done} de ${p.total}`}>
        <span style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
      </div>
      <ol className={s.execList}>
        {it.checklist.map((label, i) => {
          const t = tasks[i];
          const flagged = t?.status === "attention" || t?.status === "urgent";
          return (
            <li key={i} className={s.execRow} data-status={t?.status ?? undefined}>
              <span className={s.execLabel} id={`ex-${it.id}-${i}`}>{label}</span>
              <div className={s.seg} role="radiogroup" aria-labelledby={`ex-${it.id}-${i}`}>
                {EXEC_STATUSES.map((st: ExecStatus) => (
                  <label key={st} data-v={st}>
                    <input type="radio" name={`ex-${it.id}-${i}`} value={st} checked={t?.status === st}
                      onChange={() => setTask(i, { status: st })}
                      onClick={() => t?.status === st && setTask(i, { status: null })} />
                    {EXEC_STATUS_LABELS[st]}
                  </label>
                ))}
              </div>
              {flagged && (
                <div className={s.execFlag}>
                  <Input compact aria-label={`Nota sobre ${label}`} placeholder={t?.status === "urgent" ? "O que precisa trocar ou consertar" : "O que observar (ex.: pastilha com 30%)"}
                    value={t?.note ?? ""} maxLength={300}
                    onChange={(e) => setTask(i, { note: e.target.value }, false)}
                    onBlur={() => persist(tasks)} />
                  <label className={s.returnOn}>
                    <span>Voltar para revisar em</span>
                    <Input compact type="date" min={todayIso()} value={t?.return_on ?? ""}
                      aria-label={`Data para o cliente voltar e revisar ${label}`}
                      onChange={(e) => setTask(i, { return_on: e.target.value })} />
                  </label>
                  {inQuote(label)
                    ? <span className={s.muted}>No orçamento</span>
                    : <Button variant="outline" size="sm" icon="plus" disabled={lines.isPending} onClick={() => addToQuote(i)}>Pôr no orçamento</Button>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

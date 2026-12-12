/**
 * Laudo técnico: só aparece quando a OS tem um serviço cuja versão entrega laudo (report_kind = 'laudo', o Diagnóstico).
 * O mecânico escreve constatação, testes, causa provável e recomendação; o cliente recebe o laudo pelo link da OS.
 * O relato do cliente vem da entrada, para não digitar duas vezes.
 */
import { useState } from "react";
import type { DiagnosisInput, OrderDetail } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { fmtDateTime } from "../../lib/format";
import { Button, buttonClass } from "../../ui/Button";
import { Field, Input, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useSaveDiagnosis } from "../queries";
import s from "./Orders.module.css";

const EMPTY: DiagnosisInput = { findings: "", tests: "", cause: "", recommendation: "", technician: "" };

export function DiagnosisBlock({ o }: { o: OrderDetail }) {
  const [editing, setEditing] = useState(false);
  if (!o.items.some((i) => i.report_kind === "laudo")) return null;
  const dg = o.diagnosis;

  return (
    <section className={s.block} aria-labelledby="d-laudo">
      <div className={s.blockHead}>
        <h3 id="d-laudo" className={s.blockTitle}>Laudo técnico</h3>
        {dg && !editing && <Button variant="link" size="sm" icon="edit" onClick={() => setEditing(true)}>Corrigir</Button>}
      </div>

      {editing ? (
        <DiagnosisForm o={o} onDone={() => setEditing(false)} />
      ) : !dg ? (
        <>
          <p className={s.muted}>Depois de avaliar a bike, escreva o que encontrou. O cliente recebe o laudo pelo link do pedido, junto com o orçamento.</p>
          <div className={s.actions}><Button icon="edit" onClick={() => setEditing(true)}>Escrever laudo</Button></div>
        </>
      ) : (
        <>
          <p className={s.muted}>Escrito em {fmtDateTime(dg.at)}{dg.updated_at - dg.at > 60_000 && ` · corrigido em ${fmtDateTime(dg.updated_at)}`}{dg.technician && ` · ${dg.technician}`}</p>
          <dl className={s.kv}>
            <div><dt>Constatação</dt><dd>{dg.findings}</dd></div>
            {dg.tests && <div><dt>Testes feitos</dt><dd>{dg.tests}</dd></div>}
            {dg.cause && <div><dt>Causa provável</dt><dd>{dg.cause}</dd></div>}
            {dg.recommendation && <div><dt>Recomendação</dt><dd>{dg.recommendation}</dd></div>}
          </dl>
          <div className={s.actions}>
            <a className={buttonClass({ variant: "outline", size: "sm" })} href={`/api/orders/${o.id}/documento?tipo=laudo`} target="_blank" rel="noopener">
              <Icon name="download" size={16} />Imprimir laudo
            </a>
          </div>
        </>
      )}
    </section>
  );
}

function DiagnosisForm({ o, onDone }: { o: OrderDetail; onDone: () => void }) {
  const [f, setF] = useState<DiagnosisInput>(() => {
    if (!o.diagnosis) return EMPTY;
    const { findings, tests, cause, recommendation, technician } = o.diagnosis;
    return { findings, tests, cause, recommendation, technician };
  });
  const [tried, setTried] = useState(false);
  const save = useSaveDiagnosis();
  const toast = useToast();
  const set = (k: keyof DiagnosisInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const missing = tried && !f.findings.trim();

  return (
    <div className={s.form}>
      {o.checkin?.customer_report && (
        <p className={s.muted}><strong>O cliente contou:</strong> {o.checkin.customer_report}</p>
      )}
      <Field label="O que a oficina constatou" help="Descreva o defeito como você viu, em linguagem que o cliente entenda." error={missing ? "Escreva o que a oficina constatou." : undefined}>
        {(ids) => <Textarea {...fieldProps(ids)} rows={4} maxLength={3000} value={f.findings} onChange={set("findings")} autoFocus />}
      </Field>
      <Field label="Testes feitos" optional help="Ex.: pedalada de teste, medição de folga, teste de carga da bateria.">
        {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={2000} value={f.tests} onChange={set("tests")} />}
      </Field>
      <Field label="Causa provável" optional>
        {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={2000} value={f.cause} onChange={set("cause")} />}
      </Field>
      <Field label="Recomendação" optional help="O que fazer e o que acontece se não fizer. O valor vai no orçamento.">
        {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={2000} value={f.recommendation} onChange={set("recommendation")} />}
      </Field>
      <Field label="Técnico responsável" optional help="Nome que assina o laudo.">
        {(ids) => <Input {...fieldProps(ids)} maxLength={120} value={f.technician} onChange={set("technician")} autoComplete="name" />}
      </Field>
      <div className={s.actions}>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button loading={save.isPending} onClick={() => {
          setTried(true);
          if (!f.findings.trim()) return;
          save.mutate({ orderId: o.id, ...f }, {
            onSuccess: () => { toast(o.diagnosis ? "Laudo corrigido." : "Laudo salvo. O cliente vê no link do pedido."); onDone(); },
            onError: (e) => toast(errorMessage(e), { type: "error" }),
          });
        }}>{o.diagnosis ? "Salvar correção" : "Salvar laudo"}</Button>
      </div>
    </div>
  );
}

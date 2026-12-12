/**
 * Pagamento da OS e histórico da bike (etapa 7).
 * Pagamento: o valor vem do orçamento aprovado; a equipe lança sinal, pagamentos e devoluções, e pode dar desconto.
 *   O saldo e a situação (a receber, pago em parte, pago) são calculados.
 * Histórico da bike: as outras visitas dela, com o que ficou recomendado ou foi recusado.
 */
import { useState } from "react";
import { Link } from "react-router";
import {
  PAYMENT_KIND_LABELS, PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS,
  type OrderDetail, type PaymentKind, type PaymentMethod, type PaymentStatus,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, fmtDate, fmtMoney, parseMoney } from "../../lib/format";
import { Button, IconButton } from "../../ui/Button";
import { useConfirm } from "../../ui/Confirm";
import { Field, Input, Select, fieldProps } from "../../ui/Field";
import { useToast } from "../../ui/Toast";
import { useAddPayment, useRemovePayment, useSetDiscount } from "../queries";
import { Seg } from "./Logistics";
import s from "./Orders.module.css";

export const PAYMENT_TONE: Record<PaymentStatus, string> = { none: "gray", pending: "yellow", partial: "teal", paid: "green" };

export function PaymentBlock({ o }: { o: OrderDetail }) {
  const p = o.payment;
  const [adding, setAdding] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const remove = useRemovePayment();
  const toast = useToast();
  const confirm = useConfirm();

  return (
    <section className={s.block} aria-labelledby="d-pay">
      <div className={s.blockHead}>
        <h3 id="d-pay" className={s.blockTitle}>Pagamento</h3>
        {p.status !== "none" && <span className={s.lozenge} data-tone={PAYMENT_TONE[p.status]}>{PAYMENT_STATUS_LABELS[p.status]}</span>}
      </div>

      {p.due_cents === 0 && !p.entries.length ? (
        <p className={s.muted}>O valor a pagar aparece quando o cliente aprovar o orçamento. Um sinal pode ser lançado antes.</p>
      ) : (
        <dl className={s.payRows}>
          <div><dt>Serviço aprovado</dt><dd>{fmtMoney(p.due_cents)}</dd></div>
          <div>
            <dt>Desconto</dt>
            <dd>
              {discounting ? <DiscountForm o={o} onDone={() => setDiscounting(false)} /> : (
                <>
                  {p.discount_cents ? `− ${fmtMoney(p.discount_cents)}` : "—"}
                  {p.due_cents > 0 && <Button variant="link" size="sm" onClick={() => setDiscounting(true)}>{p.discount_cents ? "Alterar" : "Dar desconto"}</Button>}
                </>
              )}
            </dd>
          </div>
          <div><dt>Pago</dt><dd>{fmtMoney(p.paid_cents)}</dd></div>
          <div className={s.payBalance}>
            <dt>{p.balance_cents < 0 ? "Troco ou crédito do cliente" : "Falta receber"}</dt>
            <dd>{fmtMoney(Math.abs(p.balance_cents))}</dd>
          </div>
        </dl>
      )}

      {p.entries.length > 0 && (
        <ul className={s.payList} aria-label="Lançamentos">
          {p.entries.map((e) => (
            <li key={e.id}>
              <span>
                <strong>{PAYMENT_KIND_LABELS[e.kind]}</strong> · {PAYMENT_METHOD_LABELS[e.method]} · {fmtDate(e.at)}
                {e.note && <span className={s.muted}> · {e.note}</span>}
              </span>
              <span className={s.payAmount}>{e.kind === "refund" ? "− " : ""}{fmtMoney(e.amount_cents)}</span>
              <IconButton icon="trash" label={`Desfazer ${PAYMENT_KIND_LABELS[e.kind].toLowerCase()} de ${fmtMoney(e.amount_cents)}`} disabled={remove.isPending}
                onClick={async () => {
                  if (!(await confirm({ title: "Desfazer este lançamento?", message: `${PAYMENT_KIND_LABELS[e.kind]} de ${fmtMoney(e.amount_cents)} por ${PAYMENT_METHOD_LABELS[e.method]}. Fica registrado no histórico.`, confirmLabel: "Desfazer", danger: true }))) return;
                  remove.mutate({ orderId: o.id, entryId: e.id }, { onError: (err) => toast(errorMessage(err), { type: "error" }) });
                }} />
            </li>
          ))}
        </ul>
      )}

      {adding ? <EntryForm o={o} onDone={() => setAdding(false)} /> : (
        <div className={s.actions}>
          <Button variant={p.balance_cents > 0 ? "primary" : "outline"} size="sm" icon="plus" onClick={() => setAdding(true)}>
            {p.balance_cents > 0 && p.paid_cents > 0 ? "Receber o restante" : p.due_cents > 0 ? "Registrar pagamento" : "Registrar sinal"}
          </Button>
        </div>
      )}
    </section>
  );
}

function EntryForm({ o, onDone }: { o: OrderDetail; onDone: () => void }) {
  const p = o.payment;
  const [kind, setKind] = useState<PaymentKind>(p.due_cents > 0 ? "payment" : "deposit");
  const [method, setMethod] = useState<PaymentMethod>("pix");
  const [amount, setAmount] = useState(centsToInput(Math.max(0, p.balance_cents)));
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const add = useAddPayment();
  const toast = useToast();
  const cents = parseMoney(amount);
  const error = tried && !cents ? "Informe o valor." : undefined;

  return (
    <div className={`${s.form} ${s.payForm}`}>
      <Seg label="Tipo" name="pay-kind" value={kind} onChange={setKind}
        options={[["deposit", "Sinal"], ["payment", "Pagamento"], ["refund", "Devolução"]]} />
      <div className={s.grid2}>
        <Field label="Valor" error={error}>
          {(ids) => <Input {...fieldProps(ids)} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" autoFocus />}
        </Field>
        <Field label="Forma">
          {(ids) => (
            <Select {...fieldProps(ids)} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Observação" optional help="Ex.: parcelado em 3x, comprovante no WhatsApp.">
        {(ids) => <Input {...fieldProps(ids)} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <div className={s.actions}>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button loading={add.isPending} onClick={() => {
          setTried(true);
          if (!cents) return;
          add.mutate({ orderId: o.id, kind, method, amount_cents: cents, note }, {
            onSuccess: (r) => { toast(r.status === "paid" ? "Pagamento registrado. OS quitada." : `${PAYMENT_KIND_LABELS[kind]} registrado.`); onDone(); },
            onError: (e) => toast(errorMessage(e), { type: "error" }),
          });
        }}>Registrar {PAYMENT_KIND_LABELS[kind].toLowerCase()}</Button>
      </div>
    </div>
  );
}

function DiscountForm({ o, onDone }: { o: OrderDetail; onDone: () => void }) {
  const [v, setV] = useState(centsToInput(o.payment.discount_cents));
  const save = useSetDiscount();
  const toast = useToast();
  const cents = parseMoney(v);
  const bad = cents == null || cents > o.payment.due_cents;
  return (
    <span className={s.discount}>
      <label className="sr-only" htmlFor="discount">Desconto em reais</label>
      <Input id="discount" compact inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="0,00" autoFocus aria-invalid={bad || undefined} />
      <Button size="sm" disabled={bad} loading={save.isPending} onClick={() => save.mutate({ orderId: o.id, discount_cents: cents ?? 0 }, {
        onSuccess: onDone, onError: (e) => toast(errorMessage(e), { type: "error" }),
      })}>Salvar</Button>
      <Button variant="link" size="sm" onClick={onDone}>Cancelar</Button>
    </span>
  );
}

// ---------- Histórico da bike

export function BikeHistory({ o }: { o: OrderDetail }) {
  if (!o.bike_history.length) return null;
  return (
    <div className={s.bikeHistory}>
      <h4 className={s.subTitle}>Visitas anteriores desta bike</h4>
      <ol className={s.visits}>
        {o.bike_history.map((v) => (
          <li key={v.id}>
            <div className={s.visitHead}>
              <Link to={{ search: `?pedido=${v.id}` }}>#{v.number}</Link>
              <span>{fmtDate(v.delivered_at ?? v.created_at)}{v.delivered_at ? "" : ` · ${v.stage}`}</span>
              {v.approved_cents != null && <span className={s.payAmount}>{fmtMoney(v.approved_cents)}</span>}
            </div>
            <p className={s.muted}>{v.services.join(", ")}</p>
            {v.recommendations.length > 0 && (
              <ul className={s.recs} aria-label={`Recomendações da visita #${v.number}`}>
                {v.recommendations.map((r, i) => (
                  <li key={i}>
                    <span className={s.recDot} data-level={r.level} aria-hidden="true" />
                    <span>{r.text}<span className={s.muted}> · {r.source === "declined" ? "recusado no orçamento" : r.level === "urgent" ? "urgente" : "atenção"}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

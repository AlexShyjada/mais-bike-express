/** Ficha completa de um pedido: cliente, respostas do serviço, compromisso, fotos, etapa e anotações. */
import { useEffect, useState } from "react";
import {
  APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS, formatPhone,
  type AddressValue, type Answer, type AppointmentStatus, type OrderDetail,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, fmtDateTime, fmtMoney, fmtSlot, fmtTime, parseMoney, waLink } from "../../lib/format";
import { Button } from "../../ui/Button";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useColumns, useOrder, useUpdateAppointment, useUpdateOrder } from "../queries";
import s from "./Orders.module.css";

const STATUS_CHOICES: AppointmentStatus[] = ["requested", "confirmed", "in_progress", "done", "no_show", "canceled"];

export function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const order = useOrder(id);
  return (
    <Sheet title={order.data ? `Pedido #${order.data.number}` : "Pedido"} onClose={onClose}>
      {order.isPending ? (
        <div className={s.loading}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 72 }} />)}</div>
      ) : order.isError ? (
        <ErrorState error={order.error} onRetry={() => order.refetch()} />
      ) : (
        <Detail o={order.data} />
      )}
    </Sheet>
  );
}

function Detail({ o }: { o: OrderDetail }) {
  const columns = useColumns();
  const update = useUpdateOrder();
  const toast = useToast();
  const [notes, setNotes] = useState(o.notes);
  const [total, setTotal] = useState(o.total_cents == null ? "" : centsToInput(o.total_cents));
  useEffect(() => setNotes(o.notes), [o.notes]);

  const save = (body: Parameters<typeof update.mutate>[0], msg: string) =>
    update.mutate(body, { onSuccess: () => toast(msg), onError: (e) => toast(errorMessage(e), { type: "error" }) });

  const item = o.items[0];
  const firstName = o.customer_name.split(/\s+/)[0];

  return (
    <div className={s.detail}>
      <section className={s.block} aria-labelledby="d-cliente">
        <h3 id="d-cliente" className={s.blockTitle}>Cliente</h3>
        <p className={s.big}>{o.customer_name}</p>
        <p>{formatPhone(o.customer_phone)}{o.customer_email && <> · {o.customer_email}</>}</p>
        <div className={s.actions}>
          <a className={s.waBtn} href={waLink(o.customer_phone, `Oi, ${firstName}! Aqui é da Mais Bikexpress, sobre o pedido #${o.number}.`)} target="_blank" rel="noopener">
            Chamar no WhatsApp <Icon name="external" size={16} />
          </a>
        </div>
        <p className={s.muted}>Pedido feito em {fmtDateTime(o.created_at)}</p>
      </section>

      <section className={s.block} aria-labelledby="d-etapa">
        <h3 id="d-etapa" className={s.blockTitle}>Etapa</h3>
        <Field label="Mover para">
          {(ids) => (
            <Select {...fieldProps(ids)} value={o.column_id} disabled={update.isPending}
              onChange={(e) => save({ id: o.id, column_id: e.target.value }, "Pedido movido.")}>
              {(columns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
      </section>

      {o.appointments.length > 0 && (
        <section className={s.block} aria-labelledby="d-agenda">
          <h3 id="d-agenda" className={s.blockTitle}>Agenda</h3>
          {o.appointments.map((a) => <AppointmentRow key={a.id} a={a} staff={o.staff.filter((p) => p.calendar_id === a.calendar_id)} />)}
        </section>
      )}

      {item && (
        <section className={s.block} aria-labelledby="d-servico">
          <h3 id="d-servico" className={s.blockTitle}>{item.service_name}</h3>
          <p className={s.muted}>Versão {item.version} do serviço · {item.price_cents ? `a partir de ${fmtMoney(item.price_cents)}` : "sob orçamento"}</p>
          <dl className={s.answers}>
            {item.answers.map((a) => (
              <div key={a.question_id}>
                <dt>{a.label}</dt>
                <dd><AnswerView a={a} /></dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {o.files.length > 0 && (
        <section className={s.block} aria-labelledby="d-fotos">
          <h3 id="d-fotos" className={s.blockTitle}>Fotos</h3>
          <ul className={s.photos}>
            {o.files.map((f) => (
              <li key={f.id}><a href={`/files/${f.id}`} target="_blank" rel="noopener"><img src={`/files/${f.id}`} alt={f.filename || "Foto da bike"} loading="lazy" /></a></li>
            ))}
          </ul>
        </section>
      )}

      <section className={s.block} aria-labelledby="d-interno">
        <h3 id="d-interno" className={s.blockTitle}>Uso interno</h3>
        <Field label="Orçamento (R$)" help="Valor final combinado com o cliente.">
          {(ids) => (
            <Input {...fieldProps(ids)} inputMode="decimal" value={total} placeholder="0,00" onChange={(e) => setTotal(e.target.value)}
              onBlur={() => {
                const cents = total.trim() ? parseMoney(total) : null;
                if (cents === undefined || (total.trim() && cents === null)) return toast("Valor inválido.", { type: "error" });
                if (cents !== o.total_cents) save({ id: o.id, total_cents: cents }, "Orçamento salvo.");
              }} />
          )}
        </Field>
        <Field label="Anotações da equipe" help="O cliente não vê.">
          {(ids) => <Textarea {...fieldProps(ids)} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
        <Button variant="outline" disabled={notes === o.notes} loading={update.isPending && update.variables?.notes !== undefined}
          onClick={() => save({ id: o.id, notes }, "Anotações salvas.")}>Salvar anotações</Button>
      </section>
    </div>
  );
}

function AppointmentRow({ a, staff }: { a: OrderDetail["appointments"][number]; staff: OrderDetail["staff"] }) {
  const upd = useUpdateAppointment();
  const toast = useToast();
  const run = (body: { status?: AppointmentStatus; user_id?: string }, msg: string) =>
    upd.mutate({ id: a.id, ...body }, { onSuccess: () => toast(msg), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  const past = a.status === "canceled" || a.status === "rescheduled";
  return (
    <div className={s.appointment} data-past={past || undefined}>
      <p className={s.big}>{APPOINTMENT_KIND_LABELS[a.kind]} · {fmtSlot(a.starts_at)}–{fmtTime(a.ends_at)}</p>
      <div className={s.apptGrid}>
        <Field label="Situação">
          {(ids) => (
            <Select {...fieldProps(ids)} value={a.status} disabled={upd.isPending} onChange={(e) => run({ status: e.target.value as AppointmentStatus }, "Situação atualizada.")}>
              {STATUS_CHOICES.map((st) => <option key={st} value={st}>{APPOINTMENT_STATUS_LABELS[st]}</option>)}
              {a.status === "rescheduled" && <option value="rescheduled">{APPOINTMENT_STATUS_LABELS.rescheduled}</option>}
            </Select>
          )}
        </Field>
        <Field label="Responsável">
          {(ids) => (
            <Select {...fieldProps(ids)} value={a.user_id} disabled={upd.isPending || past} onChange={(e) => run({ user_id: e.target.value }, "Responsável trocado.")}>
              {!staff.some((p) => p.id === a.user_id) && <option value={a.user_id}>{a.user_name}</option>}
              {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
      </div>
    </div>
  );
}

function AnswerView({ a }: { a: Answer }) {
  const v = a.value;
  if (v == null || v === "" || (Array.isArray(v) && !v.length)) return <span className={s.muted}>Sem resposta</span>;
  if (a.type === "address") {
    const ad = v as AddressValue;
    const q = encodeURIComponent(`${ad.street}, ${ad.district}, Salvador - BA`);
    return (
      <>
        {ad.street}<br />{ad.district}{ad.reference && <><br /><span className={s.muted}>Ref.: {ad.reference}</span></>}
        <br /><a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener">Abrir no mapa</a>
      </>
    );
  }
  if (a.type === "images") return <>{(v as string[]).length} foto(s) — veja em Fotos</>;
  if (a.type === "phone") return <>{formatPhone(String(v))}</>;
  if (a.type === "date") return <>{String(v).split("-").reverse().join("/")}</>;
  if (Array.isArray(v)) return <>{v.join(", ")}</>;
  return <span className={s.pre}>{String(v)}</span>;
}

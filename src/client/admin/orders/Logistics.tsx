/**
 * Chegada e volta da bike (logística da OS). A coleta deixou de ser um serviço com quadro próprio:
 * é como a bike chega (cliente traz ou a gente busca) e como volta (cliente retira ou a gente entrega).
 * Coleta e entrega viram compromissos na agenda dos coletores. Coleta concluída leva a OS para
 * "Bike na oficina"; entrega concluída registra a entrega (com garantia) e leva para "Entregue".
 */
import { useEffect, useRef, useState } from "react";
import {
  ARRIVAL_LABELS, RETURN_LABELS, addressText, formatCep, mapQuery,
  type AddressValue, type Arrival, type Logistics, type OrderDetail, type ReturnMode,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { lookupCep, mergeCep } from "../../lib/cep";
import { Button } from "../../ui/Button";
import { Field, Input, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useBookLogistics, useLogisticsDays, useSaveLogistics } from "../queries";
import { AppointmentRow } from "./OrderSheet";
import s from "./Orders.module.css";

const LIVE = ["requested", "confirmed", "in_progress"];
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const EMPTY_ADDR: AddressValue = { street: "", district: "", reference: "" };
const mapLink = (a: AddressValue) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery(a))}`;

export function LogisticsBlock({ o }: { o: OrderDetail }) {
  const [editing, setEditing] = useState(false);
  const l = o.logistics;
  const hasCourier = l.arrival === "pickup" || l.return === "delivery";
  if (!o.pickup && !hasCourier) return null; // oficina sem coleta: nada a mostrar

  return (
    <section className={s.block} aria-labelledby="d-logistica">
      <div className={s.blockHead}>
        <h3 id="d-logistica" className={s.blockTitle}>Chegada e volta</h3>
        {!editing && <Button variant="link" size="sm" icon="edit" onClick={() => setEditing(true)}>Alterar</Button>}
      </div>
      {editing ? (
        <LogisticsForm o={o} onDone={() => setEditing(false)} />
      ) : (
        <div className={s.legs}>
          <Leg o={o} kind="pickup" on={l.arrival === "pickup"} title="Chegada" address={l.pickup_address}
            offText="Cliente traz na oficina." onLabel={ARRIVAL_LABELS.pickup} />
          <Leg o={o} kind="delivery" on={l.return === "delivery"} title="Volta" address={l.delivery_address}
            offText="Cliente retira na oficina." onLabel={RETURN_LABELS.delivery} />
          {l.note && <p className={s.legNote}><strong>Recado do cliente:</strong> {l.note}</p>}
        </div>
      )}
    </section>
  );
}

/** Uma perna da logística: endereço + compromisso na agenda (ou botão para marcar). */
function Leg({ o, kind, on, title, address, offText, onLabel }: {
  o: OrderDetail; kind: "pickup" | "delivery"; on: boolean; title: string; address: AddressValue | null; offText: string; onLabel: string;
}) {
  const [picking, setPicking] = useState(false);
  const appts = o.appointments.filter((a) => a.kind === kind);
  const live = appts.find((a) => LIVE.includes(a.status));
  const done = appts.find((a) => a.status === "done");
  const shown = live ?? done;
  const staff = o.staff.filter((p) => p.calendar_id === shown?.calendar_id);
  const verb = kind === "pickup" ? "coleta" : "entrega";

  return (
    <div className={s.leg} data-on={on || undefined}>
      <div className={s.legHead}>
        <span className={s.legIcon} aria-hidden="true"><Icon name={on ? "truck" : "bike"} size={18} /></span>
        <div className={s.legText}>
          <span className={s.legTitle}>{title}</span>
          {on ? (
            <span>
              {onLabel}{address && <>: {addressText(address)} · <a href={mapLink(address)} target="_blank" rel="noopener">Abrir no mapa</a></>}
            </span>
          ) : <span className={s.muted}>{offText}</span>}
        </div>
      </div>
      {on && (
        <>
          {shown && <AppointmentRow a={shown} staff={staff} />}
          {picking ? (
            <SlotPicker o={o} kind={kind} rescheduling={!!live} onDone={() => setPicking(false)} />
          ) : !done || live ? (
            <div className={s.actions}>
              <Button variant={live ? "outline" : "primary"} icon="calendar" onClick={() => setPicking(true)}>
                {live ? `Remarcar ${verb}` : `Marcar ${verb}`}
              </Button>
            </div>
          ) : null}
          {!shown && kind === "delivery" && !picking && <p className={s.muted}>Marque quando a bike ficar pronta. Ao concluir a entrega, a OS vai para Entregue e a garantia começa.</p>}
        </>
      )}
    </div>
  );
}

/** Dia (chips roláveis) e horário (grade), como o seletor do formulário do cliente. */
function SlotPicker({ o, kind, rescheduling, onDone }: { o: OrderDetail; kind: "pickup" | "delivery"; rescheduling: boolean; onDone: () => void }) {
  const days = useLogisticsDays(o.id, kind, true);
  const book = useBookLogistics();
  const toast = useToast();
  const [day, setDay] = useState<string | null>(null);
  const list = days.data?.days ?? [];
  const current = list.find((d) => d.date === (day ?? list.find((x) => x.slots.length)?.date));
  const verb = kind === "pickup" ? "Coleta" : "Entrega";
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), [days.isPending]);

  const pick = (start_min: number) =>
    book.mutate({ orderId: o.id, kind, date: current!.date, start_min }, {
      onSuccess: () => { toast(`${verb} ${rescheduling ? "remarcada" : "marcada"}. O cliente recebe a confirmação por e-mail.`); onDone(); },
      onError: (e) => toast(errorMessage(e), { type: "error" }),
    });

  if (days.isPending) return <p className={s.muted} role="status">Carregando horários dos coletores…</p>;
  if (days.isError) return <p className={s.muted} role="alert">{errorMessage(days.error)}</p>;
  if (!list.some((d) => d.slots.length)) {
    return (
      <div className={s.actions}>
        <p className={s.muted}>Nenhum coletor livre nos próximos 14 dias. Ajuste a escala em Agenda › Equipe.</p>
        <Button variant="link" onClick={onDone}>Fechar</Button>
      </div>
    );
  }
  return (
    <div className={s.picker} ref={ref}>
      <div className={s.pickerLabel} id={`pk-${kind}-day`}>Dia</div>
      <div className={s.dayChips} role="radiogroup" aria-labelledby={`pk-${kind}-day`}>
        {list.map((d) => {
          const dt = new Date(d.date + "T12:00:00Z");
          const off = !d.slots.length;
          return (
            <button key={d.date} type="button" role="radio" aria-checked={current?.date === d.date} disabled={off} className={s.dayChip} onClick={() => setDay(d.date)}
              aria-label={`${WEEKDAYS[d.weekday]} ${dt.getUTCDate()}${off ? ", sem horário" : ""}`}>
              <span>{WEEKDAYS[d.weekday]}</span><strong>{dt.getUTCDate()}</strong>
            </button>
          );
        })}
      </div>
      <div className={s.pickerLabel} id={`pk-${kind}-time`}>Horário</div>
      <div className={s.timeGrid} role="group" aria-labelledby={`pk-${kind}-time`}>
        {current?.slots.map((t) => (
          <button key={t.start_min} type="button" className={s.timeChip} disabled={book.isPending} onClick={() => pick(t.start_min)}>{t.label}</button>
        ))}
      </div>
      <div className={s.actions}><Button variant="link" onClick={onDone}>Cancelar</Button></div>
    </div>
  );
}

function LogisticsForm({ o, onDone }: { o: OrderDetail; onDone: () => void }) {
  const save = useSaveLogistics();
  const toast = useToast();
  const [l, setL] = useState<Logistics>(o.logistics);
  const [same, setSame] = useState(() => !!o.logistics.pickup_address && JSON.stringify(o.logistics.pickup_address) === JSON.stringify(o.logistics.delivery_address));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (p: Partial<Logistics>) => setL((x) => ({ ...x, ...p }));
  const canCourier = !!o.pickup;
  const hasLive = (k: string) => o.appointments.some((a) => a.kind === k && LIVE.includes(a.status));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const out: Logistics = {
      ...l,
      pickup_address: l.arrival === "pickup" ? l.pickup_address : null,
      delivery_address: l.return === "delivery" ? (l.arrival === "pickup" && same ? l.pickup_address : l.delivery_address) : null,
    };
    const errs: Record<string, string> = {};
    const filled = (a: AddressValue | null) => !!a?.street.trim() && !!a.district.trim();
    if (out.arrival === "pickup" && !filled(out.pickup_address)) errs.pickup = "Informe rua, número e bairro.";
    if (out.return === "delivery" && !filled(out.delivery_address)) errs.delivery = "Informe rua, número e bairro.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    save.mutate({ orderId: o.id, ...out }, {
      onSuccess: () => {
        const dropped = [out.arrival === "shop" && hasLive("pickup") && "a coleta", out.return === "shop" && hasLive("delivery") && "a entrega"].filter(Boolean);
        toast(dropped.length ? `Salvo. ${dropped.join(" e ")} marcada foi cancelada na agenda.`.replace(/^Salvo\. a/, "Salvo. A") : "Chegada e volta atualizadas.");
        onDone();
      },
      onError: (err) => toast(errorMessage(err), { type: "error" }),
    });
  };

  return (
    <form className={s.block} onSubmit={submit} noValidate>
      {!canCourier && <p className={s.muted}>Para buscar ou entregar, publique o serviço de coleta com agenda (em Serviços).</p>}
      <Seg<Arrival> label="Como a bike chega" name="arrival" value={l.arrival} disabled={!canCourier}
        options={[["shop", "Cliente traz"], ["pickup", "A gente busca"]]} onChange={(v) => set({ arrival: v })} />
      {l.arrival === "pickup" && <AddressFields legend="Endereço para buscar" value={l.pickup_address ?? EMPTY_ADDR} error={errors.pickup} onChange={(a) => set({ pickup_address: a })} />}
      <Seg<ReturnMode> label="Como a bike volta" name="return" value={l.return} disabled={!canCourier}
        options={[["shop", "Cliente retira"], ["delivery", "A gente entrega"]]} onChange={(v) => set({ return: v })} />
      {l.return === "delivery" && l.arrival === "pickup" && (
        <label className={s.inlineCheck}>
          <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} />
          Entregar no mesmo endereço da coleta
        </label>
      )}
      {l.return === "delivery" && (l.arrival !== "pickup" || !same) && (
        <AddressFields legend="Endereço para entregar" value={l.delivery_address ?? EMPTY_ADDR} error={errors.delivery} onChange={(a) => set({ delivery_address: a })} />
      )}
      {(l.arrival === "pickup" || l.return === "delivery") && (
        <Field label="Recado para a equipe" optional>
          {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={500} value={l.note} placeholder="Portaria, quem recebe, melhor horário…" onChange={(e) => set({ note: e.target.value })} />}
        </Field>
      )}
      <div className={s.actions}>
        <Button variant="link" type="button" onClick={onDone}>Cancelar</Button>
        <Button type="submit" icon="check" disabled={save.isPending}>{save.isPending ? "Salvando…" : "Salvar"}</Button>
      </div>
    </form>
  );
}

export function Seg<T extends string>({ label, name, value, options, disabled, onChange }: {
  label: string; name: string; value: T; options: [T, string][]; disabled?: boolean; onChange: (v: T) => void;
}) {
  return (
    <div className={s.segField}>
      <span className={s.pickerLabel} id={`seg-${name}`}>{label}</span>
      <div className={s.seg} role="radiogroup" aria-labelledby={`seg-${name}`}>
        {options.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name={`lg-${name}`} value={v} checked={value === v} disabled={disabled} onChange={() => onChange(v)} />
            {text}
          </label>
        ))}
      </div>
    </div>
  );
}

function AddressFields({ legend, value, error, onChange }: { legend: string; value: AddressValue; error?: string; onChange: (a: AddressValue) => void }) {
  const latest = useRef(value);
  latest.current = value;
  const set = (p: Partial<AddressValue>) => onChange({ ...latest.current, ...p });
  const cep = (value.cep ?? "").replace(/\D/g, "");
  const [status, setStatus] = useState<string | null>(null);
  const done = useRef("");
  useEffect(() => {
    if (cep.length !== 8 || done.current === cep) return;
    const ctrl = new AbortController();
    setStatus("Buscando endereço…");
    lookupCep(cep, ctrl.signal)
      .then((r) => { done.current = cep; if (!r) return setStatus("CEP não encontrado. Preencha à mão."); onChange(mergeCep(latest.current, r)); setStatus(null); })
      .catch(() => { if (!ctrl.signal.aborted) setStatus("Não deu para buscar o CEP agora."); });
    return () => ctrl.abort();
  }, [cep]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <fieldset className={s.addr}>
      <legend className={s.pickerLabel}>{legend}</legend>
      <Field label="CEP" help={status ?? "Preenche rua, bairro e cidade."}>
        {(ids) => <Input {...fieldProps(ids)} inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" maxLength={9} style={{ maxWidth: 160 }}
          value={formatCep(value.cep)} onChange={(e) => set({ cep: e.target.value.replace(/\D/g, "").slice(0, 8) })} />}
      </Field>
      <Field label="Rua" error={error && !value.street.trim() ? error : undefined}>
        {(ids) => <Input {...fieldProps(ids)} autoComplete="address-line1" value={value.street} onChange={(e) => set({ street: e.target.value })} />}
      </Field>
      <div className={s.addrPair}>
        <Field label="Número">
          {(ids) => <Input {...fieldProps(ids)} placeholder="ex.: 120 ou s/n" value={value.number ?? ""} onChange={(e) => set({ number: e.target.value })} />}
        </Field>
        <Field label="Complemento" optional>
          {(ids) => <Input {...fieldProps(ids)} value={value.complement ?? ""} onChange={(e) => set({ complement: e.target.value })} />}
        </Field>
      </div>
      <div className={s.addrPair}>
        <Field label="Bairro" error={error && !value.district.trim() ? error : undefined}>
          {(ids) => <Input {...fieldProps(ids)} value={value.district} onChange={(e) => set({ district: e.target.value })} />}
        </Field>
        <Field label="Cidade">
          {(ids) => <Input {...fieldProps(ids)} value={[value.city, value.state].filter(Boolean).join("/")} onChange={(e) => { const [city, state] = e.target.value.split("/"); set({ city, state: state?.toUpperCase() }); }} />}
        </Field>
      </div>
      <Field label="Ponto de referência" optional>
        {(ids) => <Input {...fieldProps(ids)} value={value.reference} onChange={(e) => set({ reference: e.target.value })} />}
      </Field>
    </fieldset>
  );
}

/** Ficha do pedido: bike, orçamento em itens e histórico. */
import { useEffect, useState } from "react";
import {
  APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS, BIKE_KINDS, BIKE_KIND_LABELS, BIKE_RIMS, ORDER_LINE_KIND_LABELS, PART_ORIGINS, PART_ORIGIN_LABELS,
  PAYMENT_KIND_LABELS, PAYMENT_METHOD_LABELS, QUOTE_CHANNEL_LABELS, bikeLabel, linesTotal,
  type AppointmentStatus, type PaymentKind, type PaymentMethod, type Bike, type BikeKind, type OrderDetail, type OrderEvent, type OrderLineInput, type OrderLineKind, type PartOrigin, type QuoteChannel,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, fmtDateTime, fmtIsoDate, fmtMoney, fmtSlot, parseMoney, relTime } from "../../lib/format";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, Select, Switch, Textarea, fieldProps } from "../../ui/Field";
import { useToast } from "../../ui/Toast";
import { useAddOrderItem, useRemoveOrderItem, useSaveOrderBike, useSaveOrderLines, useServices } from "../queries";
import { useConfirm } from "../../ui/Confirm";
import { BikeHistory } from "./Payment";
import s from "./Orders.module.css";

// ---------- Serviços da OS (uma visita da bike pode ter vários)

export function ServicesBlock({ o }: { o: OrderDetail }) {
  const services = useServices();
  const add = useAddOrderItem();
  const remove = useRemoveOrderItem();
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState("");
  const inOs = new Set(o.items.map((i) => i.service_id));
  const options = (services.data ?? []).filter((v) => !v.archived && v.published_version != null && !inOs.has(v.id));

  async function drop(item: OrderDetail["items"][number]) {
    const ok = await confirm({ title: `Tirar “${item.service_name}” da OS?`, message: "Os itens do orçamento não mudam: ajuste-os se precisar.", confirmLabel: "Tirar serviço", danger: true });
    if (ok) remove.mutate({ orderId: o.id, itemId: item.id }, { onSuccess: () => toast("Serviço tirado da OS."), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  }

  return (
    <section className={s.block} aria-labelledby="d-servicos">
      <h3 id="d-servicos" className={s.blockTitle}>Serviços desta OS</h3>
      <ul className={s.items}>
        {o.items.map((i, n) => (
          <li key={i.id}>
            <div>
              <strong>{i.service_name}</strong>
              <span className={s.muted}>{n === 0 ? " · principal" : ""} · {i.price_cents ? `a partir de ${fmtMoney(i.price_cents)}` : "sob orçamento"}</span>
            </div>
            {n > 0 && <IconButton icon="trash" label={`Tirar ${i.service_name} da OS`} onClick={() => drop(i)} />}
          </li>
        ))}
      </ul>
      {options.length > 0 && (
        <div className={s.addItem}>
          <Field label="Acrescentar serviço" help="Encontrou mais coisa para fazer na mesma visita? Acrescente aqui e inclua os itens no orçamento.">
            {(ids) => (
              <Select {...fieldProps(ids)} value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Escolha um serviço</option>
                {options.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            )}
          </Field>
          <Button variant="outline" icon="plus" disabled={!adding} loading={add.isPending}
            onClick={() => add.mutate({ orderId: o.id, service_id: adding }, {
              onSuccess: () => { toast("Serviço acrescentado."); setAdding(""); },
              onError: (e) => toast(errorMessage(e), { type: "error" }),
            })}>Acrescentar</Button>
        </div>
      )}
    </section>
  );
}

// ---------- Bike

type BikeForm = { id: string | null; kind: BikeKind; kind_other: string; brand: string; model: string; rim: string; color: string; serial: string; notes: string };
const toForm = (b: Bike | null): BikeForm =>
  b ? { id: b.id, kind: b.kind, kind_other: b.kind_other ?? "", brand: b.brand, model: b.model, rim: b.rim, color: b.color, serial: b.serial, notes: b.notes }
    : { id: null, kind: "outra", kind_other: "", brand: "", model: "", rim: "", color: "", serial: "", notes: "" };

export function BikeBlock({ o }: { o: OrderDetail }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<BikeForm>(toForm(o.bike));
  const save = useSaveOrderBike();
  const toast = useToast();
  useEffect(() => { if (!editing) setF(toForm(o.bike)); }, [o.bike, editing]);
  const set = (p: Partial<BikeForm>) => setF((x) => ({ ...x, ...p }));
  const others = o.customer_bikes.filter((b) => b.id !== o.bike?.id);

  return (
    <section className={s.block} aria-labelledby="d-bike">
      <div className={s.blockHead}>
        <h3 id="d-bike" className={s.blockTitle}>Bike</h3>
        {!editing && <Button variant="link" size="sm" icon="edit" onClick={() => setEditing(true)}>{o.bike ? "Editar" : "Cadastrar"}</Button>}
      </div>
      {!editing ? (
        o.bike ? (
          <>
            <p className={s.big}>{bikeLabel(o.bike)}</p>
            {o.bike.serial && <p>Nº de série: {o.bike.serial}</p>}
            {o.bike.notes && <p className={s.pre}>{o.bike.notes}</p>}
            {(o.bike.order_count ?? 0) > 1 && <p className={s.muted}>{o.bike.order_count} pedidos com esta bike.</p>}
            {others.length > 0 && <p className={s.muted}>O cliente tem mais {others.length === 1 ? "1 bike" : `${others.length} bikes`} cadastrada{others.length > 1 ? "s" : ""}.</p>}
            <BikeHistory o={o} />
          </>
        ) : <p className={s.muted}>Pedido feito antes do cadastro de bikes.</p>
      ) : (
        <div className={s.form}>
          {o.customer_bikes.length > 0 && (
            <Field label="Qual bike">{(ids) => (
              <Select {...fieldProps(ids)} value={f.id ?? ""} onChange={(e) => setF(toForm(o.customer_bikes.find((b) => b.id === e.target.value) ?? null))}>
                {o.customer_bikes.map((b) => <option key={b.id} value={b.id}>{bikeLabel(b) || "Bike sem descrição"}</option>)}
                <option value="">Outra bike (nova)</option>
              </Select>
            )}</Field>
          )}
          <div className={s.grid2}>
            <Field label="Tipo">{(ids) => (
              <Select {...fieldProps(ids)} value={f.kind} onChange={(e) => set({ kind: e.target.value as BikeKind })}>
                {BIKE_KINDS.map((k) => <option key={k} value={k}>{BIKE_KIND_LABELS[k]}</option>)}
              </Select>
            )}</Field>
            {f.kind === "outra" && (
              <Field label="Qual tipo?">{(ids) => <Input {...fieldProps(ids)} value={f.kind_other} maxLength={40} placeholder="Dobrável, cargo, BMX…" onChange={(e) => set({ kind_other: e.target.value })} />}</Field>
            )}
            <Field label="Aro">{(ids) => (
              <Select {...fieldProps(ids)} value={f.rim} onChange={(e) => set({ rim: e.target.value })}>
                <option value="">Não informado</option>
                {BIKE_RIMS.map((r) => <option key={r} value={r}>{r}</option>)}
              </Select>
            )}</Field>
            <Field label="Marca">{(ids) => <Input {...fieldProps(ids)} value={f.brand} maxLength={60} onChange={(e) => set({ brand: e.target.value })} />}</Field>
            <Field label="Modelo">{(ids) => <Input {...fieldProps(ids)} value={f.model} maxLength={80} onChange={(e) => set({ model: e.target.value })} />}</Field>
            <Field label="Cor">{(ids) => <Input {...fieldProps(ids)} value={f.color} maxLength={40} onChange={(e) => set({ color: e.target.value })} />}</Field>
            <Field label="Nº de série" help="Gravado embaixo do quadro.">{(ids) => <Input {...fieldProps(ids)} value={f.serial} maxLength={60} onChange={(e) => set({ serial: e.target.value })} />}</Field>
          </div>
          <Field label="Observações da bike">{(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={500} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />}</Field>
          <div className={s.actions}>
            <Button variant="link" onClick={() => setEditing(false)}>Cancelar</Button>
            <Button loading={save.isPending} onClick={() => save.mutate({ orderId: o.id, ...f }, {
              onSuccess: () => { toast("Bike salva."); setEditing(false); },
              onError: (e) => toast(errorMessage(e), { type: "error" }),
            })}>Salvar bike</Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- Orçamento em itens

type Row = OrderLineInput & { key: string; price: string; optional: boolean; part_origin: PartOrigin; declined: boolean };
let seq = 0;
const toRows = (o: OrderDetail): Row[] => o.lines.map((l) => ({ ...l, key: l.id, price: centsToInput(l.unit_cents) || "0,00" }));

export function BudgetBlock({ o }: { o: OrderDetail }) {
  const save = useSaveOrderLines();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() => toRows(o));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!dirty) setRows(toRows(o)); }, [o.lines, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (next: Row[]) => { setRows(next); setDirty(true); setError(null); };
  const add = (kind: OrderLineKind) =>
    change([...rows, {
      key: `n${++seq}`, kind, description: kind === "labor" ? "Mão de obra" : "", quantity: 1, unit_cents: 0, price: "",
      optional: false, part_origin: kind === "part" ? "original" : "", declined: false,
    }]);
  const upd = (i: number, p: Partial<Row>) => change(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const parsed = rows.map((r) => ({ ...r, unit_cents: r.price.trim() ? parseMoney(r.price) : 0 }));
  const total = linesTotal(parsed.map((r) => ({ quantity: r.quantity, unit_cents: r.unit_cents ?? 0, declined: r.declined })));

  const submit = () => {
    const bad = parsed.findIndex((r) => r.unit_cents == null || !r.description.trim() || !(r.quantity >= 1));
    if (bad >= 0) return setError(`Item ${bad + 1}: confira descrição, quantidade e valor.`);
    save.mutate({
      orderId: o.id,
      lines: parsed.map(({ key, kind, description, quantity, unit_cents, optional, part_origin, declined }) => ({
        id: key.startsWith("n") ? undefined : key, kind, description: description.trim(), quantity, unit_cents: unit_cents!,
        optional, part_origin: kind === "part" ? part_origin : "", declined,
      })),
    }, {
      onSuccess: () => { setDirty(false); toast("Orçamento salvo."); },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <section className={s.block} aria-labelledby="d-orc">
      <h3 id="d-orc" className={s.blockTitle}>Orçamento</h3>
      {!o.lines.length && o.total_cents != null && !dirty && <p className={s.muted}>Valor fechado anterior: {fmtMoney(o.total_cents)}. Ao salvar itens, o total passa a ser a soma deles.</p>}
      {rows.length > 0 && (
        <ul className={s.lines}>
          {rows.map((r, i) => (
              <li key={r.key} className={s.line} data-declined={r.declined || undefined}>
                <span className={s.lineKind}>{ORDER_LINE_KIND_LABELS[r.kind]}</span>
                <Input compact aria-label={`Item ${i + 1}: descrição`} value={r.description} maxLength={160} onChange={(e) => upd(i, { description: e.target.value })} />
                <Input compact aria-label={`Item ${i + 1}: quantidade`} type="number" min={1} max={999} inputMode="numeric" className={s.qty} value={r.quantity}
                  onChange={(e) => upd(i, { quantity: Math.max(1, Math.min(999, Number(e.target.value) || 1)) })} />
                <Input compact aria-label={`Item ${i + 1}: valor unitário em reais`} inputMode="decimal" className={s.price} placeholder="0,00" value={r.price} onChange={(e) => upd(i, { price: e.target.value })} />
                <span className={s.lineTotal}>{fmtMoney(r.quantity * (parsed[i].unit_cents ?? 0))}</span>
                <IconButton icon="trash" label={`Remover item ${i + 1}`} onClick={() => change(rows.filter((_, j) => j !== i))} />
                <div className={s.lineOpts}>
                  {r.declined ? (
                    <>
                      <span className={s.declined}>Recusado pelo cliente · fora do total</span>
                      <Button variant="link" size="sm" onClick={() => upd(i, { declined: false })}>Oferecer de novo</Button>
                    </>
                  ) : (
                    <>
                      <Switch label="Recomendado (o cliente escolhe)" checked={r.optional} onChange={(e) => upd(i, { optional: e.target.checked })} />
                      {r.kind === "part" && (
                        <Select compact aria-label={`Item ${i + 1}: procedência da peça`} value={r.part_origin || "original"} onChange={(e) => upd(i, { part_origin: e.target.value as PartOrigin })}>
                          {PART_ORIGINS.map((po) => <option key={po} value={po}>{PART_ORIGIN_LABELS[po]}</option>)}
                        </Select>
                      )}
                    </>
                  )}
                </div>
              </li>
          ))}
        </ul>
      )}
      <div className={s.addRow}>
        <Button variant="outline" size="sm" icon="plus" onClick={() => add("part")}>Peça</Button>
        <Button variant="outline" size="sm" icon="plus" onClick={() => add("labor")}>Mão de obra</Button>
        <Button variant="outline" size="sm" icon="plus" onClick={() => add("other")}>Outro item</Button>
      </div>
      <div className={s.totalRow}>
        <span>Total</span><strong>{fmtMoney(rows.length ? total : o.total_cents ?? 0)}</strong>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      {dirty && (
        <div className={s.actions}>
          <Button variant="link" onClick={() => { setDirty(false); setRows(toRows(o)); setError(null); }}>Desfazer</Button>
          <Button loading={save.isPending} onClick={submit}>Salvar orçamento</Button>
        </div>
      )}
    </section>
  );
}

// ---------- Histórico

const money = (v: unknown) => (v == null ? "sem valor" : fmtMoney(v as number));
function eventText(e: OrderEvent): string {
  const d = e.data as Record<string, string | number | null | undefined>;
  switch (e.type) {
    case "created": return "Pedido recebido pelo formulário";
    case "stage": return `Etapa: ${d.from} → ${d.to}`;
    case "notes": return "Anotações editadas";
    case "budget": return `Orçamento: ${money(d.from)} → ${money(d.to)}${d.lines ? ` (${d.lines} ${d.lines === 1 ? "item" : "itens"})` : ""}`;
    case "bike": return `Bike: ${d.to || "—"}`;
    case "quote": {
      const ch = d.channel ? ` ${QUOTE_CHANNEL_LABELS[d.channel as QuoteChannel]}` : "";
      if (d.action === "sent") return `Orçamento enviado ao cliente (revisão ${d.revision}, ${money(d.cents)})`;
      if (d.action === "approved") return `Orçamento aprovado${ch}: ${money(d.cents)}${d.total != null && (d.cents as number) < (d.total as number) ? ` de ${money(d.total)}` : ""} (revisão ${d.revision})`;
      return `Orçamento recusado${ch} (revisão ${d.revision})${d.note ? `: ${d.note}` : ""}`;
    }
    case "checkin":
      if (d.action === "edited") return "Entrada da bike corrigida";
      return `Entrada registrada: ${d.damages ? `${d.damages} ${d.damages === 1 ? "avaria" : "avarias"}` : "sem avarias"}, ${d.accessories ? `${d.accessories} ${d.accessories === 1 ? "acessório" : "acessórios"}` : "sem acessórios"}`;
    case "delivery":
      return `${d.action === "edited" ? "Entrega corrigida" : "Entregue"} a ${d.received_by} · garantia de ${d.warranty_days} dias`;
    case "items": return `${d.action === "removed" ? "Serviço tirado" : "Serviço acrescentado"}: ${d.name}`;
    case "appointment": {
      const what = `${APPOINTMENT_KIND_LABELS[d.kind as keyof typeof APPOINTMENT_KIND_LABELS] ?? "Horário"} de ${fmtSlot(d.starts_at as number)}`;
      if (d.status_to) return `${what}: ${APPOINTMENT_STATUS_LABELS[d.status_to as AppointmentStatus].toLowerCase()}`;
      return `${what}: ${d.user_from} → ${d.user_to}`;
    }
    case "logistics": {
      const kind = d.kind === "delivery" ? "Entrega" : "Coleta";
      if (d.action === "booked") return `${kind} marcada para ${fmtSlot(d.starts_at as number)}`;
      if (d.action === "rescheduled") return `${kind} remarcada: ${fmtSlot(d.from as number)} → ${fmtSlot(d.starts_at as number)}`;
      return `Chegada e volta: ${d.arrival_to === "pickup" ? "a gente busca" : "cliente traz"} · ${d.return_to === "delivery" ? "a gente entrega" : "cliente retira"}`;
    }
    case "execution":
      if (d.action === "return") return `Retorno para revisar ${d.task}: ${fmtIsoDate(d.return_on as string)}`;
      return `Checklist de ${d.service}: ${d.done} de ${d.total}${d.flagged ? ` · ${d.flagged} para o cliente ver` : ""}`;
    case "payment": {
      if (d.action === "discount") return d.cents ? `Desconto de ${money(d.cents)}` : "Desconto removido";
      if (d.action === "removed") return "Lançamento de pagamento desfeito";
      return `${PAYMENT_KIND_LABELS[d.kind as PaymentKind]} de ${money(d.cents)} · ${PAYMENT_METHOD_LABELS[d.method as PaymentMethod]}`;
    }
    case "diagnosis": return d.action === "edited" ? "Laudo técnico corrigido" : "Laudo técnico escrito";
    default: return e.type;
  }
}

export function HistoryBlock({ o }: { o: OrderDetail }) {
  return (
    <section className={s.block} aria-labelledby="d-hist">
      <h3 id="d-hist" className={s.blockTitle}>Histórico</h3>
      {!o.events.length ? <p className={s.muted}>Nada registrado ainda.</p> : (
        <ol className={s.history}>
          {o.events.map((e) => (
            <li key={e.id}>
              <span>{eventText(e)}</span>
              <time dateTime={new Date(e.created_at).toISOString()} title={fmtDateTime(e.created_at)}>{relTime(e.created_at)} · {e.actor}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * Ficha da OS em tela inteira, sem uma coluna única longa:
 *  - desktop: cabeçalho fixo (OS, cliente, etapa, Ligar/Responder), coluna lateral fixa (cliente, bike, etapa, agenda, notas)
 *    e o resto em abas, cada uma com rolagem própria;
 *  - celular: abas no topo (a coluna lateral vira o começo do Resumo) e Ligar/Responder no rodapé.
 * Abas: Resumo · Orçamento · Checklist · Chegada e volta · Pagamento · Histórico (?secao=).
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS, PAYMENT_STATUS_LABELS, execProgress, cityLine, formatCep, formatPhone, mapQuery, streetLine,
  type AddressValue, type Answer, type AppointmentStatus, type Column, type OrderDetail,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { fmtDateTime, fmtSlot, fmtTime, relTime, waLink } from "../../lib/format";
import { Button, buttonClass } from "../../ui/Button";
import { Badge } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Select, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useMediaQuery } from "../../lib/pwa";
import { useColumns, useOrder, useUpdateAppointment, useUpdateOrder } from "../queries";
import { BikeBlock, BudgetBlock, HistoryBlock, ServicesBlock } from "./OrderExtras";
import { QuoteBlock } from "./QuoteBlock";
import { CheckinBlock, DeliveryBlock } from "./IntakeBlocks";
import { LogisticsBlock } from "./Logistics";
import { ExecutionBlock } from "./Execution";
import { DiagnosisBlock } from "./Diagnosis";
import { PAYMENT_TONE, PaymentBlock } from "./Payment";
import s from "./Orders.module.css";

const STATUS_CHOICES: AppointmentStatus[] = ["requested", "confirmed", "in_progress", "done", "no_show", "canceled"];

export function OrderSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const order = useOrder(id);
  const o = order.data;
  const actions = o && (
    <>
      <a className={buttonClass({ variant: "link" })} href={`tel:+${o.customer_phone}`}><Icon name="phone" size={18} />Ligar</a>
      <a className={buttonClass({ variant: "dark" })} target="_blank" rel="noopener"
        href={waLink(o.customer_phone, `Oi, ${o.customer_name.split(/\s+/)[0]}! Aqui é da Mais Bikexpress, sobre o pedido #${o.number}.`)}>
        <Icon name="whatsapp" size={18} />Responder
      </a>
    </>
  );
  return (
    <Sheet
      variant="page"
      title={o ? <>Pedido #{o.number}<span className={s.osTitleName}> · {o.customer_name}</span></> : "Pedido"}
      onClose={onClose}
      headerAction={actions}
      footer={actions}
    >
      {order.isPending ? (
        <div style={{ padding: 24 }}><Skeleton style={{ height: 280 }} /></div>
      ) : order.isError ? (
        <ErrorState error={order.error} onRetry={() => order.refetch()} />
      ) : (
        <Detail o={order.data} />
      )}
    </Sheet>
  );
}

type Section = "resumo" | "orcamento" | "checklist" | "logistica" | "pagamento" | "historico";

function Detail({ o }: { o: OrderDetail }) {
  const columns = useColumns();
  const update = useUpdateOrder();
  const toast = useToast();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [params, setParams] = useSearchParams();
  const [notes, setNotes] = useState(o.notes);
  const [status, setStatus] = useState("");
  const cols = columns.data ?? [];
  const move = (column_id: string) => update.mutate({ id: o.id, column_id }, {
    onSuccess: () => toast(`Movido para “${cols.find((c) => c.id === column_id)?.name}”`),
    onError: (e) => toast(errorMessage(e), { type: "error" }),
  });

  // Notas salvam sozinhas 700ms depois de parar de digitar (como na Papeloteca)
  useEffect(() => {
    if (notes === o.notes) return;
    setStatus("Salvando…");
    const t = setTimeout(() => {
      update.mutate({ id: o.id, notes }, {
        onSuccess: () => setStatus("Salvo"),
        onError: (e) => { setStatus(""); toast(errorMessage(e), { type: "error" }); },
      });
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  const item = o.items[0];
  const customerFiles = o.files.filter((f) => !f.kind || f.kind === "cliente");
  const checklistItems = o.items.filter((i) => i.checklist.length);
  const hasChecklist = checklistItems.length > 0 || o.items.some((i) => i.report_kind === "laudo");
  const prog = checklistItems.reduce((a, i) => { const p = execProgress(i.checklist, i.execution); return { done: a.done + p.done, total: a.total + p.total }; }, { done: 0, total: 0 });
  const quote = o.quotes[o.quotes.length - 1];

  const tabs: { id: Section; label: string; meta?: string; tone?: string }[] = [
    { id: "resumo", label: "Resumo" },
    { id: "orcamento", label: "Orçamento", meta: quote ? QUOTE_META[quote.status] : o.lines.length ? "rascunho" : undefined },
    ...(hasChecklist ? [{ id: "checklist" as const, label: "Checklist", meta: prog.total ? `${prog.done}/${prog.total}` : undefined }] : []),
    { id: "logistica", label: "Chegada e volta" },
    { id: "pagamento", label: "Pagamento", meta: o.payment.status !== "none" ? PAYMENT_STATUS_LABELS[o.payment.status] : undefined, tone: PAYMENT_TONE[o.payment.status] },
    { id: "historico", label: "Histórico", meta: o.events.length ? String(o.events.length) : undefined },
  ];
  const asked = params.get("secao") as Section | null;
  const sec: Section = tabs.some((x) => x.id === asked) ? asked! : "resumo";
  const setSec = (id: Section) => setParams((p) => { if (id === "resumo") p.delete("secao"); else p.set("secao", id); return p; }, { replace: true });
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((x) => x.id === sec);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (next == null) return;
    e.preventDefault();
    const n = tabs[(next + tabs.length) % tabs.length];
    setSec(n.id);
    requestAnimationFrame(() => document.getElementById(`os-tab-${n.id}`)?.focus());
  };

  // Coluna lateral (desktop) = começo do Resumo (celular): quem, qual bike, em que etapa, quando, notas
  const side = (
    <>
      <ContactDecision o={o} columns={cols} onMove={move} busy={update.isPending} />
      <section className={s.osCard}>
        <p className="muted small">{o.items.map((i) => i.service_name).join(" + ") || "Pedido"} · feito em {fmtDateTime(o.created_at)}</p>
        <h2 className={s.title}>{o.customer_name}</h2>
        <div className="row row-wrap" style={{ marginTop: 8 }}>
          <Badge large href={waLink(o.customer_phone)} target="_blank" rel="noopener"><Icon name="phone" size={14} />{formatPhone(o.customer_phone)}</Badge>
          {o.customer_email && <Badge large href={`mailto:${o.customer_email}`}><Icon name="mail" size={14} />{o.customer_email}</Badge>}
        </div>
      </section>
      <section className={s.osCard}>
        <Field label="Etapa">
          {(ids) => (
            <Select {...fieldProps(ids)} value={o.column_id} disabled={update.isPending} onChange={(e) => move(e.target.value)}>
              {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
      </section>
      {/* Horário de atendimento na oficina; coleta e entrega ficam em "Chegada e volta" */}
      {o.appointments.some((a) => a.kind === "service") && (
        <section className={s.osCard} aria-labelledby="d-agenda">
          <h3 id="d-agenda" className={s.sectionTitle}>Agenda</h3>
          {o.appointments.filter((a) => a.kind === "service").map((a) => <AppointmentRow key={a.id} a={a} staff={o.staff.filter((p) => p.calendar_id === a.calendar_id)} />)}
        </section>
      )}
      <div className={s.osCard}><BikeBlock o={o} /></div>
      <section className={s.osCard}>
        <Field label={<span className="row">Notas internas <span className="spacer" /><span className={s.saved} aria-live="polite">{status}</span></span>} help="Visível só para a equipe.">
          {(ids) => <Textarea {...fieldProps(ids)} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Peças a pedir, combinado com o cliente, próximos passos…" />}
        </Field>
      </section>
    </>
  );

  const answers = item && (
    <section className={s.section} aria-labelledby="d-respostas">
      <h3 id="d-respostas" className={s.sectionTitle}>Respostas</h3>
      {!item.answers.length && <p className="muted small">Este serviço não tem perguntas extras.</p>}
      <dl className={s.kv}>
        {item.answers.map((a) => (
          <div key={a.question_id}>
            <dt>{a.label}</dt>
            <dd><AnswerView a={a} /></dd>
          </div>
        ))}
      </dl>
      {customerFiles.length > 0 && (
        <div className={s.gallery}>
          {customerFiles.map((f) => (
            <a key={f.id} href={`/files/${f.id}`} target="_blank" rel="noopener" aria-label={`Abrir foto ${f.filename} em nova aba`}>
              <img src={`/files/${f.id}?w=480`} srcSet={`/files/${f.id}?w=480 1x, /files/${f.id}?w=960 2x`} alt={f.filename || "Foto da bike"} loading="lazy" decoding="async" />
            </a>
          ))}
        </div>
      )}
      <p className="muted xsmall" style={{ marginTop: 12 }}>Respostas de {item.service_name}, versão {item.version} do serviço</p>
    </section>
  );

  const panel = (() => {
    switch (sec) {
      case "orcamento":
        return <>{!o.quotes.length && <QuoteDecision o={o} columns={cols} onMove={move} />}<BudgetBlock o={o} /><QuoteBlock o={o} /></>;
      case "checklist":
        return <><ExecutionBlock o={o} columns={cols} /><DiagnosisBlock o={o} /></>;
      case "logistica":
        return <><LogisticsBlock o={o} /><CheckinBlock o={o} /><DeliveryBlock o={o} /></>;
      case "pagamento":
        return <PaymentBlock o={o} />;
      case "historico":
        return <HistoryBlock o={o} />;
      default:
        return <>{!wide && <div className={s.osSideInline}>{side}</div>}{answers}<ServicesBlock o={o} /></>;
    }
  })();

  return (
    <div className={s.os}>
      {wide && <aside className={s.osSide} aria-label="Cliente e etapa">{side}</aside>}
      <div className={s.osMain}>
        <div className={s.osTabs} role="tablist" aria-label="Seções da OS" onKeyDown={onTabKey}>
          {tabs.map((x) => (
            <button key={x.id} id={`os-tab-${x.id}`} type="button" role="tab" aria-selected={sec === x.id} aria-controls="os-panel" tabIndex={sec === x.id ? 0 : -1}
              className={s.osTab} onClick={() => setSec(x.id)}>
              {x.label}
              {x.meta && <span className={s.osTabMeta} data-tone={x.id === "pagamento" ? x.tone : undefined}>{x.meta}</span>}
            </button>
          ))}
        </div>
        <div className={s.osPanel} id="os-panel" role="tabpanel" aria-labelledby={`os-tab-${sec}`} key={sec}>
          <div className={s.osPanelInner}>{panel}</div>
        </div>
      </div>
    </div>
  );
}

const QUOTE_META: Record<string, string> = { sent: "enviado", approved: "aprovado", rejected: "recusado", superseded: "substituído" };

/** Na etapa "Orçamento em avaliação": aprovou → etapa "aprovado"; reprovou → "cancelado" (Papeloteca). */
function QuoteDecision({ o, columns, onMove }: { o: OrderDetail; columns: Column[]; onMove: (id: string) => void }) {
  const confirm = useConfirm();
  const current = columns.find((c) => c.id === o.column_id);
  if (current?.role !== "quote_review") return null;
  const approved = columns.find((c) => c.role === "approved");
  const canceled = columns.find((c) => c.role === "canceled");
  if (!approved && !canceled) return null;
  async function reject() {
    const ok = await confirm({ title: "Orçamento reprovado?", message: `O pedido #${o.number} vai para “${canceled!.name}”.`, confirmLabel: "Mover para cancelados", danger: true });
    if (ok) onMove(canceled!.id);
  }
  return (
    <section className={`${s.section} ${s.decision}`} aria-labelledby="quote-q">
      <h3 id="quote-q" className={s.decisionTitle}>O cliente respondeu ao orçamento?</h3>
      <div className={s.decisionActions}>
        {canceled && <Button variant="outline" icon="thumbDown" onClick={reject}>Reprovou</Button>}
        {approved && <Button icon="thumbUp" onClick={() => onMove(approved.id)}>Aprovou</Button>}
      </div>
    </section>
  );
}

/**
 * Na etapa "analisar e contatar" (papel contact): o pedido veio pelo site e ninguém falou com o cliente ainda.
 * "Já falei com o cliente" leva para "Aguardando a bike" (coleta ou cliente traz); sem ela, para a etapa seguinte.
 */
function ContactDecision({ o, columns, onMove, busy }: { o: OrderDetail; columns: Column[]; onMove: (id: string) => void; busy: boolean }) {
  const current = columns.find((c) => c.id === o.column_id);
  if (current?.role !== "contact") return null;
  const pickup = o.logistics.arrival === "pickup";
  const next = columns.find((c) => c.role === "awaiting_bike")
    ?? [...columns].sort((a, b) => a.position - b.position).find((c) => c.position > current.position);
  const first = o.customer_name.split(/\s+/)[0];
  const msg = `Oi, ${first}! Aqui é da Mais Bikexpress. Recebemos o seu pedido #${o.number} pelo site e queremos confirmar alguns detalhes.`;
  return (
    <section className={`${s.osCard} ${s.decision} ${s.contact}`} aria-labelledby="contact-q">
      <p className={s.contactEyebrow}><Icon name="form" size={14} />Pedido pelo site · chegou {relTime(o.created_at)}</p>
      <h3 id="contact-q" className={s.decisionTitle}>Analise o pedido e fale com o cliente</h3>
      <p className="muted small">
        Confira as respostas e as fotos, tire dúvidas e confirme o serviço{pickup ? " e o horário da coleta" : " e quando a bike chega"}.
        Depois do contato, o pedido vai para “{next?.name ?? "a próxima etapa"}”.
      </p>
      <div className={s.decisionActions}>
        <a className={buttonClass({ variant: "outline" })} target="_blank" rel="noopener" href={waLink(o.customer_phone, msg)}>
          <Icon name="whatsapp" size={18} />Chamar no WhatsApp
        </a>
        {next && <Button icon="check" loading={busy} onClick={() => onMove(next.id)}>Já falei com o cliente</Button>}
      </div>
    </section>
  );
}

export function AppointmentRow({ a, staff }: { a: OrderDetail["appointments"][number]; staff: OrderDetail["staff"] }) {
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
    const q = encodeURIComponent(mapQuery(ad));
    return (
      <>
        {streetLine(ad)}<br />{[ad.district, cityLine(ad)].filter(Boolean).join(" · ")}{ad.cep && <><br />CEP {formatCep(ad.cep)}</>}{ad.reference && <><br /><span className={s.muted}>Ref.: {ad.reference}</span></>}
        <br /><a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener">Abrir no mapa</a>
      </>
    );
  }
  if (a.type === "images") return <>{(v as string[]).length} foto(s), abaixo</>;
  if (a.type === "phone") return <>{formatPhone(String(v))}</>;
  if (a.type === "date") return <>{String(v).split("-").reverse().join("/")}</>;
  if (Array.isArray(v)) return <>{v.join(", ")}</>;
  return <span className={s.pre}>{String(v)}</span>;
}

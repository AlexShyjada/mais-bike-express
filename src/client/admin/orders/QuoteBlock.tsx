/**
 * Orçamento enviado ao cliente (CDC art. 40): prazos, pagamento, validade e garantia vão junto com os itens,
 * e o cliente aprova (tudo ou parte) ou recusa pelo link. Resposta dada por WhatsApp ou telefone é registrada aqui.
 * Cada envio é uma revisão que não muda depois; um item novo encontrado no serviço vira uma revisão nova (aditivo).
 */
import { useState } from "react";
import {
  ORDER_LINE_KIND_LABELS, QUOTE_CHANNEL_LABELS, QUOTE_DEFAULTS, QUOTE_STATE_LABELS, linesTotal,
  type OrderDetail, type Quote, type QuoteChannel, type QuoteState,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { addDaysIso, fmtDate, fmtDateTime, fmtIsoDate, fmtMoney, shopToday, waLink } from "../../lib/format";
import { Button } from "../../ui/Button";
import { Choice, Field, Input, Select, Textarea, choicesClass, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useQuoteDecision, useSendQuote } from "../queries";
import s from "./Orders.module.css";

const TONE: Record<QuoteState, string> = {
  sent: "yellow", approved: "green", partial: "teal", rejected: "red", expired: "gray", superseded: "gray",
};

export function QuoteLozenge({ state }: { state: QuoteState }) {
  return <span className={s.lozenge} data-tone={TONE[state]}>{QUOTE_STATE_LABELS[state]}</span>;
}

const clientLink = (token: string) => `${location.origin}/acompanhar?c=${token}`;

export function QuoteBlock({ o }: { o: OrderDetail }) {
  const [composing, setComposing] = useState(false);
  const pending = o.quotes.find((q) => q.status === "sent");
  const savedLines = o.lines.filter((l) => !l.declined);
  const savedTotal = linesTotal(savedLines);
  const nextRevision = (o.quotes[0]?.revision ?? 0) + 1;

  return (
    <section className={s.block} aria-labelledby="d-envio">
      <div className={s.blockHead}>
        <h3 id="d-envio" className={s.blockTitle}>Aprovação do cliente</h3>
        {o.access_token && <LinkActions o={o} token={o.access_token} />}
      </div>

      {!o.quotes.length && !composing && (
        <p className={s.muted}>
          O cliente aprova pelo link, com prazos, pagamento, validade e garantia (CDC art. 40). Só comece o serviço depois da aprovação.
        </p>
      )}

      {o.quotes.length > 0 && (
        <ol className={s.quotes}>
          {o.quotes.map((q) => <QuoteRow key={q.id} o={o} q={q} />)}
        </ol>
      )}

      {composing ? (
        <SendForm o={o} revision={nextRevision} onDone={() => setComposing(false)} />
      ) : o.delivery ? (
        <p className={s.muted}>Bike entregue: o orçamento está fechado.</p>
      ) : (
        <div className={s.actions}>
          <Button variant={pending ? "outline" : "primary"} icon="share" disabled={!savedLines.length} onClick={() => setComposing(true)}>
            {pending ? `Enviar revisão ${nextRevision}` : o.quotes.length ? `Enviar nova revisão (${nextRevision})` : "Enviar orçamento ao cliente"}
          </Button>
          {!savedLines.length && <span className={s.muted}>Salve os itens do orçamento primeiro.</span>}
          {savedLines.length > 0 && <span className={s.muted}>{fmtMoney(savedTotal)} em {savedLines.length} {savedLines.length === 1 ? "item salvo" : "itens salvos"}</span>}
        </div>
      )}
    </section>
  );
}

function LinkActions({ o, token }: { o: OrderDetail; token: string }) {
  const toast = useToast();
  const link = clientLink(token);
  const first = o.customer_name.split(/\s+/)[0];
  return (
    <div className="row">
      <Button variant="link" size="sm" icon="copy" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copiado."), () => toast(link))}>
        Copiar link
      </Button>
      <a className={s.waSmall} target="_blank" rel="noopener"
        href={waLink(o.customer_phone, `Oi, ${first}! O orçamento da sua bike (pedido #${o.number}) está aqui para você conferir e aprovar: ${link}`)}>
        <Icon name="whatsapp" size={16} />Mandar no WhatsApp
      </a>
    </div>
  );
}

function QuoteRow({ o, q }: { o: OrderDetail; q: Quote }) {
  const [answering, setAnswering] = useState(false);
  const approvedIds = new Set(q.approved_line_ids ?? []);
  const old = q.state === "superseded";
  return (
    <li className={s.quote} data-old={old || undefined}>
      <div className={s.quoteHead}>
        <strong>Revisão {q.revision}</strong>
        <QuoteLozenge state={q.state} />
        <span className="spacer" />
        <strong className={s.quoteTotal}>{fmtMoney(q.state === "approved" || q.state === "partial" ? q.approved_cents ?? 0 : q.required_cents)}</strong>
      </div>
      <p className={s.muted}>
        Enviada {fmtDateTime(q.sent_at)}
        {q.status === "sent" && ` · válida até ${fmtDate(q.valid_until)}`}
        {q.responded_at && ` · respondida ${QUOTE_CHANNEL_LABELS[q.response_channel!]} em ${fmtDateTime(q.responded_at)}`}
      </p>
      {!old && (
        <ul className={s.quoteLines}>
          {q.lines.map((l) => {
            const out = q.status === "approved" && !approvedIds.has(l.id);
            return (
              <li key={l.id} data-out={out || undefined}>
                <span>{ORDER_LINE_KIND_LABELS[l.kind]} · {l.quantity > 1 ? `${l.quantity}× ` : ""}{l.description}{l.optional && <em> · recomendado</em>}{out && <em> · não aprovado</em>}</span>
                <span>{fmtMoney(l.quantity * l.unit_cents)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {!old && (q.starts_on || q.ends_on) && (
        <p className={s.muted}>Previsão: {[q.starts_on && `início ${fmtIsoDate(q.starts_on)}`, q.ends_on && `pronta ${fmtIsoDate(q.ends_on)}`].filter(Boolean).join(" · ")}</p>
      )}
      {q.response_note && <p className={s.muted}>Observação: {q.response_note}</p>}
      {q.status === "sent" && (answering
        ? <DecisionForm o={o} q={q} onDone={() => setAnswering(false)} />
        : (
          <div className={s.actions}>
            <Button variant="link" size="sm" onClick={() => setAnswering(true)}>O cliente respondeu por WhatsApp ou telefone?</Button>
          </div>
        ))}
    </li>
  );
}

function SendForm({ o, revision, onDone }: { o: OrderDetail; revision: number; onDone: () => void }) {
  const send = useSendQuote();
  const toast = useToast();
  const today = shopToday();
  const last = o.quotes[0];
  const [f, setF] = useState({
    valid_days: String(QUOTE_DEFAULTS.valid_days),
    starts_on: last?.starts_on && last.starts_on >= today ? last.starts_on : today,
    ends_on: last?.ends_on && last.ends_on >= today ? last.ends_on : addDaysIso(today, 1),
    payment_terms: last?.payment_terms ?? QUOTE_DEFAULTS.payment_terms,
    warranty_days: String(last?.warranty_days ?? QUOTE_DEFAULTS.warranty_days),
    notes: "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => { setF((x) => ({ ...x, ...p })); setError(null); };
  const submit = () => {
    const valid = Number(f.valid_days), warranty = Number(f.warranty_days);
    if (!Number.isInteger(valid) || valid < 1 || valid > 90) return setError("Validade: de 1 a 90 dias.");
    if (!Number.isInteger(warranty) || warranty < 0) return setError("Garantia: informe os dias.");
    if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) return setError("O término previsto vem antes do início.");
    send.mutate({ orderId: o.id, ...f, valid_days: valid, warranty_days: warranty }, {
      onSuccess: () => {
        toast(o.customer_email ? `Revisão ${revision} enviada por e-mail. Mande o link no WhatsApp também.` : `Revisão ${revision} criada. O cliente não tem e-mail: mande o link no WhatsApp.`);
        onDone();
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };
  return (
    <div className={s.form}>
      <div className={s.grid2}>
        <Field label="Início previsto">{(ids) => <Input {...fieldProps(ids)} type="date" value={f.starts_on} onChange={(e) => set({ starts_on: e.target.value })} />}</Field>
        <Field label="Pronta em">{(ids) => <Input {...fieldProps(ids)} type="date" value={f.ends_on} min={f.starts_on || undefined} onChange={(e) => set({ ends_on: e.target.value })} />}</Field>
        <Field label="Validade (dias)" help="O CDC usa 10 dias se nada for dito.">{(ids) => <Input {...fieldProps(ids)} type="number" min={1} max={90} inputMode="numeric" value={f.valid_days} onChange={(e) => set({ valid_days: e.target.value })} />}</Field>
        <Field label="Garantia do serviço (dias)" help="Conta da entrega da bike. Mínimo legal: 90.">{(ids) => <Input {...fieldProps(ids)} type="number" min={0} inputMode="numeric" value={f.warranty_days} onChange={(e) => set({ warranty_days: e.target.value })} />}</Field>
      </div>
      <Field label="Pagamento">{(ids) => <Input {...fieldProps(ids)} maxLength={300} value={f.payment_terms} onChange={(e) => set({ payment_terms: e.target.value })} />}</Field>
      <Field label="Observação para o cliente" optional>{(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={1000} value={f.notes} placeholder="Ex.: a pastilha traseira ainda aguenta uns 2 meses." onChange={(e) => set({ notes: e.target.value })} />}</Field>
      {Number(f.warranty_days) < 90 && <p className={s.muted}>Atenção: abaixo de 90 dias fica menor que o prazo legal para reclamar do serviço.</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button icon="share" loading={send.isPending} onClick={submit}>Enviar revisão {revision}</Button>
      </div>
    </div>
  );
}

const MANUAL_CHANNELS = ["whatsapp", "telefone", "presencial", "email"] as const satisfies readonly Exclude<QuoteChannel, "link">[];

function DecisionForm({ o, q, onDone }: { o: OrderDetail; q: Quote; onDone: () => void }) {
  const decide = useQuoteDecision();
  const toast = useToast();
  const optional = q.lines.filter((l) => l.optional);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [channel, setChannel] = useState<(typeof MANUAL_CHANNELS)[number]>("whatsapp");
  const [chosen, setChosen] = useState<string[]>(optional.map((l) => l.id));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cents = q.lines.filter((l) => !l.optional || chosen.includes(l.id)).reduce((t, l) => t + l.quantity * l.unit_cents, 0);
  const submit = () => decide.mutate({ orderId: o.id, revision: q.revision, decision, channel, optional_ids: chosen, note }, {
    onSuccess: () => { toast(decision === "approve" ? "Aprovação registrada." : "Recusa registrada."); onDone(); },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <div className={`${s.form} ${s.answerForm}`}>
      <Field as="div" label="O cliente">{() => (
        <div className={choicesClass} role="radiogroup">
          <Choice type="radio" name={`dec-${q.id}`} checked={decision === "approve"} onChange={() => setDecision("approve")} label="Aprovou" />
          <Choice type="radio" name={`dec-${q.id}`} checked={decision === "reject"} onChange={() => setDecision("reject")} label="Recusou" />
        </div>
      )}</Field>
      {decision === "approve" && optional.length > 0 && (
        <Field as="div" label="Recomendados que ele aprovou">{() => (
          <div className={choicesClass}>
            {optional.map((l) => (
              <Choice key={l.id} type="checkbox" checked={chosen.includes(l.id)}
                onChange={(e) => setChosen((c) => (e.target.checked ? [...c, l.id] : c.filter((x) => x !== l.id)))}
                label={`${l.description} · ${fmtMoney(l.quantity * l.unit_cents)}`} />
            ))}
          </div>
        )}</Field>
      )}
      <Field label="Por onde">{(ids) => (
        <Select {...fieldProps(ids)} value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
          {MANUAL_CHANNELS.map((ch) => <option key={ch} value={ch}>{QUOTE_CHANNEL_LABELS[ch][0].toUpperCase() + QUOTE_CHANNEL_LABELS[ch].slice(1)}</option>)}
        </Select>
      )}</Field>
      <Field label={decision === "reject" ? "Motivo" : "Observação"} optional>{(ids) => <Input {...fieldProps(ids)} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      {q.state === "expired" && <p className={s.muted}>Esta revisão já venceu. Registre só se a oficina aceitar o valor antigo.</p>}
      {decision === "reject" && <p className={s.muted}>O pedido fica na etapa atual: combine a devolução da bike e mova quando ela sair.</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button danger={decision === "reject"} loading={decide.isPending} onClick={submit}>
          {decision === "approve" ? `Registrar aprovação · ${fmtMoney(cents)}` : "Registrar recusa"}
        </Button>
      </div>
    </div>
  );
}

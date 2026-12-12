/**
 * Lembretes da oficina (etapa 7): quem a equipe precisa chamar hoje.
 *   Esperando retirada: bike pronta (ou recusada) parada há mais de 7 dias.
 *   Recomendações pendentes: o que ficou em atenção/urgente ou foi recusado, e a bike não voltou.
 *   Revisão periódica: 6 meses depois da última entrega.
 * A mensagem do WhatsApp já vem escrita; depois a equipe marca "Avisei", adia ou descarta.
 */
import { Link } from "react-router";
import { FOLLOW_UP_DEFAULTS, FOLLOW_UP_KIND_LABELS, type FollowUp, type FollowUpAction, type FollowUpKind, type ReturnItem } from "../../../shared/types";
import { SHOP } from "../../../shared/shop";
import { errorMessage } from "../../lib/api";
import { fmtDate, fmtIsoDate, waLink } from "../../lib/format";
import { Button, buttonClass } from "../../ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useFollowUps, useRecordFollowUp, useReturns } from "../queries";
import s from "./Orders.module.css";

const KINDS: FollowUpKind[] = ["pickup", "recommendation", "revision"];
const HELP: Record<FollowUpKind, string> = {
  pickup: `Bikes prontas ou recusadas há mais de ${FOLLOW_UP_DEFAULTS.pickup_days} dias. Depois de avisar, o lembrete volta em ${FOLLOW_UP_DEFAULTS.pickup_repeat_days} dias se a bike continuar aqui.`,
  recommendation: `O que ficou em atenção, urgente ou recusado no orçamento, e a bike não voltou. Urgente aparece ${FOLLOW_UP_DEFAULTS.urgent_days} dias depois da entrega; atenção, ${FOLLOW_UP_DEFAULTS.attention_days} dias.`,
  revision: `Bikes entregues há ${FOLLOW_UP_DEFAULTS.revision_months} meses que não voltaram.`,
};
const days = (ms: number) => Math.max(1, Math.round((Date.now() - ms) / 86_400_000));

type Entry = FollowUp | ReturnItem;

function message(f: Entry) {
  const first = f.customer_name.trim().split(/\s+/)[0];
  const bike = f.bike_label ? `sua bike (${f.bike_label})` : "sua bike";
  if (f.kind === "pickup") return `Oi, ${first}! Aqui é da ${SHOP.name}. ${bike[0].toUpperCase()}${bike.slice(1)} está pronta desde ${fmtDate(f.since)} e continua aqui na oficina (pedido #${f.number}). Quando pode passar para retirar?`;
  if (f.kind === "recommendation" && "dated" in f && f.delivered && f.last_service_at) {
    const list = f.recommendations.map((r) => `• ${r.text}`).join("\n");
    return `Oi, ${first}! Aqui é da ${SHOP.name}. Faz um tempo desde o último serviço de ${bike}, e o mecânico tinha deixado estas recomendações:\n${list}\nQuer agendar para a gente revisar? O orçamento vai antes, sem compromisso.`;
  }
  if (f.kind === "recommendation") {
    const list = f.recommendations.map((r) => `• ${r.text}${r.return_on ? ` (revisar até ${fmtIsoDate(r.return_on)})` : ""}`).join("\n");
    return `Oi, ${first}! Aqui é da ${SHOP.name}. Na última visita de ${bike}, em ${fmtDate(f.since)}, o mecânico deixou estas recomendações:\n${list}\nQuer agendar para resolver? A gente manda o orçamento antes.`;
  }
  return `Oi, ${first}! Aqui é da ${SHOP.name}. Já faz ${FOLLOW_UP_DEFAULTS.revision_months} meses da última revisão de ${bike}. Que tal agendar uma revisão para pedalar com segurança?`;
}

export function FollowUpsSheet({ onClose }: { onClose: () => void }) {
  const q = useFollowUps();
  const list = q.data ?? [];
  return (
    <Sheet title="Lembretes" onClose={onClose}>
      {q.isPending ? <Skeleton style={{ height: 240 }} />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : !list.length ? (
          <EmptyState icon="bell" title="Nenhum lembrete hoje" text="Quando uma bike pronta ficar parada, uma recomendação vencer ou chegar a hora da revisão, ela aparece aqui." />
        ) : (
          <div className={s.followUps}>
            {KINDS.map((k) => {
              const items = list.filter((f) => f.kind === k);
              if (!items.length) return null;
              return (
                <section key={k} className={s.block} aria-labelledby={`fu-${k}`}>
                  <div className={s.blockHead}>
                    <h3 id={`fu-${k}`} className={s.blockTitle}>{FOLLOW_UP_KIND_LABELS[k]}</h3>
                    <span className={s.execCount}>{items.length}</span>
                  </div>
                  <p className={s.muted}>{HELP[k]}</p>
                  <ul className={s.fuList}>{items.map((f) => <Item key={`${f.order_id}:${f.kind}`} f={f} onOpen={onClose} />)}</ul>
                </section>
              );
            })}
          </div>
        )}
    </Sheet>
  );
}

const dayMs = 86_400_000;
/** "Volta em 12 de jan." / "Atrasado há 3 dias" / "Sem data (bike na oficina)" */
function returnLabel(r: ReturnItem) {
  if (r.due_at == null) return "Sem data de retorno";
  const diff = Math.round((r.due_at - Date.now()) / dayMs);
  if (diff < 0) return `Atrasado há ${-diff} ${-diff === 1 ? "dia" : "dias"}`;
  if (diff === 0) return "Volta hoje";
  return `Volta em ${fmtDate(r.due_at)}${r.dated ? "" : " (sugerido)"}`;
}

/** "há 3 meses" / "há 12 dias" / "há 1 ano e 2 meses" */
function since(ms: number) {
  const d = Math.max(0, Math.floor((Date.now() - ms) / dayMs));
  if (d < 1) return "hoje";
  if (d < 31) return `há ${d} ${d === 1 ? "dia" : "dias"}`;
  const m = Math.floor(d / 30.44);
  if (m < 12) return `há ${m} ${m === 1 ? "mês" : "meses"}`;
  const y = Math.floor(m / 12), rm = m % 12;
  return `há ${y} ${y === 1 ? "ano" : "anos"}${rm ? ` e ${rm} ${rm === 1 ? "mês" : "meses"}` : ""}`;
}

/** Aba Retornos do quadro: clientes com itens em Atenção/Urgente para voltar, atrasados primeiro. */
export function ReturnsView({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useReturns();
  const list = q.data ?? [];
  if (q.isPending) return <Skeleton style={{ height: 240 }} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!list.length) return <EmptyState icon="bell" title="Nenhum cliente para retornar" text="Quando o técnico marcar um item do checklist em Atenção ou Urgente, o cliente aparece aqui com a data para voltar." />;
  return (
    <div className={s.returns}>
      <p className={s.muted}>Itens que o técnico marcou em Atenção ou Urgente (ou que o cliente recusou no orçamento), de bikes que ainda não voltaram. A data vem do checklist; sem data, sugerimos {FOLLOW_UP_DEFAULTS.urgent_days} dias depois da entrega para urgente e {FOLLOW_UP_DEFAULTS.attention_days} dias para atenção.</p>
      <ul className={`${s.fuList} ${s.returnsGrid}`}>
        {list.map((r) => <Item key={r.order_id} f={r} onOpen={() => onOpen(r.order_id)} />)}
      </ul>
    </div>
  );
}

function Item({ f, onOpen }: { f: Entry; onOpen: () => void }) {
  const rec = useRecordFollowUp();
  const toast = useToast();
  const act = (action: FollowUpAction, done: string, days?: number) =>
    rec.mutate({ order_id: f.order_id, kind: f.kind, action, days }, { onSuccess: () => toast(done), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  const isReturn = "dated" in f;
  const when = isReturn ? (f.delivered ? `Entregue em ${fmtDate(f.since)}` : "Bike na oficina")
    : f.kind === "pickup" ? `Pronta há ${days(f.since)} dias` : `Entregue em ${fmtDate(f.since)}`;
  const late = isReturn && f.due_at != null && f.due_at < Date.now();
  const phone = f.customer_phone;

  return (
    <li className={s.fuItem}>
      <div className={s.visitHead}>
        <strong>{f.customer_name}</strong>
        <Link to={{ search: `?pedido=${f.order_id}` }} onClick={(e) => { if (isReturn) { e.preventDefault(); } onOpen(); }}>#{f.number}</Link>
      </div>
      {isReturn && (
        <p className={s.sinceService}>
          {f.delivered ? <>Último serviço <strong>{since(f.last_service_at ?? f.since)}</strong></> : <>Bike na oficina agora</>}
        </p>
      )}
      {isReturn && <span className={s.lozenge} data-tone={late ? "red" : f.due_at == null ? "gray" : "yellow"} style={{ justifySelf: "start" }}>{returnLabel(f)}</span>}
      <p className={s.muted}>{[f.bike_label, when, f.last_contact_at && `avisado em ${fmtDate(f.last_contact_at)}`].filter(Boolean).join(" · ")}</p>
      {f.recommendations.length > 0 && (
        <ul className={s.recs}>
          {f.recommendations.map((r, i) => (
            <li key={i}><span className={s.recDot} data-level={r.level} aria-hidden="true" /><span>{r.text}{r.return_on && <span className={s.muted}> · voltar até {fmtIsoDate(r.return_on)}</span>}</span></li>
          ))}
        </ul>
      )}
      <div className={s.actions}>
        <a className={buttonClass({ variant: "dark", size: "sm" })} href={waLink(f.customer_phone, message(f))} target="_blank" rel="noopener">
          <Icon name="whatsapp" size={16} />{isReturn ? "Oferecer no WhatsApp" : "Chamar no WhatsApp"}
        </a>
        <Button variant="outline" size="sm" icon="check" disabled={rec.isPending} onClick={() => act("contacted", "Marcado como avisado.")}>Avisei</Button>
        {isReturn && <a className={buttonClass({ variant: "outline", size: "sm" })} href={`tel:+${phone}`}><Icon name="phone" size={16} />Ligar</a>}
        {isReturn && <Button variant="link" size="sm" disabled={rec.isPending} onClick={() => act("dismissed", "Cliente tirado dos retornos.")}>Resolvido</Button>}
        {f.kind !== "pickup" && !isReturn && (
          <>
            <Button variant="link" size="sm" disabled={rec.isPending} onClick={() => act("snoozed", "Adiado por 30 dias.", 30)}>Adiar 30 dias</Button>
            <Button variant="link" size="sm" disabled={rec.isPending} onClick={() => act("dismissed", "Lembrete descartado.")}>Descartar</Button>
          </>
        )}
      </div>
    </li>
  );
}

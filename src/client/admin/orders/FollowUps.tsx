/**
 * Lembretes da oficina (etapa 7): quem a equipe precisa chamar hoje.
 *   Esperando retirada: bike pronta (ou recusada) parada há mais de 7 dias.
 *   Recomendações pendentes: o que ficou em atenção/urgente ou foi recusado, e a bike não voltou.
 *   Revisão periódica: 6 meses depois da última entrega.
 * A mensagem do WhatsApp já vem escrita; depois a equipe marca "Avisei", adia ou descarta.
 */
import { Link } from "react-router";
import { FOLLOW_UP_DEFAULTS, FOLLOW_UP_KIND_LABELS, type FollowUp, type FollowUpAction, type FollowUpKind } from "../../../shared/types";
import { SHOP } from "../../../shared/shop";
import { errorMessage } from "../../lib/api";
import { fmtDate, waLink } from "../../lib/format";
import { Button, buttonClass } from "../../ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useFollowUps, useRecordFollowUp } from "../queries";
import s from "./Orders.module.css";

const KINDS: FollowUpKind[] = ["pickup", "recommendation", "revision"];
const HELP: Record<FollowUpKind, string> = {
  pickup: `Bikes prontas ou recusadas há mais de ${FOLLOW_UP_DEFAULTS.pickup_days} dias. Depois de avisar, o lembrete volta em ${FOLLOW_UP_DEFAULTS.pickup_repeat_days} dias se a bike continuar aqui.`,
  recommendation: `O que ficou em atenção, urgente ou recusado no orçamento, e a bike não voltou. Urgente aparece ${FOLLOW_UP_DEFAULTS.urgent_days} dias depois da entrega; atenção, ${FOLLOW_UP_DEFAULTS.attention_days} dias.`,
  revision: `Bikes entregues há ${FOLLOW_UP_DEFAULTS.revision_months} meses que não voltaram.`,
};
const days = (ms: number) => Math.max(1, Math.round((Date.now() - ms) / 86_400_000));

function message(f: FollowUp) {
  const first = f.customer_name.trim().split(/\s+/)[0];
  const bike = f.bike_label ? `sua bike (${f.bike_label})` : "sua bike";
  if (f.kind === "pickup") return `Oi, ${first}! Aqui é da ${SHOP.name}. ${bike[0].toUpperCase()}${bike.slice(1)} está pronta desde ${fmtDate(f.since)} e continua aqui na oficina (pedido #${f.number}). Quando pode passar para retirar?`;
  if (f.kind === "recommendation") {
    const list = f.recommendations.map((r) => `• ${r.text}`).join("\n");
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

function Item({ f, onOpen }: { f: FollowUp; onOpen: () => void }) {
  const rec = useRecordFollowUp();
  const toast = useToast();
  const act = (action: FollowUpAction, done: string, days?: number) =>
    rec.mutate({ order_id: f.order_id, kind: f.kind, action, days }, { onSuccess: () => toast(done), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  const when = f.kind === "pickup" ? `Pronta há ${days(f.since)} dias` : `Entregue em ${fmtDate(f.since)}`;

  return (
    <li className={s.fuItem}>
      <div className={s.visitHead}>
        <strong>{f.customer_name}</strong>
        <Link to={{ search: `?pedido=${f.order_id}` }} onClick={onOpen}>#{f.number}</Link>
      </div>
      <p className={s.muted}>{[f.bike_label, when, f.last_contact_at && `avisado em ${fmtDate(f.last_contact_at)}`].filter(Boolean).join(" · ")}</p>
      {f.recommendations.length > 0 && (
        <ul className={s.recs}>
          {f.recommendations.map((r, i) => (
            <li key={i}><span className={s.recDot} data-level={r.level} aria-hidden="true" /><span>{r.text}</span></li>
          ))}
        </ul>
      )}
      <div className={s.actions}>
        <a className={buttonClass({ variant: "dark", size: "sm" })} href={waLink(f.customer_phone, message(f))} target="_blank" rel="noopener">
          <Icon name="whatsapp" size={16} />Chamar no WhatsApp
        </a>
        <Button variant="outline" size="sm" icon="check" disabled={rec.isPending} onClick={() => act("contacted", "Marcado como avisado.")}>Avisei</Button>
        {f.kind !== "pickup" && (
          <>
            <Button variant="link" size="sm" disabled={rec.isPending} onClick={() => act("snoozed", "Adiado por 30 dias.", 30)}>Adiar 30 dias</Button>
            <Button variant="link" size="sm" disabled={rec.isPending} onClick={() => act("dismissed", "Lembrete descartado.")}>Descartar</Button>
          </>
        )}
      </div>
    </li>
  );
}

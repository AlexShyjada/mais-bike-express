/**
 * Pedidos por etapa. Celular (M3): chips escolhem a etapa e a lista mostra só ela.
 * Tablet/desktop: quadro com todas as etapas lado a lado (densidade de Atlassian/Jira).
 * Abrir um pedido usa ?pedido=<id> na URL, então o voltar do Android fecha o detalhe.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { APPOINTMENT_KIND_LABELS, formatPhone, type OrderSummary } from "../../../shared/types";
import { fmtSlot, relTime } from "../../lib/format";
import { Chip, Dot, colorVar } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { PageHeader } from "../Shell";
import { useColumns, useOrders } from "../queries";
import { OrderSheet } from "./OrderSheet";
import s from "./Orders.module.css";

export function OrdersPage() {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());
  const orders = useOrders(q.length >= 2 ? q : "");
  const columns = useColumns();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const openId = params.get("pedido");
  const open = (id: string) => setParams((p) => { p.set("pedido", id); return p; });
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else setParams((p) => { p.delete("pedido"); return p; }, { replace: true });
  };

  const cols = columns.data ?? [];
  const list = (orders.data ?? []).filter((o) =>
    !q || q.length >= 2 || [o.number, o.customer_name, o.service_name, o.district ?? "", o.customer_phone].join(" ").toLowerCase().includes(q.replace(/^#/, ""))
  );
  const byCol = useMemo(() => {
    const m = new Map<string, OrderSummary[]>();
    for (const o of list) m.set(o.column_id, [...(m.get(o.column_id) ?? []), o]);
    return m;
  }, [list]);

  // Etapa mostrada no celular: a da URL, senão a primeira com pedidos
  const colParam = params.get("etapa");
  const mobileCol = cols.find((c) => c.id === colParam)?.id ?? cols.find((c) => byCol.get(c.id)?.length)?.id ?? cols[0]?.id;
  const setCol = (id: string) => setParams((p) => { p.set("etapa", id); return p; }, { replace: true });

  const pending = orders.isPending || columns.isPending;
  const error = orders.error ?? columns.error;

  return (
    <>
      <PageHeader title="Pedidos" text="Pedidos do site, por etapa. Toque num pedido para ver a ficha completa." />
      {pending ? (
        <div className={s.loading}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 96 }} />)}</div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => { orders.refetch(); columns.refetch(); }} />
      ) : !orders.data?.length ? (
        <EmptyState icon="board" title="Nenhum pedido ainda" text="Os pedidos feitos em /pedido aparecem aqui, na primeira etapa do quadro."
          action={<a className={s.linkBtn} href="/pedido" target="_blank" rel="noopener">Abrir o formulário <Icon name="external" size={16} /></a>} />
      ) : (
        <>
          <div className={s.toolbar}>
            <div className={s.search}>
              <Icon name="search" />
              <label className="sr-only" htmlFor="orders-q">Buscar pedidos</label>
              <input id="orders-q" type="search" placeholder="Nº, cliente, serviço ou bairro" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
            </div>
            <div className={s.chips} role="group" aria-label="Etapa">
              {cols.map((c) => (
                <Chip key={c.id} aria-pressed={c.id === mobileCol} onClick={() => setCol(c.id)}>
                  <Dot color={c.color} /> {c.name} <span className={s.count}>{byCol.get(c.id)?.length ?? 0}</span>
                </Chip>
              ))}
            </div>
          </div>

          <div className={s.board}>
            {cols.map((c) => {
              const items = byCol.get(c.id) ?? [];
              return (
                <section key={c.id} className={s.column} data-mobile-active={c.id === mobileCol || undefined} aria-labelledby={`col-${c.id}`} style={colorVar(c.color)}>
                  <h2 id={`col-${c.id}`} className={s.colHead}><Dot color={c.color} /> {c.name} <span className={s.count}>{items.length}</span></h2>
                  {items.length ? (
                    <ul className={s.cards}>
                      {items.map((o) => <OrderCard key={o.id} o={o} onOpen={() => open(o.id)} />)}
                    </ul>
                  ) : <p className={s.emptyCol}>{q ? "Nada encontrado aqui." : "Nenhum pedido nesta etapa."}</p>}
                </section>
              );
            })}
          </div>
        </>
      )}
      {openId && <OrderSheet key={openId} id={openId} onClose={close} />}
    </>
  );
}

function OrderCard({ o, onOpen }: { o: OrderSummary; onOpen: () => void }) {
  return (
    <li className={s.card}>
      <button type="button" className={s.cardBtn} onClick={onOpen}>
        <span className={s.cardTop}>
          <span className={s.num}>#{o.number}</span>
          <span className={s.when}>{relTime(o.created_at)}</span>
        </span>
        <span className={s.service}>{o.service_name || o.title}</span>
        <span className={s.customer}>{o.customer_name} · {formatPhone(o.customer_phone)}</span>
        {o.bike_label && <span className={s.customer}>{o.bike_label}</span>}
        {(o.appointment || o.district || o.image_count > 0) && (
          <span className={s.meta}>
            {o.appointment && (
              <span className={s.appt} data-status={o.appointment.status}>
                <Icon name="calendar" size={14} /> {APPOINTMENT_KIND_LABELS[o.appointment.kind]} {fmtSlot(o.appointment.starts_at)}
              </span>
            )}
            {o.district && <span>{o.district}</span>}
            {o.image_count > 0 && <span><Icon name="image" size={14} /> {o.image_count}</span>}
          </span>
        )}
      </button>
    </li>
  );
}

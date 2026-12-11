/**
 * Pedidos: uma aba por serviço, cada uma com o seu quadro (etapas próprias, editáveis em Etapas).
 * Abas: M3 "primary tabs" roláveis no celular; abas densas do Atlassian no desktop.
 * Celular: chips escolhem a etapa e a lista mostra só ela. ≥950px: quadro com arrastar e soltar.
 * URL: ?servico=<slug>&etapa=<id>&pedido=<id> (o voltar do Android fecha o detalhe).
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { OrderSummary, ServiceSummary } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { buttonClass } from "../../ui/Button";
import { Chip, Dot } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useColumns, useOrders, useServices, useUpdateOrder } from "../queries";
import { Board } from "./Board";
import { OrderSheet } from "./OrderSheet";
import s from "./Orders.module.css";

/** Aba do quadro. id null = pedidos sem serviço (não deve acontecer; usa as etapas do modelo). */
type Tab = { id: string | null; key: string; name: string; archived: boolean };

export function OrdersPage() {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());
  const orders = useOrders(q.length >= 2 ? q : "");
  const columns = useColumns();
  const services = useServices();
  const update = useUpdateOrder();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const openId = params.get("pedido");
  const open = (id: string) => setParams((p) => { p.set("pedido", id); return p; });
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else setParams((p) => { p.delete("pedido"); return p; }, { replace: true });
  };

  const list = useMemo(() => (orders.data ?? []).filter((o) =>
    !q || q.length >= 2 || [o.number, o.customer_name, o.service_name, o.district ?? "", o.customer_phone].join(" ").toLowerCase().includes(q.replace(/^#/, ""))
  ), [orders.data, q]);

  const countBy = useMemo(() => {
    const m = new Map<string | null, number>();
    for (const o of list) m.set(o.service_id, (m.get(o.service_id) ?? 0) + 1);
    return m;
  }, [list]);

  // Abas: serviços ativos na ordem do site; arquivados só enquanto ainda têm pedidos no quadro
  const tabs = useMemo<Tab[]>(() => {
    const onBoard = new Set((orders.data ?? []).map((o) => o.service_id));
    const t: Tab[] = (services.data ?? [])
      .filter((v) => !v.archived || onBoard.has(v.id))
      .map((v: ServiceSummary) => ({ id: v.id, key: v.slug, name: v.name, archived: v.archived }));
    if (onBoard.has(null)) t.push({ id: null, key: "sem-servico", name: "Sem serviço", archived: false });
    return t;
  }, [services.data, orders.data]);

  const tabParam = params.get("servico");
  const tab = tabs.find((t) => t.key === tabParam) ?? tabs[0];
  const setTab = (key: string) => setParams((p) => { p.set("servico", key); p.delete("etapa"); return p; }, { replace: true });

  const cols = useMemo(() => (columns.data ?? []).filter((c) => c.service_id === (tab?.id ?? null)), [columns.data, tab]);
  const tabOrders = useMemo(() => list.filter((o) => o.service_id === (tab?.id ?? null)), [list, tab]);
  const byCol = useMemo(() => {
    const m = new Map<string, OrderSummary[]>();
    for (const o of tabOrders) m.set(o.column_id, [...(m.get(o.column_id) ?? []), o]);
    return m;
  }, [tabOrders]);

  // Etapa mostrada no celular: a da URL, senão a primeira com pedidos
  const colParam = params.get("etapa");
  const mobileCol = cols.find((c) => c.id === colParam)?.id ?? cols.find((c) => byCol.get(c.id)?.length)?.id ?? cols[0]?.id;
  const setCol = (id: string) => setParams((p) => { p.set("etapa", id); return p; }, { replace: true });

  const pending = orders.isPending || columns.isPending || services.isPending;
  const error = orders.error ?? columns.error ?? services.error;
  const searching = q.length > 0;
  const otherHits = searching && !tabOrders.length ? tabs.filter((t) => countBy.get(t.id)) : [];

  const editStages = tab?.id ? (
    <Link to={`/columns?servico=${tab.id}`} className={buttonClass({ variant: "outline", size: "sm" })}>
      <Icon name="columns" size={18} /> Etapas deste quadro
    </Link>
  ) : undefined;

  return (
    <>
      <PageHeader title="Pedidos" text="Cada serviço tem o seu quadro de etapas. Abra um pedido para ver a ficha completa." action={editStages} />
      {pending ? (
        <div className={s.loading}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 96 }} />)}</div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => { orders.refetch(); columns.refetch(); services.refetch(); }} />
      ) : !tabs.length ? (
        <EmptyState icon="form" title="Nenhum serviço" text="Crie um serviço para ele ganhar o seu quadro de pedidos."
          action={<Link className={s.linkBtn} to="/servicos">Ir para Serviços</Link>} />
      ) : (
        <>
          <ServiceTabs tabs={tabs} current={tab!} counts={countBy} onSelect={setTab} />
          <div id="board-panel" role="tabpanel" aria-labelledby={`tab-${tab!.key}`} className={s.panel}>
            <div className={s.toolbar}>
              <div className={s.search}>
                <Icon name="search" />
                <label className="sr-only" htmlFor="orders-q">Buscar pedidos</label>
                <input id="orders-q" type="search" placeholder="Nº, cliente, telefone ou bairro" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
              </div>
              {otherHits.length > 0 && (
                <p className={s.hint} role="status">
                  Nada neste quadro. Encontrado em:{" "}
                  {otherHits.map((t, i) => (
                    <span key={t.key}>{i > 0 && ", "}<button type="button" className={s.inlineLink} onClick={() => setTab(t.key)}>{t.name} ({countBy.get(t.id)})</button></span>
                  ))}
                </p>
              )}
              <div className={s.chips} role="group" aria-label="Etapa">
                {cols.map((c) => (
                  <Chip key={c.id} aria-pressed={c.id === mobileCol} onClick={() => setCol(c.id)}>
                    <Dot color={c.color} /> {c.name} <span className={s.count}>{byCol.get(c.id)?.length ?? 0}</span>
                  </Chip>
                ))}
              </div>
            </div>

            {!orders.data?.length ? (
              <EmptyState icon="board" title="Nenhum pedido ainda" text="Os pedidos feitos em /pedido aparecem aqui, na primeira etapa do quadro do serviço."
                action={<a className={s.linkBtn} href="/pedido" target="_blank" rel="noopener">Abrir o formulário <Icon name="external" size={16} /></a>} />
            ) : (
              <Board
                key={tab!.key}
                columns={cols}
                orders={tabOrders}
                mobileCol={mobileCol}
                searching={searching}
                onOpen={open}
                onMove={(id, move) => update.mutate({ id, ...move }, { onError: (e) => toast(errorMessage(e), { type: "error" }) })}
              />
            )}
            {tab?.id && <Link to={`/columns?servico=${tab.id}`} className={s.mobileStages}><Icon name="columns" size={18} /> Etapas deste quadro</Link>}
          </div>
        </>
      )}
      {openId && <OrderSheet key={openId} id={openId} onClose={close} />}
    </>
  );
}

/** Abas com navegação por setas (WAI-ARIA tabs, ativação automática). */
function ServiceTabs({ tabs, current, counts, onSelect }: { tabs: Tab[]; current: Tab; counts: Map<string | null, number>; onSelect: (key: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Celular: a aba escolhida (ex.: vinda de um link) fica visível na faixa rolável
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("[aria-selected=true]");
    if (el && ref.current) ref.current.scrollLeft = el.offsetLeft - ref.current.clientWidth / 2 + el.clientWidth / 2;
  }, [current.key]);
  function onKey(e: KeyboardEvent) {
    const i = tabs.findIndex((t) => t.key === current.key);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length];
    onSelect(t.key);
    requestAnimationFrame(() => {
      const el = ref.current?.querySelector<HTMLElement>(`#tab-${CSS.escape(t.key)}`);
      el?.focus();
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  return (
    <div ref={ref} className={s.tabs} role="tablist" aria-label="Quadros por serviço" onKeyDown={onKey}>
      {tabs.map((t) => {
        const selected = t.key === current.key;
        const n = counts.get(t.id) ?? 0;
        return (
          <button key={t.key} id={`tab-${t.key}`} type="button" role="tab" className={s.tab} aria-selected={selected}
            aria-controls="board-panel" tabIndex={selected ? 0 : -1} data-archived={t.archived || undefined} onClick={() => onSelect(t.key)}>
            <span className={s.tabLabel}>{t.name}</span>
            <span className={s.tabCount} aria-label={`${n} ${n === 1 ? "pedido" : "pedidos"}`}>{n}</span>
          </button>
        );
      })}
    </div>
  );
}

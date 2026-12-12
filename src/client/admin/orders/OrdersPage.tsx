/**
 * Pedidos — mesma estrutura do Quadro da Papeloteca: cabeçalho (título, contagem, "Enviar formulário"),
 * abas, busca e quadro com colunas na altura da tela (sempre visíveis, mesmo vazias). FAB no celular.
 * Cada serviço tem o seu quadro: as abas escolhem qual. URL: ?servico=<slug>&pedido=<id>.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { OrderSummary } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { Button, Fab } from "../../ui/Button";
import { PageHeader } from "../Shell";
import { chipClass } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useColumns, useOrders, useServices, useUpdateOrder } from "../queries";
import { Board } from "./Board";
import { OrderSheet } from "./OrderSheet";
import { ShareSheet } from "./ShareSheet";
import s from "./Board.module.css";

type Tab = { id: string | null; key: string; name: string };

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
  const [sharing, setSharing] = useState(false);

  const openId = params.get("pedido");
  const open = (id: string) => setParams((p) => { p.set("pedido", id); return p; });
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else setParams((p) => { p.delete("pedido"); return p; }, { replace: true });
  };

  const all = orders.data ?? [];
  const list = useMemo(() => all.filter((o) =>
    !q || q.length >= 2 || [o.number, o.customer_name, o.service_name, o.district ?? "", o.customer_phone].join(" ").toLowerCase().includes(q.replace(/^#/, ""))
  ), [all, q]);

  const countBy = useMemo(() => {
    const m = new Map<string | null, number>();
    for (const o of list) m.set(o.service_id, (m.get(o.service_id) ?? 0) + 1);
    return m;
  }, [list]);

  // Quadros: serviços ativos na ordem do site; arquivados só enquanto ainda têm pedidos
  const tabs = useMemo<Tab[]>(() => {
    const onBoard = new Set(all.map((o) => o.service_id));
    const t: Tab[] = (services.data ?? []).filter((v) => !v.archived || onBoard.has(v.id)).map((v) => ({ id: v.id, key: v.slug, name: v.name }));
    if (onBoard.has(null)) t.push({ id: null, key: "sem-servico", name: "Sem serviço" });
    return t;
  }, [services.data, all]);

  const tab = tabs.find((t) => t.key === params.get("servico")) ?? tabs.find((t) => countBy.get(t.id)) ?? tabs[0];
  // Abas só para serviços com pedidos (e o aberto); os demais ficam em "Outros serviços", para não virar uma fila de 30 abas
  const shown = tabs.filter((t) => t.key === tab?.key || countBy.get(t.id));
  const others = tabs.filter((t) => !shown.includes(t));
  const setTab = (key: string) => setParams((p) => { p.set("servico", key); return p; }, { replace: true });

  const cols = useMemo(() => (columns.data ?? []).filter((c) => c.service_id === (tab?.id ?? null)), [columns.data, tab]);
  const tabOrders = useMemo<OrderSummary[]>(() => list.filter((o) => o.service_id === (tab?.id ?? null)), [list, tab]);
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of all) if (o.service_id === (tab?.id ?? null)) m.set(o.column_id, (m.get(o.column_id) ?? 0) + 1);
    return m;
  }, [all, tab]);

  const searching = q.length > 0;
  const otherHits = searching && !tabOrders.length ? tabs.filter((t) => t.key !== tab?.key && countBy.get(t.id)) : [];

  if (columns.isPending || orders.isPending || services.isPending) {
    return (
      <div style={{ padding: "0 var(--gutter)" }}>
        <Skeleton style={{ height: 56, borderRadius: 999, maxWidth: 480 }} />
        <div className="row" style={{ marginTop: 24, gap: 12, alignItems: "flex-start" }}>
          {[0, 1, 2].map((i) => <Skeleton key={i} style={{ flex: "0 0 min(86vw, 300px)", height: 320 }} />)}
        </div>
      </div>
    );
  }
  const error = orders.error ?? columns.error ?? services.error;
  if (error) return <ErrorState error={error} onRetry={() => { orders.refetch(); columns.refetch(); services.refetch(); }} />;

  const total = all.length;

  return (
    <>
      <div className={s.head}>
        <PageHeader
          title="Pedidos"
          text={`${total} ${total === 1 ? "pedido" : "pedidos"}`}
          action={<Button size="sm" icon="share" onClick={() => setSharing(true)}>Enviar formulário</Button>}
        />

        {/* Abas: um quadro por serviço (no lugar das abas Quadro/Clientes da Papeloteca) */}
        {tabs.length > 0 && (
          <nav className={s.serviceTabs} aria-label="Quadro do serviço">
            {shown.map((t) => (
              <button key={t.key} type="button" className={s.serviceTab} aria-current={t.key === tab?.key ? "page" : undefined} onClick={() => setTab(t.key)}>
                <Icon name="bike" size={18} />
                {t.name}
                <span className={s.tabBadge}>{countBy.get(t.id) ?? 0}<span className="sr-only"> pedidos</span></span>
              </button>
            ))}
            {others.length > 0 && (
              <span className={s.moreTabs}>
                <label className="sr-only" htmlFor="more-services">Outros serviços</label>
                <select id="more-services" value="" onChange={(e) => e.target.value && setTab(e.target.value)}>
                  <option value="">Outros serviços ({others.length})</option>
                  {others.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                </select>
                <Icon name="down" size={16} />
              </span>
            )}
          </nav>
        )}

        <form className={s.search} role="search" onSubmit={(e) => e.preventDefault()}>
          <Icon name="search" size={18} />
          <label className="sr-only" htmlFor="q">Buscar pedidos</label>
          <input id="q" type="search" placeholder="Buscar por pedido, cliente ou bairro" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
        </form>
      </div>

      {otherHits.length > 0 && (
        <p className={s.hint} role="status">
          Nada neste quadro. Encontrado em:{" "}
          {otherHits.map((t, i) => (
            <span key={t.key}>{i > 0 && ", "}<button type="button" className={s.inlineLink} onClick={() => setTab(t.key)}>{t.name} ({countBy.get(t.id)})</button></span>
          ))}
        </p>
      )}

      {!tab ? (
        <EmptyState icon="form" title="Nenhum serviço" text="Crie um serviço para ele ganhar o seu quadro de pedidos."
          action={<Link className={chipClass} to="/servicos">Ir para Serviços</Link>} />
      ) : cols.length === 0 ? (
        <EmptyState icon="columns" title="Nenhuma etapa" text="Crie as etapas deste serviço para começar."
          action={tab.id ? <Link className={chipClass} to={`/servicos/${tab.id}?aba=config#etapas`}>Criar etapas</Link> : undefined} />
      ) : (
        <Board
          key={tab.key}
          stagesHref={tab.id ? `/servicos/${tab.id}?aba=config#etapas` : undefined}
          columns={cols}
          orders={tabOrders}
          totals={totals}
          filtering={searching}
          onOpen={open}
          onMove={(id, move) => update.mutate({ id, ...move }, {
            onSuccess: () => { if (move.column_id) toast(`Movido para “${cols.find((c) => c.id === move.column_id)?.name}”`); },
            onError: (e) => toast(errorMessage(e), { type: "error" }),
          })}
        />
      )}

      <Fab icon="share" onClick={() => setSharing(true)}>Enviar formulário</Fab>
      {sharing && <ShareSheet onClose={() => setSharing(false)} />}
      {openId && <OrderSheet key={openId} id={openId} onClose={close} />}
    </>
  );
}

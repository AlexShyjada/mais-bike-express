/**
 * Pedidos — mesma estrutura do Quadro da Papeloteca: barra de busca + filtro em chip + "Etapas" no topo,
 * quadro de largura total logo abaixo (colunas sempre visíveis, mesmo vazias) e FAB "Enviar formulário" no celular.
 * Cada serviço tem o seu quadro: o filtro em chip escolhe qual. URL: ?servico=<slug>&pedido=<id>.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { OrderSummary } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { Fab } from "../../ui/Button";
import { chipClass, ChipSelect } from "../../ui/Chip";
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

  const tab = tabs.find((t) => t.key === params.get("servico")) ?? tabs[0];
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

  return (
    <>
      <h1 className="sr-only">Quadro de pedidos</h1>
      <div className={s.toolbar}>
        <form className={s.search} role="search" onSubmit={(e) => e.preventDefault()}>
          <Icon name="search" />
          <label className="sr-only" htmlFor="q">Buscar pedidos</label>
          <input id="q" type="search" placeholder="Nº, cliente, telefone ou bairro" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
          <span className={s.searchGo} aria-hidden="true"><Icon name="search" size={16} /></span>
        </form>
        {tab && (
          <div className={s.filters}>
            <label className="sr-only" htmlFor="service-filter">Quadro do serviço</label>
            <ChipSelect id="service-filter" value={tab.key} onChange={(e) => setTab(e.target.value)}>
              {tabs.map((t) => <option key={t.key} value={t.key}>{t.name} ({countBy.get(t.id) ?? 0})</option>)}
            </ChipSelect>
            {tab.id && <Link to={`/servicos/${tab.id}?aba=config#etapas`} className={`${chipClass} ${s.manageLink}`}><Icon name="columns" size={16} />Etapas deste quadro</Link>}
          </div>
        )}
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

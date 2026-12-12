/**
 * Pedidos — mesma estrutura do Quadro da Papeloteca: cabeçalho (título, contagem, "Enviar formulário"),
 * abas, busca e quadro com colunas na altura da tela (sempre visíveis, mesmo vazias). FAB no celular.
 * Um quadro só para a oficina (o fluxo é da OS); as abas filtram por serviço. URL: ?servico=<slug>&pedido=<id>&etapas&painel=lembretes|metricas.
 * Cabeçalho (desktop): busca, Lembretes (com a contagem do dia), Métricas e "Enviar formulário". No celular, a busca e os
 * atalhos ficam abaixo das abas e "Enviar formulário" é o FAB.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { OrderSummary } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { Button, Fab } from "../../ui/Button";
import { PageHeader } from "../Shell";
import { chipClass } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useColumns, useFollowUps, useOrders, useReturns, useServices, useUpdateOrder } from "../queries";
import { CustomersView, FollowUpsSheet } from "./FollowUps";
import { MetricsSheet } from "./Metrics";
import { Board } from "./Board";
import { OrderSheet } from "./OrderSheet";
import { ShareSheet } from "./ShareSheet";
import { StagesSheet } from "../services/Stages";
import s from "./Board.module.css";

type Tab = { id: string | null; key: string; name: string };
const ALL: Tab = { id: null, key: "todos", name: "Todos" };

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
  const followUps = useFollowUps();
  const due = followUps.data?.length ?? 0;
  const panel = params.get("painel");
  const setPanel = (v: "lembretes" | "metricas" | null) => setParams((p) => { if (v) p.set("painel", v); else p.delete("painel"); return p; }, { replace: !v });

  const openId = params.get("pedido");
  const open = (id: string) => setParams((p) => { p.set("pedido", id); return p; });
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else setParams((p) => { p.delete("pedido"); return p; }, { replace: true });
  };
  const editingStages = params.has("etapas");
  const setEditingStages = (on: boolean) => setParams((p) => { if (on) p.set("etapas", "1"); else p.delete("etapas"); return p; }, { replace: !on });

  const all = orders.data ?? [];
  const list = useMemo(() => all.filter((o) =>
    !q || q.length >= 2 || [o.number, o.customer_name, o.service_name, o.district ?? "", o.customer_phone].join(" ").toLowerCase().includes(q.replace(/^#/, ""))
  ), [all, q]);

  // Quantos pedidos têm cada serviço (uma OS com dois serviços conta nos dois filtros)
  const countBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of list) for (const id of new Set(o.service_ids)) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [list]);

  // Um quadro só para a oficina; as abas filtram por serviço (serviços ativos na ordem do site, arquivados só se ainda têm pedidos)
  const tabs = useMemo<Tab[]>(() => {
    const onBoard = new Set(all.flatMap((o) => o.service_ids));
    return [ALL, ...(services.data ?? []).filter((v) => !v.archived || onBoard.has(v.id)).map((v) => ({ id: v.id, key: v.slug, name: v.name }))];
  }, [services.data, all]);

  // Aba "Retornos": clientes com item marcado Atenção/Urgente que precisam voltar para revisar
  const returns = useReturns();
  // Abas: Geral (o quadro) e Clientes (?aba=clientes; ?clientes=todos troca a visão). ?servico= é o filtro do quadro.
  const returning = params.get("aba") === "clientes";
  const customersView = params.get("clientes") === "todos" ? "todos" : "voltar";
  const setAba = (aba: "geral" | "clientes") => setParams((p) => { if (aba === "geral") { p.delete("aba"); p.delete("clientes"); } else p.set("aba", "clientes"); return p; }, { replace: true });
  const setCustomersView = (v: "voltar" | "todos") => setParams((p) => { if (v === "todos") p.set("clientes", "todos"); else p.delete("clientes"); return p; }, { replace: true });
  const lateReturns = (returns.data ?? []).filter((r) => r.due_at != null && r.due_at <= Date.now()).length;
  const tab = tabs.find((t) => t.key === params.get("servico")) ?? ALL;
  const setTab = (key: string) => setParams((p) => { if (key === ALL.key) p.delete("servico"); else p.set("servico", key); return p; }, { replace: true });

  const cols = columns.data ?? [];
  const matches = (o: OrderSummary) => !tab.id || o.service_ids.includes(tab.id);
  const tabOrders = useMemo<OrderSummary[]>(() => list.filter(matches), [list, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of all) if (matches(o)) m.set(o.column_id, (m.get(o.column_id) ?? 0) + 1);
    return m;
  }, [all, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const searching = q.length > 0;
  const otherHits = !returning && searching && !tabOrders.length && tab.id ? [ALL] : [];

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

  // Filtro de serviço + busca + Lembretes + Métricas: no cabeçalho, à esquerda de "Enviar formulário" (desktop); abaixo das abas (celular)
  const tools = (inputId: string) => (
    <>
      <form className={s.search} role="search" onSubmit={(e) => e.preventDefault()}>
        <Icon name="search" size={18} />
        <label className="sr-only" htmlFor={inputId}>Buscar pedidos</label>
        <input id={inputId} type="search" placeholder="Buscar por pedido, cliente ou bairro" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
      </form>
      <button type="button" className={s.toolBtn} onClick={() => setPanel("lembretes")} title="Lembretes"
        aria-label={`Lembretes${due ? `: ${due} para hoje` : ""}`}>
        <Icon name="bell" size={18} /><span className={s.toolText}>Lembretes</span>
        {due > 0 && <span className={s.toolBadge} aria-hidden="true">{due}</span>}
      </button>
      <button type="button" className={s.toolBtn} onClick={() => setPanel("metricas")} aria-label="Métricas" title="Métricas">
        <Icon name="chart" size={18} /><span className={s.toolText}>Métricas</span>
      </button>
    </>
  );

  // Filtro por serviço: o único jeito de filtrar o quadro por serviço (as abas não listam serviços)
  const serviceFilter = (id: string) => (
<span className={`${s.serviceFilter} ${tab.id ? s.serviceFilterOn : ""}`}>
                <Icon name="bike" size={16} />
                <label className="sr-only" htmlFor={id}>Filtrar por serviço</label>
                <select id={id} value={tab.key} onChange={(e) => setTab(e.target.value)}>
                  <option value={ALL.key}>Todos os serviços</option>
                  {tabs.filter((x) => x !== ALL).map((x) => <option key={x.key} value={x.key}>{x.name} ({countBy.get(x.id!) ?? 0})</option>)}
                </select>
                <Icon name="down" size={16} />
              </span>
  );

  return (
    <>
      <div className={s.head}>
        <PageHeader
          title="Pedidos"
          text={`${total} ${total === 1 ? "pedido" : "pedidos"}`}
          action={
            <div className={s.headActions}>
              {!returning && <span className={s.filterDesktop}>{serviceFilter("service-filter")}</span>}
              {tools("q")}
              <Button size="sm" icon="share" onClick={() => setSharing(true)}>Enviar formulário</Button>
            </div>
          }
        />

        {/* Abas: Geral (o quadro) e Clientes; o filtro de serviço fica no cabeçalho, à esquerda da busca. Dashboard entra aqui no futuro. */}
        {tabs.length > 0 && (
          <nav className={s.serviceTabs} aria-label="Visões de pedidos">
            <button type="button" className={s.serviceTab} aria-current={!returning ? "page" : undefined} onClick={() => setAba("geral")}>
              <Icon name="columns" size={18} />
              Geral
              <span className={s.tabBadge}>{tabOrders.length}<span className="sr-only"> pedidos</span></span>
            </button>
            <button type="button" className={s.serviceTab} aria-current={returning ? "page" : undefined} onClick={() => setAba("clientes")}
              title="Clientes: quem precisa voltar para revisar e há quanto tempo cada um está sem serviço">
              <Icon name="user" size={18} />
              Clientes
              <span className={`${s.tabBadge} ${lateReturns ? s.tabBadgeAlert : ""}`}>{returns.data?.length ?? 0}<span className="sr-only"> precisam voltar{lateReturns ? `, ${lateReturns} atrasados` : ""}</span></span>
            </button>
          </nav>
        )}

        {/* Celular: busca e atalhos abaixo das abas (no desktop ficam no cabeçalho) */}
        <div className={`${s.searchRow} ${s.searchRowMobile}`}>{tools("q-mobile")}</div>
        {!returning && <div className={s.filterMobile}>{serviceFilter("service-filter-mobile")}</div>}
      </div>

      {otherHits.length > 0 && (
        <p className={s.hint} role="status">
          Nada com o filtro “{tab.name}”.{" "}
          {list.length > 0 && <button type="button" className={s.inlineLink} onClick={() => setTab(ALL.key)}>Ver em todos os serviços ({list.length})</button>}
        </p>
      )}

      {returning ? (
        <CustomersView view={customersView} query={query} onView={setCustomersView} onOpen={open} />
      ) : cols.length === 0 ? (
        <EmptyState icon="columns" title="Nenhuma etapa" text="Crie as etapas do quadro da oficina para começar."
          action={<button type="button" className={chipClass} onClick={() => setEditingStages(true)}>Criar etapas</button>} />
      ) : (
        <Board
          columns={cols}
          orders={tabOrders}
          totals={totals}
          filtering={searching || !!tab.id}
          onEditStages={() => setEditingStages(true)}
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
      {editingStages && <StagesSheet onClose={() => setEditingStages(false)} />}
      {panel === "lembretes" && <FollowUpsSheet onClose={() => setPanel(null)} />}
      {panel === "metricas" && <MetricsSheet onClose={() => setPanel(null)} />}
    </>
  );
}

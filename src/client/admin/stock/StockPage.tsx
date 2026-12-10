import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { type StockItem, type StockKind, STOCK_KIND_LABELS, stockMetrics } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { fmtInt, fmtMoney, plural } from "../../lib/format";
import { Button, Fab } from "../../ui/Button";
import { Badge, Chip } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { stockPhotoUrl, useStock, useStockUse } from "../queries";
import { StockSheet } from "./StockSheet";
import s from "./Stock.module.css";

type Filter = "all" | StockKind | "low";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "supply", label: "Insumos" },
  { id: "durable", label: "Bens duráveis" },
  { id: "low", label: "Acabando" },
];

export function StockPage() {
  const stock = useStock();
  const use = useStockUse();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim().toLowerCase());

  // Item aberto na URL (?item=<id> ou ?item=novo): o "voltar" do Android fecha a edição
  const openId = params.get("item");
  const open = (id: string) => setParams((p) => { p.set("item", id); return p; });
  const close = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else setParams((p) => { p.delete("item"); return p; }, { replace: true });
  };

  const items = stock.data ?? [];
  const totals = useMemo(() => {
    let value = 0;
    let low = 0;
    for (const i of items) {
      const m = stockMetrics(i);
      value += m.value;
      if (m.low) low++;
    }
    return { value, low };
  }, [items]);

  const visible = items.filter((i) => {
    if (filter === "low" ? !stockMetrics(i).low : filter !== "all" && i.kind !== filter) return false;
    return !q || i.name.toLowerCase().includes(q);
  });

  function registerUse(item: StockItem) {
    use.mutate({ id: item.id, delta: 1 }, {
      onSuccess: (saved) => {
        const m = stockMetrics(saved);
        const msg = saved.kind === "supply"
          ? `${saved.name}: restam ${fmtInt(m.remaining)}`
          : m.remaining === 0 ? `${saved.name} já se pagou` : `${saved.name}: faltam ${plural(m.remaining, "uso", "usos")} para se pagar`;
        toast(msg, { action: { label: "Desfazer", onClick: () => use.mutate({ id: item.id, delta: -1 }) } });
      },
      onError: (e) => toast(errorMessage(e), { type: "error" }),
    });
  }

  const newButton = <Button icon="plus" onClick={() => open("novo")}>Novo item</Button>;
  const editing = openId && openId !== "novo" ? items.find((i) => i.id === openId) : undefined;

  return (
    <>
      <PageHeader title="Estoque" text="Insumos e bens duráveis, com o custo de cada uso para montar o orçamento." action={newButton} />

      {stock.isPending ? (
        <div className={s.list}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 112 }} />)}</div>
      ) : stock.isError ? (
        <ErrorState error={stock.error} onRetry={() => stock.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="box"
          title="Estoque vazio"
          text="Cadastre papéis, tintas e equipamentos para saber quanto cada pedido custa."
          action={newButton}
        />
      ) : (
        <>
          <dl className={s.stats}>
            <div>
              <dt>Valor em estoque</dt>
              <dd>{fmtMoney(totals.value)}</dd>
            </div>
            <div>
              <dt>Itens</dt>
              <dd>{fmtInt(items.length)}</dd>
            </div>
            <div data-alert={totals.low > 0 || undefined}>
              <dt>Acabando</dt>
              <dd>{fmtInt(totals.low)}</dd>
            </div>
          </dl>

          <div className={s.toolbar}>
            <div className={s.search}>
              <Icon name="search" />
              <label className="sr-only" htmlFor="stock-q">Buscar no estoque</label>
              <input id="stock-q" type="search" placeholder="Buscar item" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" enterKeyHint="search" />
            </div>
            <div className={s.filters} role="group" aria-label="Filtrar itens">
              {FILTERS.map((f) => (
                <Chip key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {filter === f.id && <Icon name="check" size={16} />}
                  {f.label}
                </Chip>
              ))}
            </div>
          </div>

          {visible.length === 0 ? (
            <p className={s.none}>Nenhum item encontrado.</p>
          ) : (
            <ul className={s.list}>
              {visible.map((i) => (
                <StockCard key={i.id} item={i} onOpen={() => open(i.id)} onUse={() => registerUse(i)} busy={use.isPending && use.variables?.id === i.id} />
              ))}
            </ul>
          )}
        </>
      )}

      <Fab icon="plus" onClick={() => open("novo")}>Novo item</Fab>
      {openId && (openId === "novo" || editing) && <StockSheet key={openId} item={editing} onClose={close} />}
    </>
  );
}

function StockCard({ item, onOpen, onUse, busy }: { item: StockItem; onOpen: () => void; onUse: () => void; busy: boolean }) {
  const m = stockMetrics(item);
  const photo = stockPhotoUrl(item);
  const supply = item.kind === "supply";
  const paidOff = !supply && m.remaining === 0;
  const empty = supply && m.remaining === 0;

  return (
    <li className={s.card}>
      <div className={s.thumb} aria-hidden="true">
        {photo ? <img src={photo} alt="" loading="lazy" decoding="async" /> : <Icon name="box" size={28} />}
      </div>

      <div className={s.info}>
        <h2 className={s.name}>
          {/* O botão cobre o card inteiro (alvo grande); o "+1 uso" fica por cima */}
          <button type="button" className={s.open} onClick={onOpen}>{item.name}</button>
        </h2>
        <div className={s.badges}>
          <Badge>{STOCK_KIND_LABELS[item.kind]}</Badge>
          {m.low && !empty && <span className={s.warn}>Acabando</span>}
          {empty && <span className={s.warn}>Acabou</span>}
          {paidOff && <Badge tone="success"><Icon name="check" size={12} />Já se pagou</Badge>}
        </div>

        <div
          className={s.meter}
          data-tone={supply ? (m.low ? "low" : "ok") : paidOff ? "done" : "pay"}
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(m.ratio * 100)}
          aria-label={supply ? "Quanto ainda resta" : "Quanto já se pagou"}
        >
          <span style={{ width: `${m.ratio * 100}%` }} />
        </div>

        <p className={s.line}>
          {supply ? (
            <><strong>{fmtInt(m.remaining)}</strong> de {fmtInt(item.quantity)} restantes</>
          ) : (
            <>
              {paidOff
                ? <><strong>{fmtInt(item.used)}</strong> usos · se pagou em {fmtInt(item.payback_uses ?? 0)}</>
                : <><strong>{fmtInt(item.used)}</strong> de {fmtInt(item.payback_uses ?? 0)} usos para se pagar</>}
              {item.quantity > 1 && <> · {fmtInt(item.quantity)} unid.</>}
            </>
          )}
        </p>
        <p className={s.cost}>
          {fmtMoney(m.unitCost)} {supply ? "por unidade" : "por uso"}
        </p>
      </div>

      <button
        type="button"
        className={s.useBtn}
        onClick={onUse}
        disabled={busy || empty}
        aria-label={`Registrar ${supply ? "uso de 1 unidade" : "1 uso"} de ${item.name}`}
      >
        <Icon name="plus" size={18} />
        <span>{supply ? "Usar 1" : "1 uso"}</span>
      </button>
    </li>
  );
}

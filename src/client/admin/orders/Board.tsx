/**
 * Quadro de um serviço — mesma estrutura do quadro da Papeloteca:
 * celular: abas M3 por etapa + colunas lado a lado com rolagem por "snap" (toque longo arrasta);
 * desktop: colunas de 300px roláveis na horizontal, arrastar com mouse ou teclado
 * (Espaço pega/solta, setas movem, Esc cancela; Enter abre o pedido).
 */
import { forwardRef, useEffect, useMemo, useRef, useState, type HTMLAttributes } from "react";
import {
  type Announcements, type CollisionDetection, closestCorners, DndContext, type DragEndEvent, type DragOverEvent,
  DragOverlay, type DragStartEvent, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useDroppable, useSensor, useSensors,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import { APPOINTMENT_KIND_LABELS, BIKE_KIND_LABELS, type Column, type ColumnColor, type OrderSummary } from "../../../shared/types";
import { fmtDateTime, fmtSlot, relTime } from "../../lib/format";
import { colorVar, Dot } from "../../ui/Chip";
import { Icon } from "../../ui/Icon";
import s from "./Board.module.css";

type Items = Record<string, string[]>;

interface Props {
  columns: Column[];
  /** Pedidos do serviço já filtrados pela busca, na ordem do quadro. */
  orders: OrderSummary[];
  /** Total por etapa sem filtro (para "2 de 5"). */
  totals: Map<string, number>;
  filtering: boolean;
  onOpen: (id: string) => void;
  /** Soltou o cartão: nova etapa (se mudou) e posição entre os vizinhos */
  onMove: (id: string, move: { column_id?: string; position: number }) => void;
  /** Link "Editar etapas" no menu "…" de cada coluna */
  onEditStages?: () => void;
}

// Colisão: primeiro onde o ponteiro está (bom para colunas vazias), senão o canto mais próximo (teclado)
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : closestCorners(args);
};

export function Board({ columns, orders, totals, filtering, onOpen, onMove, onEditStages }: Props) {
  const boardRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [activeCol, setActiveCol] = useState<string | undefined>(columns[0]?.id);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragItems, setDragItems] = useState<Items | null>(null);
  const origin = useRef<string | null>(null);
  const justDragged = useRef(false);
  const keyboardDrag = useRef(false);

  const baseItems = useMemo<Items>(() => {
    const m: Items = Object.fromEntries(columns.map((c) => [c.id, []]));
    for (const o of orders) m[o.column_id]?.push(o.id);
    return m;
  }, [columns, orders]);
  const items = dragItems ?? baseItems;
  const byId = useMemo(() => new Map(orders.map((x) => [x.id, x])), [orders]);
  const colById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Toque longo levanta o cartão (gesto do Android); deslizar rápido continua rolando o quadro
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    })
  );

  const findContainer = (id: string, from: Items = items) => (id in from ? id : Object.keys(from).find((k) => from[k].includes(id)));

  // Aba ativa acompanha a coluna visível (celular)
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && setActiveCol((en.target as HTMLElement).dataset.col)),
      { root: board, threshold: 0.6 }
    );
    board.querySelectorAll("[data-col]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [columns]);

  useEffect(() => {
    tabsRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [activeCol]);

  const label = (id: string) => { const o = byId.get(id); return o ? `Pedido ${o.number}, ${o.customer_name}` : colById.get(id)?.name ?? ""; };
  const where = (id?: string | number) => {
    if (id == null) return "";
    const col = findContainer(String(id));
    if (!col) return "";
    return `etapa ${colById.get(col)?.name}, posição ${items[col].indexOf(String(id)) + 1 || items[col].length} de ${items[col].length}`;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${label(String(active.id))} levantado. ${where(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${label(String(active.id))} movido para ${where(active.id)}.` : "Fora de uma etapa."),
    onDragEnd: ({ active, over }) => (over ? `${label(String(active.id))} solto na ${where(active.id)}.` : "Movimento cancelado."),
    onDragCancel: ({ active }) => `Movimento cancelado. ${label(String(active.id))} voltou ao lugar.`,
  };

  function onDragStart({ active, activatorEvent }: DragStartEvent) {
    keyboardDrag.current = activatorEvent instanceof KeyboardEvent;
    setActiveId(String(active.id));
    origin.current = findContainer(String(active.id), baseItems) ?? null;
    setDragItems(baseItems);
    navigator.vibrate?.(10); // retorno tátil no Android
  }

  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    setDragItems((prev) => {
      const cur = prev ?? baseItems;
      const from = findContainer(String(active.id), cur);
      const to = findContainer(String(over.id), cur);
      if (!from || !to || from === to) return prev;
      const toList = [...cur[to]];
      const overIndex = toList.indexOf(String(over.id));
      toList.splice(overIndex >= 0 ? overIndex : toList.length, 0, String(active.id));
      return { ...cur, [from]: cur[from].filter((x) => x !== active.id), [to]: toList };
    });
  }

  function finish(id?: string, to?: string) {
    // No teclado, devolve o foco ao cartão na nova etapa (Enter abre o detalhe)
    if (keyboardDrag.current && id) {
      const until = performance.now() + 1000;
      const tryFocus = () => {
        const el = document.querySelector<HTMLElement>(`[data-sub-id="${CSS.escape(id)}"]`);
        const inPlace = el && (!to || el.closest(`[data-col="${CSS.escape(to)}"]`));
        const lost = document.activeElement === document.body || !document.activeElement?.isConnected;
        if (inPlace && lost) return el.focus();
        if (inPlace && !lost) return;
        if (performance.now() < until) requestAnimationFrame(tryFocus);
      };
      requestAnimationFrame(tryFocus);
    }
    setActiveId(null);
    setDragItems(null);
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 150);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const id = String(active.id);
    const to = over ? findContainer(String(over.id)) : undefined;
    if (!to) return finish(id);
    let list = items[to];
    const from = list.indexOf(id);
    const overIndex = over && !(String(over.id) in items) ? list.indexOf(String(over.id)) : list.length - 1;
    if (from >= 0 && overIndex >= 0 && from !== overIndex) list = arrayMove(list, from, overIndex);
    const index = list.indexOf(id);
    const changedCol = to !== origin.current;
    finish(id, to);
    if (!changedCol && baseItems[to].indexOf(id) === index) return;
    // Posição: média entre os vizinhos (não renumera a etapa inteira)
    const pos = (x: string | undefined) => (x ? byId.get(x)?.position : undefined);
    const prev = pos(list[index - 1]);
    const next = pos(list[index + 1]);
    const position = prev !== undefined && next !== undefined ? (prev + next) / 2 : prev !== undefined ? prev + 1 : next !== undefined ? next - 1 : 0;
    onMove(id, { ...(changedCol && { column_id: to }), position });
  }

  const active = activeId ? byId.get(activeId) : null;

  return (
    <>
      {/* Abas M3: atalho para cada etapa no celular */}
      <div className={s.tabs} ref={tabsRef} role="navigation" aria-label="Ir para etapa">
        {columns.map((c) => (
          <button key={c.id} type="button" className={s.tab} aria-current={activeCol === c.id}
            onClick={() => boardRef.current?.querySelector(`[data-col="${c.id}"]`)?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" })}>
            {c.name}
            <span className={s.tabCount}>{items[c.id]?.length ?? 0}</span>
          </button>
        ))}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={({ active }) => finish(String(active.id))}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable: "Enter abre o pedido. Para mover, pressione Espaço, use as setas para mudar de posição ou de etapa e Espaço de novo para soltar. Esc cancela. No celular, toque e segure para arrastar.",
          },
        }}
      >
        <div className={s.board} ref={boardRef} data-dragging={!!activeId} aria-label="Quadro de pedidos">
          {columns.map((c) => (
            <BoardColumn key={c.id} column={c} ids={items[c.id] ?? []} total={totals.get(c.id) ?? 0} filtering={filtering} byId={byId} onEditStages={onEditStages}
              onOpen={(id) => !justDragged.current && onOpen(id)} />
          ))}
        </div>
        <DragOverlay dropAnimation={{ duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
          {active ? <CardView o={active} color={colById.get(findContainer(active.id) ?? active.column_id)?.color ?? "gray"} overlay /> : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}

function BoardColumn({ column, ids, total, filtering, byId, onOpen, onEditStages }: {
  column: Column; ids: string[]; total: number; filtering: boolean; byId: Map<string, OrderSummary>; onOpen: (id: string) => void; onEditStages?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const count = filtering ? `${ids.length} de ${total}` : String(ids.length);
  const headingId = `col-${column.id}`;
  return (
    <section className={s.column} data-col={column.id} style={colorVar(column.color)} aria-labelledby={headingId}>
      <header className={s.columnHead}>
        <Dot color={column.color} />
        <h2 className={s.columnName} id={headingId}>{column.name}</h2>
        <span className={s.columnCount}>{count}<span className="sr-only"> pedidos</span></span>
        {onEditStages && <ColumnMenu name={column.name} onEditStages={onEditStages} />}
      </header>
      <SortableContext id={column.id} items={ids} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className={s.list} data-over={isOver} role="list">
          {ids.length === 0 && <li className={s.empty}>{filtering ? "Nenhum resultado nesta etapa" : "Nenhum pedido nesta etapa"}</li>}
          {ids.map((id) => {
            const o = byId.get(id);
            return o ? <SortableCard key={id} o={o} color={column.color} columnName={column.name} contact={column.role === "contact"} awaiting={column.role === "awaiting_bike"} onOpen={onOpen} /> : null;
          })}
        </ul>
      </SortableContext>
    </section>
  );
}

type ViewProps = HTMLAttributes<HTMLDivElement> & { o: OrderSummary; color: ColumnColor; overlay?: boolean; contact?: boolean; awaiting?: boolean };

const KIND_NAMES = new Set(Object.values(BIKE_KIND_LABELS));
/** Bike que diz algo: marca e modelo ("MTB Caloi Explorer"). Só o tipo ("Outra", "Urbana") ou nada → "". */
function bikeName(label: string) {
  const name = label.split(" · ")[0].trim();
  return !name || KIND_NAMES.has(name) ? "" : name;
}
/** Sem contato há mais que isso, o cartão da etapa "analisar e contatar" fica em alerta. */
const CONTACT_LATE_MS = 2 * 3600_000;

const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

/** Cartão (Papeloteca): título, cliente com avatar, chip e data relativa. */
const CardView = forwardRef<HTMLDivElement, ViewProps>(function CardView({ o, color, overlay, contact, awaiting, className, ...rest }, ref) {
  // Título = o que identifica o pedido: a bike (marca e modelo) ou, sem ela, o cliente
  const bike = bikeName(o.bike_label);
  const late = contact && Date.now() - o.created_at > CONTACT_LATE_MS;
  const chip = o.appointment
    ? <span className={s.cardChip} data-status={o.appointment.status}><Icon name={o.appointment.kind === "service" ? "calendar" : "truck"} size={12} />{APPOINTMENT_KIND_LABELS[o.appointment.kind]} {fmtSlot(o.appointment.starts_at)}</span>
    : awaiting && o.logistics?.arrival !== "pickup" ? <span className={s.cardChip}><Icon name="bike" size={12} />Cliente traz</span>
    : o.district ? <span className={s.cardChip}>{o.district}</span> : null;
  return (
    <div ref={ref} className={[s.card, overlay && s.overlay, className].filter(Boolean).join(" ")} style={colorVar(color)} {...rest}>
      {contact && (
        <div className={s.cardContact} data-late={late || undefined}>
          <Icon name={late ? "alert" : "phone"} size={12} />{late ? `Sem contato · ${relTime(o.created_at)}` : "Pelo site · falar com o cliente"}
        </div>
      )}
      <div className={s.cardTitle}>{bike || o.customer_name}</div>
      {o.service_name && <div className={s.cardService}>{o.service_name}{o.extra_services > 0 && <span className={s.cardMore}> +{o.extra_services}<span className="sr-only"> {o.extra_services === 1 ? "serviço" : "serviços"}</span></span>}</div>}
      {bike
        ? <div className={s.cardClient}><span className={s.cardAvatar} aria-hidden="true">{initials(o.customer_name)}</span>{o.customer_name}</div>
        : <div className={s.cardClient}><Icon name="bike" size={16} />{o.bike_label ? `${o.bike_label} · sem marca e modelo` : "Bike não informada"}</div>}
      <div className={s.meta}>
        <span className={s.cardNum}>#{o.number}</span>
        {chip}
        {o.logistics && !(o.appointment && o.appointment.kind !== "service") && (() => {
          const what = [o.logistics.arrival === "pickup" && "coleta", o.logistics.return === "delivery" && "entrega"].filter(Boolean).join(" e ");
          return <span className={s.cardPhotos} title={`Com ${what}`}><Icon name="truck" size={12} /><span className="sr-only">Com {what}</span></span>;
        })()}
        {o.checklist && o.checklist.done > 0 && (
          <span className={s.cardPhotos} data-flag={o.checklist.flagged > 0 || undefined} title={`Checklist: ${o.checklist.done} de ${o.checklist.total}${o.checklist.flagged ? `, ${o.checklist.flagged} com atenção` : ""}`}>
            <Icon name="check" size={12} />{o.checklist.done}/{o.checklist.total}<span className="sr-only"> tarefas do checklist</span>
          </span>
        )}
        {(o.payment === "paid" || o.payment === "partial") && (
          <span className={s.cardPhotos} data-paid={o.payment === "paid" || undefined} title={o.payment === "paid" ? "Pago" : "Pago em parte"}>
            <Icon name="cash" size={12} />{o.payment === "paid" ? "Pago" : "Parcial"}
          </span>
        )}
        {o.image_count > 0 && <span className={s.cardPhotos}><Icon name="image" size={12} />{o.image_count}<span className="sr-only"> fotos</span></span>}
        <span className={s.cardDate} title={fmtDateTime(o.created_at)}>{relTime(o.created_at)}</span>
      </div>
    </div>
  );
});

/** Menu "…" da coluna: atalho para as etapas do quadro da oficina. */
function ColumnMenu({ name, onEditStages }: { name: string; onEditStages: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (setOpen(false), wrap.current?.querySelector<HTMLElement>("button")?.focus());
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    wrap.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => { document.removeEventListener("click", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className={s.colMenuWrap} ref={wrap}>
      <button type="button" className={s.colMenuBtn} aria-label={`Opções da etapa ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div className={s.colMenu} role="menu">
          <button type="button" role="menuitem" className={s.colMenuItem} onClick={() => { setOpen(false); onEditStages(); }}><Icon name="columns" size={16} />Editar etapas do quadro</button>
        </div>
      )}
    </div>
  );
}

function SortableCard({ o, color, columnName, contact, awaiting, onOpen }: { o: OrderSummary; color: ColumnColor; columnName: string; contact: boolean; awaiting: boolean; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: o.id,
    attributes: { roleDescription: "pedido arrastável" },
  });
  return (
    <li ref={setNodeRef} className={isDragging ? s.placeholder : undefined} style={{ transform: DndCSS.Translate.toString(transform), transition }}>
      <CardView
        o={o}
        color={color}
        contact={contact}
        awaiting={awaiting}
        {...attributes}
        {...listeners}
        data-sub-id={o.id}
        aria-label={`Pedido ${o.number}, ${o.customer_name}${o.bike_label ? `, ${o.bike_label}` : ""}. Etapa ${columnName}.${contact ? " Falta falar com o cliente." : ""}`}
        onClick={() => onOpen(o.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); onOpen(o.id); return; }
          listeners?.onKeyDown?.(e);
        }}
      />
    </li>
  );
}

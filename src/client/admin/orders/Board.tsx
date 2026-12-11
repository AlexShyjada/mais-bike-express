/**
 * Quadro de um serviço. ≥950px: etapas lado a lado e cartões arrastáveis (mouse, toque ou
 * teclado: Espaço pega/solta, setas movem, Esc cancela; Enter continua abrindo o pedido).
 * Celular: só a etapa escolhida nos chips; mover é pela ficha do pedido.
 */
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCorners, useDroppable, useSensor, useSensors,
  type Announcements, type DragEndEvent, type DragOverEvent, type DragStartEvent, type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMemo, useRef, useState } from "react";
import { APPOINTMENT_KIND_LABELS, formatPhone, type Column, type OrderSummary } from "../../../shared/types";
import { fmtSlot, relTime } from "../../lib/format";
import { useMediaQuery } from "../../lib/pwa";
import { Dot, colorVar } from "../../ui/Chip";
import { Icon } from "../../ui/Icon";
import s from "./Orders.module.css";

type Lists = Record<string, string[]>;

export interface BoardProps {
  columns: Column[];
  orders: OrderSummary[];
  /** Etapa mostrada no celular */
  mobileCol: string | undefined;
  searching: boolean;
  onOpen: (id: string) => void;
  /** Soltou o cartão: nova etapa (se mudou) e posição entre os vizinhos */
  onMove: (id: string, move: { column_id?: string; position: number }) => void;
}

export function Board({ columns, orders, mobileCol, searching, onOpen, onMove }: BoardProps) {
  const desktop = useMediaQuery("(min-width: 950px)");
  const byId = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);
  const base = useMemo<Lists>(() => {
    const m: Lists = Object.fromEntries(columns.map((c) => [c.id, []]));
    for (const o of orders) m[o.column_id]?.push(o.id);
    return m;
  }, [columns, orders]);

  // Durante o arrasto o quadro mostra uma cópia local das listas; ao soltar, volta a seguir os dados
  const [drag, setDrag] = useState<Lists | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const origin = useRef<string | null>(null);
  const lists = drag ?? base;

  const colOf = (id: UniqueIdentifier, l: Lists = lists) => (id in l ? String(id) : Object.keys(l).find((k) => l[k].includes(String(id))));
  const colName = (id: string | undefined) => columns.find((c) => c.id === id)?.name ?? "";
  const label = (id: UniqueIdentifier) => {
    const o = byId.get(String(id));
    return o ? `Pedido ${o.number}, ${o.customer_name}` : "Pedido";
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), // clique curto continua abrindo o pedido
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  function onDragStart({ active }: DragStartEvent) {
    setActiveId(String(active.id));
    origin.current = colOf(active.id, base) ?? null;
    setDrag(base);
  }

  // Passa o cartão para outra etapa enquanto ele está sobre ela
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    setDrag((cur) => {
      const l = cur ?? base;
      const from = colOf(active.id, l);
      const to = colOf(over.id, l);
      if (!from || !to || from === to) return cur;
      const target = l[to];
      const overIndex = target.indexOf(String(over.id));
      const index = overIndex < 0 ? target.length : overIndex;
      return {
        ...l,
        [from]: l[from].filter((x) => x !== active.id),
        [to]: [...target.slice(0, index), String(active.id), ...target.slice(index)],
      };
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const id = String(active.id);
    const l = drag ?? base;
    setActiveId(null);
    setDrag(null);
    if (!over) return;
    const to = colOf(over.id, l);
    if (!to) return;
    let list = l[to];
    const from = list.indexOf(id);
    const overIndex = list.indexOf(String(over.id));
    if (from >= 0 && overIndex >= 0 && from !== overIndex) list = arrayMove(list, from, overIndex);
    const index = list.indexOf(id);
    const changedCol = to !== origin.current;
    if (!changedCol && base[to].indexOf(id) === index) return;
    // Posição: média entre os vizinhos (não renumera a etapa inteira)
    const pos = (x: string | undefined) => (x ? byId.get(x)?.position : undefined);
    const prev = pos(list[index - 1]);
    const next = pos(list[index + 1]);
    const position = prev !== undefined && next !== undefined ? (prev + next) / 2 : prev !== undefined ? prev + 1 : next !== undefined ? next - 1 : 0;
    onMove(id, { ...(changedCol && { column_id: to }), position });
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `${label(active.id)} selecionado, na etapa ${colName(origin.current ?? undefined)}.`,
    onDragOver: ({ active, over }) => (over ? `${label(active.id)} sobre a etapa ${colName(colOf(over.id))}.` : `${label(active.id)} fora do quadro.`),
    onDragEnd: ({ active, over }) => (over ? `${label(active.id)} solto na etapa ${colName(colOf(over.id))}.` : `${label(active.id)} voltou ao lugar.`),
    onDragCancel: ({ active }) => `Movimento cancelado. ${label(active.id)} voltou ao lugar.`,
  };

  const active = activeId ? byId.get(activeId) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => { setActiveId(null); setDrag(null); }}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: "Para mover o pedido, aperte Espaço. Use as setas para trocar de etapa ou de posição, Espaço para soltar e Esc para cancelar. Enter abre o pedido.",
        },
      }}
    >
      <div className={s.board} data-dragging={activeId ? "" : undefined}>
        {columns.map((c) => (
          <BoardColumn key={c.id} column={c} ids={lists[c.id] ?? []} byId={byId} draggable={desktop}
            mobileActive={c.id === mobileCol} searching={searching} onOpen={onOpen} />
        ))}
      </div>
      <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {active ? <div className={s.overlay}><CardBody o={active} /></div> : null}
      </DragOverlay>
    </DndContext>
  );
}

function BoardColumn({ column: c, ids, byId, draggable, mobileActive, searching, onOpen }: {
  column: Column; ids: string[]; byId: Map<string, OrderSummary>; draggable: boolean; mobileActive: boolean; searching: boolean; onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: c.id, disabled: !draggable });
  return (
    <section className={s.column} data-mobile-active={mobileActive || undefined} data-over={isOver || undefined}
      aria-labelledby={`col-${c.id}`} style={colorVar(c.color)}>
      <h2 id={`col-${c.id}`} className={s.colHead}><Dot color={c.color} /> {c.name} <span className={s.count}>{ids.length}</span></h2>
      <SortableContext id={c.id} items={ids} strategy={verticalListSortingStrategy} disabled={!draggable}>
        <ul ref={setNodeRef} className={s.cards}>
          {ids.map((id) => {
            const o = byId.get(id);
            return o ? <OrderCard key={id} o={o} draggable={draggable} onOpen={() => onOpen(id)} /> : null;
          })}
          {!ids.length && <li className={s.emptyCol}>{searching ? "Nada encontrado aqui." : draggable ? "Arraste pedidos para cá." : "Nenhum pedido nesta etapa."}</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

function OrderCard({ o, draggable, onOpen }: { o: OrderSummary; draggable: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: o.id, disabled: !draggable });
  return (
    <li ref={setNodeRef} className={s.card} data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" className={s.cardBtn} onClick={onOpen} {...(draggable ? { ...attributes, ...listeners } : {})}
        aria-roledescription={draggable ? "pedido arrastável" : undefined}>
        <CardBody o={o} />
      </button>
    </li>
  );
}

function CardBody({ o }: { o: OrderSummary }) {
  return (
    <>
      <span className={s.cardTop}>
        <span className={s.num}>#{o.number}</span>
        <span className={s.when}>{relTime(o.created_at)}</span>
      </span>
      <span className={s.service}>{o.customer_name}</span>
      <span className={s.customer}>{formatPhone(o.customer_phone)}</span>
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
    </>
  );
}

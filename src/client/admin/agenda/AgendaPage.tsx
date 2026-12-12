/**
 * Agenda: quem está ocupado em cada horário, por profissional.
 * Celular: faixa da semana + lista do dia por profissional (como a lista do Calendário no iOS).
 * Desktop (≥744px): grade do dia com uma coluna por profissional, ou a semana em 7 colunas.
 * Estado na URL (?agenda=, ?data=, ?ver=semana, ?pedido=) para o voltar do navegador funcionar.
 */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS, WEEKDAY_SHORT,
  type AgendaAppointment, type AgendaDay, type AgendaView, type MinRange,
} from "../../../shared/types";
import { addDaysIso, fmtDayLong, fmtDayShort, fmtMin, shopDayStart, shopToday, weekdayIso } from "../../lib/format";
import { useMediaQuery } from "../../lib/pwa";
import { Button, IconButton, buttonClass } from "../../ui/Button";
import { Chip } from "../../ui/Chip";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { PageHeader } from "../Shell";
import { OrderSheet } from "../orders/OrderSheet";
import { useAgenda, useCalendars } from "../queries";
import s from "./Agenda.module.css";

const HOUR_PX = 64;
const ACTIVE = ["requested", "confirmed", "in_progress"];
const PX = HOUR_PX / 60;

/** Segunda-feira da semana de `date` (a semana da oficina começa na segunda). */
const weekStart = (date: string) => addDaysIso(date, -((weekdayIso(date) + 6) % 7));
const localMin = (ms: number, date: string) => Math.round((ms - shopDayStart(date)) / 60_000);
const range = (a: AgendaAppointment, date: string) => ({ start: localMin(a.starts_at, date), end: localMin(a.ends_at, date) });
const apptsOn = (v: AgendaView, date: string) => v.appointments.filter((a) => { const r = range(a, date); return r.end > 0 && r.start < 24 * 60; });

function useNowMs(everyMs = 60_000) {
  const [t, setT] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), everyMs); return () => clearInterval(i); }, [everyMs]);
  return t;
}

export function AgendaPage() {
  const [params, setParams] = useSearchParams();
  const cals = useCalendars();
  const wide = useMediaQuery("(min-width: 744px)");
  const today = shopToday();
  const date = params.get("data") ?? today;
  const week = wide && params.get("ver") === "semana";
  const calendar = params.get("agenda") ?? cals.data?.find((c) => /coleta/i.test(c.name))?.id ?? cals.data?.[0]?.id ?? "";
  const from = weekStart(date);
  const agenda = useAgenda(calendar, from, 7);
  const openId = params.get("pedido");

  const set = (k: string, v: string | null, push = false) =>
    setParams((p) => { if (v == null) p.delete(k); else p.set(k, v); return p; }, { replace: !push });
  const go = (n: number) => set("data", addDaysIso(date, week ? n * 7 : n));
  const open = (a: AgendaAppointment) => set("pedido", a.order_id, true);

  const day = agenda.data?.days.find((d) => d.date === date);
  const title = week ? `${fmtDayShort(from)} – ${fmtDayShort(addDaysIso(from, 6))}` : fmtDayLong(date);

  return (
    <>
      <PageHeader
        title="Agenda"
        text="Quem está ocupado em cada horário. Toque num compromisso para abrir o pedido."
        action={<Link to="/agenda/equipe" className={buttonClass({ variant: "outline", size: "sm" })}><Icon name="user" size={18} /> Equipe e escalas</Link>}
      />

      <div className={s.toolbar}>
        <div className={s.cals} role="group" aria-label="Agenda">
          {(cals.data ?? []).map((c) => (
            <Chip key={c.id} aria-pressed={c.id === calendar} onClick={() => set("agenda", c.id)}>{c.name}</Chip>
          ))}
        </div>
        <div className={s.nav}>
          <IconButton icon="left" label={week ? "Semana anterior" : "Dia anterior"} onClick={() => go(-1)} />
          <Button variant="outline" size="sm" disabled={date === today} onClick={() => set("data", null)}>Hoje</Button>
          <IconButton icon="right" label={week ? "Próxima semana" : "Próximo dia"} onClick={() => go(1)} />
          <h2 className={s.title} aria-live="polite">{title}</h2>
          {wide && (
            <div className={s.seg} role="group" aria-label="Visualização">
              <button type="button" aria-pressed={!week} onClick={() => set("ver", null)}>Dia</button>
              <button type="button" aria-pressed={week} onClick={() => set("ver", "semana")}>Semana</button>
            </div>
          )}
        </div>
        {!wide && agenda.data && (
          <div className={s.strip} role="group" aria-label="Dias da semana">
            {agenda.data.days.map((d) => {
              const n = apptsOn(agenda.data!, d.date).filter((a) => a.status !== "done").length;
              return (
                <button key={d.date} type="button" aria-pressed={d.date === date} data-today={d.date === today || undefined}
                  aria-label={`${fmtDayLong(d.date)}${n ? `, ${n} compromisso${n > 1 ? "s" : ""}` : ""}`}
                  onClick={() => set("data", d.date)}>
                  <small>{WEEKDAY_SHORT[d.weekday]}</small>
                  <strong>{+d.date.slice(8)}</strong>
                  <i aria-hidden="true" data-on={n > 0 || undefined} />
                </button>
              );
            })}
          </div>
        )}
        <Legend />
      </div>

      {agenda.isError ? (
        <ErrorState error={agenda.error} onRetry={() => agenda.refetch()} />
      ) : !agenda.data || !day ? (
        <Skeleton style={{ height: 420 }} />
      ) : week ? (
        <div className={s.week}>
          {agenda.data.days.map((d) => (
            <section key={d.date} className={s.weekDay} data-today={d.date === today || undefined} aria-label={fmtDayLong(d.date)}>
              <button type="button" className={s.weekHead} onClick={() => { set("ver", null); set("data", d.date); }}>
                <small>{WEEKDAY_SHORT[d.weekday]}</small> <strong>{+d.date.slice(8)}</strong>
              </button>
              <DayList view={agenda.data!} day={d} onOpen={open} compact />
            </section>
          ))}
        </div>
      ) : (
        <>
          {day.exception && <p className={s.banner}><Icon name="calendar" size={18} /> {day.exception}{day.hours.length ? ` · ${day.hours.map((h) => `${fmtMin(h.start)}–${fmtMin(h.end)}`).join(", ")}` : " · fechado"}</p>}
          {wide ? <DayGrid view={agenda.data} day={day} today={today} onOpen={open} /> : <DayList view={agenda.data} day={day} onOpen={open} />}
        </>
      )}

      {openId && <OrderSheet id={openId} onClose={() => set("pedido", null)} />}
    </>
  );
}

function Legend() {
  return (
    <ul className={s.legend} aria-label="Legenda">
      <li><i data-kind="pickup" /> Coleta</li>
      <li><i data-kind="delivery" /> Entrega</li>
      <li><i data-kind="service" /> Atendimento</li>
      <li><i data-status="requested" /> A confirmar</li>
    </ul>
  );
}

// ---------- Grade do dia (desktop)

function complement(shifts: MinRange[], lo: number, hi: number): MinRange[] {
  const out: MinRange[] = [];
  let cur = lo;
  for (const sh of [...shifts].sort((a, b) => a.start - b.start)) {
    if (sh.start > cur) out.push({ start: cur, end: Math.min(sh.start, hi) });
    cur = Math.max(cur, sh.end);
  }
  if (cur < hi) out.push({ start: cur, end: hi });
  return out.filter((r) => r.end > r.start);
}

function DayGrid({ view, day, today, onOpen }: { view: AgendaView; day: AgendaDay; today: string; onOpen: (a: AgendaAppointment) => void }) {
  const nowMs = useNowMs();
  const appts = apptsOn(view, day.date);
  const lanes = view.staff.map((u) => ({ ...u, info: day.staff.find((x) => x.user_id === u.id)! }));
  const orphan = appts.filter((a) => !lanes.some((l) => l.id === a.user_id));

  const edges = [
    ...day.hours.flatMap((h) => [h.start, h.end]),
    ...lanes.flatMap((l) => l.info.shifts.flatMap((x) => [x.start, x.end])),
    ...appts.flatMap((a) => { const r = range(a, day.date); return [Math.max(0, r.start), Math.min(24 * 60, r.end)]; }),
  ];
  const lo = edges.length ? Math.floor(Math.min(...edges) / 60) * 60 : 8 * 60;
  const hi = edges.length ? Math.ceil(Math.max(...edges) / 60) * 60 : 18 * 60;
  const height = (hi - lo) * PX;
  const y = (m: number) => (Math.max(lo, Math.min(hi, m)) - lo) * PX;
  const nowMin = day.date === today ? localMin(nowMs, day.date) : null;

  if (!lanes.length && !orphan.length) {
    return <p className={s.empty}>Ninguém tem escala nesta agenda. Cadastre em <Link to="/agenda/equipe">Equipe e escalas</Link>.</p>;
  }

  const Block = ({ a }: { a: AgendaAppointment }) => {
    const r = range(a, day.date);
    const other = a.calendar_id !== view.calendar_id;
    const conflict = ACTIVE.includes(a.status) && (day.staff.find((x) => x.user_id === a.user_id)?.off ?? []).some((o) => o.start < r.end && r.start < o.end);
    return (
      <button type="button" className={s.appt} data-kind={a.kind} data-status={a.status} data-other={other || undefined} data-conflict={conflict || undefined}
        style={{ top: y(r.start), height: Math.max(y(r.end) - y(r.start) - 2, 22) }} onClick={() => onOpen(a)}
        aria-label={`${APPOINTMENT_KIND_LABELS[a.kind]} das ${fmtMin(r.start)} às ${fmtMin(r.end)}, pedido ${a.order_number}, ${a.customer_name}${a.address ?? a.district ? `, ${a.address ?? a.district}` : ""}. ${APPOINTMENT_STATUS_LABELS[a.status]}`}>
        <span className={s.apptTime}>{fmtMin(r.start)}–{fmtMin(r.end)} · #{a.order_number}</span>
        <strong>{a.customer_name}</strong>
        <span className={s.apptSub}>{[conflict ? "⚠ na folga: troque o profissional" : null, a.district, other ? a.service_name : null, a.status === "requested" ? "a confirmar" : a.status !== "confirmed" ? APPOINTMENT_STATUS_LABELS[a.status].toLowerCase() : null].filter(Boolean).join(" · ")}</span>
      </button>
    );
  };

  const cols = lanes.length + (orphan.length ? 1 : 0);
  return (
    <div className={s.gridWrap}>
      <div className={s.grid} style={{ gridTemplateColumns: `56px repeat(${cols}, minmax(168px, 1fr))` }}>
        <div className={s.corner} />
        {lanes.map((l) => (
          <div key={l.id} className={s.laneHead}>
            <strong>{l.name}</strong>
            <small>{[l.info.shifts.length ? l.info.shifts.map((x) => `${fmtMin(x.start)}–${fmtMin(x.end)}`).join(", ") : "Não trabalha hoje", ...l.info.off.map((o) => `folga ${fmtMin(o.start)}–${fmtMin(o.end)}`)].join(" · ")}</small>
          </div>
        ))}
        {orphan.length > 0 && <div className={s.laneHead}><strong>Outros</strong><small>Sem escala nesta agenda</small></div>}

        <div className={s.hours} style={{ height }} aria-hidden="true">
          {Array.from({ length: (hi - lo) / 60 + 1 }, (_, i) => <span key={i} style={{ top: i * HOUR_PX }}>{fmtMin(lo + i * 60)}</span>)}
        </div>
        {lanes.map((l) => (
          <div key={l.id} className={s.lane} style={{ height, backgroundSize: `100% ${HOUR_PX}px` }}>
            {complement(l.info.shifts, lo, hi).map((r, i) => <div key={i} className={s.closed} style={{ top: y(r.start), height: y(r.end) - y(r.start) }} />)}
            {l.info.off.map((r, i) => (
              <div key={`o${i}`} className={s.off} style={{ top: y(r.start), height: y(r.end) - y(r.start) }}><span>Folga{r.reason ? ` · ${r.reason}` : ""}</span></div>
            ))}
            {appts.filter((a) => a.user_id === l.id).map((a) => <Block key={a.id} a={a} />)}
          </div>
        ))}
        {orphan.length > 0 && (
          <div className={s.lane} style={{ height, backgroundSize: `100% ${HOUR_PX}px` }}>{orphan.map((a) => <Block key={a.id} a={a} />)}</div>
        )}
        {nowMin != null && nowMin >= lo && nowMin <= hi && (
          <div className={s.now} style={{ top: y(nowMin), gridColumn: `1 / span ${cols + 1}` }} aria-hidden="true"><span>{fmtMin(nowMin)}</span></div>
        )}
      </div>
    </div>
  );
}

// ---------- Lista do dia (celular) e coluna da semana

function DayList({ view, day, onOpen, compact }: { view: AgendaView; day: AgendaDay; onOpen: (a: AgendaAppointment) => void; compact?: boolean }) {
  const appts = apptsOn(view, day.date).sort((a, b) => a.starts_at - b.starts_at);
  const name = (id: string) => view.staff.find((u) => u.id === id)?.name ?? "Outro profissional";

  const Item = ({ a, showWho }: { a: AgendaAppointment; showWho?: boolean }) => {
    const r = range(a, day.date);
    const conflict = ACTIVE.includes(a.status) && (day.staff.find((x) => x.user_id === a.user_id)?.off ?? []).some((o) => o.start < r.end && r.start < o.end);
    return (
      <li>
        <button type="button" className={s.row} data-kind={a.kind} data-status={a.status} onClick={() => onOpen(a)}>
          <span className={s.rowTime}><strong>{fmtMin(r.start)}</strong><small>{fmtMin(r.end)}</small></span>
          <span className={s.rowBar} aria-hidden="true" />
          <span className={s.rowBody}>
            <strong>{a.customer_name}</strong>
            <small>{[showWho ? `${fmtMin(r.start)}–${fmtMin(r.end)}` : null, `#${a.order_number}`, APPOINTMENT_KIND_LABELS[a.kind], a.address ?? a.district, showWho ? name(a.user_id) : null].filter(Boolean).join(" · ")}</small>
            {conflict && <em data-conflict>Na folga: troque o profissional</em>}
            {a.status !== "confirmed" && <em data-status={a.status}>{a.status === "requested" ? "A confirmar" : APPOINTMENT_STATUS_LABELS[a.status]}</em>}
          </span>
        </button>
      </li>
    );
  };

  if (compact) {
    return appts.length
      ? <ul className={s.rows} data-compact>{appts.map((a) => <Item key={a.id} a={a} showWho />)}</ul>
      : <p className={s.free}>{day.hours.length ? "Livre" : day.exception ?? "Fechado"}</p>;
  }

  if (!view.staff.length) return <p className={s.empty}>Ninguém tem escala nesta agenda. Cadastre em <Link to="/agenda/equipe">Equipe e escalas</Link>.</p>;
  const orphan = appts.filter((a) => !view.staff.some((u) => u.id === a.user_id));
  return (
    <div className={s.people}>
      {view.staff.map((u) => {
        const info = day.staff.find((x) => x.user_id === u.id)!;
        const mine = appts.filter((a) => a.user_id === u.id);
        return (
          <section key={u.id} className={s.person} aria-labelledby={`p-${u.id}`}>
            <h3 id={`p-${u.id}`}>
              {u.name}
              <small>{info.shifts.length ? info.shifts.map((x) => `${fmtMin(x.start)}–${fmtMin(x.end)}`).join(", ") : "Não trabalha hoje"}</small>
            </h3>
            {info.off.map((o, i) => <p key={i} className={s.offRow}>Folga {fmtMin(o.start)}–{fmtMin(o.end)}{o.reason ? ` · ${o.reason}` : ""}</p>)}
            {mine.length ? <ul className={s.rows}>{mine.map((a) => <Item key={a.id} a={a} />)}</ul>
              : info.shifts.length ? <p className={s.free}>Nenhum compromisso. Livre o dia todo.</p> : null}
          </section>
        );
      })}
      {orphan.length > 0 && (
        <section className={s.person}><h3>Outros<small>Sem escala nesta agenda</small></h3><ul className={s.rows}>{orphan.map((a) => <Item key={a.id} a={a} showWho />)}</ul></section>
      )}
    </div>
  );
}

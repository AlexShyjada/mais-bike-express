/**
 * Equipe e escalas: quem atende em cada agenda, em que dias e horários, folgas e feriados.
 * Os horários livres do formulário público saem daqui (escala − folgas − compromissos).
 */
import { useState } from "react";
import {
  STAFF_ROLE_LABELS, WEEKDAY_LONG, WEEKDAY_SHORT,
  type ScheduleException, type ShiftRow, type StaffMember, type StaffRole, type TeamData,
} from "../../../shared/types";
import { ApiError } from "../../lib/api";
import { fmtDayShort, fmtMin, fmtSlot, minToTime, shopMs, shopToday, timeToMin, plural } from "../../lib/format";
import { Button, Fab, IconButton } from "../../ui/Button";
import { Badge, Chip } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Switch, fieldProps } from "../../ui/Field";
import { Sheet, closeNearestDialog } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useMe, useTeam, useTeamAction } from "../queries";
import s from "./Team.module.css";

const ROLES = Object.keys(STAFF_ROLE_LABELS) as StaffRole[];
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : "Não deu para salvar. Tente de novo.");

/** Resume a escala: "Seg–Sex 8:00–18:00 · Sáb 8:00–12:00". */
function summarize(rows: ShiftRow[] = []) {
  const byDay = new Map<number, string>();
  for (const r of [...rows].sort((a, b) => a.starts_min - b.starts_min)) {
    byDay.set(r.weekday, [byDay.get(r.weekday), `${fmtMin(r.starts_min)}–${fmtMin(r.ends_min)}`].filter(Boolean).join(", "));
  }
  const order = [1, 2, 3, 4, 5, 6, 0];
  const groups: { from: number; to: number; text: string }[] = [];
  for (const d of order) {
    const text = byDay.get(d);
    if (!text) continue;
    const last = groups.at(-1);
    if (last && last.text === text && order.indexOf(last.to) === order.indexOf(d) - 1) last.to = d;
    else groups.push({ from: d, to: d, text });
  }
  if (!groups.length) return null;
  return groups.map((g) => `${WEEKDAY_SHORT[g.from]}${g.to !== g.from ? `–${WEEKDAY_SHORT[g.to]}` : ""} ${g.text}`).join(" · ");
}

export function TeamPage() {
  const team = useTeam();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [addingExc, setAddingExc] = useState(false);
  const member = team.data?.staff.find((m) => m.id === open);

  return (
    <>
      <PageHeader
        title="Equipe e escalas"
        text="Quem atende em cada agenda, em que dias e horários. O formulário do site só oferece horários em que alguém da escala está livre."
        action={<Button icon="plus" size="sm" onClick={() => setCreating(true)} className={s.desktopOnly}>Novo profissional</Button>}
      />

      {team.isError ? <ErrorState error={team.error} onRetry={() => team.refetch()} /> : !team.data ? (
        <div className={s.list}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 88 }} />)}</div>
      ) : (
        <div className={s.page}>
          <section aria-labelledby="h-staff">
            <h2 id="h-staff" className={s.h2}>Profissionais</h2>
            {!team.data.staff.length ? (
              <EmptyState icon="user" title="Ninguém cadastrado" text="Cadastre quem faz coletas e atendimentos para o formulário mostrar horários." />
            ) : (
              <ul className={s.list}>
                {team.data.staff.map((m) => (
                  <li key={m.id} className={s.item} data-inactive={!m.active || undefined}>
                    <button type="button" className={s.itemBtn} onClick={() => setOpen(m.id)}>
                      <span className={s.avatar} aria-hidden="true">{m.name.trim().charAt(0).toUpperCase()}</span>
                      <span className={s.itemBody}>
                        <span className={s.itemName}>
                          {m.name}
                          <Badge>{STAFF_ROLE_LABELS[m.role]}</Badge>
                          {!m.active && <Badge tone="off">Inativo</Badge>}
                          {m.access.status === "active" && <Badge tone="success">Acessa o painel</Badge>}
                          {m.access.status === "invited" && <Badge tone="off">Convite enviado</Badge>}
                        </span>
                        {team.data!.calendars.map((c) => {
                          const sum = summarize(m.schedules[c.id]);
                          return sum ? <span key={c.id} className={s.itemSub}><b>{c.name}:</b> {sum}</span> : null;
                        })}
                        {!Object.keys(m.schedules).length && <span className={s.itemSub}>Sem escala: não aparece em nenhuma agenda.</span>}
                        {m.time_off.length > 0 && <span className={s.itemOff}>{plural(m.time_off.length, "folga marcada", "folgas marcadas")} · próxima {fmtSlot(m.time_off[0].starts_at)}</span>}
                      </span>
                      <span className={s.chev} aria-hidden="true">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="h-exc">
            <div className={s.sectionHead}>
              <h2 id="h-exc" className={s.h2}>Feriados e horários especiais</h2>
              <Button variant="outline" size="sm" icon="plus" onClick={() => setAddingExc(true)}>Adicionar</Button>
            </div>
            <Exceptions data={team.data} />
          </section>
        </div>
      )}

      <Fab icon="plus" className={s.mobileOnly} onClick={() => setCreating(true)}>Novo profissional</Fab>

      {creating && <CreateSheet onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpen(id); }} />}
      {member && team.data && <MemberSheet key={member.id} member={member} data={team.data} onClose={() => setOpen(null)} />}
      {addingExc && team.data && <ExceptionSheet data={team.data} onClose={() => setAddingExc(false)} />}
    </>
  );
}

// ---------- Novo profissional

function CreateSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const act = useTeamAction();
  const [name, setName] = useState("");
  const [role, setRole] = useState<StaffRole>("courier");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Informe o nome.");
    act.mutate({ kind: "create", name: name.trim(), role }, { onSuccess: (r) => onCreated((r as { id: string }).id), onError: (er) => setError(errMsg(er)) });
  };
  return (
    <Sheet title="Novo profissional" variant="dialog" onClose={onClose}>
      <form className={s.form} onSubmit={submit} noValidate>
        <Field label="Nome" required error={error ?? undefined}>{(f) => <Input {...fieldProps(f)} autoFocus value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setError(null); }} />}</Field>
        <Field label="Função">{(f) => (
          <Select {...fieldProps(f)} value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
            {ROLES.map((r) => <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>)}
          </Select>
        )}</Field>
        <p className={s.note}>Depois de criar, defina em que agenda e horários a pessoa trabalha.</p>
        <div className={s.actions}>
          <Button variant="link" onClick={(e) => closeNearestDialog(e.currentTarget)}>Cancelar</Button>
          <Button type="submit" loading={act.isPending}>Criar</Button>
        </div>
      </form>
    </Sheet>
  );
}

// ---------- Ficha do profissional: dados, escala por agenda, folgas

type Week = Record<number, { start: string; end: string }[]>;
const toWeek = (rows: ShiftRow[] = []): Week => {
  const w: Week = {};
  for (let d = 0; d < 7; d++) w[d] = rows.filter((r) => r.weekday === d).sort((a, b) => a.starts_min - b.starts_min).map((r) => ({ start: minToTime(r.starts_min), end: minToTime(r.ends_min) }));
  return w;
};
const fromWeek = (w: Week): ShiftRow[] =>
  Object.entries(w).flatMap(([d, list]) => list.map((x) => ({ weekday: +d, starts_min: timeToMin(x.start), ends_min: timeToMin(x.end) })));
function weekError(w: Week): string | null {
  for (const [d, list] of Object.entries(w)) {
    for (const [i, x] of list.entries()) {
      const a = timeToMin(x.start), b = timeToMin(x.end);
      if (Number.isNaN(a) || Number.isNaN(b)) return `${WEEKDAY_LONG[+d]}: preencha início e fim.`;
      if (b <= a) return `${WEEKDAY_LONG[+d]}: o fim precisa ser depois do início.`;
      if (list.some((y, j) => j !== i && timeToMin(y.start) < b && a < timeToMin(y.end))) return `${WEEKDAY_LONG[+d]}: os turnos se sobrepõem.`;
    }
  }
  return null;
}

/** Acesso ao painel: convite por e-mail (a pessoa cria a própria senha pelo link) ou remoção do acesso. */
function AccessBlock({ member }: { member: StaffMember }) {
  const act = useTeamAction();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const [email, setEmail] = useState(member.access.email ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const status = member.access.status;

  const invite = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError("Digite um e-mail válido.");
    setBusy(true);
    try {
      const r = await act.mutateAsync({ kind: "invite", id: member.id, email: email.trim() }) as { sent: boolean; mail: boolean };
      toast(r.sent ? `Convite enviado para ${email.trim()}.` : r.mail ? "Não deu para enviar o e-mail agora. Tente de novo." : "E-mail salvo, mas o envio de e-mail ainda não está configurado.", r.sent ? undefined : { type: "error" });
    } catch (er) {
      setError(errMsg(er));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    const ok = await confirm({
      title: `Tirar o acesso de ${member.name}?`,
      message: "A pessoa sai do painel na hora, em todos os aparelhos. Dá para mandar um convite de novo depois.",
      confirmLabel: "Tirar acesso",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try { await act.mutateAsync({ kind: "revoke", id: member.id }); toast("Acesso removido."); }
    catch (er) { setError(errMsg(er)); }
    finally { setBusy(false); }
  };

  return (
    <fieldset className={s.fieldset}>
      <legend className={s.h3}>Acesso ao painel</legend>
      <p className={s.accessText}>
        {status === "active"
          ? `Entra com ${member.access.email}${member.access.last_login_at ? ` · último acesso ${fmtSlot(member.access.last_login_at)}` : ""}.`
          : status === "invited"
            ? `Convite enviado para ${member.access.email}. O link vale por 3 dias.`
            : "Sem acesso. Mande um convite: a pessoa recebe um link por e-mail e cria a própria senha."}
      </p>
      {status !== "active" && (
        <div className={s.accessRow}>
          <Field label="E-mail" error={error ?? undefined}>{(f) => (
            <Input {...fieldProps(f)} type="email" inputMode="email" autoComplete="off" value={email} maxLength={200}
              onChange={(e) => { setEmail(e.target.value); setError(null); }} />
          )}</Field>
          <Button variant="outline" icon="mail" loading={busy} onClick={invite}>{status === "invited" ? "Reenviar convite" : "Enviar convite"}</Button>
        </div>
      )}
      {status === "active" && member.id !== me?.id && (
        <div><Button variant="outline" danger loading={busy} onClick={revoke}>Tirar acesso</Button></div>
      )}
      {status === "active" && error && <p className={s.error} role="alert">{error}</p>}
    </fieldset>
  );
}

function MemberSheet({ member, data, onClose }: { member: StaffMember; data: TeamData; onClose: () => void }) {
  const act = useTeamAction();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(member.name);
  const [role, setRole] = useState(member.role);
  const [active, setActive] = useState(member.active);
  const [cal, setCal] = useState(Object.keys(member.schedules)[0] ?? data.calendars.find((c) => /coleta/i.test(c.name))?.id ?? data.calendars[0]?.id);
  const [weeks, setWeeks] = useState<Record<string, Week>>(() => Object.fromEntries(data.calendars.map((c) => [c.id, toWeek(member.schedules[c.id])])));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const week = weeks[cal!] ?? {};
  const setDay = (d: number, list: { start: string; end: string }[]) => { setWeeks({ ...weeks, [cal!]: { ...week, [d]: list } }); setError(null); };
  const changedCals = data.calendars.filter((c) => JSON.stringify(fromWeek(weeks[c.id])) !== JSON.stringify(fromWeek(toWeek(member.schedules[c.id]))));

  const save = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    if (!name.trim()) return setError("Informe o nome.");
    for (const c of changedCals) {
      const er = weekError(weeks[c.id]);
      if (er) { setCal(c.id); return setError(er); }
    }
    setSaving(true);
    try {
      let upcoming = 0;
      if (name.trim() !== member.name || role !== member.role || active !== member.active) {
        const r = await act.mutateAsync({ kind: "update", id: member.id, name: name.trim(), role, active }) as { upcoming?: number };
        upcoming = r.upcoming ?? 0;
      }
      for (const c of changedCals) await act.mutateAsync({ kind: "schedule", id: member.id, calendar_id: c.id, rows: fromWeek(weeks[c.id]) });
      toast(upcoming ? `Salvo. ${plural(upcoming, "compromisso futuro precisa", "compromissos futuros precisam")} de outro profissional.` : "Escala salva.");
      closeNearestDialog(btn);
    } catch (er) {
      setError(errMsg(er));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={member.name} onClose={onClose} footer={
      <div className={s.actions}>
        {error && <p className={s.error} role="alert">{error}</p>}
        <Button variant="link" onClick={(e) => closeNearestDialog(e.currentTarget)}>Cancelar</Button>
        <Button onClick={save} loading={saving}>Salvar</Button>
      </div>
    }>
      <div className={s.form}>
        <div className={s.grid2}>
          <Field label="Nome" required>{(f) => <Input {...fieldProps(f)} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Função">{(f) => (
            <Select {...fieldProps(f)} value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
              {ROLES.map((r) => <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>)}
            </Select>
          )}</Field>
        </div>
        <Switch label="Ativo: aparece na agenda e recebe pedidos" checked={active} onChange={(e) => setActive(e.target.checked)} />

        <AccessBlock member={member} />

        <fieldset className={s.fieldset}>
          <legend className={s.h3}>Escala semanal</legend>
          <div className={s.tabs} role="group" aria-label="Agenda">
            {data.calendars.map((c) => {
              const n = fromWeek(weeks[c.id]).length;
              return <Chip key={c.id} type="button" aria-pressed={c.id === cal} onClick={() => setCal(c.id)}>{c.name}{n ? ` · ${n} turno${n > 1 ? "s" : ""}` : ""}</Chip>;
            })}
          </div>
          <ul className={s.week}>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const list = week[d] ?? [];
              return (
                <li key={d} className={s.day} data-on={list.length > 0 || undefined}>
                  <Switch label={WEEKDAY_LONG[d]} checked={list.length > 0}
                    onChange={(e) => setDay(d, e.target.checked ? [{ start: "08:00", end: d === 6 ? "12:00" : "18:00" }] : [])} />
                  {list.length > 0 && (
                    <div className={s.shifts}>
                      {list.map((x, i) => (
                        <div key={i} className={s.shift}>
                          <Input type="time" step={1800} aria-label={`${WEEKDAY_LONG[d]}, início do turno ${i + 1}`} value={x.start}
                            onChange={(e) => setDay(d, list.map((y, j) => (j === i ? { ...y, start: e.target.value } : y)))} />
                          <span aria-hidden="true">às</span>
                          <Input type="time" step={1800} aria-label={`${WEEKDAY_LONG[d]}, fim do turno ${i + 1}`} value={x.end}
                            onChange={(e) => setDay(d, list.map((y, j) => (j === i ? { ...y, end: e.target.value } : y)))} />
                          {i > 0 && <IconButton icon="close" label={`Remover turno ${i + 1}`} onClick={() => setDay(d, list.filter((_, j) => j !== i))} />}
                        </div>
                      ))}
                      {list.length < 3 && (
                        <Button variant="link" size="sm" icon="plus" onClick={() => setDay(d, [...list, { start: "13:00", end: "18:00" }])}>Turno (ex.: depois do almoço)</Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>

        <TimeOffBlock member={member} onRemove={async (id) => {
          if (await confirm({ title: "Apagar esta folga?", message: "A pessoa volta a aparecer livre nesse período.", confirmLabel: "Apagar folga", danger: true })) {
            act.mutate({ kind: "timeoff-delete", id }, { onSuccess: () => toast("Folga apagada.") });
          }
        }} />
      </div>
    </Sheet>
  );
}

function TimeOffBlock({ member, onRemove }: { member: StaffMember; onRemove: (id: string) => void }) {
  const act = useTeamAction();
  const toast = useToast();
  const today = shopToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("12:00");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const sameDay = from === to;
    const startsAt = shopMs(from, allDay ? 0 : timeToMin(start));
    const endsAt = allDay ? shopMs(to, 24 * 60) : shopMs(sameDay ? from : to, timeToMin(end));
    if (!from || !to || Number.isNaN(startsAt) || Number.isNaN(endsAt)) return setError("Preencha as datas.");
    if (endsAt <= startsAt) return setError("O fim precisa ser depois do início.");
    act.mutate({ kind: "timeoff", id: member.id, starts_at: startsAt, ends_at: endsAt, reason: reason.trim() }, {
      onSuccess: (r) => {
        const n = (r as { conflicts: number }).conflicts;
        toast(n ? `Folga marcada. ${plural(n, "compromisso cai", "compromissos caem")} nela: troque o profissional no pedido.` : "Folga marcada.", n ? { type: "error" } : undefined);
        setReason(""); setError(null);
      },
      onError: (er) => setError(errMsg(er)),
    });
  };

  return (
    <fieldset className={s.fieldset}>
      <legend className={s.h3}>Folgas e ausências</legend>
      {member.time_off.length ? (
        <ul className={s.offList}>
          {member.time_off.map((o) => (
            <li key={o.id}>
              <span><strong>{fmtSlot(o.starts_at)}</strong> até <strong>{fmtSlot(o.ends_at)}</strong>{o.reason && <small>{o.reason}</small>}</span>
              <IconButton icon="trash" label="Apagar folga" onClick={() => onRemove(o.id)} />
            </li>
          ))}
        </ul>
      ) : <p className={s.note}>Nenhuma folga marcada.</p>}

      <div className={s.offForm}>
        <div className={s.grid2}>
          <Field label="De">{(f) => <Input {...fieldProps(f)} type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} />}</Field>
          <Field label="Até">{(f) => <Input {...fieldProps(f)} type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        <Switch label="Dia inteiro" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
        {!allDay && (
          <div className={s.grid2}>
            <Field label={from === to ? "Das" : `Início (${fmtDayShort(from)})`}>{(f) => <Input {...fieldProps(f)} type="time" step={1800} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
            <Field label={from === to ? "Até as" : `Fim (${fmtDayShort(to)})`}>{(f) => <Input {...fieldProps(f)} type="time" step={1800} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
          </div>
        )}
        <Field label="Motivo" optional>{(f) => <Input {...fieldProps(f)} value={reason} maxLength={120} placeholder="Férias, consulta, folga…" onChange={(e) => setReason(e.target.value)} />}</Field>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div><Button variant="outline" icon="plus" loading={act.isPending} onClick={add}>Marcar folga</Button></div>
      </div>
    </fieldset>
  );
}

// ---------- Feriados

function Exceptions({ data }: { data: TeamData }) {
  const act = useTeamAction();
  const confirm = useConfirm();
  const toast = useToast();
  if (!data.exceptions.length) return <p className={s.note}>Nenhum feriado ou horário especial marcado. Ex.: Natal fechado, véspera de Ano-Novo até 12:00.</p>;
  const calName = (id: string | null) => (id ? data.calendars.find((c) => c.id === id)?.name ?? "" : "Todas as agendas");
  return (
    <ul className={s.offList}>
      {data.exceptions.map((x: ScheduleException) => (
        <li key={x.id}>
          <span>
            <strong>{fmtDayShort(x.date)}</strong> · {x.opens_min == null ? "Fechado" : `${fmtMin(x.opens_min)}–${fmtMin(x.closes_min!)}`}
            <small>{[x.reason, calName(x.calendar_id)].filter(Boolean).join(" · ")}</small>
          </span>
          <IconButton icon="trash" label={`Apagar ${fmtDayShort(x.date)}`} onClick={async () => {
            if (await confirm({ title: "Apagar esta data?", message: "O dia volta a seguir o expediente normal.", confirmLabel: "Apagar", danger: true })) {
              act.mutate({ kind: "exception-delete", id: x.id }, { onSuccess: () => toast("Data apagada.") });
            }
          }} />
        </li>
      ))}
    </ul>
  );
}

function ExceptionSheet({ data, onClose }: { data: TeamData; onClose: () => void }) {
  const act = useTeamAction();
  const toast = useToast();
  const [date, setDate] = useState("");
  const [calendar, setCalendar] = useState<string>("");
  const [closed, setClosed] = useState(true);
  const [opens, setOpens] = useState("08:00");
  const [closes, setCloses] = useState("12:00");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!date) return setError("Escolha a data.");
    const o = timeToMin(opens), c = timeToMin(closes);
    if (!closed && !(c > o)) return setError("O fechamento precisa ser depois da abertura.");
    act.mutate({ kind: "exception", body: { calendar_id: calendar || null, date, opens_min: closed ? null : o, closes_min: closed ? null : c, reason: reason.trim() } }, {
      onSuccess: () => { toast("Data adicionada."); closeNearestDialog(form); },
      onError: (er) => setError(errMsg(er)),
    });
  };

  return (
    <Sheet title="Feriado ou horário especial" variant="dialog" onClose={onClose}>
      <form className={s.form} onSubmit={submit} noValidate>
        <Field label="Data" required>{(f) => <Input {...fieldProps(f)} type="date" min={shopToday()} value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} />}</Field>
        <Field label="Vale para">{(f) => (
          <Select {...fieldProps(f)} value={calendar} onChange={(e) => setCalendar(e.target.value)}>
            <option value="">Todas as agendas</option>
            {data.calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}</Field>
        <Switch label="Fechado o dia todo" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
        {!closed && (
          <div className={s.grid2}>
            <Field label="Abre">{(f) => <Input {...fieldProps(f)} type="time" step={1800} value={opens} onChange={(e) => setOpens(e.target.value)} />}</Field>
            <Field label="Fecha">{(f) => <Input {...fieldProps(f)} type="time" step={1800} value={closes} onChange={(e) => setCloses(e.target.value)} />}</Field>
          </div>
        )}
        <Field label="Motivo" optional>{(f) => <Input {...fieldProps(f)} value={reason} maxLength={120} placeholder="Natal, Dois de Julho…" onChange={(e) => setReason(e.target.value)} />}</Field>
        {error && <p className={s.error} role="alert">{error}</p>}
        <p className={s.note}>Compromissos já marcados nesse dia continuam. Confira a agenda depois.</p>
        <div className={s.actions}>
          <Button variant="link" onClick={(e) => closeNearestDialog(e.currentTarget)}>Cancelar</Button>
          <Button type="submit" loading={act.isPending}>Adicionar</Button>
        </div>
      </form>
    </Sheet>
  );
}

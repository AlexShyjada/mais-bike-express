/**
 * Equipe: cadastro de funcionários e acesso ao painel (convite, redefinição de senha, tirar acesso).
 * Só Adm Master e dono(a). Escalas e folgas continuam em Agenda › Equipe e escalas.
 *
 * Sem e-mail configurado, qualquer link pode ser copiado para mandar pelo WhatsApp.
 */
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { ADMIN_LABEL, STAFF_ROLE_LABELS, canManageTeam, type StaffMember, type StaffRole } from "../../../shared/types";
import { ApiError } from "../../lib/api";
import { fmtSlot, plural } from "../../lib/format";
import { Button, Fab } from "../../ui/Button";
import { Badge } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Switch, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet, closeNearestDialog } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { type LinkDelivery, type LinkResult, useMe, useTeam, useTeamAction } from "../queries";
import s from "./Staff.module.css";

const ROLES = Object.keys(STAFF_ROLE_LABELS) as StaffRole[];
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : "Não deu para salvar. Tente de novo.");
const roleLabel = (m: Pick<StaffMember, "admin" | "role">) => (m.admin ? ADMIN_LABEL : STAFF_ROLE_LABELS[m.role]);

type Status = { label: string; tone?: "success" | "off" };
function statusOf(m: StaffMember): Status {
  if (!m.active) return { label: "Inativo", tone: "off" };
  if (m.access.status === "active") return { label: "Acessa o painel", tone: "success" };
  if (m.access.status === "invited") return { label: "Convite pendente" };
  return { label: "Sem acesso", tone: "off" };
}

export function StaffPage() {
  const me = useMe();
  const team = useTeam();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (me && !canManageTeam(me)) {
    return (
      <>
        <PageHeader title="Equipe" />
        <EmptyState icon="lock" title="Só para Adm Master e dono(a)" text="Peça a quem gerencia a oficina para mudar seu acesso." />
      </>
    );
  }

  const staff = team.data?.staff ?? [];
  const member = staff.find((m) => m.id === open);
  const withAccess = staff.filter((m) => m.active && m.access.status === "active").length;

  return (
    <>
      <PageHeader
        title="Equipe"
        text={team.data ? `${plural(staff.length, "pessoa", "pessoas")} · ${withAccess} com acesso ao painel` : undefined}
        action={<Button icon="plus" size="sm" onClick={() => setCreating(true)} className={s.desktopOnly}>Novo funcionário</Button>}
      />

      {team.isError ? <ErrorState error={team.error} onRetry={() => team.refetch()} /> : !team.data ? (
        <div className={s.skeletons}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ height: 64 }} />)}</div>
      ) : !staff.length ? (
        <EmptyState icon="users" title="Ninguém cadastrado" text="Cadastre o dono(a) da oficina e quem trabalha com ele." action={<Button icon="plus" onClick={() => setCreating(true)}>Novo funcionário</Button>} />
      ) : (
        <div className={s.page}>
          <div className={s.table} role="table" aria-label="Funcionários">
            <div className={s.thead} role="row">
              <span role="columnheader">Nome</span>
              <span role="columnheader">Função</span>
              <span role="columnheader">Acesso ao painel</span>
              <span role="columnheader">Último acesso</span>
              <span role="columnheader"><span className="sr-only">Abrir</span></span>
            </div>
            {staff.map((m) => {
              const st = statusOf(m);
              return (
                <button key={m.id} type="button" role="row" className={s.row} data-inactive={!m.active || undefined} onClick={() => setOpen(m.id)}>
                  <span role="cell" className={s.who}>
                    <span className={s.avatar} data-admin={m.admin || undefined} aria-hidden="true">{m.name.trim().charAt(0).toUpperCase()}</span>
                    <span className={s.whoText}>
                      <strong>{m.name}{m.id === me?.id && <span className={s.you}> (você)</span>}</strong>
                      <span>{m.access.email ?? "Sem e-mail"}</span>
                      <span className={s.mobileMeta}>{roleLabel(m)} · {st.label}</span>
                    </span>
                  </span>
                  <span role="cell" className={s.cellRole}>{m.admin ? <Badge>{ADMIN_LABEL}</Badge> : STAFF_ROLE_LABELS[m.role]}</span>
                  <span role="cell" className={s.cellStatus}><Badge tone={st.tone}>{st.label}</Badge></span>
                  <span role="cell" className={s.cellLast}>{m.access.last_login_at ? fmtSlot(m.access.last_login_at) : "—"}</span>
                  <span role="cell" className={s.chev} aria-hidden="true"><Icon name="right" size={18} /></span>
                </button>
              );
            })}
          </div>
          <p className={s.footNote}>
            Escalas, folgas e feriados ficam em <Link to="/agenda/equipe">Agenda › Equipe e escalas</Link>.
          </p>
        </div>
      )}

      <Fab icon="plus" onClick={() => setCreating(true)} className={s.mobileOnly}>Novo funcionário</Fab>
      {creating && <NewMember onClose={() => setCreating(false)} onCreated={(id) => setOpen(id)} />}
      {member && <MemberSheet key={member.id} member={member} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------- Link copiado (WhatsApp)

function LinkBox({ result, name, purpose }: { result: LinkResult; name: string; purpose: "invite" | "reset" }) {
  const toast = useToast();
  if (!result.link) return null;
  const prazo = result.hours >= 24 ? plural(Math.round(result.hours / 24), "dia", "dias") : plural(result.hours, "hora", "horas");
  const first = name.trim().split(/\s+/)[0];
  const msg = purpose === "invite"
    ? `Oi, ${first}! Seu acesso ao painel da Mais Bikexpress está pronto. Crie sua senha por este link (vale ${prazo}): ${result.link}`
    : `Oi, ${first}! Use este link para criar uma senha nova no painel da Mais Bikexpress (vale ${prazo}): ${result.link}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(result.link!); toast("Link copiado."); }
    catch { toast("Não deu para copiar. Selecione o link e copie.", { type: "error" }); }
  };
  return (
    <div className={s.linkBox} role="status">
      <p className={s.linkTitle}><Icon name="link" size={18} />{purpose === "invite" ? "Link de convite" : "Link de redefinição"} · vale {prazo}, uma vez</p>
      <input className={s.linkInput} readOnly value={result.link} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
      <div className={s.linkActions}>
        <Button size="sm" icon="copy" onClick={copy}>Copiar link</Button>
        <a className={s.waBtn} href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">
          <Icon name="whatsapp" size={18} />Mandar no WhatsApp
        </a>
      </div>
      <p className={s.linkHint}>Quem tiver este link cria a senha da conta. Mande só para {first}.</p>
    </div>
  );
}

// ---------- Novo funcionário

function NewMember({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const act = useTeamAction();
  const toast = useToast();
  const me = useMe();
  const [name, setName] = useState("");
  const [role, setRole] = useState<StaffRole>("mechanic");
  const [email, setEmail] = useState("");
  const [access, setAccess] = useState<"none" | LinkDelivery>("none");
  const [errors, setErrors] = useState<{ name?: string; email?: string; form?: string }>({});
  const [result, setResult] = useState<{ id: string; r: LinkResult } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const err: typeof errors = {};
    if (!name.trim()) err.name = "Informe o nome.";
    if (access !== "none" && !isEmail(email)) err.email = "Para dar acesso, informe um e-mail válido.";
    else if (email && !isEmail(email)) err.email = "Confira o e-mail.";
    if (Object.keys(err).length) return setErrors(err);
    try {
      const r = await act.mutateAsync({ kind: "create", name: name.trim(), role, email: email.trim(), invite: access === "none" ? undefined : access }) as { id: string } & Partial<LinkResult>;
      if (access === "link" && r.link) { setResult({ id: r.id, r: r as LinkResult }); return; }
      toast(access === "email" ? (r.sent ? `Cadastrado. Convite enviado para ${email.trim()}.` : "Cadastrado, mas o e-mail não saiu. Use “Copiar link” na ficha.") : "Funcionário cadastrado.");
      closeNearestDialog(form);
    } catch (ex) {
      const f = ex instanceof ApiError ? ex.details?.fields : undefined;
      setErrors(f?.email ? { email: f.email } : { form: errMsg(ex) });
    }
  }

  if (result) {
    return (
      <Sheet title="Funcionário cadastrado" variant="dialog" onClose={() => { onClose(); onCreated(result.id); }} footer={
        <div className={s.actions}><Button onClick={(e) => closeNearestDialog(e.currentTarget)}>Concluir</Button></div>
      }>
        <p className={s.lead}>Mande o link para <strong>{name.trim()}</strong> criar a senha. Depois ele(a) entra com {email.trim()}.</p>
        <LinkBox result={result.r} name={name} purpose="invite" />
      </Sheet>
    );
  }

  return (
    <Sheet title="Novo funcionário" onClose={onClose} footer={
      <div className={s.actions}>
        {errors.form && <p className={s.error} role="alert">{errors.form}</p>}
        <Button variant="link" onClick={(e) => closeNearestDialog(e.currentTarget)}>Cancelar</Button>
        <Button type="submit" form="new-member" loading={act.isPending}>Cadastrar</Button>
      </div>
    }>
      <form id="new-member" className={s.form} onSubmit={submit} noValidate>
        <Field label="Nome" required error={errors.name}>{(f) => <Input {...fieldProps(f)} autoFocus value={name} maxLength={80} autoComplete="off" onChange={(e) => { setName(e.target.value); setErrors({}); }} />}</Field>
        <Field label="Função">{(f) => (
          <Select {...fieldProps(f)} value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
            {ROLES.map((r) => <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>)}
          </Select>
        )}</Field>
        <Field label="E-mail" optional={access === "none"} required={access !== "none"} error={errors.email} help="É o login do painel. Quem só aparece na agenda pode ficar sem.">{(f) => (
          <Input {...fieldProps(f)} type="email" inputMode="email" autoComplete="off" value={email} maxLength={200} onChange={(e) => { setEmail(e.target.value); setErrors({}); }} />
        )}</Field>
        <fieldset className={s.choices}>
          <legend className={s.legend}>Acesso ao painel</legend>
          {([
            ["none", "Sem acesso por enquanto", "Aparece na agenda e nos pedidos, mas não entra no painel."],
            ["email", "Mandar convite por e-mail", "A pessoa recebe um link e cria a própria senha."],
            ["link", "Gerar link para mandar no WhatsApp", "Você copia o link e envia. Vale 3 dias."],
          ] as const).map(([v, label, help]) => (
            <label key={v} className={s.choice}>
              <input type="radio" name="access" value={v} checked={access === v} onChange={() => { setAccess(v); setErrors({}); }} />
              <span><strong>{label}</strong><small>{help}</small></span>
            </label>
          ))}
        </fieldset>
        {me?.admin === false && role === "owner" && <p className={s.note}>O dono(a) também pode gerenciar a equipe e as senhas.</p>}
      </form>
    </Sheet>
  );
}

// ---------- Ficha do funcionário

function MemberSheet({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const act = useTeamAction();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const isMe = member.id === me?.id;
  const locked = member.admin && !me?.admin; // conta de Adm Master: só outro Adm Master altera
  const [name, setName] = useState(member.name);
  const [role, setRole] = useState(member.role);
  const [email, setEmail] = useState(member.access.email ?? "");
  const [active, setActive] = useState(member.active);
  const [errors, setErrors] = useState<{ name?: string; email?: string; form?: string }>({});
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<{ r: LinkResult; purpose: "invite" | "reset" } | null>(null);
  const status = member.access.status;
  const dirty = name.trim() !== member.name || role !== member.role || active !== member.active || email.trim() !== (member.access.email ?? "");

  const save = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    if (!name.trim()) return setErrors({ name: "Informe o nome." });
    if (email && !isEmail(email)) return setErrors({ email: "Confira o e-mail." });
    setSaving(true);
    try {
      const r = await act.mutateAsync({
        kind: "update", id: member.id, name: name.trim(), role, active,
        ...(email.trim() !== (member.access.email ?? "") && { email: email.trim() }),
      }) as { upcoming?: number };
      toast(r.upcoming ? `Salvo. ${plural(r.upcoming, "compromisso futuro precisa", "compromissos futuros precisam")} de outro profissional.` : "Alterações salvas.");
      closeNearestDialog(btn);
    } catch (ex) {
      const f = ex instanceof ApiError ? ex.details?.fields : undefined;
      setErrors(f?.email ? { email: f.email } : { form: errMsg(ex) });
    } finally {
      setSaving(false);
    }
  };

  const sendLink = async (purpose: "invite" | "reset", deliver: LinkDelivery) => {
    if (purpose === "invite" && !isEmail(email)) return setErrors({ email: "Para dar acesso, informe um e-mail válido." });
    setBusy(`${purpose}-${deliver}`);
    setErrors({});
    try {
      const r = purpose === "invite"
        ? await act.mutateAsync({ kind: "invite", id: member.id, email: email.trim(), deliver }) as LinkResult
        : await act.mutateAsync({ kind: "reset", id: member.id, deliver }) as LinkResult;
      if (deliver === "link") setLink({ r, purpose });
      else if (r.sent) toast(purpose === "invite" ? `Convite enviado para ${email.trim()}.` : `Link de redefinição enviado para ${member.access.email}.`);
      else toast(r.mail ? "O e-mail não saiu agora. Tente de novo ou copie o link." : "O envio de e-mail ainda não está configurado. Use “Copiar link”.", { type: "error" });
    } catch (ex) {
      setErrors({ form: errMsg(ex) });
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    const ok = await confirm({
      title: `Tirar o acesso de ${member.name}?`,
      message: "A pessoa sai do painel na hora, em todos os aparelhos. Ela continua na agenda e dá para mandar um convite de novo depois.",
      confirmLabel: "Tirar acesso",
      danger: true,
    });
    if (!ok) return;
    setBusy("revoke");
    try { await act.mutateAsync({ kind: "revoke", id: member.id }); setLink(null); toast("Acesso removido."); }
    catch (ex) { setErrors({ form: errMsg(ex) }); }
    finally { setBusy(null); }
  };

  return (
    <Sheet title={member.name} onClose={onClose} footer={locked ? undefined :
      <div className={s.actions}>
        {errors.form && <p className={s.error} role="alert">{errors.form}</p>}
        <Button variant="link" onClick={(e) => closeNearestDialog(e.currentTarget)}>{dirty ? "Cancelar" : "Fechar"}</Button>
        <Button onClick={save} loading={saving} disabled={!dirty}>Salvar</Button>
      </div>
    }>
      <div className={s.form}>
        {locked ? (
          <p className={s.note}><Icon name="lock" size={16} /> Conta de {ADMIN_LABEL} (plataforma). Só outro {ADMIN_LABEL} altera esta conta.</p>
        ) : (
          <>
            <div className={s.grid2}>
              <Field label="Nome" required error={errors.name}>{(f) => <Input {...fieldProps(f)} value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setErrors({}); }} />}</Field>
              {member.admin ? (
                <Field label="Função">{(f) => <Input {...fieldProps(f)} value={`${ADMIN_LABEL} (plataforma)`} readOnly />}</Field>
              ) : (
                <Field label="Função">{(f) => (
                  <Select {...fieldProps(f)} value={role} disabled={isMe} onChange={(e) => setRole(e.target.value as StaffRole)}>
                    {ROLES.map((r) => <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>)}
                  </Select>
                )}</Field>
              )}
            </div>
            <Field label="E-mail" error={errors.email} help={status === "active" ? "É o login desta pessoa no painel." : undefined}>{(f) => (
              <Input {...fieldProps(f)} type="email" inputMode="email" autoComplete="off" value={email} maxLength={200} onChange={(e) => { setEmail(e.target.value); setErrors({}); }} />
            )}</Field>
            {!isMe && !member.admin && (
              <Switch label="Ativo: aparece na agenda e pode entrar no painel" checked={active} onChange={(e) => setActive(e.target.checked)} />
            )}
          </>
        )}

        <section className={s.access} aria-labelledby="h-access">
          <div className={s.accessHead}>
            <h3 id="h-access" className={s.h3}>Acesso ao painel</h3>
            <Badge tone={statusOf(member).tone}>{statusOf(member).label}</Badge>
          </div>
          <p className={s.note}>
            {status === "active"
              ? `Entra com ${member.access.email}.${member.access.last_login_at ? ` Último acesso: ${fmtSlot(member.access.last_login_at)}.` : ""}`
              : status === "invited"
                ? `Convite enviado para ${member.access.email}, ainda sem senha criada. O link vale 3 dias.`
                : "Ainda não entra no painel. Mande um convite: a pessoa cria a própria senha pelo link."}
          </p>

          {!locked && member.active && (
            <div className={s.accessActions}>
              {status === "active" ? (
                <>
                  <Button variant="outline" size="sm" icon="mail" loading={busy === "reset-email"} onClick={() => sendLink("reset", "email")}>Enviar redefinição por e-mail</Button>
                  <Button variant="outline" size="sm" icon="link" loading={busy === "reset-link"} onClick={() => sendLink("reset", "link")}>Copiar link de redefinição</Button>
                  {!isMe && <Button variant="ghost" danger size="sm" icon="lock" loading={busy === "revoke"} onClick={revoke}>Tirar acesso</Button>}
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" icon="mail" loading={busy === "invite-email"} onClick={() => sendLink("invite", "email")}>{status === "invited" ? "Reenviar convite" : "Enviar convite por e-mail"}</Button>
                  <Button variant="outline" size="sm" icon="link" loading={busy === "invite-link"} onClick={() => sendLink("invite", "link")}>Copiar link de convite</Button>
                </>
              )}
            </div>
          )}
          {!member.active && <p className={s.note}>Reative a pessoa para liberar o acesso.</p>}
          {link && <LinkBox result={link.r} name={member.name} purpose={link.purpose} />}
          {isMe && status === "active" && <p className={s.note}>Para trocar a sua senha agora, use “Trocar senha” no menu da sua conta.</p>}
        </section>

        {!member.admin && (
          <Link className={s.scheduleLink} to="/agenda/equipe"><Icon name="calendar" size={18} />Escala e folgas na Agenda</Link>
        )}
      </div>
    </Sheet>
  );
}

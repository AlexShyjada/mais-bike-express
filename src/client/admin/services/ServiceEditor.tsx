/**
 * Editor de serviço. Tudo que se edita é o RASCUNHO; "Publicar" cria a versão nova que o site passa a usar.
 * Pedidos antigos continuam com a versão (e as perguntas) da época.
 */
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  CHOICE_TYPES, QUESTION_TYPES, QUESTION_TYPE_LABELS, SERVICE_CATEGORIES, SITE_PHOTOS,
  type Question, type QuestionType, type ServiceAdmin, type ServiceCategory, type ServiceDraftInput, type ServicePage, type ServiceVersion,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, fmtDateTime, parseMoney } from "../../lib/format";
import { Button, IconButton } from "../../ui/Button";
import { Badge } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Switch, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useCalendars, useService, useServiceAction } from "../queries";
import { StagesSection } from "./Stages";
import s from "./Services.module.css";

/** As 3 frentes do cadastro do serviço. ?aba=… fica na URL (o voltar do Android respeita). */
const TABS = [
  { id: "pagina", label: "Página" },
  { id: "perguntas", label: "Perguntas" },
  { id: "config", label: "Configurações" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const toInput = (v: ServiceVersion): ServiceDraftInput => ({
  name: v.name, description: v.description, price_from_cents: v.price_from_cents, scheduling_mode: v.scheduling_mode,
  appointment_kind: v.appointment_kind, calendar_id: v.calendar_id, duration_min: v.duration_min, slot_step_min: v.slot_step_min,
  buffer_min: v.buffer_min, min_notice_hours: v.min_notice_hours, max_days_ahead: v.max_days_ahead, questions: v.questions, page: v.page,
});

export function ServiceEditor() {
  const { id = "" } = useParams();
  const svc = useService(id);
  if (svc.isPending) return <div className={s.list}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 120 }} />)}</div>;
  if (svc.isError) return <ErrorState error={svc.error} onRetry={() => svc.refetch()} />;
  return <Editor key={svc.data.draft?.id ?? svc.data.published?.id} svc={svc.data} />;
}

function Editor({ svc }: { svc: ServiceAdmin }) {
  const base = svc.draft ?? svc.published!;
  const [d, setD] = useState<ServiceDraftInput>(() => toInput(base));
  const [price, setPrice] = useState(base.price_from_cents == null ? "" : centsToInput(base.price_from_cents));
  const [error, setError] = useState<string | null>(null);
  const action = useServiceAction();
  const calendars = useCalendars();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((x) => x.id === params.get("aba"))?.id) ?? (location.hash === "#etapas" ? "config" : "pagina");
  const setTab = (id: TabId) => setParams((p) => { p.set("aba", id); return p; }, { replace: true });

  const saved = useMemo(() => JSON.stringify(toInput(base)), [base]);
  const dirty = JSON.stringify(d) !== saved;
  const set = <K extends keyof ServiceDraftInput>(k: K, v: ServiceDraftInput[K]) => setD((x) => ({ ...x, [k]: v }));

  // Aviso ao sair com alterações não salvas
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", h);
    return () => removeEventListener("beforeunload", h);
  }, [dirty]);

  const run = (a: Parameters<typeof action.mutate>[0]["action"], msg: string, body?: ServiceDraftInput) =>
    new Promise<boolean>((resolve) =>
      action.mutate({ id: svc.id, action: a, body }, {
        onSuccess: () => { setError(null); toast(msg); resolve(true); },
        onError: (e) => { setError(errorMessage(e)); resolve(false); },
      })
    );

  const saveDraft = () => {
    const cents = price.trim() ? parseMoney(price) : null;
    if (price.trim() && cents == null) return setError("Preço inválido.");
    return run("draft", "Rascunho salvo.", { ...d, price_from_cents: cents });
  };

  const publish = async () => {
    if (dirty && !(await saveDraft())) return;
    const ok = await confirm({
      title: `Publicar ${svc.published ? `a versão ${(svc.published.version ?? 0) + 1}` : "o serviço"}?`,
      message: "O formulário do site passa a usar esta versão agora. Pedidos já feitos continuam com a versão antiga.",
      confirmLabel: "Publicar",
    });
    if (ok) await run("publish", "Publicado. O site já usa esta versão.");
  };

  const status = svc.archived ? <Badge tone="off">Arquivado</Badge>
    : svc.draft ? <Badge>Rascunho{svc.published ? ` · no ar: versão ${svc.published.version}` : " · nunca publicado"}</Badge>
    : <Badge tone="success">No ar · versão {svc.published?.version}</Badge>;

  const slot = d.scheduling_mode === "slot";

  return (
    <div className={s.editor}>
      <PageHeader title={d.name || "Serviço"} text={!svc.published ? "Ainda não aparece no site." : svc.published.published_at ? `Versão ${svc.published.version} publicada em ${fmtDateTime(svc.published.published_at)}.` : `Versão ${svc.published.version} no ar.`} />
      <div className={s.statusRow}>
        {status}
        {svc.published && !svc.archived && <a href={`/servicos/${svc.slug}`} target="_blank" rel="noopener" className={s.preview}>Ver página no site <Icon name="external" size={14} /></a>}
        {svc.published && !svc.archived && <a href={`/pedido?servico=${svc.slug}`} target="_blank" rel="noopener" className={s.preview}>Ver no formulário <Icon name="external" size={14} /></a>}
      </div>

      <div className={s.tabs} role="tablist" aria-label="Partes do cadastro">
        {TABS.map((x) => (
          <button key={x.id} id={`tab-${x.id}`} type="button" role="tab" className={s.tab} aria-selected={tab === x.id}
            aria-controls={`panel-${x.id}`} onClick={() => setTab(x.id)}>{x.label}</button>
        ))}
      </div>

      <div id="panel-pagina" role="tabpanel" aria-labelledby="tab-pagina" className={s.panel} hidden={tab !== "pagina"}>
      <section className={s.section} aria-labelledby="sec-cartao">
        <h2 id="sec-cartao">Cartão no formulário</h2>
        <Field label="Descrição" help="Aparece no cartão do serviço no formulário.">
          {(f) => <Textarea {...fieldProps(f)} rows={2} maxLength={400} value={d.description} onChange={(e) => set("description", e.target.value)} />}
        </Field>
      </section>

      <PageSection page={d.page} name={d.name} onChange={(page) => set("page", page)} />

      </div>

      <div id="panel-perguntas" role="tabpanel" aria-labelledby="tab-perguntas" className={s.panel} hidden={tab !== "perguntas"}>
      <section className={s.section} aria-labelledby="sec-perguntas">
        <h2 id="sec-perguntas">Perguntas deste serviço</h2>
        <p className={s.explain}><strong>Perguntas padrão</strong> (o formulário sempre pede): nome, WhatsApp, e-mail e os dados da bike{slot ? ", além de dia e horário" : ""}. Aqui entram só as perguntas extras deste serviço.</p>
        <QuestionsEditor questions={d.questions} onChange={(q) => set("questions", q)} />
      </section>

      </div>

      <div id="panel-config" role="tabpanel" aria-labelledby="tab-config" className={s.panel} hidden={tab !== "config"}>
      <section className={s.section} aria-labelledby="sec-basico">
        <h2 id="sec-basico">Identificação e preço</h2>
        <Field label="Nome" required>{(f) => <Input {...fieldProps(f)} value={d.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />}</Field>
        <Field label="Preço a partir de (R$)" help="Deixe vazio para “sob orçamento”.">
          {(f) => <Input {...fieldProps(f)} inputMode="decimal" placeholder="Sob orçamento" value={price} onChange={(e) => setPrice(e.target.value)} />}
        </Field>
      </section>


      <section className={s.section} aria-labelledby="sec-agenda">
        <h2 id="sec-agenda">Horário</h2>
        <Field as="fieldset" label="Como o cliente agenda">
          {() => (
            <div className={s.segmented}>
              {([["none", "Sem horário", "Cliente leva a bike na oficina"], ["slot", "Escolhe horário", "Só mostra horários com alguém livre"]] as const).map(([v, t, sub]) => (
                <label key={v} className={s.segment}>
                  <input type="radio" name="mode" checked={d.scheduling_mode === v} onChange={() => set("scheduling_mode", v)} />
                  <span><strong>{t}</strong><small>{sub}</small></span>
                </label>
              ))}
            </div>
          )}
        </Field>
        {slot && (
          <div className={s.grid2}>
            <Field label="Agenda (equipe)" required help="Quem pode atender: a escala de cada profissional define os horários.">
              {(f) => (
                <Select {...fieldProps(f)} value={d.calendar_id ?? ""} onChange={(e) => set("calendar_id", e.target.value || null)}>
                  <option value="">Escolha…</option>
                  {(calendars.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="No horário marcado…">
              {(f) => (
                <Select {...fieldProps(f)} value={d.appointment_kind} onChange={(e) => set("appointment_kind", e.target.value as "service" | "pickup")}>
                  <option value="pickup">a equipe busca a bike (coleta)</option>
                  <option value="service">o cliente vem à oficina</option>
                </Select>
              )}
            </Field>
            <NumberField label="Ocupa o profissional por (min)" help="Ex.: 120 numa coleta de 2h." value={d.duration_min} min={5} onChange={(v) => set("duration_min", v)} />
            <NumberField label="Horários de quanto em quanto (min)" help="30 → 8:00, 8:30, 9:00…" value={d.slot_step_min} min={5} onChange={(v) => set("slot_step_min", v ?? 30)} />
            <NumberField label="Folga depois (min)" help="Deslocamento até o próximo atendimento." value={d.buffer_min} min={0} onChange={(v) => set("buffer_min", v ?? 0)} />
            <NumberField label="Antecedência mínima (horas)" value={d.min_notice_hours} min={0} onChange={(v) => set("min_notice_hours", v ?? 0)} />
            <NumberField label="Até quantos dias à frente" value={d.max_days_ahead} min={1} onChange={(v) => set("max_days_ahead", v ?? 30)} />
          </div>
        )}
        {slot && d.duration_min && (
          <p className={s.explain}>
            Quem marca às 8:00 ocupa um profissional até {fmtMin(480 + d.duration_min + d.buffer_min)}. Com uma pessoa só na agenda,
            {" "}{blocked(d.duration_min + d.buffer_min, d.slot_step_min)} deixam de aparecer; com mais gente, continuam livres até todos estarem ocupados.
          </p>
        )}
      </section>

        <StagesSection serviceId={svc.id} serviceSlug={svc.slug} />

      <section className={s.section} aria-labelledby="sec-arquivo">
        <h2 id="sec-arquivo">Arquivar</h2>
        <p className={s.explain}>{svc.archived ? "Arquivado: não aparece no site. Os pedidos antigos continuam com ele." : "Some do formulário do site. Os pedidos já feitos continuam com as respostas de sempre."}</p>
        <div>
          <Button variant="outline" danger={!svc.archived} disabled={action.isPending} onClick={async () => {
            if (svc.archived) return void run("unarchive", "Serviço de volta ao site.");
            if (await confirm({ title: "Arquivar este serviço?", message: "Ele sai do formulário do site agora.", confirmLabel: "Arquivar", danger: true })) {
              if (await run("archive", "Serviço arquivado.")) navigate("/servicos");
            }
          }}>{svc.archived ? "Voltar a oferecer no site" : "Arquivar serviço"}</Button>
        </div>
      </section>
      </div>

      {error && <p className={s.error} role="alert"><Icon name="alert" size={16} /> {error}</p>}

      <div className={s.bar}>
        <div className={s.barInner}>
          <span className={s.barState} role="status">{dirty ? "Alterações não salvas" : svc.draft ? "Rascunho salvo" : "Sem alterações"}</span>
          {svc.draft && svc.published && !dirty && (
            <Button variant="ghost" danger disabled={action.isPending} onClick={async () => {
              if (await confirm({ title: "Descartar o rascunho?", message: "Volta para a versão que está no ar.", confirmLabel: "Descartar", danger: true })) await run("discard", "Rascunho descartado.");
            }}>Descartar</Button>
          )}
          {!svc.draft || dirty ? (
            <Button variant="outline" disabled={!dirty} loading={action.isPending && action.variables?.action === "draft"} onClick={() => void saveDraft()}>Salvar rascunho</Button>
          ) : null}
          <Button disabled={!svc.draft && !dirty} loading={action.isPending && action.variables?.action === "publish"} onClick={() => void publish()}>Publicar</Button>
        </div>
      </div>

    </div>
  );
}

const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
function blocked(span: number, step: number) {
  const list: string[] = [];
  for (let t = 480 + step; t < 480 + span && list.length < 6; t += step) list.push(fmtMin(t));
  return list.length ? list.join(", ") : "nenhum outro horário";
}

function NumberField({ label, help, value, min, onChange }: { label: string; help?: string; value: number | null; min: number; onChange: (v: number | null) => void }) {
  return (
    <Field label={label} help={help}>
      {(f) => <Input {...fieldProps(f)} inputMode="numeric" pattern="[0-9]*" value={value ?? ""} onChange={(e) => {
        const n = e.target.value.replace(/\D/g, "");
        onChange(n === "" ? null : Math.max(Number(n), min));
      }} />}
    </Field>
  );
}

// ---------- Página no site (/servicos/:slug)

function PageSection({ page, name, onChange }: { page: ServicePage; name: string; onChange: (p: ServicePage) => void }) {
  const set = <K extends keyof ServicePage>(k: K, v: ServicePage[K]) => onChange({ ...page, [k]: v });
  const [includes, setIncludes] = useState(page.includes.join("\n"));
  const faq = page.faq;
  return (
    <section className={s.section} aria-labelledby="sec-pagina">
      <h2 id="sec-pagina">Página no site</h2>
      <p className={s.explain}>Cada serviço publicado tem uma página própria no site. O conteúdo abaixo entra nela; nome, descrição, preço e agendamento vêm do resto do cadastro.</p>
      <div className={s.grid2}>
        <Field label="Categoria" help="Agrupa os serviços na página de serviços.">
          {(f) => (
            <Select {...fieldProps(f)} value={page.category} onChange={(e) => set("category", e.target.value as ServiceCategory)}>
              {SERVICE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Prazo mostrado ao cliente" optional help="Ex.: Pronta no mesmo dia.">
          {(f) => <Input {...fieldProps(f)} maxLength={80} placeholder="Ex.: 1 a 2 dias úteis" value={page.turnaround} onChange={(e) => set("turnaround", e.target.value)} />}
        </Field>
      </div>
      <Field as="fieldset" label="Foto do topo">
        {() => (
          <div className={s.photos}>
            {SITE_PHOTOS.map((p) => (
              <label key={p.id} className={s.photo}>
                <input type="radio" name="page-photo" checked={page.photo === p.id} onChange={() => set("photo", p.id)} />
                <img src={`/site/fotos/${p.id}-800.webp`} alt="" loading="lazy" />
                <span>{p.label}</span>
              </label>
            ))}
          </div>
        )}
      </Field>
      <Field label="Título da página" optional help={`Vazio = usa o nome (“${name || "Serviço"}”).`}>
        {(f) => <Input {...fieldProps(f)} maxLength={120} value={page.headline} placeholder={name} onChange={(e) => set("headline", e.target.value)} />}
      </Field>
      <Field label="Texto de abertura" help="Um ou dois parágrafos (deixe uma linha em branco entre eles). Vazio = usa a descrição.">
        {(f) => <Textarea {...fieldProps(f)} rows={4} maxLength={2000} value={page.intro} onChange={(e) => set("intro", e.target.value)} />}
      </Field>
      <Field label="O que está incluso" help="Um item por linha.">
        {(f) => <Textarea {...fieldProps(f)} rows={5} value={includes} onChange={(e) => {
          setIncludes(e.target.value);
          set("includes", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 20));
        }} />}
      </Field>
      <Field as="div" label="Perguntas frequentes" optional>
        {() => (
          <div className={s.faqList}>
            {faq.map((item, i) => (
              <div key={i} className={s.faqItem}>
                <Input aria-label={`Pergunta ${i + 1}`} placeholder="Pergunta" maxLength={200} value={item.q}
                  onChange={(e) => set("faq", faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
                <Textarea aria-label={`Resposta ${i + 1}`} placeholder="Resposta" rows={2} maxLength={1000} value={item.a}
                  onChange={(e) => set("faq", faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
                <div><Button variant="ghost" danger icon="trash" onClick={() => set("faq", faq.filter((_, j) => j !== i))}>Remover</Button></div>
              </div>
            ))}
            {faq.length < 12 && <div><Button variant="outline" icon="plus" onClick={() => set("faq", [...faq, { q: "", a: "" }])}>Adicionar pergunta frequente</Button></div>}
          </div>
        )}
      </Field>
      <Switch label="Destacar na página inicial" checked={page.featured} onChange={(e) => set("featured", e.target.checked)} />
      <p className={s.explain}>Até 6 serviços em destaque aparecem na home, na ordem da lista de serviços.</p>
    </section>
  );
}

// ---------- Perguntas

const newQuestion = (type: QuestionType = "short_text"): Question => ({
  id: `q-${crypto.randomUUID().slice(0, 8)}`, type, label: "", help: "", required: false,
  config: CHOICE_TYPES.includes(type) ? { choices: ["Opção 1"] } : type === "images" ? { max_files: 4 } : {},
});

function QuestionsEditor({ questions, onChange }: { questions: Question[]; onChange: (q: Question[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const update = (i: number, q: Question) => onChange(questions.map((x, j) => (j === i ? q : x)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const next = [...questions];
    [next[i], next[j]] = [next[j], next[i]];
    // Uma condição não pode apontar para uma pergunta que ficou depois: remove
    onChange(next.map((q, k) => (q.show_if && next.findIndex((x) => x.id === q.show_if!.question_id) >= k ? { ...q, show_if: undefined } : q)));
  };
  const remove = (i: number) => {
    const id = questions[i].id;
    onChange(questions.filter((_, j) => j !== i).map((q) => (q.show_if?.question_id === id ? { ...q, show_if: undefined } : q)));
  };

  return (
    <div className={s.questions}>
      {questions.length === 0 && <p className={s.explain}>Nenhuma pergunta. O cliente só escolhe o serviço{" "}e, se tiver, o horário.</p>}
      <ol className={s.qList}>
        {questions.map((q, i) => (
          <li key={q.id} className={s.q} data-open={open === q.id || undefined}>
            <div className={s.qHead}>
              <button type="button" className={s.qToggle} aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}>
                <span className={s.qNum}>{i + 1}</span>
                <span className={s.qTitle}>
                  <strong>{q.label || "Pergunta sem texto"}</strong>
                  <small>{QUESTION_TYPE_LABELS[q.type]}{q.required ? " · obrigatória" : ""}{q.show_if ? " · condicional" : ""}</small>
                </span>
              </button>
              <IconButton icon="up" label="Mover para cima" disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton icon="down" label="Mover para baixo" disabled={i === questions.length - 1} onClick={() => move(i, 1)} />
            </div>
            {open === q.id && (
              <QuestionForm q={q} previous={questions.slice(0, i)} onChange={(nq) => update(i, nq)} onRemove={() => remove(i)} />
            )}
          </li>
        ))}
      </ol>
      <div>
        <Button variant="outline" icon="plus" onClick={() => { const q = newQuestion(); onChange([...questions, q]); setOpen(q.id); }}>Adicionar pergunta</Button>
      </div>
    </div>
  );
}

function QuestionForm({ q, previous, onChange, onRemove }: { q: Question; previous: Question[]; onChange: (q: Question) => void; onRemove: () => void }) {
  const isChoice = CHOICE_TYPES.includes(q.type);
  const refs = previous.filter((p) => CHOICE_TYPES.includes(p.type) && p.config.choices?.length);
  const ref = q.show_if && previous.find((p) => p.id === q.show_if!.question_id);
  const [choicesText, setChoicesText] = useState((q.config.choices ?? []).join("\n"));

  return (
    <div className={s.qForm}>
      <Field label="Pergunta" required>{(f) => <Input {...fieldProps(f)} autoFocus value={q.label} maxLength={300} onChange={(e) => onChange({ ...q, label: e.target.value })} />}</Field>
      <Field label="Texto de ajuda" optional>{(f) => <Input {...fieldProps(f)} value={q.help} maxLength={600} onChange={(e) => onChange({ ...q, help: e.target.value })} />}</Field>
      <div className={s.grid2}>
        <Field label="Tipo de resposta">
          {(f) => (
            <Select {...fieldProps(f)} value={q.type} onChange={(e) => {
              const type = e.target.value as QuestionType;
              const choices = CHOICE_TYPES.includes(type) ? (q.config.choices?.length ? q.config.choices : ["Opção 1"]) : undefined;
              if (choices) setChoicesText(choices.join("\n"));
              onChange({ ...q, type, config: { ...(choices && { choices }), ...(type === "images" && { max_files: q.config.max_files ?? 4 }) } });
            }}>
              {QUESTION_TYPES.map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
            </Select>
          )}
        </Field>
        {q.type === "images" && (
          <NumberField label="Máximo de fotos" value={q.config.max_files ?? 4} min={1} onChange={(v) => onChange({ ...q, config: { max_files: Math.min(v ?? 4, 20) } })} />
        )}
      </div>
      {isChoice && (
        <Field label="Opções" help="Uma por linha.">
          {(f) => <Textarea {...fieldProps(f)} rows={4} value={choicesText} onChange={(e) => {
            setChoicesText(e.target.value);
            onChange({ ...q, config: { choices: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) } });
          }} />}
        </Field>
      )}
      {q.type === "address" && <p className={s.explain}>Pede rua/nº/complemento, bairro e ponto de referência (o bairro ajuda a agrupar coletas).</p>}
      <Switch label="Resposta obrigatória" checked={q.required} onChange={(e) => onChange({ ...q, required: e.target.checked })} />

      <Field as="fieldset" label="Mostrar só quando…" help={refs.length ? "Deixe em “Sempre” para mostrar sempre." : "Para usar condição, coloque antes uma pergunta de escolha."}>
        {() => (
          <div className={s.cond}>
            <Select aria-label="Pergunta da condição" value={q.show_if?.question_id ?? ""} disabled={!refs.length} onChange={(e) => {
              const id = e.target.value;
              const r = refs.find((p) => p.id === id);
              onChange({ ...q, show_if: r ? { question_id: id, equals: [r.config.choices![0]] } : undefined });
            }}>
              <option value="">Sempre</option>
              {refs.map((p) => <option key={p.id} value={p.id}>{p.label || "Pergunta sem texto"}</option>)}
            </Select>
            {ref && (
              <div className={s.condValues} role="group" aria-label="Respostas que mostram esta pergunta">
                <span className={s.explain}>for respondida com:</span>
                {ref.config.choices!.map((c) => (
                  <label key={c} className={s.check}>
                    <input type="checkbox" checked={q.show_if!.equals.includes(c)} onChange={(e) => {
                      const eq = e.target.checked ? [...q.show_if!.equals, c] : q.show_if!.equals.filter((x) => x !== c);
                      onChange({ ...q, show_if: { ...q.show_if!, equals: eq.length ? eq : [c] } });
                    }} />
                    {c}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </Field>
      <div>
        <Button variant="ghost" danger icon="trash" onClick={onRemove}>Remover pergunta</Button>
      </div>
    </div>
  );
}

/**
 * Editor de serviço. Tudo que se edita é o RASCUNHO; "Publicar" cria a versão nova que o site passa a usar.
 * Pedidos antigos continuam com a versão (e as perguntas) da época.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import {
  CHOICE_TYPES, QUESTION_TYPES, QUESTION_TYPE_LABELS, SITE_PHOTOS,
  type Question, type QuestionType, type ServiceAdmin, type ServiceDraftInput, type ServicePage, type ServiceVersion,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, parseMoney, plural } from "../../lib/format";
import { Button, IconButton, buttonClass } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Switch, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useCalendars, useService, useServiceAction } from "../queries";
import { CategoryPicker } from "./CategoryPicker";
import s from "./Services.module.css";
import { SeoSection } from "./SeoSection";

/** As 3 frentes do cadastro do serviço. ?aba=… fica na URL (o voltar do Android respeita). */
const TABS = [
  { id: "pagina", label: "Página" },
  { id: "perguntas", label: "Perguntas" },
  { id: "config", label: "Configurações" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const toInput = (v: ServiceVersion): ServiceDraftInput => ({
  name: v.name, description: v.description, price_from_cents: v.price_from_cents, scheduling_mode: v.scheduling_mode,
  appointment_kind: v.appointment_kind, report_kind: v.report_kind ?? "report", calendar_id: v.calendar_id, duration_min: v.duration_min, slot_step_min: v.slot_step_min,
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
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((x) => x.id === params.get("aba"))?.id) ?? "pagina";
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

  const slot = d.scheduling_mode === "slot";

  return (
    <div className={s.editor}>
      <PageHeader title="Editar serviço" text={d.name || undefined} />

      <div className={s.tabs} role="tablist" aria-label="Partes do cadastro">
        {TABS.map((x) => (
          <button key={x.id} id={`tab-${x.id}`} type="button" role="tab" className={s.tab} aria-selected={tab === x.id}
            aria-controls={`panel-${x.id}`} onClick={() => setTab(x.id)}>{x.label}</button>
        ))}
      </div>

      <div id="panel-pagina" role="tabpanel" aria-labelledby="tab-pagina" className={s.panel} hidden={tab !== "pagina"}>
      <section className={s.block} aria-labelledby="sec-cartao">
        <div className={s.sectionHead}><h2 id="sec-cartao">Cartão no formulário</h2></div>
        <Card className="stack">
        <Field label="Descrição" help="Aparece no cartão do serviço no formulário.">
          {(f) => <Textarea {...fieldProps(f)} rows={2} maxLength={400} value={d.description} onChange={(e) => set("description", e.target.value)} />}
        </Field>
      </Card>
      </section>

      <PageSection page={d.page} name={d.name} onChange={(page) => set("page", page)} serviceId={svc.id} categoryId={svc.category_id} />
      <SeoSection page={d.page} name={d.name} slug={svc.slug} description={d.description} onChange={(page) => set("page", page)} />

      </div>

      <div id="panel-perguntas" role="tabpanel" aria-labelledby="tab-perguntas" className={s.panel} hidden={tab !== "perguntas"}>
      <section className={s.block} aria-labelledby="sec-perguntas">
        <div className={s.sectionHead}>
          <h2 id="sec-perguntas">Perguntas</h2>
          <span className="spacer" />
          <span className="muted small">{plural(d.questions.length, "pergunta", "perguntas")}</span>
        </div>
        <p className={s.note}>Perguntas fixas, que o formulário sempre faz e não podem ser excluídas: nome, WhatsApp, e-mail, dados da bike, “Deseja contratar a coleta da bike?” (com endereço pelo CEP){slot ? ", dia e horário" : ""}. Aqui entram só as perguntas deste serviço.</p>
        <QuestionsEditor questions={d.questions} onChange={(q) => set("questions", q)} />
      </section>

      </div>

      <div id="panel-config" role="tabpanel" aria-labelledby="tab-config" className={s.panel} hidden={tab !== "config"}>
      <section className={s.block} aria-labelledby="sec-basico">
        <div className={s.sectionHead}><h2 id="sec-basico">Identificação e preço</h2></div>
        <Card className="stack">
        <Field label="Nome" required>{(f) => <Input {...fieldProps(f)} value={d.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />}</Field>
        <Field label="Preço a partir de (R$)" help="Deixe vazio para “sob orçamento”.">
          {(f) => <Input {...fieldProps(f)} inputMode="decimal" placeholder="Sob orçamento" value={price} onChange={(e) => setPrice(e.target.value)} />}
        </Field>
      </Card>
      </section>


      <section className={s.block} aria-labelledby="sec-agenda">
        <div className={s.sectionHead}><h2 id="sec-agenda">Horário</h2></div>
        <Card className="stack">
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
        <Field label="Ao terminar, o cliente recebe" help="O laudo técnico é para o serviço de diagnóstico: constatação, testes, causa e recomendação, com assinatura do técnico.">
          {(f) => (
            <Select {...fieldProps(f)} value={d.report_kind} onChange={(e) => set("report_kind", e.target.value as "report" | "laudo")}>
              <option value="report">Relatório do serviço (checklist com verde, amarelo e vermelho)</option>
              <option value="laudo">Laudo técnico (diagnóstico)</option>
            </Select>
          )}
        </Field>
        {slot && d.duration_min && (
          <p className={s.explain}>
            Quem marca às 8:00 ocupa um profissional até {fmtMin(480 + d.duration_min + d.buffer_min)}. Com uma pessoa só na agenda,
            {" "}{blocked(d.duration_min + d.buffer_min, d.slot_step_min)} deixam de aparecer; com mais gente, continuam livres até todos estarem ocupados.
          </p>
        )}
      </Card>
      </section>


      <section className={s.block} aria-labelledby="sec-arquivo">
        <div className={s.sectionHead}><h2 id="sec-arquivo">Arquivar</h2></div>
        <Card className="stack">
        <p className={s.explain}>{svc.archived ? "Arquivado: não aparece no site. Os pedidos antigos continuam com ele."
          : svc.published?.appointment_kind === "pickup" ? "Este serviço configura a agenda, a duração e a taxa da coleta, que é uma pergunta fixa do formulário. Só dá para arquivar se outro serviço de coleta estiver no ar."
          : "Some do formulário do site. Os pedidos já feitos continuam com as respostas de sempre."}</p>
        <div>
          <Button variant="outline" danger={!svc.archived} disabled={action.isPending} onClick={async () => {
            if (svc.archived) return void run("unarchive", "Serviço de volta ao site.");
            if (await confirm({ title: "Arquivar este serviço?", message: "Ele sai do formulário do site agora.", confirmLabel: "Arquivar", danger: true })) {
              if (await run("archive", "Serviço arquivado.")) navigate("/servicos");
            }
          }}>{svc.archived ? "Voltar a oferecer no site" : "Arquivar serviço"}</Button>
        </div>
      </Card>
      </section>
      </div>

      {error && <p className={s.error} role="alert"><Icon name="alert" size={16} /> {error}</p>}

      <div className={s.bar}>
        {svc.published && !svc.archived && (
          <a className={buttonClass({ variant: "ghost", size: "sm" })} href={`/servicos/${svc.slug}`} target="_blank" rel="noopener">
            <Icon name="external" size={16} />Ver
          </a>
        )}
        <span className="spacer" />
        <span className={s.dirty} role="status">{dirty ? "Alterações não salvas" : svc.draft ? "Rascunho salvo" : svc.archived ? "Arquivado" : svc.published ? `No ar · versão ${svc.published.version}` : "Nunca publicado"}</span>
        {svc.draft && svc.published && !dirty && (
          <Button variant="ghost" size="sm" danger disabled={action.isPending} onClick={async () => {
            if (await confirm({ title: "Descartar o rascunho?", message: "Volta para a versão que está no ar.", confirmLabel: "Descartar", danger: true })) await run("discard", "Rascunho descartado.");
          }}>Descartar</Button>
        )}
        {dirty && <Button variant="outline" loading={action.isPending && action.variables?.action === "draft"} onClick={() => void saveDraft()}>Salvar rascunho</Button>}
        <Button disabled={!svc.draft && !dirty} loading={action.isPending && action.variables?.action === "publish"} onClick={() => void publish()}>Publicar</Button>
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

function PageSection({ page, name, onChange, serviceId, categoryId }: {
  page: ServicePage; name: string; onChange: (p: ServicePage) => void; serviceId: string; categoryId: string | null;
}) {
  const set = <K extends keyof ServicePage>(k: K, v: ServicePage[K]) => onChange({ ...page, [k]: v });
  const [includes, setIncludes] = useState(page.includes.join("\n"));
  const faq = page.faq;
  return (
    <section className={s.block} aria-labelledby="sec-pagina">
      <div className={s.sectionHead}><h2 id="sec-pagina">Página no site</h2></div>
      <Card className="stack">
      <p className={s.explain}>Cada serviço publicado tem uma página própria no site. O conteúdo abaixo entra nela; nome, descrição, preço e agendamento vêm do resto do cadastro.</p>
      <div className={s.grid2}>
        <Field as="div" label="Categoria" help="Agrupa os serviços no site. Digite para criar uma nova; “…” renomeia ou exclui. Vale na hora, sem publicar.">
          {(f) => <CategoryPicker serviceId={serviceId} value={categoryId} labelId={`${f.id}-label`} />}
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
      <Field label="O que está incluso" help="Um item por linha. Aparece na página e vira o checklist que o mecânico marca em cada pedido deste serviço (cada versão publicada guarda a sua lista).">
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
    </Card>
    </section>
  );
}

// ---------- Perguntas

const newQuestion = (type: QuestionType = "short_text"): Question => ({
  id: `q-${crypto.randomUUID().slice(0, 8)}`, type, label: "", help: "", required: false,
  config: CHOICE_TYPES.includes(type) ? { choices: ["Opção 1"] } : type === "images" ? { max_files: 4 } : {},
});

/** Perguntas: um cartão aberto por pergunta, como o editor de formulário da Papeloteca. */
function QuestionsEditor({ questions, onChange }: { questions: Question[]; onChange: (q: Question[]) => void }) {
  const update = (i: number, q: Question) => onChange(questions.map((x, j) => (j === i ? q : x)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const next = [...questions];
    [next[i], next[j]] = [next[j], next[i]];
    // Uma condição não pode apontar para uma pergunta que ficou depois: remove
    onChange(next.map((q, k) => (q.show_if && next.findIndex((x) => x.id === q.show_if!.question_id) >= k ? { ...q, show_if: undefined } : q)));
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-qid="${questions[i].id}"] [data-act="${dir < 0 ? "up" : "down"}"]:not(:disabled)`)?.focus());
  };
  const remove = (i: number) => {
    const id = questions[i].id;
    onChange(questions.filter((_, j) => j !== i).map((q) => (q.show_if?.question_id === id ? { ...q, show_if: undefined } : q)));
  };
  const duplicate = (i: number) => {
    const copy = { ...questions[i], id: crypto.randomUUID(), config: { ...questions[i].config } };
    onChange([...questions.slice(0, i + 1), copy, ...questions.slice(i + 1)]);
  };
  const add = () => {
    const q = newQuestion();
    onChange([...questions, q]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-qid="${q.id}"] input`)?.focus());
  };

  return (
    <>
      {questions.length === 0 && <p className={s.note}>Nenhuma pergunta extra. O cliente só responde as perguntas padrão.</p>}
      <ol className={s.questions}>
        {questions.map((q, i) => (
          <QuestionCard key={q.id} q={q} index={i} total={questions.length} previous={questions.slice(0, i)}
            onChange={(nq) => update(i, nq)} onMove={(d) => move(i, d)} onDuplicate={() => duplicate(i)} onRemove={() => remove(i)} />
        ))}
      </ol>
      <Button variant="outline" block icon="plus" className={s.addBtn} onClick={add}>Adicionar pergunta</Button>
    </>
  );
}

function QuestionCard({ q, index, total, previous, onChange, onMove, onDuplicate, onRemove }: {
  q: Question; index: number; total: number; previous: Question[];
  onChange: (q: Question) => void; onMove: (d: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const n = index + 1;
  const isChoice = CHOICE_TYPES.includes(q.type);
  const refs = previous.filter((p) => CHOICE_TYPES.includes(p.type) && p.config.choices?.length);
  const ref = q.show_if && previous.find((p) => p.id === q.show_if!.question_id);
  const [choicesText, setChoicesText] = useState((q.config.choices ?? []).join("\n"));

  return (
    <Card as="li" data-qid={q.id}>
      <div className={s.qHead}>
        <span className={s.qNum}>Pergunta {n}</span>
        <span className="spacer" />
        <label className="sr-only" htmlFor={`qt-${q.id}`}>Tipo da pergunta {n}</label>
        <Select id={`qt-${q.id}`} compact className={s.qType} value={q.type} onChange={(e) => {
          const type = e.target.value as QuestionType;
          const choices = CHOICE_TYPES.includes(type) ? (q.config.choices?.length ? q.config.choices : ["Opção 1"]) : undefined;
          if (choices) setChoicesText(choices.join("\n"));
          onChange({ ...q, type, config: { ...(choices && { choices }), ...(type === "images" && { max_files: q.config.max_files ?? 4 }) } });
        }}>
          {QUESTION_TYPES.map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
        </Select>
      </div>
      <div className={s.qBody}>
        <Field label="Pergunta">{(f) => <Input {...fieldProps(f)} value={q.label} maxLength={300} placeholder="Ex.: Qual o problema da bike?" onChange={(e) => onChange({ ...q, label: e.target.value })} />}</Field>
        <Field label="Texto de ajuda" optional>{(f) => <Input {...fieldProps(f)} compact value={q.help} maxLength={600} onChange={(e) => onChange({ ...q, help: e.target.value })} />}</Field>
        {isChoice && (
          <Field label="Opções" help="Uma opção por linha.">
            {(f) => <Textarea {...fieldProps(f)} rows={4} value={choicesText} onChange={(e) => {
              setChoicesText(e.target.value);
              onChange({ ...q, config: { choices: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) } });
            }} />}
          </Field>
        )}
        {q.type === "images" && (
          <Field label="Máximo de fotos">
            {(f) => <Input {...fieldProps(f)} compact className={s.maxFiles} type="number" inputMode="numeric" min={1} max={20} value={q.config.max_files ?? 4}
              onChange={(e) => onChange({ ...q, config: { max_files: Math.min(Math.max(Number(e.target.value) || 1, 1), 20) } })} />}
          </Field>
        )}
        {q.type === "address" && <p className={s.explain}>Pede rua/nº/complemento, bairro e ponto de referência (o bairro ajuda a agrupar coletas).</p>}
        {refs.length > 0 && (
          <Field as="fieldset" label="Mostrar só quando…" optional>
            {() => (
              <div className={s.cond}>
                <Select compact aria-label="Pergunta da condição" value={q.show_if?.question_id ?? ""} onChange={(e) => {
                  const id = e.target.value;
                  const r = refs.find((p) => p.id === id);
                  onChange({ ...q, show_if: r ? { question_id: id, equals: [r.config.choices![0]] } : undefined });
                }}>
                  <option value="">Sempre mostrar</option>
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
        )}
      </div>
      <div className={s.qFoot}>
        <Switch label={<span className="small">Obrigatória</span>} checked={q.required} onChange={(e) => onChange({ ...q, required: e.target.checked })} />
        <span className="spacer" />
        <IconButton icon="up" label={`Mover pergunta ${n} para cima`} data-act="up" disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButton icon="down" label={`Mover pergunta ${n} para baixo`} data-act="down" disabled={index === total - 1} onClick={() => onMove(1)} />
        <IconButton icon="duplicate" label={`Duplicar pergunta ${n}`} onClick={onDuplicate} />
        <IconButton icon="trash" label={`Excluir pergunta ${n}`} onClick={onRemove} />
      </div>
    </Card>
  );
}

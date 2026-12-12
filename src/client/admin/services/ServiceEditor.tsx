/**
 * Editor de serviço. Tudo que se edita é o RASCUNHO; "Publicar" cria a versão nova que o site passa a usar.
 * Pedidos antigos continuam com a versão (e as perguntas) da época.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import {
  SITE_PHOTOS,
  type ServiceAdmin, type ServiceDraftInput, type ServicePage, type ServiceVersion,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { centsToInput, parseMoney, plural } from "../../lib/format";
import { Button, buttonClass } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Select, Switch, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useCalendars, useService, useServiceAction } from "../queries";
import { ListEditor } from "./ListEditor";
import { QuestionsEditor, focusProblem, questionProblems } from "./QuestionsEditor";
import { CategoryPicker } from "./CategoryPicker";
import s from "./Services.module.css";
import c from "./Config.module.css";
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
  checklist: v.checklist ?? [],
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
  const [checkQuestions, setCheckQuestions] = useState(false);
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
    // Perguntas incompletas: mostra o erro no próprio cartão e leva até ele
    const problems = questionProblems(d.questions);
    setCheckQuestions(true);
    if (problems.length) {
      const p = problems[0];
      setTab("perguntas");
      setError(`Pergunta ${p.index + 1}: ${p.message[0].toLowerCase()}${p.message.slice(1)}${problems.length > 1 ? ` (e mais ${problems.length - 1} ${problems.length > 2 ? "ajustes" : "ajuste"})` : ""}`);
      focusProblem(p);
      return Promise.resolve(false);
    }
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
  /** O serviço de coleta configura a agenda de busca/entrega da jornada; não é escolhido no formulário. */
  const pickup = d.appointment_kind === "pickup";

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
        <QuestionsEditor questions={d.questions} onChange={(q) => set("questions", q)} showErrors={checkQuestions} />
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
        <div className={s.sectionHead}><h2 id="sec-agenda">Agendamento</h2></div>
        <Card className="stack">
        {pickup && (
          <p className={c.banner} role="note"><Icon name="truck" size={18} />
            <span><strong>Este é o serviço de coleta.</strong> A agenda, a duração e o preço daqui valem para a pergunta fixa “Deseja contratar a coleta da bike?”, em todos os pedidos. Ele não aparece na lista de serviços do formulário.</span>
          </p>
        )}
        <Field as="fieldset" label="Como o cliente traz a bike">
          {() => (
            <div className={s.segmented}>
              {([
                ["none", "Sem horário marcado", pickup ? "Coleta sem agenda (não recomendado)" : "Deixa na oficina quando puder ou pede coleta"],
                ["slot", "Com horário marcado", pickup ? "O cliente escolhe o horário da coleta" : "Escolhe dia e hora livres na agenda"],
              ] as const).map(([v, t, sub]) => (
                <label key={v} className={s.segment}>
                  <input type="radio" name="mode" checked={d.scheduling_mode === v} onChange={() => set("scheduling_mode", v)} />
                  <span><strong>{t}</strong><small>{sub}</small></span>
                </label>
              ))}
            </div>
          )}
        </Field>
        {!slot && !pickup && <p className={c.hint}>Pode ser somado a outros serviços no mesmo pedido. A coleta, quando o cliente pede, é marcada na etapa de logística do formulário.</p>}
        {slot && (
          <div className={c.reveal}>
            <div className={c.group}>
              <h3 className={c.groupTitle}>Quem atende</h3>
              <Field label="Agenda da equipe" required help="A escala de cada pessoa dessa agenda define os horários livres.">
                {(f) => (
                  <Select {...fieldProps(f)} value={d.calendar_id ?? ""} onChange={(e) => set("calendar_id", e.target.value || null)}>
                    <option value="">Escolha…</option>
                    {(calendars.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <div className={c.group}>
              <h3 className={c.groupTitle}>Duração</h3>
              <div className={s.grid2}>
                <NumberField label="Ocupa a pessoa por (min)" required help={pickup ? "Ida, busca e volta. Ex.: 120." : "Tempo do atendimento com o cliente."} value={d.duration_min} min={5} onChange={(v) => set("duration_min", v)} />
                <NumberField label="Folga depois (min)" help="Deslocamento ou preparo até o próximo." value={d.buffer_min} min={0} onChange={(v) => set("buffer_min", v ?? 0)} />
                <NumberField label="Horários de quanto em quanto (min)" help="30 → 8:00, 8:30, 9:00…" value={d.slot_step_min} min={5} onChange={(v) => set("slot_step_min", v ?? 30)} />
              </div>
              {d.duration_min ? (
                <p className={c.example}>
                  Quem marca às 8:00 ocupa uma pessoa até {fmtMin(480 + d.duration_min + d.buffer_min)}. Com uma pessoa só na agenda,
                  {" "}{blocked(d.duration_min + d.buffer_min, d.slot_step_min)} deixam de aparecer; com mais gente, continuam livres até todos estarem ocupados.
                </p>
              ) : null}
            </div>
            <div className={c.group}>
              <h3 className={c.groupTitle}>Janela para marcar</h3>
              <div className={s.grid2}>
                <NumberField label="Antecedência mínima (horas)" help="0 = pode marcar para hoje." value={d.min_notice_hours} min={0} onChange={(v) => set("min_notice_hours", v ?? 0)} />
                <NumberField label="Até quantos dias à frente" help="Ex.: 30 = um mês de agenda aberta." value={d.max_days_ahead} min={1} onChange={(v) => set("max_days_ahead", v ?? 30)} />
              </div>
            </div>
            {!pickup && <p className={c.hint}>Serviços com horário marcado não entram como “serviço a mais” em outro pedido.</p>}
          </div>
        )}
      </Card>
      </section>

      {!pickup && (
      <section className={s.block} aria-labelledby="sec-entrega">
        <div className={s.sectionHead}><h2 id="sec-entrega">Entrega do serviço</h2></div>
        <Card className="stack">
        <Field as="fieldset" label="Ao terminar, o cliente recebe">
          {() => (
            <div className={s.segmented}>
              {([
                ["report", "Relatório do serviço", "Checklist do que está incluso, com verde, amarelo e vermelho"],
                ["laudo", "Laudo técnico", "Para diagnóstico: constatação, testes, causa e recomendação, assinado"],
              ] as const).map(([v, t, sub]) => (
                <label key={v} className={s.segment}>
                  <input type="radio" name="report" checked={d.report_kind === v} onChange={() => set("report_kind", v)} />
                  <span><strong>{t}</strong><small>{sub}</small></span>
                </label>
              ))}
            </div>
          )}
        </Field>
        {d.report_kind === "laudo" && (
          <p className={c.hint}>A ficha do pedido ganha o bloco Laudo, e o cliente recebe o documento no link de acompanhamento.</p>
        )}
        <div className={c.group}>
          <h3 className={c.groupTitle} id="sec-checklist">Checklist do mecânico</h3>
          <p className={c.hint} style={{ marginTop: 0 }}>
            O que o mecânico marca em cada pedido deste serviço (feito, OK, atenção ou urgente). {d.report_kind === "report" ? "É a base do relatório que o cliente recebe." : "Ajuda a registrar os testes do laudo."} Cada versão publicada guarda a sua lista; pedidos antigos não mudam.
          </p>
          <ListEditor items={d.checklist} onChange={(l) => set("checklist", l)} itemLabel="Item do checklist" addLabel="Adicionar item"
            placeholder="Ex.: Regular freio dianteiro" />
          {!d.checklist.some((x) => x.trim()) && (
            <p className={c.warn} role="note"><Icon name="alert" size={16} />
              <span>Sem itens, o mecânico não tem o que marcar e o relatório sai vazio.
                {d.page.includes.length > 0 && <> <button type="button" className={c.link} onClick={() => set("checklist", [...d.page.includes])}>Começar com “O que está incluso” ({d.page.includes.length})</button></>}
              </span>
            </p>
          )}
        </div>
      </Card>
      </section>
      )}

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

function NumberField({ label, help, required, value, min, onChange }: { label: string; help?: string; required?: boolean; value: number | null; min: number; onChange: (v: number | null) => void }) {
  return (
    <Field label={label} help={help} required={required}>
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
      <Field label="O que está incluso" help="Um item por linha. Aparece na página do serviço no site. O checklist do mecânico fica em Configurações.">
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

/**
 * Perguntas extras do serviço: um cartão aberto por pergunta (como o editor de formulário da Papeloteca).
 *
 * Regras que o editor cuida sozinho, para o rascunho nunca chegar quebrado na hora de salvar:
 * - Condições ("Mostrar só quando…") só olham para perguntas ANTERIORES de escolha. Ao mover, excluir,
 *   trocar o tipo ou apagar uma opção, as condições afetadas são ajustadas e o snackbar oferece "Desfazer".
 * - Renomear uma opção atualiza as condições que usam essa opção.
 */
import { useEffect, useRef, useState } from "react";
import {
  DndContext, type DragEndEvent, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CHOICE_TYPES, QUESTION_TYPE_LABELS, type Question, type QuestionType } from "../../../shared/types";
import { plural } from "../../lib/format";
import { Button, IconButton } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { Field, Input, Select, Switch, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import s from "./Questions.module.css";

/** Tipos agrupados no seletor (Material: menus com seções; HIG: listas curtas e agrupadas). */
const TYPE_GROUPS: { label: string; types: QuestionType[] }[] = [
  { label: "Texto", types: ["short_text", "long_text"] },
  { label: "Escolha", types: ["single_choice", "multiple_choice", "dropdown"] },
  { label: "Dados", types: ["number", "date", "address", "phone", "email", "url"] },
  { label: "Mídia", types: ["images"] },
];

const isChoice = (t: QuestionType) => CHOICE_TYPES.includes(t);
const newId = () => `q-${crypto.randomUUID().slice(0, 8)}`;
const DEFAULT_MAX_FILES = 4;

export const newQuestion = (type: QuestionType = "short_text"): Question => ({
  id: newId(), type, label: "", help: "", required: false,
  config: isChoice(type) ? { choices: ["Opção 1"] } : type === "images" ? { max_files: DEFAULT_MAX_FILES } : {},
});

// ---------- Validação no cliente (mesmas regras da API, com o lugar exato do problema)

export interface QuestionProblem { index: number; id: string; field: "label" | "choices"; message: string; option?: number }

export function questionProblems(questions: Question[]): QuestionProblem[] {
  const out: QuestionProblem[] = [];
  questions.forEach((q, index) => {
    if (!q.label.trim()) out.push({ index, id: q.id, field: "label", message: "Escreva o texto da pergunta." });
    if (isChoice(q.type)) {
      const choices = q.config.choices ?? [];
      const filled = choices.map((c) => c.trim());
      if (!filled.some(Boolean)) out.push({ index, id: q.id, field: "choices", message: "Adicione ao menos uma opção." });
      else {
        const empty = filled.findIndex((c) => !c);
        if (empty >= 0) out.push({ index, id: q.id, field: "choices", option: empty, message: "Preencha ou remova a opção vazia." });
        const dup = filled.findIndex((c, i) => c && filled.indexOf(c) !== i);
        if (dup >= 0) out.push({ index, id: q.id, field: "choices", option: dup, message: `A opção “${filled[dup]}” está repetida.` });
      }
    }
  });
  return out;
}

/** Leva o foco ao primeiro problema (na aba Perguntas). */
export function focusProblem(p: QuestionProblem) {
  requestAnimationFrame(() => {
    const card = document.querySelector<HTMLElement>(`[data-qid="${p.id}"]`);
    const el = p.field === "label"
      ? card?.querySelector<HTMLElement>("[data-q-label]")
      : card?.querySelector<HTMLElement>(`[data-opt="${p.option ?? 0}"]`) ?? card?.querySelector<HTMLElement>("[data-add-opt]");
    card?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  });
}

// ---------- Perguntas padrão (o formulário já faz: não repetir aqui)

const STANDARD: { name: string; test: (q: Question, l: string) => boolean }[] = [
  { name: "Tipo da bike", test: (_, l) => /\btipo (de|da) (sua )?bike\b/.test(l) || l === "tipo" },
  { name: "Marca e modelo da bike", test: (_, l) => /\b(marca|modelo)\b.*\b(da|de) (sua )?bike\b/.test(l) },
  { name: "Aro", test: (_, l) => /^aro\b|\baro da (roda|bike)\b|\bqual (o )?aro\b/.test(l) },
  { name: "Cor da bike", test: (_, l) => /\bcor da (sua )?bike\b/.test(l) },
  { name: "Nome", test: (_, l) => /^(qual (é )?)?(o )?(seu )?nome( completo)?\??$/.test(l) },
  { name: "WhatsApp", test: (q, l) => q.type === "phone" || /\bwhats ?app\b|\btelefone\b|\bcelular\b/.test(l) },
  { name: "E-mail", test: (q, l) => q.type === "email" || /\be-?mail\b/.test(l) },
  { name: "Coleta e endereço", test: (q, l) => q.type === "address" || /\bcoleta\b|\bbusqu?(e|ar) (a|sua) (bike|caixa)\b|\bendere[cç]o\b/.test(l) },
  { name: "Dia e horário", test: (_, l) => /\b(dia e hor[aá]rio|qual (o melhor )?hor[aá]rio|que horas)\b/.test(l) },
];

/** Nome da pergunta padrão que esta pergunta extra parece repetir (ou null). */
export function repeatsStandard(q: Question): string | null {
  const l = q.label.trim().toLowerCase().normalize("NFC");
  if (!l && !["phone", "email", "address"].includes(q.type)) return null;
  return STANDARD.find((s) => s.test(q, l))?.name ?? null;
}

// ---------- Condições

/** Mantém as condições coerentes depois de qualquer mudança. Devolve as perguntas e quantas condições caíram. */
function reconcile(next: Question[], prev: Question[]): { list: Question[]; dropped: number[] } {
  const dropped: number[] = [];
  const pos = new Map(next.map((q, i) => [q.id, i]));
  const prevById = new Map(prev.map((q) => [q.id, q]));
  const list = next.map((q, i) => {
    if (!q.show_if) return q;
    const refIdx = pos.get(q.show_if.question_id);
    const ref = refIdx == null ? undefined : next[refIdx];
    if (!ref || refIdx! >= i || !isChoice(ref.type)) { dropped.push(i); return { ...q, show_if: undefined }; }
    const choices = ref.config.choices ?? [];
    const old = prevById.get(ref.id)?.config.choices ?? choices;
    // Renomear = mesma quantidade de opções: a opção na mesma posição herda a condição
    const renamed = old.length === choices.length;
    const equals = [...new Set(q.show_if.equals.map((v) => (choices.includes(v) ? v : renamed ? choices[old.indexOf(v)] : undefined)))]
      .filter((v): v is string => v != null); // "" = opção sendo reescrita: a condição continua
    if (!equals.length) { dropped.push(i); return { ...q, show_if: undefined }; }
    if (equals.length === q.show_if.equals.length && equals.every((v, k) => v === q.show_if!.equals[k])) return q;
    return { ...q, show_if: { ...q.show_if, equals } };
  });
  return { list, dropped };
}

const short = (s: string) => (s.length > 40 ? `${s.slice(0, 38).trimEnd()}…` : s);
const joinOr = (l: string[]) => (l.length <= 1 ? l.join("") : `${l.slice(0, -1).join(", ")} ou ${l.at(-1)}`);

// ---------- Lista

export function QuestionsEditor({ questions, onChange, showErrors }: {
  questions: Question[]; onChange: (q: Question[]) => void; showErrors: boolean;
}) {
  const toast = useToast();
  const problems = showErrors ? questionProblems(questions) : [];

  /** Aplica a mudança, ajusta condições e avisa (com Desfazer) se alguma caiu. */
  const commit = (next: Question[], message?: string) => {
    const prev = questions;
    const { list, dropped } = reconcile(next, prev);
    onChange(list);
    const names = dropped.map((i) => (list[i].label.trim() ? `“${short(list[i].label)}”` : `a pergunta ${i + 1}`));
    const extra = names.length ? `${names.length === 1 ? names[0] : joinOr(names).replace(/ ou (?=[^ ]*$|“)/, " e ")} ${names.length === 1 ? "deixou" : "deixaram"} de ter condição.` : "";
    const msg = [message, extra].filter(Boolean).join(" ");
    if (msg) toast(msg, { action: { label: "Desfazer", onClick: () => onChange(prev) }, timeout: 8000 });
  };

  const update = (i: number, q: Question) => commit(questions.map((x, j) => (j === i ? q : x)));
  const reorder = (from: number, to: number) => {
    if (to < 0 || to >= questions.length || from === to) return;
    commit(arrayMove(questions, from, to));
  };
  const remove = (i: number) => commit(questions.filter((_, j) => j !== i), `Pergunta ${i + 1} excluída.`);
  const duplicate = (i: number) => {
    const src = questions[i];
    const copy: Question = { ...src, id: newId(), config: { ...src.config, ...(src.config.choices && { choices: [...src.config.choices] }) } };
    commit([...questions.slice(0, i + 1), copy, ...questions.slice(i + 1)]);
    focusLabel(copy.id, true);
  };
  const add = () => {
    const q = newQuestion();
    commit([...questions, q]);
    focusLabel(q.id, true);
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    reorder(questions.findIndex((q) => q.id === active.id), questions.findIndex((q) => q.id === over.id));
  };
  const label = (id: string | number) => {
    const i = questions.findIndex((q) => q.id === id);
    return `pergunta ${i + 1}${questions[i]?.label ? ` (“${questions[i].label}”)` : ""}`;
  };

  if (!questions.length) {
    return (
      <Card className={s.empty}>
        <Icon name="form" size={32} />
        <p className={s.emptyTitle}>Nenhuma pergunta extra</p>
        <p className={s.muted}>O cliente responde só as perguntas padrão. Use perguntas extras para o que muda o serviço, como o modelo do freio ou fotos do problema.</p>
        <Button icon="plus" onClick={add}>Adicionar pergunta</Button>
      </Card>
    );
  }

  return (
    <>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
        accessibility={{
          screenReaderInstructions: { draggable: "Para mover, aperte espaço, use as setas e aperte espaço de novo para soltar. Esc cancela." },
          announcements: {
            onDragStart: ({ active }) => `Movendo a ${label(active.id)}.`,
            onDragOver: ({ over }) => (over ? `Sobre a posição ${questions.findIndex((q) => q.id === over.id) + 1}.` : undefined),
            onDragEnd: ({ over }) => (over ? `Solta na posição ${questions.findIndex((q) => q.id === over.id) + 1}.` : "Movimento cancelado."),
            onDragCancel: () => "Movimento cancelado.",
          },
        }}>
        <SortableContext items={questions.map((q) => q.id)} strategy={verticalListSortingStrategy}>
          <ol className={s.list}>
            {questions.map((q, i) => (
              <QuestionCard key={q.id} q={q} index={i} all={questions} problems={problems.filter((p) => p.id === q.id)}
                onChange={(nq) => update(i, nq)} onMove={(d) => { reorder(i, i + d); focusMove(q.id, d); }}
                onDuplicate={() => duplicate(i)} onRemove={() => remove(i)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <Button variant="outline" block icon="plus" className={s.addBtn} onClick={add}>Adicionar pergunta</Button>
    </>
  );
}

function focusLabel(id: string, scroll = false) {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[data-qid="${id}"] [data-q-label]`);
    if (scroll) el?.closest("li")?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: scroll });
  });
}
function focusMove(id: string, dir: -1 | 1) {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-qid="${id}"] [data-act="${dir < 0 ? "up" : "down"}"]:not(:disabled)`)?.focus());
}

// ---------- Cartão

function QuestionCard({ q, index, all, problems, onChange, onMove, onDuplicate, onRemove }: {
  q: Question; index: number; all: Question[]; problems: QuestionProblem[];
  onChange: (q: Question) => void; onMove: (d: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const n = index + 1;
  const previous = all.slice(0, index);
  const refs = previous.filter((p) => isChoice(p.type) && p.config.choices?.some((c) => c.trim()));
  const refIdx = q.show_if ? previous.findIndex((p) => p.id === q.show_if!.question_id) : -1;
  const ref = refIdx >= 0 ? previous[refIdx] : undefined;
  const controls = all.map((x, i) => (x.show_if?.question_id === q.id ? i + 1 : 0)).filter(Boolean);
  const labelErr = problems.find((p) => p.field === "label")?.message;
  const choicesErr = problems.find((p) => p.field === "choices");
  const repeats = repeatsStandard(q);

  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: q.id });
  const style = { transform: CSS.Translate.toString(transform), transition };

  const setType = (type: QuestionType) => {
    const choices = isChoice(type) ? (q.config.choices?.length ? q.config.choices : ["Opção 1"]) : undefined;
    onChange({ ...q, type, config: { ...(choices && { choices }), ...(choices && q.config.allow_other && { allow_other: true }), ...(type === "images" && { max_files: q.config.max_files ?? DEFAULT_MAX_FILES }) } });
  };

  return (
    <li ref={setNodeRef} style={style} data-qid={q.id} className={s.item} data-dragging={isDragging || undefined}>
    <Card className={s.card} data-invalid={problems.length ? true : undefined}>
      <div className={s.head}>
        <button type="button" className={s.handle} ref={setActivatorNodeRef} {...attributes} {...listeners}
          aria-label={`Arrastar pergunta ${n} para outra posição`}>
          <GripIcon />
        </button>
        <span className={s.num}>Pergunta {n}</span>
        <span className="spacer" />
        <label className="sr-only" htmlFor={`qt-${q.id}`}>Tipo da pergunta {n}</label>
        <Select id={`qt-${q.id}`} compact className={s.type} value={q.type} onChange={(e) => setType(e.target.value as QuestionType)}>
          {TYPE_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.types.map((t) => <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>)}
            </optgroup>
          ))}
        </Select>
      </div>

      {(ref || controls.length > 0) && (
        <div className={s.logic}>
          {ref && (
            <span className={s.chip}><Icon name="right" size={14} />
              Aparece se a pergunta {refIdx + 1} for {joinOr(q.show_if!.equals.map((v) => `“${v}”`))}
            </span>
          )}
          {controls.length > 0 && (
            <span className={s.chip} data-tone="neutral">
              Controla {controls.length === 1 ? `a pergunta ${controls[0]}` : `as perguntas ${joinOr(controls.map(String)).replace(" ou ", " e ")}`}
            </span>
          )}
        </div>
      )}

      {repeats && (
        <p className={s.repeat} role="note"><Icon name="alert" size={16} />
          <span>O formulário já pergunta <strong>{repeats}</strong> para todo pedido. Remova esta pergunta ou mude o que ela pede, para o cliente não responder duas vezes.</span>
        </p>
      )}

      <div className={s.body}>
        <Field label="Pergunta" error={labelErr}>
          {(f) => <Input {...fieldProps(f)} data-q-label value={q.label} maxLength={300} placeholder="Ex.: Qual o problema da bike?"
            onChange={(e) => onChange({ ...q, label: e.target.value })} />}
        </Field>
        <Field label="Texto de ajuda" optional help="Aparece embaixo da pergunta, em letra menor.">
          {(f) => <Input {...fieldProps(f)} compact value={q.help} maxLength={600} onChange={(e) => onChange({ ...q, help: e.target.value })} />}
        </Field>

        {isChoice(q.type) && (
          <Options q={q} error={choicesErr} onChange={(choices) => onChange({ ...q, config: { ...q.config, choices } })}
            onOther={(on) => onChange({ ...q, config: { choices: q.config.choices, ...(on && { allow_other: true }) } })} />
        )}
        {q.type === "images" && <MaxFiles value={q.config.max_files ?? DEFAULT_MAX_FILES} onChange={(v) => onChange({ ...q, config: { max_files: v } })} />}
        {q.type === "address" && <p className={s.muted}>O cliente informa o CEP, número e complemento; rua, bairro e cidade vêm do CEP. Para a coleta não precisa: ela já é uma pergunta fixa.</p>}

        {refs.length > 0 && (
          <Field as="fieldset" label="Mostrar só quando…" optional>
            {() => (
              <div className={s.cond}>
                <Select compact aria-label={`Pergunta que mostra a pergunta ${n}`} value={q.show_if?.question_id ?? ""} onChange={(e) => {
                  const r = refs.find((p) => p.id === e.target.value);
                  onChange({ ...q, show_if: r ? { question_id: r.id, equals: [r.config.choices!.find((c) => c.trim())!] } : undefined });
                }}>
                  <option value="">Sempre mostrar</option>
                  {refs.map((p) => <option key={p.id} value={p.id}>{previous.indexOf(p) + 1}. {p.label || "Pergunta sem texto"}</option>)}
                </Select>
                {ref && (
                  <div className={s.condValues} role="group" aria-label="Respostas que mostram esta pergunta">
                    <span className={s.muted}>for respondida com:</span>
                    {ref.config.choices!.filter((c) => c.trim()).map((c) => (
                      <label key={c} className={s.check}>
                        <input type="checkbox" checked={q.show_if!.equals.includes(c)} onChange={(e) => {
                          const eq = e.target.checked ? [...q.show_if!.equals, c] : q.show_if!.equals.filter((x) => x !== c);
                          if (eq.length) onChange({ ...q, show_if: { ...q.show_if!, equals: eq } });
                        }} disabled={q.show_if!.equals.length === 1 && q.show_if!.equals[0] === c} />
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

      <div className={s.foot}>
        <Switch label={<span className="small">Obrigatória</span>} checked={q.required} onChange={(e) => onChange({ ...q, required: e.target.checked })} />
        <span className="spacer" />
        <IconButton icon="up" label={`Mover pergunta ${n} para cima`} data-act="up" disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButton icon="down" label={`Mover pergunta ${n} para baixo`} data-act="down" disabled={index === all.length - 1} onClick={() => onMove(1)} />
        <IconButton icon="duplicate" label={`Duplicar pergunta ${n}`} onClick={onDuplicate} />
        <IconButton icon="trash" label={`Excluir pergunta ${n}`} onClick={onRemove} />
      </div>
    </Card>
    </li>
  );
}

// ---------- Opções: uma linha por opção (Enter cria a próxima; colar várias linhas cria várias)

function Options({ q, error, onChange, onOther }: { q: Question; error?: QuestionProblem; onChange: (choices: string[]) => void; onOther: (on: boolean) => void }) {
  const choices = q.config.choices ?? [];
  const listRef = useRef<HTMLOListElement>(null);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  useEffect(() => {
    if (focusAt == null) return;
    listRef.current?.querySelector<HTMLInputElement>(`[data-opt="${focusAt}"]`)?.focus();
    setFocusAt(null);
  }, [focusAt, choices.length]);

  const marker = q.type === "single_choice" ? s.radio : q.type === "multiple_choice" ? s.box : s.index;
  const dupes = choices.map((c, i) => c.trim() !== "" && choices.findIndex((x) => x.trim() === c.trim()) !== i);
  const set = (i: number, v: string) => onChange(choices.map((c, j) => (j === i ? v : c)));
  const insert = (i: number, items: string[]) => { onChange([...choices.slice(0, i), ...items, ...choices.slice(i)]); setFocusAt(i + items.length - 1); };
  const remove = (i: number) => { onChange(choices.filter((_, j) => j !== i)); setFocusAt(Math.max(i - 1, 0)); };

  return (
    <Field as="div" label="Opções" error={error?.message}>
      {() => (
        <>
          <ol className={s.options} ref={listRef}>
            {choices.map((c, i) => (
              <li key={i} className={s.option}>
                <span className={marker} aria-hidden="true">{q.type === "dropdown" ? i + 1 : null}</span>
                <Input compact data-opt={i} value={c} maxLength={200} aria-label={`Opção ${i + 1}`}
                  aria-invalid={(error?.option === i || dupes[i]) || undefined} placeholder={`Opção ${i + 1}`}
                  onChange={(e) => set(i, e.target.value)}
                  onPaste={(e) => {
                    const lines = e.clipboardData.getData("text").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
                    if (lines.length < 2) return;
                    e.preventDefault();
                    const head = c.trim() ? [c] : [];
                    onChange([...choices.slice(0, i), ...head, ...lines, ...choices.slice(i + 1)]);
                    setFocusAt(i + head.length + lines.length - 1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); if (choices.length < 50) insert(i + 1, [""]); }
                    else if (e.key === "Backspace" && c === "" && choices.length > 1) { e.preventDefault(); remove(i); }
                  }} />
                <IconButton icon="close" label={`Remover opção ${i + 1}`} disabled={choices.length === 1} onClick={() => remove(i)} />
              </li>
            ))}
            {q.config.allow_other && (
              <li className={s.option} data-other>
                <span className={marker} aria-hidden="true">{q.type === "dropdown" ? choices.length + 1 : null}</span>
                <span className={s.otherPreview}>Outro: <em>o cliente escreve</em></span>
                <IconButton icon="close" label="Remover a opção Outro" onClick={() => onOther(false)} />
              </li>
            )}
          </ol>
          <div className={s.optActions}>
          {choices.length < 50 && (
            <Button variant="ghost" size="sm" icon="plus" data-add-opt className={s.addOpt} onClick={() => insert(choices.length, [""])}>
              Adicionar opção
            </Button>
          )}
          {!q.config.allow_other && (
            <Button variant="ghost" size="sm" icon="plus" className={s.addOpt} onClick={() => onOther(true)}>Adicionar “Outro”</Button>
          )}
          </div>
          <p className={s.muted}>Enter cria a próxima opção. Dá para colar uma lista, uma opção por linha. {plural(choices.filter((c) => c.trim()).length, "opção", "opções")}.</p>
        </>
      )}
    </Field>
  );
}

function MaxFiles({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commitValue = () => {
    const n = Math.min(Math.max(Number(text) || 1, 1), 20);
    setText(String(n));
    if (n !== value) onChange(n);
  };
  return (
    <Field label="Máximo de fotos" help="De 1 a 20. As fotos são compactadas no envio.">
      {(f) => <Input {...fieldProps(f)} compact className={s.maxFiles} inputMode="numeric" pattern="[0-9]*" value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, "").slice(0, 2))} onBlur={commitValue}
        onKeyDown={(e) => e.key === "Enter" && commitValue()} />}
    </Field>
  );
}

function GripIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />))}
    </svg>
  );
}

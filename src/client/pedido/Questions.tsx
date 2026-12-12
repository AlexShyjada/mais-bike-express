/** Campos das perguntas de cada serviço (todos os tipos), no estilo da ficha. */
import { useEffect, useRef, useState } from "react";
import { OTHER_PREFIX, addressText, formatCep, isOther, otherText, formatPhone, normalizePhone, type AddressValue, type AnswerValue, type PublicLimits, type Question } from "../../shared/types";
import { prepareImage, uploadImage } from "../lib/image";
import { lookupCep, mergeCep } from "../lib/cep";

export const isEmpty = (v: AnswerValue | undefined) =>
  v == null || v === "" || (Array.isArray(v) && !v.length) ||
  (typeof v === "object" && !Array.isArray(v) && !v.street && !v.district && !v.reference);

export function answerText(q: Question, v: AnswerValue | undefined): string {
  if (isEmpty(v)) return "—";
  if (q.type === "address") return addressText(v as AddressValue);
  if (q.type === "images") return `${(v as string[]).length} foto(s)`;
  if (q.type === "phone") return formatPhone(normalizePhone(String(v)) ?? String(v));
  if (q.type === "date") return String(v).split("-").reverse().join("/");
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

interface Props {
  q: Question;
  value: AnswerValue;
  error?: string;
  limits: PublicLimits | null;
  onChange: (v: AnswerValue) => void;
  onUploading: (delta: number) => void;
}

export function QuestionField({ q, value, error, limits, onChange, onUploading }: Props) {
  const id = `q-${q.id}`;
  const describedBy = [q.help && `${id}-help`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  const common = { "aria-invalid": !!error, "aria-describedby": describedBy };
  const label = <>{q.label}{!q.required && <span className="opt"> (opcional)</span>}</>;
  const group = q.type === "single_choice" || q.type === "multiple_choice" || q.type === "address" || q.type === "images";

  let control: React.ReactNode;
  switch (q.type) {
    case "long_text":
      control = <textarea id={id} className="input" rows={4} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} {...common} />;
      break;
    case "single_choice":
    case "multiple_choice": {
      const multi = q.type === "multiple_choice";
      const sel = multi ? ((value as string[]) ?? []) : value;
      const other = multi ? (sel as string[]).find(isOther) : isOther(sel) ? sel : undefined;
      const setOther = (v: string | undefined) => onChange(multi ? [...(sel as string[]).filter((x) => !isOther(x)), ...(v == null ? [] : [v])] : v ?? null);
      control = (
        <div className="choices" role={multi ? "group" : "radiogroup"} aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
          {(q.config.choices ?? []).map((c) => {
            const on = multi ? (sel as string[]).includes(c) : sel === c;
            return (
              <button type="button" key={c} role={multi ? "checkbox" : "radio"} aria-checked={on} className="choice row"
                onClick={() => onChange(multi ? (on ? (sel as string[]).filter((x) => x !== c) : [...(sel as string[]), c]) : c)}>
                <span className={multi ? "box" : "dot"} aria-hidden="true" />
                <span>{c}</span>
              </button>
            );
          })}
          {q.config.allow_other && (
            <OtherChoice id={id} multi={multi} value={other} onChange={setOther} />
          )}
        </div>
      );
      break;
    }
    case "dropdown": {
      const v = (value as string) ?? "";
      control = (
        <>
          <select id={id} className="input" value={isOther(v) ? "__outro" : v} onChange={(e) => onChange(e.target.value === "__outro" ? OTHER_PREFIX : e.target.value || null)} {...common}>
            <option value="">Escolha…</option>
            {(q.config.choices ?? []).map((c) => <option key={c}>{c}</option>)}
            {q.config.allow_other && <option value="__outro">Outro…</option>}
          </select>
          {isOther(v) && (
            <input className="input other-text" aria-label="Escreva sua resposta" placeholder="Escreva sua resposta" maxLength={200} autoFocus
              value={otherText(v)} onChange={(e) => onChange(OTHER_PREFIX + e.target.value)} />
          )}
        </>
      );
      break;
    }
    case "address":
      control = <AddressFields id={id} value={value as AddressValue | null} error={error} describedBy={describedBy} onChange={onChange} />;
      break;
    case "images":
      control = <Photos id={id} max={q.config.max_files ?? 5} value={(value as string[]) ?? []} limits={limits} onChange={onChange} onUploading={onUploading} />;
      break;
    default: {
      const t = { date: "date", number: "number", email: "email", phone: "tel", url: "url" } as Record<string, string>;
      const mode = { number: "decimal", email: "email", phone: "tel", url: "url" } as Record<string, React.HTMLAttributes<HTMLInputElement>["inputMode"]>;
      control = (
        <input id={id} className="input" type={t[q.type] ?? "text"} inputMode={mode[q.type]} value={value == null ? "" : String(value)}
          onChange={(e) => onChange(q.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)} {...common} />
      );
    }
  }

  return (
    <div className="field" data-field={q.id} role={group ? "group" : undefined} aria-labelledby={group ? `${id}-label` : undefined}>
      {group ? <div className="label" id={`${id}-label`}>{label}</div> : <label className="label" id={`${id}-label`} htmlFor={id}>{label}</label>}
      {q.help && <p className="hint" id={`${id}-help`}>{q.help}</p>}
      {control}
      {error && <p className="error" id={`${id}-err`}>{error}</p>}
    </div>
  );
}

/** "Outro" com texto livre: a resposta fica "Outro: <texto>". */
function OtherChoice({ id, multi, value, onChange }: { id: string; multi: boolean; value: string | undefined; onChange: (v: string | undefined) => void }) {
  const on = value != null;
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={on} className="choice row"
        onClick={() => { onChange(on && multi ? undefined : value ?? OTHER_PREFIX); if (!on) requestAnimationFrame(() => inputRef.current?.focus()); }}>
        <span className={multi ? "box" : "dot"} aria-hidden="true" />
        <span>Outro</span>
      </button>
      {on && (
        <input ref={inputRef} id={`${id}-outro`} className="input other-text" aria-label="Escreva sua resposta (Outro)" placeholder="Escreva sua resposta" maxLength={200}
          value={otherText(value)} onChange={(e) => onChange(OTHER_PREFIX + e.target.value)} />
      )}
    </>
  );
}

type Pending = { key: string; name: string; progress: number; error?: string };

function Photos({ id, max, value, limits, onChange, onUploading }: {
  id: string; max: number; value: string[]; limits: PublicLimits | null; onChange: (v: string[]) => void; onUploading: (d: number) => void;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const left = max - value.length - pending.filter((p) => !p.error).length;

  const add = async (files: FileList | null) => {
    if (!files) return;
    const list = [...files].slice(0, Math.max(left, 0));
    let ids = value;
    for (const raw of list) {
      const key = crypto.randomUUID();
      const update = (patch: Partial<Pending>) => setPending((p) => p.map((x) => (x.key === key ? { ...x, ...patch } : x)));
      setPending((p) => [...p, { key, name: raw.name, progress: 0 }]);
      onUploading(1);
      try {
        // Comprime antes de checar o formato: assim uma foto HEIC do iPhone vira WebP/JPEG no próprio celular.
        const file = await prepareImage(raw);
        if (limits && !limits.image_types.includes(file.type)) throw new Error("Formato não aceito. Use JPG, PNG ou WEBP.");
        if (limits && file.size > limits.max_upload_bytes) throw new Error("A foto passa de 10 MB.");
        const { id: upId } = await uploadImage("/api/public/uploads", file, (progress) => update({ progress }));
        setPreviews((p) => ({ ...p, [upId]: URL.createObjectURL(file) }));
        ids = [...ids, upId];
        onChange(ids);
        setPending((p) => p.filter((x) => x.key !== key));
      } catch (e) {
        update({ error: e instanceof Error ? e.message : "Não foi possível enviar." });
      } finally {
        onUploading(-1);
      }
    }
  };

  return (
    <div className="photos">
      <ul className="thumbs">
        {value.map((up) => (
          <li key={up} className="thumb">
            {previews[up] ? <img src={previews[up]} alt="" /> : <span className="thumb-ok">Foto enviada</span>}
            <button type="button" className="thumb-x" aria-label="Remover foto" onClick={() => onChange(value.filter((x) => x !== up))}>×</button>
          </li>
        ))}
        {pending.map((p) => (
          <li key={p.key} className="thumb pending">
            {p.error ? <span className="error">{p.error}</span> : <span role="status">Enviando {Math.round(p.progress * 100)}%</span>}
            {p.error && <button type="button" className="thumb-x" aria-label="Descartar" onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}>×</button>}
          </li>
        ))}
      </ul>
      {left > 0 && (
        <label className="upload" htmlFor={id}>
          <input id={id} type="file" accept="image/*" multiple onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
          + Adicionar foto <span className="opt">(até {max})</span>
        </label>
      )}
    </div>
  );
}

/**
 * Endereço com CEP primeiro: ao completar os 8 números, busca rua, bairro e cidade (ViaCEP, BrasilAPI de reserva)
 * e leva o foco para o número. Tudo continua editável: CEP geral da cidade não traz rua, e a busca pode falhar.
 */
export function AddressFields({ id, value, error, describedBy, onChange }: {
  id: string; value: AddressValue | null; error?: string; describedBy?: string; onChange: (a: AddressValue) => void;
}) {
  const a: AddressValue = value ?? { street: "", district: "", reference: "" };
  const latest = useRef(a);
  latest.current = a;
  const [lookup, setLookup] = useState<{ state: "idle" | "loading" | "found" | "notfound" | "fail"; cep?: string }>({ state: "idle" });
  const numberRef = useRef<HTMLInputElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<AddressValue>) => onChange({ ...latest.current, ...patch });
  const cep = (a.cep ?? "").replace(/\D/g, "");

  useEffect(() => {
    if (cep.length !== 8 || lookup.cep === cep) return;
    const ctrl = new AbortController();
    setLookup({ state: "loading", cep });
    lookupCep(cep, ctrl.signal)
      .then((r) => {
        if (!r) return setLookup({ state: "notfound", cep });
        const merged = mergeCep(latest.current, r);
        onChange(merged);
        setLookup({ state: "found", cep });
        requestAnimationFrame(() => (merged.street ? numberRef : streetRef).current?.focus());
      })
      .catch(() => { if (!ctrl.signal.aborted) setLookup({ state: "fail", cep }); });
    return () => ctrl.abort();
  }, [cep]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = cep.length !== 8 ? null
    : lookup.state === "loading" ? "Buscando endereço…"
    : lookup.state === "notfound" ? "Não achamos esse CEP. Confira os números ou preencha o endereço abaixo."
    : lookup.state === "fail" ? "Não deu para buscar o CEP agora. Preencha o endereço abaixo."
    : null;
  const bad = (v: string | undefined) => !!error && !v?.trim();

  return (
    <div className="address" aria-describedby={describedBy}>
      <label className="sub" htmlFor={`${id}-cep`}>CEP</label>
      <div className="cep-row">
        <input id={`${id}-cep`} className="input cep" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" maxLength={9}
          value={formatCep(a.cep)} onChange={(e) => set({ cep: e.target.value.replace(/\D/g, "").slice(0, 8) })}
          aria-invalid={!!error && cep.length !== 8} aria-describedby={`${id}-cep-status`} />
        <a className="cep-help" href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a>
      </div>
      <p className="cep-status" id={`${id}-cep-status`} role="status" aria-live="polite">{status}</p>
      <label className="sub" htmlFor={`${id}-street`}>Rua</label>
      <input ref={streetRef} id={`${id}-street`} className="input" autoComplete="address-line1" value={a.street} onChange={(e) => set({ street: e.target.value })} aria-invalid={bad(a.street)} />
      <div className="addr-pair">
        <div>
          <label className="sub" htmlFor={`${id}-number`}>Número</label>
          <input ref={numberRef} id={`${id}-number`} className="input" inputMode="text" autoComplete="address-line2" placeholder="ex.: 120" maxLength={20}
            value={a.number ?? ""} onChange={(e) => set({ number: e.target.value })} aria-invalid={bad(a.number)} />
        </div>
        <div>
          <label className="sub" htmlFor={`${id}-complement`}>Complemento <span className="opt">(opcional)</span></label>
          <input id={`${id}-complement`} className="input" autoComplete="address-line3" placeholder="apto, bloco, casa" maxLength={100}
            value={a.complement ?? ""} onChange={(e) => set({ complement: e.target.value })} />
        </div>
      </div>
      <label className="sub" htmlFor={`${id}-district`}>Bairro</label>
      <input id={`${id}-district`} className="input" value={a.district} onChange={(e) => set({ district: e.target.value })} aria-invalid={bad(a.district)} />
      <div className="addr-pair city">
        <div>
          <label className="sub" htmlFor={`${id}-city`}>Cidade</label>
          <input id={`${id}-city`} className="input" autoComplete="address-level2" value={a.city ?? ""} onChange={(e) => set({ city: e.target.value })} />
        </div>
        <div>
          <label className="sub" htmlFor={`${id}-state`}>UF</label>
          <input id={`${id}-state`} className="input" autoComplete="address-level1" maxLength={2} value={a.state ?? ""} onChange={(e) => set({ state: e.target.value.toUpperCase() })} />
        </div>
      </div>
      <label className="sub" htmlFor={`${id}-ref`}>Ponto de referência <span className="opt">(opcional)</span></label>
      <input id={`${id}-ref`} className="input" value={a.reference} onChange={(e) => set({ reference: e.target.value })} />
    </div>
  );
}

/**
 * Lista editável de textos curtos (uma linha por item), no padrão das opções do editor de perguntas:
 * Enter cria o próximo, Backspace num item vazio apaga, colar várias linhas cria vários, setas reordenam.
 */
import { useEffect, useRef, useState } from "react";
import { IconButton, Button } from "../../ui/Button";
import { Input } from "../../ui/Field";
import s from "./Questions.module.css";

export function ListEditor({ items, onChange, max = 40, itemLabel = "Item", placeholder, addLabel = "Adicionar item", numbered = true }: {
  items: string[]; onChange: (l: string[]) => void; max?: number; itemLabel?: string; placeholder?: string; addLabel?: string; numbered?: boolean;
}) {
  const ref = useRef<HTMLOListElement>(null);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  useEffect(() => {
    if (focusAt == null) return;
    ref.current?.querySelector<HTMLInputElement>(`[data-row="${focusAt}"]`)?.focus();
    setFocusAt(null);
  }, [focusAt, items.length]);

  const dupes = items.map((c, i) => c.trim() !== "" && items.findIndex((x) => x.trim().toLowerCase() === c.trim().toLowerCase()) !== i);
  const set = (i: number, v: string) => onChange(items.map((c, j) => (j === i ? v : c)));
  const insert = (i: number, add: string[]) => { onChange([...items.slice(0, i), ...add, ...items.slice(i)].slice(0, max)); setFocusAt(i + add.length - 1); };
  const remove = (i: number) => { onChange(items.filter((_, j) => j !== i)); setFocusAt(Math.max(i - 1, 0)); };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-row-act="${j}-${d < 0 ? "up" : "down"}"]:not(:disabled)`)?.focus());
  };

  return (
    <>
      {items.length > 0 && (
        <ol className={s.options} ref={ref}>
          {items.map((c, i) => (
            <li key={i} className={s.option}>
              {numbered && <span className={s.index} aria-hidden="true">{i + 1}</span>}
              <Input compact data-row={i} value={c} maxLength={160} aria-label={`${itemLabel} ${i + 1}`} placeholder={placeholder}
                aria-invalid={dupes[i] || undefined}
                onChange={(e) => set(i, e.target.value)}
                onPaste={(e) => {
                  const lines = e.clipboardData.getData("text").split(/\r?\n/).map((x) => x.replace(/^[-•*\d.)\s]+/, "").trim()).filter(Boolean);
                  if (lines.length < 2) return;
                  e.preventDefault();
                  const head = c.trim() ? [c] : [];
                  onChange([...items.slice(0, i), ...head, ...lines, ...items.slice(i + 1)].slice(0, max));
                  setFocusAt(Math.min(i + head.length + lines.length - 1, max - 1));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); if (items.length < max) insert(i + 1, [""]); }
                  else if (e.key === "Backspace" && c === "") { e.preventDefault(); remove(i); }
                }} />
              <IconButton icon="up" label={`Subir ${itemLabel.toLowerCase()} ${i + 1}`} data-row-act={`${i}-up`} disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton icon="down" label={`Descer ${itemLabel.toLowerCase()} ${i + 1}`} data-row-act={`${i}-down`} disabled={i === items.length - 1} onClick={() => move(i, 1)} />
              <IconButton icon="close" label={`Remover ${itemLabel.toLowerCase()} ${i + 1}`} onClick={() => remove(i)} />
            </li>
          ))}
        </ol>
      )}
      {items.length < max && (
        <div className={s.optActions}>
          <Button variant="ghost" size="sm" icon="plus" className={s.addOpt} onClick={() => insert(items.length, [""])}>{addLabel}</Button>
        </div>
      )}
      {dupes.some(Boolean) && <p className={s.muted} role="status">Há itens repetidos: eles são juntados ao salvar.</p>}
    </>
  );
}

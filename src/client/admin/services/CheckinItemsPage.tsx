/**
 * Partes do checklist de entrada da bike (vale para todas as OS). Mesmo padrão do editor de perguntas:
 * um cartão por parte, setas para reordenar, Desfazer ao remover. Remover arquiva: entradas antigas mantêm o nome.
 */
import { useEffect, useMemo, useState } from "react";
import type { CheckinItemDef } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { Button, IconButton } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Switch, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useCheckinItems, useSaveCheckinItems } from "../queries";
import s from "./Services.module.css";
import q from "./Questions.module.css";

type Row = { key: string; id?: string; label: string; hint: string; default_status: "ok" | "na" };
const toRows = (l: CheckinItemDef[]): Row[] => l.filter((d) => !d.archived).map((d) => ({ key: d.id, id: d.id, label: d.label, hint: d.hint, default_status: d.default_status }));

export function CheckinItemsPage() {
  const items = useCheckinItems();
  if (items.isPending) return <div className={s.list}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 120 }} />)}</div>;
  if (items.isError) return <ErrorState error={items.error} onRetry={() => items.refetch()} />;
  return <Editor initial={items.data} />;
}

function Editor({ initial }: { initial: CheckinItemDef[] }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState(false);
  const save = useSaveCheckinItems();
  const toast = useToast();
  const saved = useMemo(() => JSON.stringify(toRows(initial).map(({ key: _k, ...r }) => r)), [initial]);
  const dirty = JSON.stringify(rows.map(({ key: _k, ...r }) => r)) !== saved;

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", h);
    return () => removeEventListener("beforeunload", h);
  }, [dirty]);

  const names = rows.map((r) => r.label.trim().toLowerCase());
  const problem = (i: number) => (!rows[i].label.trim() ? "Dê um nome para a parte." : names.indexOf(names[i]) !== i ? "Esta parte já está na lista." : undefined);
  const update = (i: number, p: Partial<Row>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
    const key = rows[i].key;
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-part="${key}"] [data-act="${d < 0 ? "up" : "down"}"]:not(:disabled)`)?.focus());
  };
  const remove = (i: number) => {
    const prev = rows;
    setRows(rows.filter((_, j) => j !== i));
    toast(`“${rows[i].label || "Parte sem nome"}” saiu da lista.`, { action: { label: "Desfazer", onClick: () => setRows(prev) }, timeout: 8000 });
  };
  const add = () => {
    const key = `new-${crypto.randomUUID().slice(0, 8)}`;
    setRows((l) => [...l, { key, label: "", hint: "", default_status: "ok" }]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-part="${key}"] input`)?.focus());
  };

  const submit = () => {
    setCheck(true);
    const bad = rows.findIndex((_, i) => problem(i));
    if (bad >= 0) {
      setError(`Parte ${bad + 1}: ${problem(bad)!.toLowerCase()}`);
      document.querySelector<HTMLElement>(`[data-part="${rows[bad].key}"] input`)?.focus();
      return;
    }
    if (!rows.length) return setError("Deixe ao menos uma parte no checklist.");
    save.mutate(rows.map(({ key: _k, ...r }) => r), {
      onSuccess: (data) => { setError(null); setCheck(false); setRows(toRows(data)); toast("Checklist de entrada salvo. Vale para as próximas entradas."); },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <div className={s.editor}>
      <PageHeader title="Checklist de entrada" text="Partes que a equipe confere quando a bike chega. Vale para todos os serviços." />
      <section className={s.block} aria-labelledby="sec-partes">
        <div className={s.sectionHead}>
          <h2 id="sec-partes">Partes conferidas</h2>
          <span className="spacer" />
          <span className="muted small">{rows.length} {rows.length === 1 ? "parte" : "partes"}</span>
        </div>
        <p className={s.note}>Em cada parte a equipe marca OK, Avaria (já estava assim quando chegou) ou Não tem. Tirar uma parte da lista não muda as entradas já registradas.</p>
        <ol className={q.list}>
          {rows.map((r, i) => {
            const err = check ? problem(i) : undefined;
            return (
              <li key={r.key} data-part={r.key}>
                <Card className={q.card} data-invalid={err ? true : undefined}>
                  <div className={q.head} style={{ marginLeft: 0 }}>
                    <span className={q.num}>Parte {i + 1}</span>
                  </div>
                  <div className={q.body}>
                    <div className={s.grid2}>
                      <Field label="Nome" error={err}>{(f) => <Input {...fieldProps(f)} value={r.label} maxLength={60} placeholder="Ex.: Rodas e pneus" onChange={(e) => update(i, { label: e.target.value })} />}</Field>
                      <Field label="O que olhar" optional>{(f) => <Input {...fieldProps(f)} value={r.hint} maxLength={80} placeholder="Ex.: aro torto, pneu cortado" onChange={(e) => update(i, { hint: e.target.value })} />}</Field>
                    </div>
                  </div>
                  <div className={q.foot}>
                    <Switch label={<span className="small">Começa como “Não tem”</span>} checked={r.default_status === "na"}
                      onChange={(e) => update(i, { default_status: e.target.checked ? "na" : "ok" })} />
                    <span className="spacer" />
                    <IconButton icon="up" label={`Subir parte ${i + 1}`} data-act="up" disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton icon="down" label={`Descer parte ${i + 1}`} data-act="down" disabled={i === rows.length - 1} onClick={() => move(i, 1)} />
                    <IconButton icon="trash" label={`Remover parte ${i + 1}`} onClick={() => remove(i)} />
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
        {rows.length < 40 && <Button variant="outline" block icon="plus" className={q.addBtn} onClick={add}>Adicionar parte</Button>}
        <p className={s.explain} style={{ marginTop: "var(--s-3)" }}>“Começa como Não tem” serve para o que nem toda bike tem (ex.: parte elétrica). Em bike elétrica, “Bateria e parte elétrica” começa como OK.</p>
      </section>

      {error && <p className={s.error} role="alert"><Icon name="alert" size={16} /> {error}</p>}
      <div className={s.bar}>
        <span className="spacer" />
        <span className={s.dirty} role="status">{dirty ? "Alterações não salvas" : "Salvo"}</span>
        {dirty && <Button variant="ghost" size="sm" onClick={() => { setRows(toRows(initial)); setError(null); setCheck(false); }}>Descartar</Button>}
        <Button disabled={!dirty} loading={save.isPending} onClick={submit}>Salvar</Button>
      </div>
    </div>
  );
}

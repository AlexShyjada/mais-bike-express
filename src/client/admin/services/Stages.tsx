/**
 * Etapas do quadro de UM serviço, editadas dentro do editor do serviço (não há mais módulo global de etapas).
 * Etapas não entram nas versões: valem na hora, para os pedidos novos e os antigos.
 */
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { type Column, COLUMN_COLOR_LABELS, COLUMN_COLORS, type ColumnColor } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button, IconButton } from "../../ui/Button";
import { choicesClass, Choice, Field, Input } from "../../ui/Field";
import { colorVar, Dot } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useColumns, useDeleteColumn, useReorderColumns, useSaveColumn } from "../queries";
import s from "./Stages.module.css";
import sv from "./Services.module.css";

type Editing = { column: Column | null } | null;

export function StagesSection({ serviceId, serviceSlug }: { serviceId: string; serviceSlug: string }) {
  const all = useColumns();
  const list = all.data?.filter((c) => c.service_id === serviceId);
  const reorder = useReorderColumns();
  const del = useDeleteColumn();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Column | null>(null);

  function moveColumn(index: number, dir: -1 | 1) {
    const next = [...list!];
    const [c] = next.splice(index, 1);
    next.splice(index + dir, 0, c);
    reorder.mutate(next.map((x) => x.id), { onError: (e) => toast(errorMessage(e), { type: "error" }) });
    // mantém o foco no mesmo botão depois da troca de posição
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-col-id="${c.id}"]`);
      (row?.querySelector<HTMLElement>(`[data-act="${dir < 0 ? "up" : "down"}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>('[data-act="edit"]'))?.focus();
    });
  }

  async function remove(c: Column) {
    if (list!.length <= 1) return toast("O quadro precisa de pelo menos uma etapa.", { type: "error" });
    if (c.card_count) return setDeleting(c);
    const ok = await confirm({ title: "Excluir etapa?", message: `A etapa “${c.name}” será removida do quadro.`, confirmLabel: "Excluir etapa", danger: true });
    if (ok) del.mutate({ id: c.id }, { onSuccess: () => toast("Etapa excluída"), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  }

  return (
    <section id="etapas" className={sv.block} aria-labelledby="sec-etapas">
      <div className={sv.sectionHead}>
        <h2 id="sec-etapas">Etapas do quadro</h2>
        <span className="spacer" />
        <Link to={`/?servico=${serviceSlug}`} className={sv.preview}>Ver o quadro <Icon name="right" size={14} /></Link>
      </div>
      <p className={sv.note}>As colunas do quadro de pedidos deste serviço. Pedidos novos entram sempre na primeira etapa. Mudanças aqui valem na hora, sem precisar publicar.</p>
      {all.isError ? (
        <ErrorState error={all.error} onRetry={() => all.refetch()} />
      ) : !list ? (
        <Skeleton style={{ height: 200 }} />
      ) : (
        <ol className={s.list}>
          {list.map((c, i) => (
            <li key={c.id} className={s.item} data-col-id={c.id}>
              <Dot color={c.color} />
              <div className={s.grow}>
                <div className={s.name}>{c.name}</div>
                <div className="muted small">{plural(c.card_count, "pedido", "pedidos")}{i === 0 && " · entrada"}</div>
              </div>
              <div className={s.actions}>
                <IconButton icon="up" data-act="up" label={`Mover ${c.name} para cima`} disabled={i === 0} onClick={() => moveColumn(i, -1)} />
                <IconButton icon="down" data-act="down" label={`Mover ${c.name} para baixo`} disabled={i === list.length - 1} onClick={() => moveColumn(i, 1)} />
                <IconButton icon="edit" data-act="edit" label={`Editar ${c.name}`} onClick={() => setEditing({ column: c })} />
                <IconButton icon="trash" label={`Excluir ${c.name}`} onClick={() => remove(c)} />
              </div>
            </li>
          ))}
        </ol>
      )}
      <div><Button variant="outline" size="sm" icon="plus" onClick={() => setEditing({ column: null })}>Nova etapa</Button></div>
      {editing && <ColumnSheet column={editing.column} serviceId={serviceId} onClose={() => setEditing(null)} />}
      {deleting && list && <MoveAndDeleteSheet column={deleting} columns={list} onClose={() => setDeleting(null)} />}
    </section>
  );
}

function ColumnSheet({ column, serviceId, onClose }: { column: Column | null; serviceId: string | null; onClose: () => void }) {
  const [name, setName] = useState(column?.name ?? "");
  const [color, setColor] = useState<ColumnColor>(column?.color ?? "gray");
  const [error, setError] = useState("");
  const save = useSaveColumn();
  const toast = useToast();
  const formId = "column-form";

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const dialog = e.currentTarget.closest("dialog");
    if (!name.trim()) return setError("Dê um nome para a etapa.");
    save.mutate({ id: column?.id, name: name.trim(), color, ...(!column && { service_id: serviceId }) }, {
      onSuccess: () => { dialog?.close(); toast(column ? "Etapa atualizada" : "Etapa criada"); },
      onError: (ex) => setError(errorMessage(ex)),
    });
  }

  return (
    <Sheet
      variant="sheet"
      title={column ? "Editar etapa" : "Nova etapa"}
      onClose={onClose}
      footer={
        <>
          <Button variant="link" onClick={(e) => e.currentTarget.closest("dialog")?.close()}>Cancelar</Button>
          <Button variant="dark" type="submit" form={formId} loading={save.isPending}>Salvar</Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit} noValidate>
        <Field label="Nome da etapa" error={error}>
          {(f) => (
            <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} autoFocus maxLength={60}
              value={name} placeholder="Ex.: Em aprovação" onChange={(e) => { setName(e.target.value); setError(""); }} />
          )}
        </Field>
        <Field label="Cor" as="fieldset">
          {() => (
            <div className={s.swatches}>
              {COLUMN_COLORS.map((c) => (
                <label key={c} className={s.swatch}>
                  <input type="radio" name="color" value={c} checked={color === c} onChange={() => setColor(c)} aria-label={COLUMN_COLOR_LABELS[c]} />
                  <span style={colorVar(c)} />
                </label>
              ))}
            </div>
          )}
        </Field>
      </form>
    </Sheet>
  );
}

function MoveAndDeleteSheet({ column, columns, onClose }: { column: Column; columns: Column[]; onClose: () => void }) {
  const others = columns.filter((c) => c.id !== column.id);
  const [target, setTarget] = useState(others[0]?.id);
  const del = useDeleteColumn();
  const toast = useToast();
  return (
    <Sheet
      variant="sheet"
      title="Excluir etapa"
      onClose={onClose}
      footer={
        <>
          <Button variant="link" onClick={(e) => e.currentTarget.closest("dialog")?.close()}>Cancelar</Button>
          <Button
            variant="dark"
            loading={del.isPending}
            onClick={(e) => {
              const dialog = e.currentTarget.closest("dialog");
              del.mutate({ id: column.id, moveTo: target }, {
                onSuccess: () => { dialog?.close(); toast("Etapa excluída e pedidos movidos"); },
                onError: (ex) => toast(errorMessage(ex), { type: "error" }),
              });
            }}
          >
            Mover e excluir
          </Button>
        </>
      }
    >
      <Field as="fieldset" label={`“${column.name}” tem ${plural(column.card_count, "pedido", "pedidos")}. Para onde devem ir?`}>
        {() => (
          <div className={choicesClass}>
            {others.map((c) => (
              <Choice key={c.id} type="radio" name="to" value={c.id} checked={target === c.id} onChange={() => setTarget(c.id)}
                label={<span className="row"><Dot color={c.color} />{c.name}</span>} />
            ))}
          </div>
        )}
      </Field>
    </Sheet>
  );
}

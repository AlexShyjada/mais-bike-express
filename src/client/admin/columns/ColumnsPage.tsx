import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { type Column, COLUMN_COLOR_LABELS, COLUMN_COLORS, type ColumnColor } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button, Fab, IconButton } from "../../ui/Button";
import { choicesClass, Choice, Field, Input, Select } from "../../ui/Field";
import { colorVar, Dot } from "../../ui/Chip";
import { useConfirm } from "../../ui/Confirm";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useColumns, useDeleteColumn, useReorderColumns, useSaveColumn, useServices } from "../queries";
import s from "./Columns.module.css";

type Editing = { column: Column | null } | null;

/** Etapas de UM quadro: o do serviço em ?servico=<id>, ou o modelo (sem parâmetro) copiado para serviços novos. */
export function ColumnsPage() {
  const all = useColumns();
  const services = useServices();
  const [params, setParams] = useSearchParams();
  const serviceId = params.get("servico") || null;
  const service = services.data?.find((v) => v.id === serviceId);
  const list = all.data?.filter((c) => c.service_id === serviceId);
  const columns = { data: list };
  const reorder = useReorderColumns();
  const del = useDeleteColumn();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Column | null>(null);

  function moveColumn(index: number, dir: -1 | 1) {
    const list = [...columns.data!];
    const [c] = list.splice(index, 1);
    list.splice(index + dir, 0, c);
    reorder.mutate(list.map((x) => x.id), { onError: (e) => toast(errorMessage(e), { type: "error" }) });
    // mantém o foco no mesmo botão depois da troca de posição
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-col-id="${c.id}"]`);
      (row?.querySelector<HTMLElement>(`[data-act="${dir < 0 ? "up" : "down"}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>('[data-act="edit"]'))?.focus();
    });
  }

  async function remove(c: Column) {
    if (columns.data!.length <= 1) return toast("O quadro precisa de pelo menos uma etapa.", { type: "error" });
    if (c.card_count) return setDeleting(c);
    const ok = await confirm({ title: "Excluir etapa?", message: `A etapa “${c.name}” será removida do quadro.`, confirmLabel: "Excluir etapa", danger: true });
    if (ok) del.mutate({ id: c.id }, { onSuccess: () => toast("Etapa excluída"), onError: (e) => toast(errorMessage(e), { type: "error" }) });
  }

  const add = () => setEditing({ column: null });

  return (
    <div className={s.wrap}>
      <PageHeader
        title={service ? `Etapas · ${service.name}` : "Etapas do quadro"}
        text={serviceId
          ? "Cada serviço tem o seu quadro. Novos pedidos deste serviço entram sempre na primeira etapa."
          : "Modelo: as etapas que um serviço novo recebe ao ser criado. Mudar aqui não altera os quadros que já existem."}
        action={<Button icon="plus" onClick={add}>Nova etapa</Button>} />
      <div className={s.picker}>
        <Field label="Quadro">
          {(f) => (
            <Select id={f.id} value={serviceId ?? ""} onChange={(e) => setParams(e.target.value ? { servico: e.target.value } : {}, { replace: true })}>
              {(services.data ?? []).filter((v) => !v.archived || v.id === serviceId).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              <option value="">Modelo para serviços novos</option>
            </Select>
          )}
        </Field>
        {serviceId && <Link to={`/?servico=${service?.slug ?? ""}`} className={s.back}>Ver o quadro <Icon name="right" size={16} /></Link>}
      </div>
      {all.isError ? (
        <ErrorState error={all.error} onRetry={() => all.refetch()} />
      ) : !list ? (
        <Skeleton style={{ height: 320 }} />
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
      <Fab icon="plus" onClick={add}>Nova etapa</Fab>
      {editing && <ColumnSheet column={editing.column} serviceId={serviceId} onClose={() => setEditing(null)} />}
      {deleting && columns.data && <MoveAndDeleteSheet column={deleting} columns={columns.data} onClose={() => setDeleting(null)} />}
    </div>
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

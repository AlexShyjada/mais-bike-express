import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button, Fab } from "../../ui/Button";
import { Badge } from "../../ui/Chip";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet, closeNearestDialog } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useCreateService, useServices } from "../queries";
import s from "./Services.module.css";

export function ServicesPage() {
  const services = useServices();
  const [creating, setCreating] = useState(false);
  const newBtn = <Button icon="plus" onClick={() => setCreating(true)}>Novo serviço</Button>;

  return (
    <>
      <PageHeader title="Serviços" text="O que aparece no formulário de pedido. Cada publicação vira uma versão: pedidos antigos guardam a que usaram." action={newBtn} />
      {services.isPending ? (
        <div className={s.list}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 76 }} />)}</div>
      ) : services.isError ? (
        <ErrorState error={services.error} onRetry={() => services.refetch()} />
      ) : !services.data.length ? (
        <EmptyState icon="form" title="Nenhum serviço" text="Crie o primeiro serviço para o formulário de pedido." action={newBtn} />
      ) : (
        <ul className={s.list}>
          {services.data.map((v) => (
            <li key={v.id} className={s.item} data-archived={v.archived || undefined}>
              <Link to={`/servicos/${v.id}`} className={s.link}>
                <span className={s.name}>{v.name}</span>
                <span className={s.badges}>
                  {v.archived ? <Badge tone="off">Arquivado</Badge>
                    : v.published_version ? <Badge tone="success">No ar · versão {v.published_version}</Badge>
                    : <Badge tone="off">Nunca publicado</Badge>}
                  {v.has_draft && <Badge>Rascunho</Badge>}
                  {v.scheduling_mode === "slot" && <Badge><Icon name="calendar" size={14} /> Com horário</Badge>}
                </span>
                <span className={s.sub}>{plural(v.order_count, "pedido", "pedidos")}</span>
              </Link>
              <Icon name="left" className={s.chev} />
            </li>
          ))}
        </ul>
      )}
      <Fab icon="plus" onClick={() => setCreating(true)}>Novo serviço</Fab>
      {creating && <NewService onClose={() => setCreating(false)} />}
    </>
  );
}

function NewService({ onClose }: { onClose: () => void }) {
  const create = useCreateService();
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  return (
    <Sheet title="Novo serviço" variant="dialog" onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={(e) => closeNearestDialog(e.currentTarget)}>Cancelar</Button>
        <Button type="submit" form="new-service" loading={create.isPending}>Criar e editar</Button>
      </>}>
      <form id="new-service" onSubmit={(e) => {
        e.preventDefault();
        create.mutate(name, {
          onSuccess: ({ id }) => { toast("Serviço criado como rascunho."); navigate(`/servicos/${id}`); },
          onError: (err) => setError(errorMessage(err)),
        });
      }}>
        <Field label="Nome do serviço" help="Ex.: Regulagem de freios. Você define perguntas e agenda em seguida." error={error}>
          {(ids) => <Input {...fieldProps(ids)} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Sheet>
  );
}

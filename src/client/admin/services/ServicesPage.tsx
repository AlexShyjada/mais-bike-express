/** Serviços: cartões com capa e ações diretas (mesma estrutura de Formulários na Papeloteca). */
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button, buttonClass, Fab } from "../../ui/Button";
import { Badge } from "../../ui/Chip";
import { Card } from "../../ui/Card";
import { EmptyState, ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet, closeNearestDialog } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { useShareLink } from "../orders/ShareSheet";
import { useCreateService, useServices } from "../queries";
import s from "./Services.module.css";

export function ServicesPage() {
  const services = useServices();
  const share = useShareLink();
  const [creating, setCreating] = useState(false);
  const newBtn = <Button size="sm" icon="plus" onClick={() => setCreating(true)}>Novo serviço</Button>;

  return (
    <>
      <PageHeader title="Serviços" text="Página no site, perguntas ao cliente e quadro de etapas de cada serviço." action={newBtn} />
      {services.isPending ? (
        <div className={s.grid}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 260 }} />)}</div>
      ) : services.isError ? (
        <ErrorState error={services.error} onRetry={() => services.refetch()} />
      ) : !services.data.length ? (
        <EmptyState icon="form" title="Nenhum serviço" text="Crie o primeiro serviço para o formulário de pedido." action={newBtn} />
      ) : (
        <div className={s.grid}>
          {services.data.map((v) => {
            const live = !!v.published_version && !v.archived;
            return (
              <Card as="article" key={v.id} className={s.card} data-archived={v.archived || undefined}>
                <Link className={s.cover} to={`/servicos/${v.id}`} aria-hidden="true" tabIndex={-1}>
                  <img src={`/site/fotos/${v.photo}-800.webp`} alt="" loading="lazy" />
                </Link>
                <div>
                  <div className={s.cardHead}>
                    <h2 className={s.cardTitle}><Link to={`/servicos/${v.id}`}>{v.name}</Link></h2>
                    {v.archived ? <Badge tone="off">Arquivado</Badge>
                      : v.published_version ? <Badge tone="success">No ar</Badge>
                      : <Badge tone="off">Rascunho</Badge>}
                  </div>
                  <p className="muted small">
                    {v.published_version ? `Versão ${v.published_version}` : "Nunca publicado"}{v.has_draft && v.published_version ? " · rascunho pendente" : ""} · {plural(v.order_count, "pedido", "pedidos")}
                  </p>
                  <p className={`muted xsmall ${s.slug}`}>{v.scheduling_mode === "slot" && <><Icon name="calendar" size={12} /> Com horário · </>}/pedido?servico={v.slug}</p>
                </div>
                <div className={s.actions}>
                  <Link className={buttonClass({ variant: "outline", size: "sm" })} to={`/servicos/${v.id}`}><Icon name="edit" size={16} />Editar</Link>
                  <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => share(v.name, v.slug)} disabled={!live}>
                    <Icon name="share" size={16} />Enviar link
                  </button>
                  {live && (
                    <a className={buttonClass({ variant: "ghost", size: "sm" })} href={`/servicos/${v.slug}`} target="_blank" rel="noopener">
                      <Icon name="external" size={16} />Abrir
                    </a>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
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
        <Field label="Nome do serviço" help="Ex.: Regulagem de freios. Página, perguntas e etapas você define em seguida." error={error}>
          {(ids) => <Input {...fieldProps(ids)} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Sheet>
  );
}

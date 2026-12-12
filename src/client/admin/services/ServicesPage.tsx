/**
 * Serviços: cartões com capa e ações diretas (mesma estrutura de Formulários na Papeloteca).
 * Filtro: busca por nome e chips de situação (No ar, Rascunho, Arquivados, Com pedidos). URL: ?q=&situacao=.
 */
import { useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { ServiceSummary } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button, buttonClass, Fab } from "../../ui/Button";
import { Badge, Chip } from "../../ui/Chip";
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
import seo from "../site/Seo.module.css";

type Status = "todos" | "no-ar" | "rascunho" | "arquivados" | "com-pedidos";
const STATUSES: [Status, string, (v: ServiceSummary) => boolean][] = [
  ["todos", "Ativos", (v) => !v.archived],
  ["no-ar", "No ar", (v) => !v.archived && !!v.published_version],
  ["rascunho", "Rascunho", (v) => !v.archived && !v.published_version],
  ["com-pedidos", "Com pedidos", (v) => v.order_count > 0],
  ["arquivados", "Arquivados", (v) => v.archived],
];
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function ServicesPage() {
  const services = useServices();
  const share = useShareLink();
  const [creating, setCreating] = useState(false);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const q = norm(useDeferredValue(query.trim()));
  const status = (STATUSES.find(([k]) => k === params.get("situacao")) ?? STATUSES[0]);
  const setStatus = (k: Status) => setParams((p) => { if (k === "todos") p.delete("situacao"); else p.set("situacao", k); return p; }, { replace: true });
  const all = services.data ?? [];
  const list = useMemo(() => all.filter((v) => status[2](v) && (!q || norm(`${v.name} ${v.slug}`).includes(q))), [all, status, q]);
  const newBtn = <Button size="sm" icon="plus" onClick={() => setCreating(true)}>Novo serviço</Button>;
  const headActions = (
    <div className={s.headActions}>
      <Link className={buttonClass({ variant: "outline", size: "sm" })} to="/site"><Icon name="search" size={16} />Site e Google</Link>
      <Link className={buttonClass({ variant: "outline", size: "sm" })} to="/servicos/checklist-entrada"><Icon name="check" size={16} />Checklist de entrada</Link>
      {newBtn}
    </div>
  );

  return (
    <>
      <PageHeader title="Serviços" text="Página no site, perguntas ao cliente, preço e horário de cada serviço." action={headActions} />
      <Link className={seo.mobileLink} to="/site"><Icon name="search" size={16} />Site e Google: endereço, horário e bairros</Link>
      <Link className={seo.mobileLink} to="/servicos/checklist-entrada"><Icon name="check" size={16} />Checklist de entrada: partes conferidas na chegada</Link>
      {services.isPending ? (
        <div className={s.grid}>{[0, 1, 2].map((i) => <Skeleton key={i} style={{ height: 260 }} />)}</div>
      ) : services.isError ? (
        <ErrorState error={services.error} onRetry={() => services.refetch()} />
      ) : !services.data.length ? (
        <EmptyState icon="form" title="Nenhum serviço" text="Crie o primeiro serviço para o formulário de pedido." action={newBtn} />
      ) : (
        <>
        <div className={s.filters}>
          <form className={s.search} role="search" onSubmit={(e) => e.preventDefault()}>
            <Icon name="search" size={18} />
            <label className="sr-only" htmlFor="svc-q">Buscar serviços</label>
            <input id="svc-q" type="search" placeholder="Buscar serviço" value={query} autoComplete="off" enterKeyHint="search"
              onChange={(e) => { setQuery(e.target.value); setParams((p) => { if (e.target.value) p.set("q", e.target.value); else p.delete("q"); return p; }, { replace: true }); }} />
          </form>
          <div className={s.chips} role="group" aria-label="Filtrar por situação">
            {STATUSES.map(([k, label, test]) => (
              <Chip key={k} aria-pressed={status[0] === k} onClick={() => setStatus(k)}>{label} <span className={s.count}>{all.filter(test).length}</span></Chip>
            ))}
          </div>
        </div>
        <p className="sr-only" role="status">{plural(list.length, "serviço", "serviços")}</p>
        {!list.length ? (
          <EmptyState icon="search" title="Nenhum serviço encontrado" text={q ? `Nada com “${query.trim()}” em ${status[1].toLowerCase()}.` : `Nenhum serviço em ${status[1].toLowerCase()}.`}
            action={<Button variant="outline" size="sm" onClick={() => { setQuery(""); setParams(new URLSearchParams(), { replace: true }); }}>Limpar filtros</Button>} />
        ) : (
        <div className={s.grid}>
          {list.map((v) => {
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
        </>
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
        <Field label="Nome do serviço" help="Ex.: Regulagem de freios. Página, perguntas e preço você define em seguida." error={error}>
          {(ids) => <Input {...fieldProps(ids)} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Sheet>
  );
}

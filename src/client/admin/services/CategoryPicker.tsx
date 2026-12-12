/**
 * Campo Categoria do serviço, no jeito das opções de select do Notion: escolher, digitar para criar,
 * "…" na opção para renomear, trocar o ícone do site e excluir. Não há tela separada de gestão.
 * A categoria é do serviço (não da versão): muda na hora, sem publicar.
 * Excluir nunca apaga serviço: se a categoria estiver em uso, pede para onde mover os serviços.
 */
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { CATEGORY_ICONS, type ServiceCategory } from "../../../shared/types";
import sprite from "../../../site/partials/sprite.html?raw";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { useCategories, useCategoryAction, useSetServiceCategory } from "../queries";
import s from "./CategoryPicker.module.css";

/** Desenho dos ícones do site (mesmo sprite das páginas públicas), para o painel mostrar o que vai para o site. */
const SITE_ICON: Record<string, string> = Object.fromEntries(
  [...sprite.matchAll(/<symbol id="i-([a-z-]+)"[^>]*>([\s\S]*?)<\/symbol>/g)].map((m) => [m[1], m[2]]),
);
export function SiteIcon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg className={s.siteIcon} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: SITE_ICON[name] ?? SITE_ICON.bike ?? "" }} />
  );
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

type View = { kind: "list" } | { kind: "edit"; id: string } | { kind: "delete"; id: string };

export function CategoryPicker({ serviceId, value, labelId }: { serviceId: string; value: string | null; labelId?: string }) {
  const cats = useCategories();
  const action = useCategoryAction();
  const setCat = useSetServiceCategory();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  /** Abre para cima quando não cabe embaixo (a barra fixa de Publicar fica no rodapé). */
  const [up, setUp] = useState(false);
  const [view, setView] = useState<View>({ kind: "list" });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const list = cats.data ?? [];
  const current = list.find((c) => c.id === value) ?? null;
  const filtered = useMemo(() => list.filter((c) => norm(c.label).includes(norm(query))), [list, query]);
  const canCreate = query.trim().length >= 2 && !list.some((c) => norm(c.label) === norm(query));
  const rows = filtered.length + (canCreate ? 1 : 0);

  const close = (focus = true) => {
    setOpen(false); setView({ kind: "list" }); setQuery(""); setActive(0);
    if (focus) trigger.current?.focus();
  };

  // Fecha ao clicar fora (o celular usa o fundo escuro, que também fecha)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  useEffect(() => { if (open && view.kind === "list") input.current?.focus(); }, [open, view.kind]);
  useEffect(() => { setActive(0); }, [query]);

  const fail = (e: unknown) => toast(errorMessage(e), { type: "error" });

  const choose = (c: ServiceCategory) => {
    close();
    if (c.id === value) return;
    setCat.mutate({ id: serviceId, category_id: c.id }, {
      onSuccess: () => toast(`Categoria: ${c.label}. Já vale no site.`),
      onError: fail,
    });
  };

  const create = () => {
    const label = query.trim();
    action.mutate({ op: "create", label }, {
      onSuccess: (r) => {
        close();
        setCat.mutate({ id: serviceId, category_id: (r as { id: string }).id }, {
          onSuccess: () => toast(`Categoria “${label}” criada e escolhida.`),
          onError: fail,
        });
      },
      onError: fail,
    });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, rows - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (active < filtered.length) choose(filtered[active]);
      else if (canCreate) create();
    }
  };

  const panelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (view.kind === "list") close(); else setView({ kind: "list" });
  };

  return (
    <div className={s.wrap} ref={wrap}>
      <button
        ref={trigger} type="button" className={s.trigger} aria-haspopup="dialog" aria-expanded={open}
        aria-labelledby={labelId ? `${labelId} ${listId}-value` : undefined}
        onClick={() => {
          if (open) return close();
          const r = trigger.current!.getBoundingClientRect();
          setUp(window.innerHeight - r.bottom < 520 && r.top > window.innerHeight - r.bottom);
          setOpen(true);
        }} disabled={cats.isPending}
      >
        <span id={`${listId}-value`} className={s.value}>
          {current ? <><span className={s.optIcon}><SiteIcon name={current.icon} /></span>{current.label}</>
            : <span className={s.placeholder}>{cats.isPending ? "Carregando…" : "Escolha uma categoria"}</span>}
        </span>
        <Icon name="down" />
      </button>

      {open && (
        <>
          <div className={s.scrim} aria-hidden="true" onClick={() => close()} />
          <div className={s.panel} data-up={up || undefined} role="dialog" aria-label="Categorias do catálogo" onKeyDown={panelKey}>
            {view.kind === "list" && (
              <>
                <div className={s.searchRow}>
                  <input
                    ref={input} className={s.search} placeholder="Buscar ou criar categoria" value={query} maxLength={40}
                    onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey}
                    role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
                    aria-activedescendant={rows ? `${listId}-${active}` : undefined}
                  />
                </div>
                <p className={s.caption}>Escolha uma categoria ou crie uma</p>
                <ul className={s.options} role="listbox" id={listId} aria-label="Categorias">
                  {filtered.map((c, i) => (
                    <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={c.id === value}
                      className={s.option} data-active={i === active || undefined} onMouseEnter={() => setActive(i)}>
                      <button type="button" className={s.optMain} tabIndex={-1} onClick={() => choose(c)}>
                        <span className={s.optIcon}><SiteIcon name={c.icon} /></span>
                        <span className={s.optLabel}>{c.label}</span>
                        <span className={s.count}>{c.service_count}</span>
                        {c.id === value && <span className={s.check}><Icon name="check" /></span>}
                      </button>
                      <button type="button" className={s.more} aria-label={`Editar ${c.label}`} title="Renomear, ícone e excluir"
                        onClick={() => setView({ kind: "edit", id: c.id })}>
                        <Icon name="more" />
                      </button>
                    </li>
                  ))}
                  {canCreate && (
                    <li id={`${listId}-${filtered.length}`} role="option" aria-selected={false} className={s.option}
                      data-active={active === filtered.length || undefined} onMouseEnter={() => setActive(filtered.length)}>
                      <button type="button" className={s.optMain} tabIndex={-1} onClick={create} disabled={action.isPending}>
                        <span className={s.optIcon}><Icon name="plus" /></span>
                        <span className={s.optLabel}>Criar <strong>“{query.trim()}”</strong></span>
                      </button>
                    </li>
                  )}
                  {!rows && <li className={s.empty}>Digite pelo menos 2 letras para criar.</li>}
                </ul>
              </>
            )}
            {view.kind === "edit" && (() => {
              const c = list.find((x) => x.id === view.id);
              return c ? <EditView key={c.id} cat={c} onlyOne={list.length <= 1} onBack={() => setView({ kind: "list" })}
                onDelete={() => setView({ kind: "delete", id: c.id })} /> : null;
            })()}
            {view.kind === "delete" && (() => {
              const c = list.find((x) => x.id === view.id);
              return c ? <DeleteView cat={c} others={list.filter((x) => x.id !== c.id)} onBack={() => setView({ kind: "edit", id: c.id })}
                onDone={() => setView({ kind: "list" })} /> : null;
            })()}
          </div>
        </>
      )}
    </div>
  );
}

function PanelHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className={s.head}>
      <button type="button" className={s.back} onClick={onBack} aria-label="Voltar para as categorias"><Icon name="left" /></button>
      <span className={s.headTitle}>{title}</span>
    </div>
  );
}

function EditView({ cat, onlyOne, onBack, onDelete }: { cat: ServiceCategory; onlyOne: boolean; onBack: () => void; onDelete: () => void }) {
  const action = useCategoryAction();
  const toast = useToast();
  const [label, setLabel] = useState(cat.label);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.focus(); nameRef.current?.select(); }, []);

  const saveName = () => {
    const v = label.trim();
    if (v === cat.label) return;
    if (v.length < 2) { setLabel(cat.label); return; }
    action.mutate({ op: "update", id: cat.id, label: v }, {
      onError: (e) => { setLabel(cat.label); toast(errorMessage(e), { type: "error" }); },
    });
  };

  return (
    <>
      <PanelHead title="Editar categoria" onBack={() => { saveName(); onBack(); }} />
      <div className={s.body}>
        <input ref={nameRef} className={s.search} aria-label="Nome da categoria" value={label} maxLength={40}
          onChange={(e) => setLabel(e.target.value)} onBlur={saveName}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); onBack(); } }} />
        <p className={s.note}>{cat.service_count ? `${plural(cat.service_count, "serviço", "serviços")} nesta categoria.` : "Nenhum serviço nesta categoria ainda."}</p>
      </div>
      <p className={s.caption} id={`ic-${cat.id}`}>Ícone no site</p>
      <div className={s.icons} role="radiogroup" aria-labelledby={`ic-${cat.id}`}>
        {CATEGORY_ICONS.map((i) => (
          <button key={i.id} type="button" role="radio" aria-checked={cat.icon === i.id} className={s.iconOpt}
            aria-label={i.label} title={i.label}
            onClick={() => cat.icon !== i.id && action.mutate({ op: "update", id: cat.id, icon: i.id }, {
              onError: (e) => toast(errorMessage(e), { type: "error" }),
            })}>
            <SiteIcon name={i.id} size={20} />
          </button>
        ))}
      </div>
      <div className={s.divider} />
      <button type="button" className={s.danger} onClick={onDelete} disabled={onlyOne}
        title={onlyOne ? "O catálogo precisa de pelo menos uma categoria." : undefined}>
        <Icon name="trash" /> Excluir categoria
      </button>
    </>
  );
}

function DeleteView({ cat, others, onBack, onDone }: { cat: ServiceCategory; others: ServiceCategory[]; onBack: () => void; onDone: () => void }) {
  const action = useCategoryAction();
  const toast = useToast();
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const used = cat.service_count > 0;
  const target = others.find((o) => o.id === moveTo);
  const run = () => action.mutate({ op: "delete", id: cat.id, moveTo: used ? moveTo : undefined }, {
    onSuccess: () => {
      toast(used ? `“${cat.label}” excluída. ${plural(cat.service_count, "serviço foi", "serviços foram")} para “${target?.label}”.` : `“${cat.label}” excluída.`);
      onDone();
    },
    onError: (e) => toast(errorMessage(e), { type: "error" }),
  });

  return (
    <>
      <PanelHead title={`Excluir “${cat.label}”`} onBack={onBack} />
      <div className={s.body}>
        {used ? (
          <>
            <p className={s.text}>
              <strong>{plural(cat.service_count, "serviço usa", "serviços usam")}</strong> esta categoria. Nenhum serviço é apagado:
              escolha para qual categoria mover.
            </p>
            <label className={s.caption} htmlFor={`mv-${cat.id}`}>Mover os serviços para</label>
            <select id={`mv-${cat.id}`} className={s.select} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              {others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </>
        ) : (
          <p className={s.text}>Nenhum serviço usa esta categoria. Ela sai da lista e do site.</p>
        )}
        <div className={s.actions}>
          <Button variant="link" onClick={onBack}>Cancelar</Button>
          <Button variant="dark" danger onClick={run} loading={action.isPending} disabled={used && !moveTo}>
            {used ? "Mover e excluir" : "Excluir categoria"}
          </Button>
        </div>
      </div>
    </>
  );
}

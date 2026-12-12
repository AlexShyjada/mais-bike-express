/**
 * Entrada e entrega da bike.
 * Entrada: como a bike chegou (avarias que já existiam), acessórios deixados, relato do cliente e fotos.
 *   Protege a oficina ("esse risco já estava aí") e o cliente ("deixei o farol aqui").
 * Entrega: data, quem retirou e garantia. A garantia do serviço conta da entrega (CDC art. 26, 90 dias).
 */
import { useEffect, useRef, useState } from "react";
import {
  ACCESSORIES, CHECKIN_ITEMS, CHECK_STATUS_LABELS, WARRANTY_DEFAULT_DAYS, checkinRows,
  type CheckStatus, type CheckinItemDef, type CheckinInput, type OrderDetail, type UploadKind,
} from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { fmtDate, fmtDateTime } from "../../lib/format";
import { prepareImage, uploadImage } from "../../lib/image";
import { Button, IconButton, buttonClass } from "../../ui/Button";
import { Choice, Field, Input, Textarea, choicesClass, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useConfirm } from "../../ui/Confirm";
import { useToast } from "../../ui/Toast";
import { Link } from "react-router";
import { useCheckinItems, useColumns, useDeleteOrderPhoto, useRefreshOrder, useSaveCheckin, useSaveDelivery } from "../queries";
import s from "./Orders.module.css";

const STATUSES: CheckStatus[] = ["ok", "damage", "na"];
const docUrl = (o: OrderDetail, tipo: "entrada" | "os") => `/api/orders/${o.id}/documento?tipo=${tipo}`;

/** Partes do checklist de entrada (editáveis em Serviços › Checklist de entrada); sem resposta ainda, usa o padrão. */
const useParts = () => useCheckinItems().data ?? CHECKIN_ITEMS;

const emptyCheckin = (o: OrderDetail, defs: CheckinItemDef[]): CheckinInput => ({
  // Cada parte começa no padrão dela ("OK", o comum, ou "Não tem"); a parte elétrica vira "OK" em bike elétrica.
  // A equipe só marca o que difere.
  items: Object.fromEntries(defs.filter((d) => !d.archived).map((d) => [d.id, {
    status: d.id === "eletrica" && o.bike?.kind === "eletrica" ? "ok" : d.default_status, note: "",
  }])),
  accessories: [],
  other_accessories: "",
  customer_report: "",
  notes: "",
});

// ---------- Entrada

export function CheckinBlock({ o }: { o: OrderDetail }) {
  const [editing, setEditing] = useState(false);
  const ck = o.checkin;
  const photos = o.files.filter((f) => f.kind === "entrada");
  const defs = useParts();
  const damages = ck ? checkinRows(defs, ck.items).filter((r) => r.status === "damage") : [];
  const acc = ck ? [...ck.accessories, ...(ck.other_accessories ? [ck.other_accessories] : [])] : [];

  return (
    <section className={s.block} aria-labelledby="d-entrada">
      <div className={s.blockHead}>
        <h3 id="d-entrada" className={s.blockTitle}>Entrada da bike</h3>
        {ck && !editing && <Button variant="link" size="sm" icon="edit" onClick={() => setEditing(true)}>Corrigir</Button>}
      </div>

      {editing ? (
        <CheckinForm o={o} onDone={() => setEditing(false)} />
      ) : !ck ? (
        <>
          <p className={s.muted}>Anote como a bike chegou antes de mexer nela: avarias que já existiam, o que ficou junto e o que o cliente contou. O cliente recebe o comprovante.</p>
          <div className={s.actions}>
            <Button icon="check" onClick={() => setEditing(true)}>Registrar entrada</Button>
          </div>
        </>
      ) : (
        <>
          <p className={s.muted}>Recebida em {fmtDateTime(ck.at)}{ck.updated_at - ck.at > 60_000 && ` · corrigida em ${fmtDateTime(ck.updated_at)}`}</p>
          <dl className={s.kv}>
            {ck.customer_report && <div><dt>O cliente contou</dt><dd>{ck.customer_report}</dd></div>}
            <div>
              <dt>Avarias que já existiam</dt>
              <dd>
                {!damages.length ? "Nenhuma" : (
                  <ul className={s.damages}>
                    {damages.map((i) => <li key={i.id}><strong>{i.label}</strong>{i.note && `: ${i.note}`}</li>)}
                  </ul>
                )}
              </dd>
            </div>
            <div><dt>Ficou com a bike</dt><dd>{acc.length ? acc.join(", ") : "Nenhum acessório"}</dd></div>
            {ck.notes && <div><dt>Observações</dt><dd>{ck.notes}</dd></div>}
          </dl>
        </>
      )}

      <Photos o={o} kind="entrada" photos={photos} label="Fotos da entrada" />

      {ck && !editing && (
        <div className={s.actions}>
          <a className={buttonClass({ variant: "outline", size: "sm" })} href={docUrl(o, "entrada")} target="_blank" rel="noopener">
            <Icon name="download" size={16} />Imprimir comprovante
          </a>
        </div>
      )}
    </section>
  );
}

function CheckinForm({ o, onDone }: { o: OrderDetail; onDone: () => void }) {
  const defs = useParts();
  const [f, setF] = useState<CheckinInput>(() => (o.checkin ? structuredClone(o.checkin) : emptyCheckin(o, defs)));
  // Partes ativas + as que este pedido já tem (mesmo que a parte tenha sido removida depois)
  const parts = [
    ...defs.filter((d) => !d.archived || f.items[d.id]),
    ...Object.entries(f.items).filter(([id]) => !defs.some((d) => d.id === id)).map(([id, v]) => ({ id, label: v?.label || id, hint: "" })),
  ];
  const save = useSaveCheckin();
  const toast = useToast();
  const setItem = (id: string, p: Partial<{ status: CheckStatus; note: string }>) =>
    setF((x) => ({ ...x, items: { ...x.items, [id]: { status: "ok", note: "", ...x.items[id as keyof typeof x.items], ...p } } }));
  const toggleAcc = (a: string, on: boolean) =>
    setF((x) => ({ ...x, accessories: on ? [...x.accessories, a] : x.accessories.filter((v) => v !== a) }));

  return (
    <div className={s.form}>
      <Field label="O que o cliente contou" help="Com as palavras dele: barulho, quando acontece, o que já tentou.">
        {(ids) => <Textarea {...fieldProps(ids)} rows={3} maxLength={2000} value={f.customer_report} onChange={(e) => setF({ ...f, customer_report: e.target.value })} />}
      </Field>

      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Como a bike chegou</legend>
        <p className={s.muted}>
          Marque “Avaria” no que já estava danificado antes do serviço.{" "}
          <Link to="/servicos/checklist-entrada">Editar partes</Link>
        </p>
        {parts.map((it) => {
          const v = f.items[it.id] ?? { status: "ok" as CheckStatus, note: "" };
          return (
            <div key={it.id} className={s.checkRow}>
              <div className={s.checkLabel}>
                <span id={`ck-${it.id}`}>{it.label}</span>
                {it.hint && <span className={s.muted}>{it.hint}</span>}
              </div>
              <div className={s.seg} role="radiogroup" aria-labelledby={`ck-${it.id}`}>
                {STATUSES.map((st) => (
                  <label key={st} data-v={st}>
                    <input type="radio" name={`ck-${it.id}`} value={st} checked={v.status === st} onChange={() => setItem(it.id, { status: st })} />
                    {CHECK_STATUS_LABELS[st]}
                  </label>
                ))}
              </div>
              {v.status === "damage" && (
                <Input className={s.checkNote} aria-label={`Qual avaria em ${it.label}`} placeholder="Qual avaria? Ex.: risco no tubo superior" maxLength={200}
                  value={v.note} onChange={(e) => setItem(it.id, { note: e.target.value })} autoFocus={!v.note} />
              )}
            </div>
          );
        })}
      </fieldset>

      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Ficou com a bike</legend>
        <div className={`${choicesClass} ${s.accGrid}`}>
          {ACCESSORIES.map((a) => (
            <Choice key={a} type="checkbox" label={a} checked={f.accessories.includes(a)} onChange={(e) => toggleAcc(a, e.target.checked)} />
          ))}
        </div>
        <Field label="Outros acessórios" optional>
          {(ids) => <Input {...fieldProps(ids)} maxLength={200} value={f.other_accessories} onChange={(e) => setF({ ...f, other_accessories: e.target.value })} />}
        </Field>
      </fieldset>

      <Field label="Observações" optional help="Ex.: pneu murcho, bike muito suja, chave do cadeado entregue.">
        {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}
      </Field>

      <div className={s.actions}>
        <Button variant="link" onClick={onDone}>Cancelar</Button>
        <Button loading={save.isPending} onClick={() => save.mutate({ orderId: o.id, ...f }, {
          onSuccess: () => { toast(o.checkin ? "Entrada corrigida." : "Entrada registrada. O cliente recebe o comprovante por e-mail."); onDone(); },
          onError: (e) => toast(errorMessage(e), { type: "error" }),
        })}>{o.checkin ? "Salvar correção" : "Registrar entrada"}</Button>
      </div>
    </div>
  );
}

// ---------- Fotos tiradas pela equipe

function Photos({ o, kind, photos, label }: { o: OrderDetail; kind: Exclude<UploadKind, "cliente">; photos: OrderDetail["files"]; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const refresh = useRefreshOrder();
  const del = useDeleteOrderPhoto();
  const toast = useToast();
  const confirm = useConfirm();

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files];
    let sent = 0;
    try {
      for (const [i, raw] of list.entries()) {
        const file = await prepareImage(raw);
        await uploadImage(`/api/orders/${o.id}/photos?kind=${kind}`, file, (p) => setProgress((i + p) / list.length));
        sent++;
      }
      toast(sent === 1 ? "Foto enviada." : `${sent} fotos enviadas.`);
    } catch (e) {
      toast(errorMessage(e), { type: "error" });
    } finally {
      setProgress(null);
      if (input.current) input.current.value = "";
      if (sent) refresh(o.id);
    }
  }

  async function remove(id: string) {
    const ok = await confirm({ title: "Apagar esta foto?", message: "Ela sai do comprovante também.", confirmLabel: "Apagar", danger: true });
    if (ok) del.mutate({ orderId: o.id, fileId: id }, { onError: (e) => toast(errorMessage(e), { type: "error" }) });
  }

  return (
    <div className={s.staffPhotos}>
      <div className={s.blockHead}>
        <span className={s.photosTitle}>{label}{photos.length > 0 && ` (${photos.length})`}</span>
        <label className={buttonClass({ variant: "link", size: "sm" })} aria-disabled={progress != null || undefined}>
          <Icon name="image" size={16} />{progress != null ? `Enviando ${Math.round(progress * 100)}%` : "Adicionar fotos"}
          <input ref={input} className="sr-only" type="file" accept="image/*" multiple disabled={progress != null}
            onChange={(e) => upload(e.target.files)} />
        </label>
      </div>
      {photos.length > 0 ? (
        <div className={s.gallery}>
          {photos.map((f) => (
            <div key={f.id} className={s.photo}>
              <a href={`/files/${f.id}`} target="_blank" rel="noopener" aria-label={`Abrir foto ${f.filename || ""} em nova aba`}>
                <img src={`/files/${f.id}?w=480`} srcSet={`/files/${f.id}?w=480 1x, /files/${f.id}?w=960 2x`} alt={f.filename || label} loading="lazy" decoding="async" />
              </a>
              <IconButton icon="trash" label="Apagar foto" className={s.photoDel} onClick={() => remove(f.id)} />
            </div>
          ))}
        </div>
      ) : (
        <p className={s.muted}>{kind === "entrada" ? "Fotografe os lados da bike e as avarias. Pelo celular, abre a câmera." : "Fotos da bike pronta, se quiser."}</p>
      )}
    </div>
  );
}

// ---------- Entrega e garantia

export function DeliveryBlock({ o }: { o: OrderDetail }) {
  const dl = o.delivery;
  const approvedQuote = o.quotes.find((q) => q.status === "approved");
  const declined = useColumns().data?.find((c) => c.id === o.column_id)?.role === "declined";
  // Recusado sem nada aprovado: a bike volta sem serviço, então não há garantia de serviço
  const defaultDays = approvedQuote?.warranty_days ?? (declined ? 0 : WARRANTY_DEFAULT_DAYS);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ received_by: "", notes: "", warranty_days: String(defaultDays) });
  useEffect(() => {
    if (!editing) setF({ received_by: dl?.received_by ?? o.customer_name, notes: dl?.notes ?? "", warranty_days: String(dl?.warranty_days ?? defaultDays) });
  }, [editing, dl, o.customer_name, defaultDays]);
  const save = useSaveDelivery();
  const toast = useToast();
  const days = Number(f.warranty_days);
  const daysOk = Number.isInteger(days) && days >= 0 && days <= 3650;
  const photos = o.files.filter((x) => x.kind === "saida");

  return (
    <section className={s.block} aria-labelledby="d-entrega">
      <div className={s.blockHead}>
        <h3 id="d-entrega" className={s.blockTitle}>Entrega e garantia</h3>
        {dl && !editing && <Button variant="link" size="sm" icon="edit" onClick={() => setEditing(true)}>Corrigir</Button>}
      </div>

      {editing ? (
        <div className={s.form}>
          <div className={s.grid2}>
            <Field label="Quem retirou" required>
              {(ids) => <Input {...fieldProps(ids)} maxLength={120} value={f.received_by} onChange={(e) => setF({ ...f, received_by: e.target.value })} />}
            </Field>
            <Field label="Garantia do serviço (dias)" help={`Mínimo legal: 90 dias (CDC art. 26).${approvedQuote ? ` O orçamento aprovado diz ${approvedQuote.warranty_days}.` : ""}`}
              error={!daysOk ? "Use um número de 0 a 3650." : days > 0 && days < 90 ? "Menos que os 90 dias da lei: o cliente ainda tem direito aos 90." : undefined}>
              {(ids) => <Input {...fieldProps(ids)} inputMode="numeric" value={f.warranty_days} onChange={(e) => setF({ ...f, warranty_days: e.target.value.replace(/\D/g, "") })} />}
            </Field>
          </div>
          <Field label="Observações da entrega" optional help="Ex.: pagou no Pix, levou a peça antiga, orientado sobre a calibragem.">
            {(ids) => <Textarea {...fieldProps(ids)} rows={2} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}
          </Field>
          <div className={s.actions}>
            <Button variant="link" onClick={() => setEditing(false)}>Cancelar</Button>
            <Button loading={save.isPending} disabled={!daysOk || f.received_by.trim().length < 2}
              onClick={() => save.mutate({ orderId: o.id, received_by: f.received_by, notes: f.notes, warranty_days: days }, {
                onSuccess: (r) => { toast(r.delivery.warranty_days ? `Entrega registrada. Garantia até ${fmtDate(r.delivery.warranty_until)}.` : "Devolução registrada."); setEditing(false); },
                onError: (e) => toast(errorMessage(e), { type: "error" }),
              })}>
              {dl ? "Salvar correção" : "Registrar entrega"}
            </Button>
          </div>
        </div>
      ) : dl ? (
        <>
          <p className={s.big}>{dl.warranty_days ? `Garantia até ${fmtDate(dl.warranty_until)}` : "Devolvida sem serviço"}</p>
          <p className={s.muted}>Entregue em {fmtDateTime(dl.at)} para {dl.received_by}{dl.warranty_days ? ` · ${dl.warranty_days} dias de garantia` : ""}</p>
          {dl.notes && <p className={s.pre}>{dl.notes}</p>}
        </>
      ) : (
        <>
          <p className={s.muted}>{defaultDays
            ? `Ao entregar, registre quem retirou. A garantia de ${defaultDays} dias começa a contar daí e vai na ordem de serviço do cliente.`
            : "Orçamento recusado: ao devolver a bike, registre quem retirou. Sem garantia de serviço, porque nada foi feito."}</p>
          <div className={s.actions}>
            <Button icon="check" onClick={() => setEditing(true)}>{defaultDays ? "Registrar entrega" : "Registrar devolução"}</Button>
          </div>
        </>
      )}

      {(dl || photos.length > 0) && <Photos o={o} kind="saida" photos={photos} label="Fotos da saída" />}

      <div className={s.actions}>
        <a className={buttonClass({ variant: "outline", size: "sm" })} href={docUrl(o, "os")} target="_blank" rel="noopener">
          <Icon name="download" size={16} />{dl ? "Imprimir ordem de serviço" : "Ver ordem de serviço"}
        </a>
      </div>
    </section>
  );
}

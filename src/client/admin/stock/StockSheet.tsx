import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { IMAGE_TYPES, MAX_UPLOAD_BYTES, type StockItem, type StockItemInput, type StockKind, stockMetrics } from "../../../shared/types";
import { errorMessage } from "../../lib/api";
import { useMediaQuery } from "../../lib/pwa";
import { centsToInput, fmtInt, fmtMoney, parseMoney, plural } from "../../lib/format";
import { Button } from "../../ui/Button";
import { useConfirm } from "../../ui/Confirm";
import { Field, Input } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { stockPhotoUrl, useDeleteStockItem, useSaveStockItem } from "../queries";
import s from "./Stock.module.css";

const KINDS: { id: StockKind; label: string; text: string }[] = [
  { id: "supply", label: "Insumo", text: "Acaba com o uso: papel, tinta, fita, envelope." },
  { id: "durable", label: "Bem durável", text: "Usado muitas vezes: impressora, guilhotina, plotter." },
];

type Draft = { name: string; kind: StockKind; quantity: string; used: string; price: string; payback: string };
type Errors = Partial<Record<keyof Draft | "form", string>>;

const toDraft = (i?: StockItem): Draft => ({
  name: i?.name ?? "",
  kind: i?.kind ?? "supply",
  quantity: i ? String(i.quantity) : "",
  used: i ? String(i.used) : "",
  price: centsToInput(i?.price_cents ?? 0),
  payback: i?.payback_uses ? String(i.payback_uses) : "",
});

const intOf = (s: string) => (s.trim() === "" ? 0 : /^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

function validate(d: Draft): { input?: StockItemInput; errors: Errors } {
  const errors: Errors = {};
  const supply = d.kind === "supply";
  const quantity = intOf(d.quantity);
  const used = intOf(d.used);
  const price = parseMoney(d.price);
  const payback = intOf(d.payback);
  if (!d.name.trim()) errors.name = "Informe o nome do item.";
  if (!Number.isFinite(quantity) || quantity < 1) errors.quantity = supply ? "Informe a quantidade total (1 ou mais)." : "Informe quantas unidades (1 ou mais).";
  if (!Number.isFinite(used)) errors.used = "Use um número inteiro.";
  else if (supply && Number.isFinite(quantity) && used > quantity) errors.used = "Não pode passar da quantidade total.";
  if (!d.price.trim()) errors.price = supply ? "Informe o valor do pacote." : "Informe o valor do item.";
  else if (price == null) errors.price = "Valor inválido. Ex.: 49,90";
  if (!supply && (!Number.isFinite(payback) || payback < 1)) errors.payback = "Informe em quantos usos ele precisa se pagar.";
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    input: { name: d.name.trim(), kind: d.kind, quantity, used, price_cents: price!, payback_uses: supply ? null : payback },
  };
}

export function StockSheet({ item, onClose }: { item?: StockItem; onClose: () => void }) {
  const save = useSaveStockItem();
  const del = useDeleteStockItem();
  const confirm = useConfirm();
  const toast = useToast();
  const formId = useId();
  const [d, setD] = useState<Draft>(() => toDraft(item));
  const [errors, setErrors] = useState<Errors>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Celular (M3): "Salvar" fica no top app bar e o rodapé só aparece para excluir
  const desktop = useMediaQuery("(min-width: 744px)");

  useEffect(() => {
    if (!photo) { setPreview(null); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((o) => ({ ...o, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const supply = d.kind === "supply";
  const shownPhoto = preview ?? (!removePhoto && item ? stockPhotoUrl(item) : null);

  function pickPhoto(file?: File) {
    if (!file) return;
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return toast("Formato não suportado. Use JPG, PNG, WebP ou GIF.", { type: "error" });
    if (file.size > MAX_UPLOAD_BYTES * 3) return toast("Imagem grande demais.", { type: "error" }); // fotos de celular são comprimidas antes do envio
    setPhoto(file);
    setRemovePhoto(false);
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const { input, errors: errs } = validate(d);
    setErrors(errs);
    if (!input) {
      // Leva o foco ao primeiro campo com erro (WCAG 3.3.1)
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    const dialog = formRef.current?.closest("dialog");
    save.mutate({ id: item?.id, input, photo, removePhoto }, {
      onSuccess: () => { dialog?.close(); toast(item ? "Item atualizado" : "Item adicionado ao estoque"); },
      onError: (err) => {
        if ((err as { savedItem?: StockItem }).savedItem) {
          dialog?.close();
          toast(`Item salvo, mas a foto não foi enviada: ${errorMessage(err)}`, { type: "error" });
        } else setErrors({ form: errorMessage(err) });
      },
    });
  }

  async function remove(e: React.MouseEvent<HTMLButtonElement>) {
    if (!item) return;
    const dialog = e.currentTarget.closest("dialog");
    const ok = await confirm({
      title: "Excluir item?",
      message: `“${item.name}” e a foto serão apagados do estoque.`,
      confirmLabel: "Excluir item",
      danger: true,
    });
    if (!ok) return;
    del.mutate(item.id, {
      onSuccess: () => { dialog?.close(); toast("Item excluído"); },
      onError: (err) => toast(errorMessage(err), { type: "error" }),
    });
  }

  // Resumo ao vivo das contas
  const preview$ = validate(d).input;
  const m = preview$ ? stockMetrics(preview$) : null;

  return (
    <Sheet
      title={item ? "Editar item" : "Novo item"}
      onClose={onClose}
      headerAction={<Button type="submit" form={formId} size="sm" loading={save.isPending}>Salvar</Button>}
      footer={
        (desktop || item) && (
          <>
            {item && <Button variant="link" danger icon="trash" onClick={remove} loading={del.isPending}>Excluir</Button>}
            {desktop && (
              <>
                <span className="spacer" />
                <Button variant="link" onClick={(e) => e.currentTarget.closest("dialog")?.close()}>Cancelar</Button>
                <Button type="submit" form={formId} loading={save.isPending}>{item ? "Salvar" : "Adicionar"}</Button>
              </>
            )}
          </>
        )
      }
    >
      <form id={formId} ref={formRef} className={s.form} onSubmit={submit} noValidate>
        {errors.form && <p className={s.formError} role="alert"><Icon name="alert" size={18} />{errors.form}</p>}

        <div className={s.photoField}>
          <div className={s.photoBox}>
            {shownPhoto ? <img src={shownPhoto} alt="Foto do produto" /> : <Icon name="image" size={32} />}
          </div>
          <div className={s.photoActions}>
            <span className={s.photoLabel}>Foto do produto <span className="muted">(opcional)</span></span>
            <div className="row row-wrap">
              <Button variant="outline" size="sm" icon={shownPhoto ? "image" : "upload"} onClick={() => fileRef.current?.click()}>
                {shownPhoto ? "Trocar foto" : "Adicionar foto"}
              </Button>
              {shownPhoto && (
                <Button variant="ghost" size="sm" onClick={() => { setPhoto(null); setRemovePhoto(true); }}>Remover</Button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={IMAGE_TYPES.join(",")}
              hidden
              onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ""; }}
            />
          </div>
        </div>

        <Field label="Item" required error={errors.name}>
          {(f) => (
            <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} value={d.name}
              onChange={(e) => set("name", e.target.value)} maxLength={120} placeholder="Ex.: Papel couché 300 g A4" autoComplete="off" />
          )}
        </Field>

        <fieldset className={s.kinds}>
          <legend className={s.legend}>Tipo</legend>
          {KINDS.map((k) => (
            <label key={k.id} className={s.kind}>
              <input type="radio" name="kind" value={k.id} checked={d.kind === k.id} onChange={() => { set("kind", k.id); setErrors({}); }} />
              <span>
                <strong>{k.label}</strong>
                <small>{k.text}</small>
              </span>
            </label>
          ))}
        </fieldset>

        <div className={s.grid2}>
          <Field label={supply ? "Quantidade total" : "Quantidade"} required error={errors.quantity}
            help={supply ? "Unidades no pacote (folhas, ml, metros…)." : "Quantas unidades você tem."}>
            {(f) => (
              <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} inputMode="numeric" pattern="[0-9]*"
                value={d.quantity} onChange={(e) => set("quantity", e.target.value.replace(/\D/g, ""))} placeholder={supply ? "500" : "1"} />
            )}
          </Field>
          <Field label={supply ? "Já usados" : "Usos que já teve"} error={errors.used}
            help={supply ? "Quanto do total já saiu." : "Quantas vezes já foi usado."}>
            {(f) => (
              <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} inputMode="numeric" pattern="[0-9]*"
                value={d.used} onChange={(e) => set("used", e.target.value.replace(/\D/g, ""))} placeholder="0" />
            )}
          </Field>
          <Field label={supply ? "Valor do pacote" : "Valor"} required error={errors.price}
            help={supply ? "Quanto você pagou pelo pacote." : "Quanto você pagou pelo item."}>
            {(f) => (
              <div className={s.money}>
                <span aria-hidden="true">R$</span>
                <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} inputMode="decimal"
                  value={d.price} onChange={(e) => set("price", e.target.value.replace(/[^\d,.]/g, ""))}
                  onBlur={() => { const c = parseMoney(d.price); if (c != null) set("price", centsToInput(c)); }} placeholder="0,00" />
              </div>
            )}
          </Field>
          {!supply && (
            <Field label="Se paga em quantos usos" required error={errors.payback} help="Divide o valor entre os usos.">
              {(f) => (
                <Input id={f.id} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} inputMode="numeric" pattern="[0-9]*"
                  value={d.payback} onChange={(e) => set("payback", e.target.value.replace(/\D/g, ""))} placeholder="100" />
              )}
            </Field>
          )}
        </div>

        <div className={s.summary} aria-live="polite">
          {m && preview$ ? (
            supply ? (
              <>
                <p><span>Custo por unidade</span><strong>{fmtMoney(m.unitCost)}</strong></p>
                <p><span>Restam</span><strong>{fmtInt(m.remaining)} de {fmtInt(preview$.quantity)}</strong></p>
                <p><span>Valor em estoque</span><strong>{fmtMoney(m.value)}</strong></p>
              </>
            ) : (
              <>
                <p><span>Cobre por uso</span><strong>{fmtMoney(m.unitCost)}</strong></p>
                <p><span>Para se pagar</span><strong>{m.remaining === 0 ? "Já se pagou" : `faltam ${plural(m.remaining, "uso", "usos")}`}</strong></p>
                <p><span>Falta recuperar</span><strong>{fmtMoney(m.value)}</strong></p>
              </>
            )
          ) : (
            <p className="muted">Preencha os campos para ver o custo por {supply ? "unidade" : "uso"}.</p>
          )}
        </div>
      </form>
    </Sheet>
  );
}

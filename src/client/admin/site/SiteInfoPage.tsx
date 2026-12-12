/**
 * Painel › Serviços › Site e Google: dados da oficina que o site mostra e entrega ao Google
 * (endereço principal do site, endereço da oficina, horário, bairros atendidos, Perfil da Empresa,
 * verificação do Search Console). Tudo opcional: o que ficar vazio não aparece.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { SiteHours, SiteInfo } from "../../../shared/types";
import { api, errorMessage } from "../../lib/api";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ErrorState, Skeleton } from "../../ui/Feedback";
import { Field, Input, Switch, Textarea, fieldProps } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useToast } from "../../ui/Toast";
import { PageHeader } from "../Shell";
import { GooglePreview } from "./GooglePreview";
import sv from "../services/Services.module.css";
import s from "./Seo.module.css";

const KEY = ["site-info"] as const;
const DAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // segunda primeiro

export function SiteInfoPage() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api<SiteInfo>("/api/site-info") });
  return (
    <div className={sv.editor}>
      <PageHeader title="Site e Google" text="Dados da oficina que aparecem no site e nos resultados do Google." />
      {q.isPending ? <Skeleton style={{ height: 480, marginTop: 24 }} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <Form initial={q.data} />}
    </div>
  );
}

function Form({ initial }: { initial: SiteInfo }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [d, setD] = useState<SiteInfo>(initial);
  const [areas, setAreas] = useState(initial.areas.join("\n"));
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof SiteInfo>(k: K, v: SiteInfo[K]) => setD((x) => ({ ...x, [k]: v }));
  const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(initial), [d, initial]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", h);
    return () => removeEventListener("beforeunload", h);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (body: SiteInfo) => api<SiteInfo>("/api/site-info", { method: "PUT", body }),
    onSuccess: (saved) => {
      qc.setQueryData(KEY, saved);
      setD(saved);
      setAreas(saved.areas.join("\n"));
      setError(null);
      toast("Salvo. O site já usa os dados novos.");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const origin = d.site_url.trim().replace(/\/+$/, "") || location.origin;
  const validOrigin = /^https?:\/\/[^/\s]+$/.test(origin) ? origin : location.origin;
  const dayOf = (w: number) => d.hours.find((h) => h.weekday === w);
  const setDay = (w: number, h: Omit<SiteHours, "weekday"> | null) =>
    set("hours", [...d.hours.filter((x) => x.weekday !== w), ...(h ? [{ weekday: w, ...h }] : [])].sort((a, b) => a.weekday - b.weekday));

  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(d); }} noValidate>
      <section className={sv.block} aria-labelledby="sec-endereco-site">
        <div className={sv.sectionHead}><h2 id="sec-endereco-site">Endereço do site</h2></div>
        <Card className="stack">
          <Field label="Endereço principal" optional
            help="Quando o domínio próprio estiver no ar, coloque aqui. O Google passa a tratar esse endereço como o oficial, mesmo que o site também abra pelo endereço provisório. Vazio = o endereço em que o site foi aberto.">
            {(f) => <Input {...fieldProps(f)} type="url" inputMode="url" placeholder="https://maisbikexpress.com.br" value={d.site_url} onChange={(e) => set("site_url", e.target.value)} />}
          </Field>
          <ul className={s.links} aria-label="Arquivos para o Google">
            <li><a href="/sitemap.xml" target="_blank" rel="noopener"><Icon name="external" size={16} />Mapa do site (sitemap.xml)</a></li>
            <li><a href="/robots.txt" target="_blank" rel="noopener"><Icon name="external" size={16} />robots.txt</a></li>
          </ul>
          <GooglePreview url={`${validOrigin}/`} title="Mais Bikexpress | Oficina de bike em Salvador com coleta e entrega"
            description="Revisão, freios, câmbio, rodas, suspensão e montagem de bikes em Salvador. A gente busca a sua bike, faz o serviço e devolve. Peça online." />
        </Card>
      </section>

      <section className={sv.block} aria-labelledby="sec-oficina">
        <div className={sv.sectionHead}><h2 id="sec-oficina">Endereço da oficina</h2></div>
        <Card className="stack">
          <Switch label="A oficina recebe clientes no local" checked={d.show_address} onChange={(e) => set("show_address", e.target.checked)} />
          <p className={sv.explain}>
            {d.show_address
              ? "O endereço aparece na home e vai para o Google. Use o mesmo texto do Perfil da Empresa no Google."
              : "Desligado: o site e o Google só mostram “Salvador, BA”. É o recomendado pelo Google para quem atende só com coleta e entrega."}
          </p>
          {d.show_address && (
            <>
              <Field label="Rua e número" required>
                {(f) => <Input {...fieldProps(f)} autoComplete="street-address" maxLength={120} placeholder="Ex.: Rua das Hortênsias, 123" value={d.street} onChange={(e) => set("street", e.target.value)} />}
              </Field>
              <div className={sv.grid2}>
                <Field label="Bairro">{(f) => <Input {...fieldProps(f)} maxLength={80} value={d.district} onChange={(e) => set("district", e.target.value)} />}</Field>
                <Field label="CEP" optional>{(f) => <Input {...fieldProps(f)} inputMode="numeric" autoComplete="postal-code" maxLength={9} placeholder="40000-000" value={d.postal_code} onChange={(e) => set("postal_code", e.target.value)} />}</Field>
              </div>
            </>
          )}
        </Card>
      </section>

      <section className={sv.block} aria-labelledby="sec-horario">
        <div className={sv.sectionHead}><h2 id="sec-horario">Horário de atendimento</h2></div>
        <Card className="stack">
          <p className={sv.explain}>Vai para o Google junto com os dados da oficina. Deixe todos fechados para não informar horário. Não muda os horários do formulário de pedido, que seguem a agenda.</p>
          <ul className={s.days}>
            {WEEK.map((w) => {
              const h = dayOf(w);
              return (
                <li key={w} className={s.day}>
                  <Switch label={DAYS[w]} checked={!!h} onChange={(e) => setDay(w, e.target.checked ? { opens: "08:00", closes: w === 6 ? "12:00" : "18:00" } : null)} />
                  {h ? (
                    <div className={s.times}>
                      <Input type="time" compact aria-label={`${DAYS[w]}: abre às`} value={h.opens} onChange={(e) => setDay(w, { ...h, opens: e.target.value })} />
                      <span aria-hidden="true">às</span>
                      <Input type="time" compact aria-label={`${DAYS[w]}: fecha às`} value={h.closes} onChange={(e) => setDay(w, { ...h, closes: e.target.value })} />
                    </div>
                  ) : <span className={s.closed}>Fechado</span>}
                </li>
              );
            })}
          </ul>
        </Card>
      </section>

      <section className={sv.block} aria-labelledby="sec-bairros">
        <div className={sv.sectionHead}><h2 id="sec-bairros">Bairros atendidos</h2></div>
        <Card className="stack">
          <Field label="Bairros com coleta e entrega" optional
            help="Um por linha. Aparecem na home, em “Onde atendemos”, e para o Google como área atendida. Coloque só onde vocês realmente buscam a bike.">
            {(f) => <Textarea {...fieldProps(f)} rows={6} placeholder={"Barra\nPituba\nRio Vermelho"} value={areas} onChange={(e) => {
              setAreas(e.target.value);
              set("areas", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 60));
            }} />}
          </Field>
        </Card>
      </section>

      <section className={sv.block} aria-labelledby="sec-google">
        <div className={sv.sectionHead}><h2 id="sec-google">Google</h2></div>
        <Card className="stack">
          <Field label="Link do Perfil da Empresa no Google" optional
            help="No Google Maps, abra a oficina › Compartilhar › Copiar link. Liga o site ao perfil (e às avaliações) da oficina.">
            {(f) => <Input {...fieldProps(f)} type="url" inputMode="url" placeholder="https://maps.app.goo.gl/…" value={d.google_profile_url} onChange={(e) => set("google_profile_url", e.target.value)} />}
          </Field>
          <Field label="Verificação do Search Console" optional
            help="No Search Console, escolha o método “Tag HTML” e cole aqui a tag inteira (<meta name=&quot;google-site-verification&quot; …>) ou só o código.">
            {(f) => <Input {...fieldProps(f)} spellCheck={false} autoCapitalize="off" placeholder='<meta name="google-site-verification" content="…">' value={d.google_verification} onChange={(e) => set("google_verification", e.target.value)} />}
          </Field>
        </Card>
      </section>

      {error && <p className={sv.error} role="alert"><Icon name="alert" size={16} /> {error}</p>}

      <div className={sv.bar}>
        <span className="spacer" />
        <span className={sv.dirty} role="status">{dirty ? "Alterações não salvas" : "Tudo salvo"}</span>
        {dirty && <Button variant="ghost" onClick={() => { setD(initial); setAreas(initial.areas.join("\n")); setError(null); }}>Desfazer</Button>}
        <Button type="submit" disabled={!dirty} loading={save.isPending}>Salvar</Button>
      </div>
    </form>
  );
}

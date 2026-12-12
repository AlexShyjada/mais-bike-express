/**
 * Página do cliente (/acompanhar?c=<token>), no visual "Ficha de oficina" do formulário.
 * Mostra a etapa da OS e o orçamento enviado pela oficina: itens separados em peças e mão de obra,
 * prazos, pagamento, validade e garantia (CDC art. 40). O cliente marca os recomendados que quiser
 * e aprova, ou recusa. Antes de gravar, uma tela de confirmação resume o compromisso.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  PART_ORIGIN_LABELS,
  type OrderLineKind, type PublicOs, type Quote, type QuoteLine,
} from "../../shared/types";
import { SHOP } from "../../shared/shop";
import { LOGO_BAR, LOGO_BIKEXPRESS, LOGO_MAIS, LOGO_VIEWBOX } from "../ui/logoPaths";
import { api, errorMessage } from "../lib/api";

const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBr = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", year: "numeric" }).format(ms);
const dateTimeBr = (ms: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms);
const isoBr = (iso: string) => iso.split("-").reverse().join("/");
const lineCents = (l: QuoteLine) => l.quantity * l.unit_cents;
const KIND_TITLES: Record<OrderLineKind, string> = { part: "Peças", labor: "Mão de obra", other: "Outros" };

type Mode = "view" | "confirm-approve" | "confirm-reject" | "done";

export function App() {
  const token = new URLSearchParams(location.search).get("c") ?? "";
  const [os, setOs] = useState<PublicOs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("view");
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = () => {
    setError(null);
    api<PublicOs>(`/api/public/os/${encodeURIComponent(token)}`)
      .then((d) => {
        setOs(d);
        // Recomendados já vêm marcados: o cliente desmarca o que não quiser (escolha explícita, sem surpresa no total)
        const q = d.quotes[0];
        if (q) setChosen(q.lines.filter((l) => l.optional).map((l) => l.id));
      })
      .catch((e) => setError(errorMessage(e)));
  };
  useEffect(load, [token]);
  useEffect(() => { headingRef.current?.focus(); }, [mode]);

  const quote = os?.quotes[0] ?? null;
  const pending = quote?.state === "sent";
  const cents = useMemo(
    () => (quote ? quote.lines.filter((l) => !l.optional || chosen.includes(l.id)).reduce((t, l) => t + lineCents(l), 0) : 0),
    [quote, chosen],
  );

  const respond = async (decision: "approve" | "reject") => {
    if (!quote) return;
    setSending(true);
    setSendError(null);
    try {
      await api(`/api/public/os/${encodeURIComponent(token)}/quotes/${quote.revision}`, {
        method: "POST", body: { decision, optional_ids: chosen, note: decision === "reject" ? reason : "" },
      });
      const d = await api<PublicOs>(`/api/public/os/${encodeURIComponent(token)}`);
      setOs(d);
      setMode("done");
    } catch (e) {
      setSendError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const wa = SHOP.whatsapp && `https://wa.me/${SHOP.whatsapp}?text=${encodeURIComponent(os ? `Oi! Sobre o orçamento do pedido #${os.number}` : "Oi! Sobre o meu orçamento")}`;

  if (error || !token) {
    return (
      <Page>
        <div className="ticket"><div className="ticket-body">
          <h1 className="title" tabIndex={-1} ref={headingRef}>Não deu para abrir</h1>
          <p className="lead">{error ?? "Este link está incompleto. Abra de novo pelo e-mail ou pela mensagem da oficina."}</p>
          {token && <button className="cta secondary" onClick={load}>Tentar de novo</button>}
        </div></div>
        {wa && <div className="cta-bar stack"><a className="cta" href={wa} target="_blank" rel="noopener">Falar no WhatsApp</a></div>}
      </Page>
    );
  }
  if (!os) {
    return <Page><div className="ticket"><div className="ticket-body"><p className="lead" role="status">Carregando sua ordem de serviço…</p></div></div></Page>;
  }

  const footTotal: [string, string] = !quote ? ["Bike", os.bike_label || "—"]
    : quote.state === "approved" || quote.state === "partial" ? ["Total aprovado", money(quote.approved_cents ?? 0)]
    : pending ? ["Total", money(cents)]
    : ["Total", money(quote.required_cents)];

  return (
    <Page>
      <div className="ticket">
        <div className="ticket-head">
          <div className="cell grow">
            <div className="label">OS nº</div>
            <div className="value">#{os.number}</div>
          </div>
          <div className="cell">
            <div className="label">Etapa</div>
            <div className="value">{os.stage}</div>
          </div>
        </div>

        <div className="ticket-body">
          {mode === "confirm-approve" && quote ? (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Confirma a aprovação?</h1>
              <p className="lead">Você autoriza a oficina a fazer o serviço com os itens abaixo, por {money(cents)}.</p>
              <ul className="q-summary">
                {quote.lines.filter((l) => !l.optional || chosen.includes(l.id)).map((l) => (
                  <li key={l.id}><span>{l.quantity > 1 ? `${l.quantity}× ` : ""}{l.description}</span><span>{money(lineCents(l))}</span></li>
                ))}
              </ul>
              {quote.lines.some((l) => l.optional && !chosen.includes(l.id)) && (
                <p className="note">Ficam de fora: {quote.lines.filter((l) => l.optional && !chosen.includes(l.id)).map((l) => l.description).join(", ")}.</p>
              )}
              <p className="note">Se aparecer algo novo durante o serviço, a gente manda outro orçamento antes de fazer. Nada é cobrado sem o seu ok.</p>
              {sendError && <p className="error" role="alert">{sendError}</p>}
            </>
          ) : mode === "confirm-reject" && quote ? (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Recusar o orçamento?</h1>
              <p className="lead">A oficina não faz o serviço e combina com você a devolução da bike.</p>
              <div className="field">
                <label htmlFor="reason" className="label">Quer contar o motivo? <span className="opt">(opcional)</span></label>
                <textarea id="reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex.: vou fazer só a parte do freio agora." />
              </div>
              {sendError && <p className="error" role="alert">{sendError}</p>}
            </>
          ) : (
            <Overview os={os} token={token} quote={quote} chosen={chosen} setChosen={setChosen} headingRef={headingRef} justAnswered={mode === "done"} />
          )}
        </div>

        <div className="ticket-foot">
          <span>{footTotal[0]}</span><span className="ellipsis">{footTotal[1]}</span>
        </div>
      </div>

      <div className="cta-bar stack">
        {mode === "confirm-approve" ? (
          <>
            <button className="cta" disabled={sending} onClick={() => void respond("approve")}>{sending ? "Enviando…" : `Confirmar aprovação · ${money(cents)}`}</button>
            <button className="cta secondary" disabled={sending} onClick={() => setMode("view")}>Voltar</button>
          </>
        ) : mode === "confirm-reject" ? (
          <>
            <button className="cta danger" disabled={sending} onClick={() => void respond("reject")}>{sending ? "Enviando…" : "Confirmar recusa"}</button>
            <button className="cta secondary" disabled={sending} onClick={() => setMode("view")}>Voltar</button>
          </>
        ) : pending ? (
          <>
            <button className="cta" onClick={() => { setSendError(null); setMode("confirm-approve"); }}>Aprovar · {money(cents)}</button>
            <button className="cta secondary" onClick={() => { setSendError(null); setMode("confirm-reject"); }}>Recusar orçamento</button>
            {wa && <a className="link center" href={wa} target="_blank" rel="noopener">Tirar dúvida no WhatsApp</a>}
          </>
        ) : (
          wa && <a className="cta secondary" href={wa} target="_blank" rel="noopener">Falar no WhatsApp</a>
        )}
      </div>
    </Page>
  );
}

function Overview({ os, token, quote, chosen, setChosen, headingRef, justAnswered }: {
  os: PublicOs; token: string; quote: Quote | null; chosen: string[]; setChosen: (f: (c: string[]) => string[]) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>; justAnswered: boolean;
}) {
  const dl = os.delivery;
  const delivered = dl && (!quote || quote.state !== "sent") && (
    <>
      <div className="q-head">
        <h1 className="title" ref={headingRef} tabIndex={-1}>{dl.warranty_days ? `Bike entregue. Garantia até ${dateBr(dl.warranty_until)}` : "Bike devolvida"}</h1>
        <div className="stamp" aria-hidden="true">Entregue</div>
      </div>
      <p className="lead">
        {dl.warranty_days
          ? `Entregue em ${dateBr(dl.at)}. O serviço tem ${dl.warranty_days} dias de garantia: se notar algo errado no que foi feito, traga a bike e o reparo é sem custo.`
          : `Devolvida em ${dateBr(dl.at)}, sem executar o orçamento. Quando quiser fazer o serviço, é só chamar.`}
      </p>
      <a className="cta secondary doc-link" href={`/api/public/os/${encodeURIComponent(token)}/documento?tipo=os`} target="_blank" rel="noopener">
        Ver ordem de serviço e termo de garantia
      </a>
    </>
  );

  if (!quote) {
    return (
      <>
        {delivered || (
          <>
            <h1 className="title" ref={headingRef} tabIndex={-1}>Oi, {os.first_name}! Sua bike está em “{os.stage}”.</h1>
            <p className="lead">{os.services.join(", ")}{os.bike_label && ` · ${os.bike_label}`}. Quando o orçamento sair, ele aparece aqui e no seu e-mail.</p>
          </>
        )}
        <Intake os={os} token={token} />
      </>
    );
  }

  const pending = quote.state === "sent";
  const approved = quote.state === "approved" || quote.state === "partial";
  const approvedIds = new Set(quote.approved_line_ids ?? []);
  const title = pending ? `${os.first_name}, seu orçamento está pronto`
    : approved ? (justAnswered ? "Aprovado! Obrigado." : "Orçamento aprovado")
    : quote.state === "rejected" ? (justAnswered ? "Recebemos sua resposta" : "Orçamento recusado")
    : "Este orçamento venceu";
  const earlier = os.quotes.some((q) => q.revision < quote.revision && (q.state === "approved" || q.state === "partial"));
  const lead = pending ? `Revisão ${quote.revision}, válida até ${dateBr(quote.valid_until)}.${earlier ? " Inclui o que você já aprovou e o que encontramos durante o serviço." : ""}${quote.lines.some((l) => l.optional) ? " Desmarque os recomendados que não quiser agora." : ""}`
    : approved ? `Aprovado em ${dateBr(quote.responded_at!)}. A gente avisa quando a bike estiver pronta.`
    : quote.state === "rejected" ? "A oficina vai falar com você para combinar a devolução da bike."
    : `A validade terminou em ${dateBr(quote.valid_until)}. Chame a gente no WhatsApp para receber um orçamento atualizado.`;

  return (
    <>
      {delivered || (
        <>
          <div className="q-head">
            <h1 className="title" ref={headingRef} tabIndex={-1}>{title}</h1>
            {!pending && <div className="stamp" aria-hidden="true">{approved ? "Aprovado" : quote.state === "rejected" ? "Recusado" : "Vencido"}</div>}
          </div>
          <p className="lead">{lead}</p>
        </>
      )}

      {(["part", "labor", "other"] as const).map((kind) => {
        const lines = quote.lines.filter((l) => l.kind === kind);
        if (!lines.length) return null;
        return (
          <section key={kind} aria-label={KIND_TITLES[kind]}>
            <h2 className="section">{KIND_TITLES[kind]}</h2>
            <ul className="q-lines">
              {lines.map((l) => {
                const out = approved && !approvedIds.has(l.id);
                const desc = (
                  <span className="q-desc">
                    <span className="q-name">{l.quantity > 1 ? `${l.quantity}× ` : ""}{l.description}</span>
                    <span className="q-tags">
                      {l.optional && <span className="tag">Recomendado</span>}
                      {l.kind === "part" && l.part_origin && <span className="q-origin">{PART_ORIGIN_LABELS[l.part_origin]}</span>}
                      {out && <span className="q-origin">Não aprovado</span>}
                    </span>
                  </span>
                );
                if (pending && l.optional) {
                  const on = chosen.includes(l.id);
                  return (
                    <li key={l.id}>
                      <button type="button" role="checkbox" aria-checked={on} className="choice row q-choice"
                        onClick={() => setChosen((c) => (on ? c.filter((x) => x !== l.id) : [...c, l.id]))}>
                        <span className="box" aria-hidden="true" />
                        {desc}
                        <span className="q-price">{money(lineCents(l))}</span>
                      </button>
                    </li>
                  );
                }
                return (
                  <li key={l.id} className="q-line" data-out={out || undefined}>
                    {desc}
                    <span className="q-price">{money(lineCents(l))}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <h2 className="section">Condições</h2>
      <dl className="review">
        {(quote.starts_on || quote.ends_on) && (
          <div className="review-row"><div><dt className="label">Previsão</dt><dd>
            {[quote.starts_on && `Início ${isoBr(quote.starts_on)}`, quote.ends_on && `pronta ${isoBr(quote.ends_on)}`].filter(Boolean).join(", ")}
          </dd></div></div>
        )}
        {quote.payment_terms && <div className="review-row"><div><dt className="label">Pagamento</dt><dd>{quote.payment_terms}</dd></div></div>}
        <div className="review-row"><div><dt className="label">Garantia</dt><dd>{quote.warranty_days} dias a partir da entrega da bike</dd></div></div>
        {quote.notes && <div className="review-row"><div><dt className="label">Recado da oficina</dt><dd className="pre">{quote.notes}</dd></div></div>}
      </dl>
      {pending && (
        <p className="note">
          Peças novas e originais, a não ser que o item diga outra coisa. Depois de aprovado, o valor só muda se você aprovar um novo orçamento (CDC, art. 40).
        </p>
      )}
      <Intake os={os} token={token} />
    </>
  );
}

/** Como a bike chegou: avarias que já existiam e o que ficou com ela (comprovante de entrada). */
/** Coleta e entrega: só quando a equipe busca ou leva a bike. */
function Trip({ os }: { os: PublicOs }) {
  const l = os.logistics;
  if (l.arrival === "shop" && l.return === "shop") return null;
  const when = (ms: number | null, none: string) => (ms ? dateTimeBr(ms) : none);
  return (
    <>
      <h2 className="section">Coleta e entrega</h2>
      <dl className="review">
        <div className="review-row"><div><dt className="label">Chegada</dt><dd>
          {l.arrival === "pickup" ? `A gente busca · ${when(l.pickup_at, "horário a combinar")}` : "Você traz na oficina"}
        </dd></div></div>
        <div className="review-row"><div><dt className="label">Volta</dt><dd>
          {l.return === "delivery" ? `A gente entrega · ${when(l.delivery_at, "horário combinado quando a bike ficar pronta")}` : "Você retira na oficina"}
        </dd></div></div>
      </dl>
    </>
  );
}

/** Relatório de serviço (semáforo do checklist) e laudo técnico do diagnóstico. */
function Reports({ os, token }: { os: PublicOs; token: string }) {
  const r = os.report;
  if (!r && !os.laudo) return null;
  const doc = (tipo: string) => `/api/public/os/${encodeURIComponent(token)}/documento?tipo=${tipo}`;
  return (
    <>
      <h2 className="section">{r ? "Relatório do mecânico" : "Laudo técnico"}</h2>
      {r && (
        <ul className="lights" aria-label="Resumo do checklist">
          <li><span className="dot green" aria-hidden="true" /><b>{r.green}</b> em ordem</li>
          <li><span className="dot yellow" aria-hidden="true" /><b>{r.yellow}</b>{` ${r.yellow === 1 ? "pede" : "pedem"} atenção`}</li>
          <li><span className="dot red" aria-hidden="true" /><b>{r.red}</b>{` ${r.red === 1 ? "urgente" : "urgentes"}`}</li>
        </ul>
      )}
      {r && (r.yellow > 0 || r.red > 0) && <p className="note">O que está em amarelo ou vermelho vem explicado no relatório. Nada é feito sem você aprovar.</p>}
      {os.laudo && <p className="note">O mecânico avaliou sua bike. O laudo explica o que foi encontrado, a causa provável e o que recomendamos fazer.</p>}
      <div className="doc-links">
        {r && <a className="link doc-link" href={doc("relatorio")} target="_blank" rel="noopener">Ver relatório completo</a>}
        {os.laudo && <a className="link doc-link" href={doc("laudo")} target="_blank" rel="noopener">Ver laudo técnico</a>}
      </div>
    </>
  );
}

function Intake({ os, token }: { os: PublicOs; token: string }) {
  const ck = os.checkin;
  if (!ck) return <><Reports os={os} token={token} /><Trip os={os} /></>;
  return (
    <>
      <Reports os={os} token={token} />
      <Trip os={os} />
      <h2 className="section">Entrada da bike</h2>
      <dl className="review">
        <div className="review-row"><div><dt className="label">Recebida em</dt><dd>{dateTimeBr(ck.at)}</dd></div></div>
        <div className="review-row"><div><dt className="label">Avarias que já existiam</dt><dd>
          {ck.damages.length ? (
            <ul className="plain">{ck.damages.map((d) => <li key={d.label}>{d.label}{d.note && `: ${d.note}`}</li>)}</ul>
          ) : "Nenhuma anotada"}
        </dd></div></div>
        <div className="review-row"><div><dt className="label">Ficou com a bike</dt><dd>{ck.accessories.length ? ck.accessories.join(", ") : "Nenhum acessório"}</dd></div></div>
      </dl>
      <p className="note">Algo diferente do que você deixou? Fale com a gente pelo WhatsApp.</p>
      <a className="link doc-link" href={`/api/public/os/${encodeURIComponent(token)}/documento?tipo=entrada`} target="_blank" rel="noopener">
        Ver comprovante de entrada
      </a>
    </>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="page">
      <header className="top">
        <span />
        <a href="/" className="brand" aria-label={`${SHOP.name} — início`}>
          <svg viewBox={LOGO_VIEWBOX} aria-hidden="true"><path fill="currentColor" d={LOGO_MAIS} /><path fill="#C4EF3B" d={LOGO_BAR} /><path fill="#0B0B0B" d={LOGO_BIKEXPRESS} /></svg>
        </a>
        <span className="top-chip">Sua OS</span>
      </header>
      <main>{children}</main>
    </div>
  );
}

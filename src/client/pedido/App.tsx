/**
 * Formulário de pedido público (/pedido), na linguagem visual do site público.
 * Etapas: Seus dados → Serviço → Sobre a bike (perguntas do serviço) → Chegada e volta (se a oficina faz coleta)
 * → Horário (o da coleta, ou o do serviço com agenda) → Revisão → Confirmação.
 * Coleta e entrega não são serviços: são a logística de toda OS. O serviço "Coleta" só configura agenda e taxa. Cada etapa vira uma entrada no histórico, então o voltar do celular funciona.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ARRIVAL_LABELS, isOther, otherText, BIKE_KINDS, BIKE_KIND_LABELS, BIKE_RIMS, DEFAULT_LOGISTICS, RETURN_LABELS, addressText, bikeLabel, formatPhone, minToLabel, normalizePhone, visibleQuestions,
  type AddressValue, type Arrival, type Logistics, type Question, type ReturnMode, type BikeInput, type BikeKind, type AnswerValue, type PublicDay, type PublicLimits, type PublicOrderResult, type PublicService,
} from "../../shared/types";
import { SHOP } from "../../shared/shop";
import { LOGO_BAR, LOGO_BIKEXPRESS, LOGO_MAIS, LOGO_VIEWBOX } from "../ui/logoPaths";
import { ApiError, api, errorMessage } from "../lib/api";
import { QuestionField, answerText, isEmpty } from "./Questions";

type Step = "dados" | "servico" | "bike" | "logistica" | "horario" | "revisao" | "feito";
type Customer = { name: string; phone: string; email: string };
type Slot = { date: string; start_min: number };
interface Draft {
  customer: Customer; bike: BikeInput; serviceId: string | null; extraIds: string[]; answers: Record<string, AnswerValue>; slot: Slot | null;
  /** Respostas das perguntas de cada serviço a mais (id do serviço → respostas). As do principal ficam em answers. */
  extraAnswers: Record<string, Record<string, AnswerValue>>;
  logistics: Logistics;
  /** Entregar no mesmo endereço da coleta. */
  sameAddress: boolean;
  /** Perguntas fixas da coleta já respondidas (nenhuma opção vem marcada: a resposta é obrigatória). */
  answered: { arrival: boolean; return: boolean };
}

const DRAFT_KEY = "maisbike:pedido";
const EMPTY_BIKE: BikeInput = { kind: "" as BikeKind, brand: "", model: "", rim: "", color: "" };
const EMPTY: Draft = { customer: { name: "", phone: "", email: "" }, bike: EMPTY_BIKE, serviceId: null, extraIds: [], answers: {}, extraAnswers: {}, slot: null, logistics: DEFAULT_LOGISTICS, sameAddress: true, answered: { arrival: false, return: false } };
const EMPTY_ADDRESS: AddressValue = { street: "", district: "", reference: "" };
const addrQ = (id: string, label: string): Question => ({ id, type: "address", label, help: "", required: true, config: {} });
const isPickupSvc = (s: PublicService) => s.appointment_kind === "pickup" && s.scheduling_mode === "slot";
/** Máximo de serviços num pedido (1 principal + 5 a mais, como a API aceita). */
const MAX_SERVICES = 6;
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WEEKDAYS_LONG = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

const loadDraft = (): Draft => {
  try {
    const d = { ...EMPTY, ...JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}") };
    return { ...d, bike: { ...EMPTY_BIKE, ...d.bike }, logistics: { ...DEFAULT_LOGISTICS, ...d.logistics }, answered: { ...EMPTY.answered, ...d.answered } };
  } catch {
    return EMPTY;
  }
};
export const dateLabel = (date: string) => {
  const d = new Date(date + "T12:00:00Z");
  return `${WEEKDAYS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const apptLabel = (s: PublicService | null) => (s?.appointment_kind === "pickup" ? "Coleta" : "Horário");
/** O que falta no endereço (CEP, rua, número e bairro são obrigatórios; "s/n" vale como número). */
const addrProblem = (a: AddressValue | null): string | null => {
  if (!a) return "Informe o CEP.";
  if ((a.cep ?? "").replace(/\D/g, "").length !== 8) return "Informe o CEP com 8 números.";
  if (!a.street.trim()) return "Informe a rua.";
  if (!a.number?.trim()) return "Informe o número (ou s/n).";
  if (!a.district.trim()) return "Informe o bairro.";
  return null;
};
const fold = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

export function App() {
  const [services, setServices] = useState<PublicService[] | null>(null);
  const [categories, setCategories] = useState<{ id: string; label: string }[]>([]);
  /** Filtro da lista de serviços: chip de categoria ("" = todas) e busca por nome/descrição. */
  const [catFilter, setCatFilter] = useState("");
  const [search, setSearch] = useState("");
  const [limits, setLimits] = useState<PublicLimits | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [step, setStepState] = useState<Step>(() => (history.state?.step as Step) || "dados");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicOrderResult | null>(null);
  const [uploading, setUploading] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // A coleta é logística, não um serviço da lista
  const pickupSvc = services?.find(isPickupSvc) ?? null;
  const serviceOptions = services?.filter((s) => !isPickupSvc(s)) ?? [];
  const service = serviceOptions.find((s) => s.id === draft.serviceId) ?? null;
  const lg = draft.logistics;
  const pickupOn = !!pickupSvc && lg.arrival === "pickup";
  // Horário: o da coleta (a gente busca) ou o do serviço com agenda (o cliente traz no horário)
  const slotService = pickupOn ? pickupSvc : service?.scheduling_mode === "slot" ? service : null;
  const hasSchedule = !!slotService;
  // Vários serviços na mesma visita: o principal é o que tem horário (só um por pedido); os outros vão junto
  const extras = draft.extraIds.map((id) => serviceOptions.find((s) => s.id === id)).filter((s): s is PublicService => !!s && s.id !== draft.serviceId);
  const chosen = service ? [service, ...extras] : [];
  const chosenSlot = chosen.find((s) => s.scheduling_mode === "slot") ?? null;
  // Lista do passo "serviço" agrupada por categoria, na ordem do site; sem categoria vai para "Outros serviços"
  const groups = useMemo(() => {
    const known = new Set(categories.map((c) => c.id));
    const all = [...categories, { id: "", label: "Outros serviços" }]
      .map((c) => ({ ...c, list: serviceOptions.filter((s) => (c.id ? s.category_id === c.id : !s.category_id || !known.has(s.category_id))) }))
      .filter((g) => g.list.length);
    return all;
  }, [categories, serviceOptions]);
  const q = fold(search);
  const visibleGroups = groups
    .filter((g) => !catFilter || (g.id || "_outros") === catFilter)
    .map((g) => ({ ...g, list: q ? g.list.filter((s) => fold(`${s.name} ${s.description}`).includes(q)) : g.list }))
    .filter((g) => g.list.length);
  const steps: Step[] = [
    "dados", "servico", "bike", ...(pickupSvc ? (["logistica"] as Step[]) : []), ...(hasSchedule || !service ? (["horario"] as Step[]) : []), "revisao",
  ];
  const stepIndex = steps.indexOf(step);

  useEffect(() => {
    api<{ services: PublicService[]; categories?: { id: string; label: string }[]; limits: PublicLimits }>("/api/public/services")
      .then((d) => {
        setServices(d.services);
        setCategories(d.categories ?? []);
        setLimits(d.limits);
        // ?servico=troca-de-pneu (links do site) já escolhe o serviço; ?servico=coleta-de-bike já marca "Vocês buscam"
        const slug = new URLSearchParams(location.search).get("servico");
        const pre = slug && d.services.find((s) => s.slug === slug);
        if (pre && isPickupSvc(pre)) setDraft((x) => ({ ...x, logistics: { ...x.logistics, arrival: "pickup" }, answered: { ...x.answered, arrival: true }, slot: x.logistics.arrival === "pickup" ? x.slot : null }));
        else if (pre) setDraft((x) => (x.serviceId ? x : { ...x, serviceId: pre.id }));
        // Serviço removido/alterado desde o rascunho (ou o rascunho antigo escolheu a Coleta): volta a pedir a escolha
        setDraft((x) => (x.serviceId && !d.services.some((s) => s.id === x.serviceId && !isPickupSvc(s)) ? { ...x, serviceId: null, extraIds: [], answers: {}, extraAnswers: {}, slot: null } : x));
        if (!d.services.some(isPickupSvc)) setDraft((x) => ({ ...x, logistics: DEFAULT_LOGISTICS }));
        setDraft((x) => ({ ...x, extraIds: (x.extraIds ?? []).filter((id) => d.services.some((s) => s.id === id)) }));
      })
      .catch((e) => setLoadError(errorMessage(e)));
  }, []);

  useEffect(() => {
    if (step !== "feito") sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, step]);

  useEffect(() => {
    if (!history.state?.step) history.replaceState({ step }, "");
    const onPop = (e: PopStateEvent) => {
      setStepState((e.state?.step as Step) || "dados");
      setErrors({});
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  // Ao trocar de etapa: topo da página e foco no título (leitor de tela anuncia a etapa)
  useEffect(() => {
    scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const goTo = (next: Step) => {
    setErrors({});
    setSendError(null);
    history.pushState({ step: next }, "");
    setStepState(next);
  };
  const back = () => (stepIndex > 0 ? history.back() : (location.href = "/"));

  const setCustomer = (patch: Partial<Customer>) => setDraft((d) => ({ ...d, customer: { ...d.customer, ...patch } }));
  // Corrigir um campo tira o erro dele na hora
  const clearError = (key: string) => setErrors((e) => { if (!(key in e)) return e; const { [key]: _drop, ...rest } = e; return rest; });
  const setBike = (patch: Partial<BikeInput>) => { setDraft((d) => ({ ...d, bike: { ...d.bike, ...patch } })); if (patch.kind) clearError("bike_kind"); if (patch.kind_other != null) clearError("bike_kind_other"); };
  /** Marca/desmarca um serviço. Principal = o que tem horário (ou o primeiro); as respostas acompanham cada serviço. */
  const toggleService = (s: PublicService) => {
    setDraft((d) => {
      const ids = [d.serviceId, ...d.extraIds].filter((x): x is string => !!x);
      const on = ids.includes(s.id);
      const next = on ? ids.filter((x) => x !== s.id) : [...ids, s.id];
      if (!on && next.length > MAX_SERVICES) return d;
      const list = next.map((id) => serviceOptions.find((x) => x.id === id)).filter((x): x is PublicService => !!x);
      const main = list.find((x) => x.scheduling_mode === "slot") ?? list[0] ?? null;
      const pool = { ...d.extraAnswers, ...(d.serviceId ? { [d.serviceId]: d.answers } : {}) };
      const mainId = main?.id ?? null;
      const extraAnswers = Object.fromEntries(Object.entries(pool).filter(([id]) => id !== mainId && next.includes(id)));
      return {
        ...d, serviceId: mainId, extraIds: list.filter((x) => x.id !== mainId).map((x) => x.id),
        answers: mainId ? pool[mainId] ?? {} : {}, extraAnswers,
        slot: mainId === d.serviceId ? d.slot : null,
      };
    });
    clearError("service");
  };
  const setExtraAnswer = (sid: string, id: string, v: AnswerValue) => {
    setDraft((d) => ({ ...d, extraAnswers: { ...d.extraAnswers, [sid]: { ...d.extraAnswers[sid], [id]: v } } }));
    clearError(`${sid}:${id}`);
  };
  const setAnswer = (id: string, v: AnswerValue) => { setDraft((d) => ({ ...d, answers: { ...d.answers, [id]: v } })); clearError(id); };
  // Trocar como a bike chega muda qual agenda vale: o horário escolhido deixa de servir
  const setLogistics = (patch: Partial<Logistics>) => {
    setDraft((d) => ({
      ...d, logistics: { ...d.logistics, ...patch }, slot: patch.arrival && patch.arrival !== d.logistics.arrival ? null : d.slot,
      answered: { arrival: d.answered.arrival || "arrival" in patch, return: d.answered.return || "return" in patch },
    }));
    Object.keys(patch).forEach(clearError);
  };
  /** O que vai para a API: endereços só do que se aplica; "mesmo endereço" copia o da coleta. */
  const logisticsOut = (): Logistics => ({
    arrival: pickupOn ? "pickup" : "shop",
    return: pickupSvc && lg.return === "delivery" ? "delivery" : "shop",
    pickup_address: pickupOn ? lg.pickup_address : null,
    delivery_address: pickupSvc && lg.return === "delivery" ? (pickupOn && draft.sameAddress ? lg.pickup_address : lg.delivery_address) : null,
    note: pickupOn || lg.return === "delivery" ? lg.note.trim() : "",
  });

  const visible = useMemo(() => (service ? visibleQuestions(service.questions, draft.answers) : []), [service, draft.answers]);
  /** Perguntas visíveis de cada serviço a mais (ids prefixados com o serviço para erros e foco). */
  const extraVisible = extras.map((x) => ({ svc: x, qs: visibleQuestions(x.questions, draft.extraAnswers[x.id] ?? {}) }));

  const focusFirstError = (errs: Record<string, string>) => {
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field="${first}"] input, [data-field="${first}"] textarea, [data-field="${first}"] select, [data-field="${first}"] button`)?.focus());
    return !first;
  };

  const validate = (s: Step): boolean => {
    const e: Record<string, string> = {};
    if (s === "dados") {
      if (draft.customer.name.trim().length < 2) e.name = "Informe seu nome.";
      if (!normalizePhone(draft.customer.phone)) e.phone = "Informe o WhatsApp com DDD, ex.: (71) 9 8812-4410.";
      if (!draft.customer.email.trim()) e.email = "Informe seu e-mail: é por ele que enviamos o orçamento e a garantia.";
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(draft.customer.email.trim())) e.email = "E-mail inválido. Confira se tem @ e o domínio (ex.: nome@gmail.com).";
    }
    if (s === "servico" && !service) e.service = "Escolha pelo menos um serviço.";
    if (s === "logistica") {
      const out = logisticsOut();
      if (!draft.answered.arrival) e.arrival = "Responda se quer a coleta da bike.";
      else if (out.arrival === "pickup") { const m = addrProblem(out.pickup_address); if (m) e.pickup_address = m; }
      if (!draft.answered.return) e.return = "Escolha como a bike volta.";
      else if (out.return === "delivery") { const m = addrProblem(out.delivery_address); if (m) e.delivery_address = m; }
    }
    if (s === "bike") {
      if (!draft.bike.kind) e.bike_kind = "Escolha o tipo de bike.";
      else if (draft.bike.kind === "outra" && !draft.bike.kind_other?.trim()) e.bike_kind_other = "Escreva qual é o tipo da bike.";
      for (const q of visible) {
        const v = draft.answers[q.id];
        if (q.required && isEmpty(v)) e[q.id] = "Resposta obrigatória.";
        else if ((Array.isArray(v) ? v : [v]).some((x) => isOther(x) && !otherText(x).trim())) e[q.id] = "Escreva sua resposta em Outro.";
        else if (q.type === "address" && !isEmpty(v)) {
          const m = addrProblem(v as AddressValue);
          if (m) e[q.id] = m;
        }
      }
      for (const { svc, qs } of extraVisible) {
        for (const q of qs) {
          const v = draft.extraAnswers[svc.id]?.[q.id];
          if (q.required && isEmpty(v)) e[`${svc.id}:${q.id}`] = "Resposta obrigatória.";
          else if (q.type === "address" && !isEmpty(v)) { const m = addrProblem(v as AddressValue); if (m) e[`${svc.id}:${q.id}`] = m; }
        }
      }
      if (uploading) e._uploading = "Espere as fotos terminarem de enviar.";
    }
    if (s === "horario" && !draft.slot) e.slot = "Escolha um horário.";
    return focusFirstError(e);
  };

  const next = () => {
    if (!validate(step)) return;
    goTo(steps[stepIndex + 1]);
  };

  const submit = async () => {
    if (!service) return goTo("servico");
    setSending(true);
    setSendError(null);
    try {
      const r = await api<PublicOrderResult>("/api/public/orders", {
        method: "POST",
        body: {
          customer: { name: draft.customer.name.trim(), phone: draft.customer.phone, email: draft.customer.email.trim() },
          bike: { ...draft.bike, brand: draft.bike.brand.trim(), model: draft.bike.model.trim(), color: draft.bike.color.trim() },
          service_version_id: service.version_id,
          extra_service_version_ids: extras.map((x) => x.version_id),
          answers: Object.fromEntries(visible.map((q) => [q.id, draft.answers[q.id] ?? null])),
          extra_answers: Object.fromEntries(extraVisible.map(({ svc, qs }) => [svc.version_id, Object.fromEntries(qs.map((q) => [q.id, draft.extraAnswers[svc.id]?.[q.id] ?? null]))])),
          slot: hasSchedule ? draft.slot : null,
          logistics: logisticsOut(),
          website: (document.getElementById("website") as HTMLInputElement | null)?.value || "",
        },
      });
      setResult(r);
      sessionStorage.removeItem(DRAFT_KEY);
      history.replaceState({ step: "feito" }, "");
      setStepState("feito");
    } catch (e) {
      const fields = e instanceof ApiError ? e.details?.fields ?? {} : {};
      setSendError(errorMessage(e));
      if (fields.slot) setDraft((d) => ({ ...d, slot: null }));
      if (fields.arrival) setDraft((d) => ({ ...d, logistics: DEFAULT_LOGISTICS, answered: EMPTY.answered }));
      if (fields.service) location.reload();
    } finally {
      setSending(false);
    }
  };

  // ---------- Render
  if (loadError) {
    return (
      <Page onBack={() => (location.href = "/")}>
        <div className="ticket"><div className="ticket-body">
          <h1 className="title" tabIndex={-1}>Não deu para abrir o formulário</h1>
          <p className="lead">{loadError}</p>
          <button className="cta" onClick={() => location.reload()}>Tentar de novo</button>
        </div></div>
      </Page>
    );
  }

  if (step === "feito" && result) return <Done result={result} customer={draft.customer} />;

  const total = steps.length;
  const ctaLabel = step === "dados" ? "Escolher serviço" : step === "revisao" ? (sending ? "Enviando…" : "Enviar pedido")
    : step === "servico" && chosen.length > 1 ? `Continuar com ${chosen.length} serviços`
    : steps[stepIndex + 1] === "revisao" ? "Revisar pedido" : steps[stepIndex + 1] === "horario" && pickupOn ? "Escolher horário da coleta" : "Continuar";
  const footer: [string, string] =
    step === "dados" ? ["Cliente", "Novo pedido"]
    : step === "servico" ? [chosen.length > 1 ? `${chosen.length} serviços` : "Serviço", chosen.length ? chosen.map((x) => x.name).join(" + ") : "nenhum ainda"]
    : step === "logistica" ? ["Coleta", !draft.answered.arrival ? "a responder" : `${pickupOn ? "Buscar" : "Eu levo"} · ${!draft.answered.return ? "volta a responder" : logisticsOut().return === "delivery" ? "entrega" : "retirada"}`]
    : step === "horario" ? [apptLabel(slotService), draft.slot ? `${dateLabel(draft.slot.date)} · ${minToLabel(draft.slot.start_min)}` : "a escolher"]
    : step === "revisao" ? ["Total", service?.price_from_cents ? `a partir de ${money(service.price_from_cents)}` : "sob orçamento"]
    : ["Cliente", draft.customer.name.trim() || "—"];

  return (
    <Page onBack={back}>
      <form
        className="sheet"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step === "revisao") void submit();
          else next();
        }}
      >
        <div className="ticket">
        <div className="ticket-head">
          <div className="cell grow">
            <div className="label">Serviço</div>
            <div className="value">{!service ? "A definir" : extras.length ? `${service.name} +${extras.length}` : service.name}</div>
          </div>
          <div className="cell">
            <div className="label">Etapa</div>
            <div className="value">{stepIndex + 1} de {total}</div>
          </div>
        </div>
        <div className="progress" aria-hidden="true">
          {steps.map((s, i) => <span key={s} data-state={i < stepIndex ? "done" : i === stepIndex ? "now" : "todo"} />)}
        </div>

        <div className="ticket-body">
          {step === "dados" && (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Primeiro, quem é você?</h1>
              <p className="lead">Usamos o WhatsApp para confirmar o pedido e avisar cada etapa, e o e-mail para enviar o orçamento e a garantia.</p>
              <TextField id="name" label="Nome completo" autoComplete="name" value={draft.customer.name} error={errors.name}
                onChange={(v) => setCustomer({ name: v })} placeholder="Como devemos te chamar" />
              <TextField id="phone" label="WhatsApp" type="tel" inputMode="tel" autoComplete="tel" value={draft.customer.phone} error={errors.phone}
                onChange={(v) => setCustomer({ phone: v })} onBlur={() => { const n = normalizePhone(draft.customer.phone); if (n) setCustomer({ phone: formatPhone(n) }); }}
                placeholder="(71) 9 0000-0000" />
              <TextField id="email" label="E-mail" type="email" inputMode="email" autoComplete="email" value={draft.customer.email} error={errors.email}
                onChange={(v) => setCustomer({ email: v })} placeholder="voce@email.com" />
              {/* Armadilha para robôs: pessoas não veem este campo */}
              <div className="hp" aria-hidden="true"><label htmlFor="website">Site</label><input id="website" tabIndex={-1} autoComplete="off" /></div>
            </>
          )}

          {step === "servico" && (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Quais serviços você precisa?</h1>
              <p className="lead">Pode marcar mais de um: a oficina avalia tudo na mesma visita e manda um orçamento só.</p>
              {!services ? <p className="lead" role="status">Carregando serviços…</p> : (
                <>
                {serviceOptions.length > 6 && (
                  <div className="svc-filter">
                    <input className="input" type="search" placeholder="Buscar serviço (ex.: freio, pneu)" aria-label="Buscar serviço"
                      value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search" />
                    {groups.length > 1 && (
                      <div className="cat-chips" role="group" aria-label="Categorias">
                        {[{ id: "", label: "Todos", n: serviceOptions.length }, ...groups.map((g) => ({ id: g.id || "_outros", label: g.label, n: g.list.length }))].map((c) => {
                          const on = c.id === "" ? !catFilter : catFilter === c.id;
                          return (
                            <button type="button" key={c.id || "todos"} className="cat-chip" aria-pressed={on}
                              onClick={() => setCatFilter(c.id)}>
                              {c.label}<span className="cat-n">{c.n}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                <div className="choices" role="group" aria-label="Serviços" data-field="service">
                  {visibleGroups.map((g) => (
                    <section key={g.id || "outros"} className="svc-group" aria-labelledby={`cat-${g.id || "outros"}`}>
                      {groups.length > 1 && <h2 className="section cat-title" id={`cat-${g.id || "outros"}`}>{g.label}</h2>}
                  {g.list.map((s) => {
                    const on = s.id === draft.serviceId || draft.extraIds.includes(s.id);
                    // Só um serviço com horário marcado por pedido; e no máximo MAX_SERVICES
                    const blocked = !on && ((s.scheduling_mode === "slot" && !!chosenSlot) || chosen.length >= MAX_SERVICES);
                    return (
                      <button type="button" role="checkbox" aria-checked={on} aria-disabled={blocked || undefined} key={s.id} className="choice service multi"
                        onClick={() => !blocked && toggleService(s)}>
                        <span className="box" aria-hidden="true" />
                        <span className="choice-name">{s.name}</span>
                        {s.description && <span className="choice-desc">{s.description}</span>}
                        {blocked && <span className="blocked-why">{s.scheduling_mode === "slot" && chosenSlot ? `Só um serviço com horário por pedido: você já escolheu ${chosenSlot.name}.` : `Até ${MAX_SERVICES} serviços por pedido.`}</span>}
                        <span className="choice-meta">
                          <span className="tag">{s.scheduling_mode === "slot" ? "Com horário marcado" : "Leve à oficina"}</span>
                          <span>{s.price_from_cents ? `a partir de ${money(s.price_from_cents)}` : "sob orçamento"}</span>
                        </span>
                      </button>
                    );
                  })}
                    </section>
                  ))}
                  {!visibleGroups.length && (
                    <p className="note" role="status">
                      Nenhum serviço encontrado{search ? ` para “${search.trim()}”` : ""}.{" "}
                      <button type="button" className="link" onClick={() => { setSearch(""); setCatFilter(""); }}>Ver todos</button>
                    </p>
                  )}
                  {errors.service && <p className="error" role="alert">{errors.service}</p>}
                </div>
                </>
              )}
            </>
          )}

          {step === "bike" && service && (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Sua bike</h1>
              <BikeFields bike={draft.bike} error={errors.bike_kind} otherError={errors.bike_kind_other} onChange={setBike} />
              {visible.length > 0 && <h2 className="section">{extras.length ? `Sobre: ${service.name}` : "Sobre o serviço"}</h2>}
              {visible.map((q) => (
                <QuestionField key={q.id} q={q} value={draft.answers[q.id] ?? null} error={errors[q.id]} limits={limits}
                  onChange={(v) => setAnswer(q.id, v)} onUploading={(d) => setUploading((n) => n + d)} />
              ))}
              {extraVisible.filter((x) => x.qs.length).map(({ svc, qs }) => (
                <section key={svc.id} className="extra-qs" aria-labelledby={`qs-${svc.id}`}>
                  <h2 className="section" id={`qs-${svc.id}`}>Sobre: {svc.name}</h2>
                  {qs.map((q) => (
                    <QuestionField key={q.id} q={{ ...q, id: `${svc.id}:${q.id}` }} value={draft.extraAnswers[svc.id]?.[q.id] ?? null} error={errors[`${svc.id}:${q.id}`]} limits={limits}
                      onChange={(v) => setExtraAnswer(svc.id, q.id, v)} onUploading={(d) => setUploading((n) => n + d)} />
                  ))}
                </section>
              ))}
              {errors._uploading && <p className="error" role="alert">{errors._uploading}</p>}
            </>
          )}

          {step === "logistica" && pickupSvc && (
            <LogisticsStep lg={lg} answered={draft.answered} sameAddress={draft.sameAddress} pickupSvc={pickupSvc} errors={errors} limits={limits} headingRef={headingRef}
              onChange={setLogistics} onSameAddress={(v) => { setDraft((d) => ({ ...d, sameAddress: v })); clearError("delivery_address"); }} />
          )}

          {step === "horario" && slotService && (
            <SlotPicker service={slotService} slot={draft.slot} error={errors.slot} headingRef={headingRef}
              onPick={(slot) => setDraft((d) => ({ ...d, slot }))} />
          )}

          {step === "revisao" && service && (
            <>
              <h1 className="title" ref={headingRef} tabIndex={-1}>Confere a ficha antes de enviar</h1>
              <dl className="review">
                <ReviewRow label="Cliente" value={draft.customer.name} onEdit={() => goTo("dados")} />
                <ReviewRow label="WhatsApp" value={normalizePhone(draft.customer.phone) ? formatPhone(normalizePhone(draft.customer.phone)!) : draft.customer.phone} onEdit={() => goTo("dados")} />
                {<ReviewRow label="E-mail" value={draft.customer.email} onEdit={() => goTo("dados")} />}
                <ReviewRow label={extras.length ? "Serviços" : "Serviço"} value={[service.name, ...extras.map((x) => x.name)].join(" + ")} onEdit={() => goTo("servico")} />
                <ReviewRow label="Bike" value={bikeLabel(draft.bike)} onEdit={() => goTo("bike")} />
                {pickupSvc && (() => {
                  const out = logisticsOut();
                  return (
                    <>
                      <ReviewRow label="Chegada" value={out.arrival === "pickup" ? `${ARRIVAL_LABELS.pickup}: ${addressText(out.pickup_address)}` : "Eu levo na oficina"} onEdit={() => goTo("logistica")} />
                      <ReviewRow label="Volta" value={out.return === "delivery" ? `${RETURN_LABELS.delivery}: ${addressText(out.delivery_address)}` : "Eu retiro na oficina"} onEdit={() => goTo("logistica")} />
                      {out.note && <ReviewRow label="Para a equipe" value={out.note} onEdit={() => goTo("logistica")} />}
                    </>
                  );
                })()}
                {hasSchedule && draft.slot && (
                  <ReviewRow label={apptLabel(slotService)} value={`${WEEKDAYS_LONG[new Date(draft.slot.date + "T12:00:00Z").getUTCDay()]}, ${dateLabel(draft.slot.date).slice(4)} · ${minToLabel(draft.slot.start_min)}`} onEdit={() => goTo("horario")} />
                )}
                {visible.filter((q) => !isEmpty(draft.answers[q.id])).map((q) => (
                  <ReviewRow key={q.id} label={extras.length ? `${q.label} (${service.name})` : q.label} value={answerText(q, draft.answers[q.id])} onEdit={() => goTo("bike")} />
                ))}
                {extraVisible.flatMap(({ svc, qs }) => qs.filter((q) => !isEmpty(draft.extraAnswers[svc.id]?.[q.id])).map((q) => (
                  <ReviewRow key={`${svc.id}:${q.id}`} label={`${q.label} (${svc.name})`} value={answerText(q, draft.extraAnswers[svc.id]![q.id])} onEdit={() => goTo("bike")} />
                )))}
              </dl>
              <p className="note">O valor final sai depois da avaliação da bike. A gente confirma tudo pelo WhatsApp antes de começar.</p>
              {sendError && <p className="error" role="alert">{sendError}</p>}
            </>
          )}
        </div>

        <div className="ticket-foot">
          <span>{footer[0]}</span><span className="ellipsis">{footer[1]}</span>
        </div>
        </div>

        <div className="cta-bar">
          <button className="cta" type="submit" disabled={sending || (step === "servico" && !services)}>
            {ctaLabel}
            {!sending && <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>}
          </button>
        </div>
      </form>
    </Page>
  );
}

function Page({ children, onBack }: { children: React.ReactNode; onBack?: () => void }) {
  return (
    <div className="page">
      <header className="top">
        {onBack ? (
          <button type="button" className="icon-btn" aria-label="Voltar" onClick={onBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
        ) : <span />}
        <a href="/" className="brand" aria-label={`${SHOP.name} — início`}>
          <svg viewBox={LOGO_VIEWBOX} aria-hidden="true"><path fill="currentColor" d={LOGO_MAIS} /><path fill="#C4EF3B" d={LOGO_BAR} /><path fill="#0B0B0B" d={LOGO_BIKEXPRESS} /></svg>
        </a>
        <span className="top-chip">Pedido de serviço</span>
      </header>
      <main>{children}</main>
    </div>
  );
}

function TextField(p: {
  id: string; label: string; value: string; error?: string; onChange: (v: string) => void; onBlur?: () => void;
  type?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]; autoComplete?: string; placeholder?: string;
}) {
  return (
    <div className="field" data-field={p.id}>
      <label htmlFor={p.id} className="label">{p.label}</label>
      <input id={p.id} className="input" type={p.type ?? "text"} inputMode={p.inputMode} autoComplete={p.autoComplete} placeholder={p.placeholder}
        value={p.value} onChange={(e) => p.onChange(e.target.value)} onBlur={p.onBlur}
        aria-required="true" aria-invalid={!!p.error} aria-describedby={p.error ? `${p.id}-err` : undefined} />
      {p.error && <p className="error" id={`${p.id}-err`}>{p.error}</p>}
    </div>
  );
}

function ReviewRow({ label, value, onEdit }: { label: string; value: string; onEdit: () => void }) {
  return (
    <div className="review-row">
      <div>
        <dt className="label">{label}</dt>
        <dd>{value}</dd>
      </div>
      <button type="button" className="link" onClick={onEdit} aria-label={`Editar ${label.toLowerCase()}`}>Editar</button>
    </div>
  );
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const pad2 = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const todayIso = () => { const n = new Date(); return ymd(n.getFullYear(), n.getMonth(), n.getDate()); };
const monthOf = (iso: string) => iso.slice(0, 7);
const shiftMonth = (ym: string, delta: number) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1)); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`; };

/**
 * Dia e horário: calendário do mês (HIG/M3 date picker) com setas de mês; só os dias com horário livre ficam ativos.
 * Os horários do dia escolhido aparecem abaixo. Cada mês é buscado uma vez (até 31 dias por chamada).
 */
function SlotPicker({ service, slot, error, onPick, headingRef }: {
  service: PublicService; slot: Slot | null; error?: string; onPick: (s: Slot) => void; headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const today = todayIso();
  const [month, setMonth] = useState(() => monthOf(slot?.date ?? today));
  const [byMonth, setByMonth] = useState<Record<string, PublicDay[]>>({});
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(slot?.date ?? null);
  const autoAdvanced = useRef(false);

  useEffect(() => {
    if (byMonth[month]) return;
    const [y, m] = month.split("-").map(Number);
    const first = `${month}-01`;
    const from = first > today ? first : today;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const count = daysInMonth - Number(from.slice(8)) + 1;
    let alive = true;
    api<{ days: PublicDay[]; last_date?: string }>(`/api/public/services/${service.id}/days?from=${from}&days=${count}`)
      .then((d) => {
        if (!alive) return;
        setByMonth((b) => ({ ...b, [month]: d.days }));
        if (d.last_date) setLastDate(d.last_date);
        const firstFree = d.days.find((x) => x.slots.length)?.date ?? null;
        // Primeira abertura: se o mês atual já não tem horário, pula para o próximo
        if (!autoAdvanced.current && !firstFree && (!d.last_date || shiftMonth(month, 1) <= monthOf(d.last_date))) { autoAdvanced.current = true; setMonth(shiftMonth(month, 1)); return; }
        autoAdvanced.current = true;
        setDay((cur) => cur ?? firstFree);
      })
      .catch((e) => alive && setFail(errorMessage(e)));
    return () => { alive = false; };
  }, [service.id, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = byMonth[month];
  const map = new Map((days ?? []).map((d) => [d.date, d]));
  const current = day ? Object.values(byMonth).flat().find((d) => d.date === day) : undefined;
  const hours = service.duration_min ? (service.duration_min >= 60 ? `~${Math.round(service.duration_min / 60)}h` : `${service.duration_min} min`) : null;
  const [y, m] = month.split("-").map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const canPrev = month > monthOf(today);
  const canNext = !lastDate || shiftMonth(month, 1) <= monthOf(lastDate);
  const freeThisMonth = days?.some((d) => d.slots.length);
  const pick = (iso: string) => { setDay(iso); };

  return (
    <>
      <h1 className="title" ref={headingRef} tabIndex={-1}>{service.appointment_kind === "pickup" ? "Quando a gente busca a sua bike?" : "Qual o melhor horário?"}</h1>
      {fail && <p className="error" role="alert">{fail}</p>}
      <div className="cal" role="group" aria-labelledby="cal-month">
        <div className="cal-head">
          <button type="button" className="cal-nav" aria-label="Mês anterior" disabled={!canPrev} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <div className="cal-month" id="cal-month" aria-live="polite">{MONTHS[m - 1]} {y}</div>
          <button type="button" className="cal-nav" aria-label="Próximo mês" disabled={!canNext} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
        <div className="cal-grid" role="radiogroup" aria-label={`Dias de ${MONTHS[m - 1]}`}>
          {WEEKDAYS.map((w, i) => <span key={i} className="cal-w" aria-hidden="true">{w.slice(0, 1).toUpperCase()}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
          {Array.from({ length: total }, (_, i) => {
            const iso = ymd(y, m - 1, i + 1);
            const d = map.get(iso);
            const off = !d || !d.slots.length;
            return (
              <button type="button" role="radio" key={iso} className="cal-day" aria-checked={iso === day} disabled={off} data-today={iso === today || undefined}
                aria-label={`${WEEKDAYS_LONG[new Date(iso + "T12:00:00Z").getUTCDay()]}, ${i + 1} de ${MONTHS[m - 1]}${off ? ", sem horários" : ""}`} onClick={() => pick(iso)}>
                {i + 1}
              </button>
            );
          })}
        </div>
        {!days && !fail && <p className="hint" role="status">Buscando horários livres…</p>}
        {days && !freeThisMonth && <p className="hint">Sem horários livres neste mês.{canNext ? " Veja o próximo." : SHOP.whatsapp ? " Chama a gente no WhatsApp que a gente encaixa." : ""}</p>}
      </div>
      {current && current.slots.length > 0 && (
        <>
          <div className="label" id="slot-label">
            {WEEKDAYS_LONG[current.weekday]}, {Number(current.date.slice(8))} de {MONTHS[Number(current.date.slice(5, 7)) - 1]}{hours && ` · cada ${service.appointment_kind === "pickup" ? "coleta" : "atendimento"} leva ${hours}`}
          </div>
          <div className="slots" role="radiogroup" aria-labelledby="slot-label" data-field="slot">
            {current.slots.map((s) => {
              const on = slot?.date === current.date && slot.start_min === s.start_min;
              return (
                <button type="button" role="radio" key={s.start_min} aria-checked={on} className="slot" onClick={() => onPick({ date: current.date, start_min: s.start_min })}>
                  {s.label}
                </button>
              );
            })}
          </div>
          <p className="hint">Só aparecem horários com alguém livre da equipe.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

/** Como a bike chega e como volta (HIG/M3: escolha única em botões grandes, endereço só quando precisa). */
function LogisticsStep({ lg, answered, sameAddress, pickupSvc, errors, limits, headingRef, onChange, onSameAddress }: {
  lg: Logistics; answered: { arrival: boolean; return: boolean }; sameAddress: boolean; pickupSvc: PublicService; errors: Record<string, string>; limits: PublicLimits | null;
  headingRef: React.RefObject<HTMLHeadingElement | null>; onChange: (p: Partial<Logistics>) => void; onSameAddress: (v: boolean) => void;
}) {
  const fee = pickupSvc.price_from_cents ? `Taxa a partir de ${money(pickupSvc.price_from_cents)} por trajeto, que entra no orçamento.` : "A taxa de coleta e entrega entra no orçamento.";
  const pickupOn = answered.arrival && lg.arrival === "pickup";
  const deliveryOn = answered.return && lg.return === "delivery";
  const courier = pickupOn || deliveryOn;
  // Pergunta fixa e obrigatória: nada vem marcado; o erro aparece embaixo das opções
  const seg = <T extends string>(id: string, label: string, value: T | null, options: [T, string, string][], set: (v: T) => void) => (
    <div className="field" data-field={id} role="group" aria-labelledby={`${id}-label`}>
      <div className="label" id={`${id}-label`}>{label}</div>
      <div className="choices seg-list" role="radiogroup" aria-labelledby={`${id}-label`} aria-required="true" aria-invalid={!!errors[id]} aria-describedby={errors[id] ? `${id}-err` : undefined}>
        {options.map(([v, name, desc]) => (
          <button type="button" key={v} role="radio" aria-checked={value === v} className="choice row seg-choice" onClick={() => set(v)}>
            <span className="dot" aria-hidden="true" />
            <span><span className="seg-name">{name}</span><span className="seg-desc">{desc}</span></span>
          </button>
        ))}
      </div>
      {errors[id] && <p className="error" id={`${id}-err`} role="alert">{errors[id]}</p>}
    </div>
  );
  return (
    <>
      <h1 className="title" ref={headingRef} tabIndex={-1}>Coleta da bike</h1>
      <p className="lead">A gente pode buscar e levar a bike para você. {fee}</p>
      {seg<Arrival>("arrival", "Deseja contratar a coleta da bike?", answered.arrival ? lg.arrival : null, [["pickup", "Sim, buscar a bike", "No seu endereço, em horário marcado"], ["shop", "Não, eu levo na oficina", "No horário de funcionamento"]], (v) => onChange({ arrival: v }))}
      {pickupOn && (
        <QuestionField q={addrQ("pickup_address", "Endereço para buscar")} value={lg.pickup_address ?? EMPTY_ADDRESS} error={errors.pickup_address} limits={limits}
          onChange={(v) => onChange({ pickup_address: v as AddressValue })} onUploading={() => {}} />
      )}
      {seg<ReturnMode>("return", "E quando ficar pronta?", answered.return ? lg.return : null, [["delivery", "Entregar no meu endereço", "Combinamos o horário com você"], ["shop", "Eu retiro na oficina", "Avisamos quando ficar pronta"]], (v) => onChange({ return: v }))}
      {deliveryOn && pickupOn && (
        <label className="check-line">
          <input type="checkbox" checked={sameAddress} onChange={(e) => onSameAddress(e.target.checked)} />
          <span>Entregar no mesmo endereço da coleta</span>
        </label>
      )}
      {deliveryOn && (!pickupOn || !sameAddress) && (
        <QuestionField q={addrQ("delivery_address", "Endereço para entregar")} value={lg.delivery_address ?? EMPTY_ADDRESS} error={errors.delivery_address} limits={limits}
          onChange={(v) => onChange({ delivery_address: v as AddressValue })} onUploading={() => {}} />
      )}
      {courier && (
        <div className="field">
          <label className="label" htmlFor="lg-note">Recado para a equipe <span className="opt">(opcional)</span></label>
          <textarea id="lg-note" className="input" rows={3} maxLength={500} placeholder="Portaria, quem recebe, melhor horário…" value={lg.note} onChange={(e) => onChange({ note: e.target.value })} />
        </div>
      )}
    </>
  );
}

function Done({ result, customer }: { result: PublicOrderResult; customer: Customer }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => h.current?.focus(), []);
  const phone = normalizePhone(customer.phone);
  const pickup = result.slot_kind === "pickup";
  const steps = [
    "Confirmamos o pedido com você pelo WhatsApp",
    result.slot ? `${pickup ? "Buscamos a bike" : "Te esperamos"} ${dateLabel(result.slot.date)}, às ${result.slot.label}` : "Você traz a bike na oficina",
    "Avaliamos e mandamos o orçamento",
    result.logistics.return === "delivery" ? "Aprovou? A gente entrega a bike pronta no seu endereço" : "Aprovou? A bike volta pronta para rodar",
  ];
  const wa = SHOP.whatsapp && `https://wa.me/${SHOP.whatsapp}?text=${encodeURIComponent(`Oi! Acabei de fazer o pedido #${result.number} (${result.service_name}).`)}`;
  return (
    <Page>
      <div className="ticket">
        <div className="ticket-body done">
          <div className="done-head">
            <div>
              <div className="label">OS nº</div>
              <div className="os-number">#{result.number}</div>
            </div>
            <div className="stamp" aria-hidden="true">Recebido</div>
          </div>
          <h1 className="title" ref={h} tabIndex={-1}>Pedido na oficina!</h1>
          <p className="lead">
            {phone ? `Vamos falar com você no WhatsApp ${formatPhone(phone)}.` : "Vamos falar com você pelo WhatsApp."} Guarde o número da ordem de serviço.
          </p>
          <ol className="next">
            {steps.map((s, i) => <li key={i}><span className="num">{String(i + 1).padStart(2, "0")}</span>{s}</li>)}
          </ol>
        </div>
      </div>
      {/* Só o próximo passo útil: falar com a oficina (sem "fazer outro pedido") */}
      <div className="cta-bar">
        {wa ? <a className="cta" href={wa} target="_blank" rel="noopener">Falar no WhatsApp</a> : <a className="cta" href="/">Voltar ao site</a>}
      </div>
    </Page>
  );
}

function BikeFields({ bike, error, otherError, onChange }: { bike: BikeInput; error?: string; otherError?: string; onChange: (p: Partial<BikeInput>) => void }) {
  return (
    <>
      <div className="field" data-field="bike_kind" role="group" aria-labelledby="bike-kind-label">
        <div className="label" id="bike-kind-label">Tipo</div>
        <div className="choices grid" role="radiogroup" aria-labelledby="bike-kind-label" aria-describedby={error ? "bike-kind-err" : undefined}>
          {BIKE_KINDS.map((k) => (
            <button type="button" key={k} role="radio" aria-checked={bike.kind === k} className="choice row" onClick={() => onChange({ kind: k })}>
              <span className="dot" aria-hidden="true" />
              <span>{BIKE_KIND_LABELS[k]}</span>
            </button>
          ))}
        </div>
        {error && <p className="error" id="bike-kind-err">{error}</p>}
        {bike.kind === "outra" && (
          <div className="field other-kind" data-field="bike_kind_other">
            <label className="label" htmlFor="bike-kind-other">Qual tipo?</label>
            <input id="bike-kind-other" className="input" value={bike.kind_other ?? ""} maxLength={40} placeholder="Dobrável, cargo, BMX, tandem…" autoComplete="off" autoFocus
              onChange={(e) => onChange({ kind_other: e.target.value })} aria-required="true" aria-invalid={!!otherError} aria-describedby={otherError ? "bike-kind-other-err" : undefined} />
            {otherError && <p className="error" id="bike-kind-other-err">{otherError}</p>}
          </div>
        )}
      </div>
      <div className="pair">
        <div className="field">
          <label className="label" htmlFor="bike-brand">Marca <span className="opt">(opcional)</span></label>
          <input id="bike-brand" className="input" value={bike.brand} maxLength={60} placeholder="Caloi, Oggi, Sense…" autoComplete="off" onChange={(e) => onChange({ brand: e.target.value })} />
        </div>
        <div className="field">
          <label className="label" htmlFor="bike-model">Modelo <span className="opt">(opcional)</span></label>
          <input id="bike-model" className="input" value={bike.model} maxLength={80} autoComplete="off" onChange={(e) => onChange({ model: e.target.value })} />
        </div>
      </div>
      <div className="pair">
        <div className="field">
          <label className="label" htmlFor="bike-rim">Aro <span className="opt">(opcional)</span></label>
          <select id="bike-rim" className="input" aria-describedby="bike-rim-help" value={bike.rim} onChange={(e) => onChange({ rim: e.target.value })}>
            <option value="">Não sei</option>
            {BIKE_RIMS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <p className="hint below" id="bike-rim-help">Está escrito na lateral do pneu.</p>
        </div>
        <div className="field">
          <label className="label" htmlFor="bike-color">Cor <span className="opt">(opcional)</span></label>
          <input id="bike-color" className="input" value={bike.color} maxLength={40} autoComplete="off" onChange={(e) => onChange({ color: e.target.value })} />
        </div>
      </div>
    </>
  );
}

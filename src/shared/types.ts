// Tipos e constantes compartilhados entre a API (Worker) e o front-end (React).

export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "single_choice",
  "multiple_choice",
  "dropdown",
  "date",
  "number",
  "email",
  "phone",
  "url",
  "images",
  "address",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const CHOICE_TYPES: readonly QuestionType[] = ["single_choice", "multiple_choice", "dropdown"];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  short_text: "Resposta curta",
  long_text: "Parágrafo",
  single_choice: "Escolha única",
  multiple_choice: "Várias escolhas",
  dropdown: "Lista suspensa",
  date: "Data",
  number: "Número",
  email: "E-mail",
  phone: "Telefone",
  url: "Link",
  images: "Fotos",
  address: "Endereço",
};

/** Resposta de uma pergunta do tipo "address" (endereço estruturado: ajuda a agrupar coletas por bairro). */
export interface AddressValue {
  street: string; // rua (em endereços antigos: rua, número e complemento)
  district: string; // bairro
  reference: string; // ponto de referência
  cep?: string; // só dígitos; preenche rua, bairro e cidade pelo ViaCEP
  number?: string; // número ("s/n" vale)
  complement?: string; // apto, bloco, casa…
  city?: string;
  state?: string; // UF
}

/** Mostra a pergunta só quando outra pergunta (anterior) tem uma das respostas indicadas.
 *  Se a pergunta de referência estiver oculta, esta também fica (as condições encadeiam). */
export interface ShowIf {
  question_id: string;
  equals: string[];
}

export const COLUMN_COLORS = ["gray", "blue", "teal", "green", "yellow", "orange", "red", "purple"] as const;
export type ColumnColor = (typeof COLUMN_COLORS)[number];

export const COLUMN_COLOR_LABELS: Record<ColumnColor, string> = {
  gray: "Cinza",
  blue: "Azul",
  teal: "Turquesa",
  green: "Verde",
  yellow: "Amarelo",
  orange: "Laranja",
  red: "Vermelho",
  purple: "Roxo",
};

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface QuestionConfig {
  choices?: string[];
  max_files?: number;
  /** Perguntas de escolha: oferece "Outro" com texto livre. A resposta fica "Outro: <texto>". */
  allow_other?: boolean;
}

/** Prefixo da resposta "Outro (escreva)": legível como está na ficha, no e-mail e nos documentos. */
export const OTHER_PREFIX = "Outro: ";
export const isOther = (v: unknown): v is string => typeof v === "string" && v.startsWith(OTHER_PREFIX);
export const otherText = (v: string) => v.slice(OTHER_PREFIX.length);

export interface Question {
  id: string;
  type: QuestionType;
  label: string;
  help: string;
  required: boolean;
  config: QuestionConfig;
  show_if?: ShowIf;
}

export interface Form {
  id: string;
  slug: string;
  title: string;
  description: string;
  success_message: string;
  active: boolean;
  created_at: number;
  updated_at: number;
}

export interface FormSummary extends Form {
  question_count: number;
  submission_count: number;
}

export interface FormWithQuestions extends Form {
  questions: Question[];
}

/** Corpo enviado pelo editor de formulário (POST/PUT /api/forms). */
export interface FormInput {
  title: string;
  description: string;
  success_message: string;
  active: boolean;
  slug?: string;
  questions: Question[];
}

/** Função da etapa no fluxo da OS. O nome e a cor são livres; o papel decide e-mails e movimentos automáticos. */
export type ColumnRole =
  | "contact" | "awaiting_bike" | "received" | "quote_review" | "waiting_customer" | "scheduled" | "approved" | "waiting_parts" | "qc" | "ready" | "done" | "declined" | "canceled";
/** O que cada papel faz, mostrado no editor de etapas. */
export const COLUMN_ROLE_HINTS: Record<ColumnRole, string> = {
  contact: "pedidos do site entram aqui; “Já falei com o cliente” leva para a espera da bike",
  awaiting_bike: "esperando a coleta ou o cliente trazer; a coleta concluída ou a entrada da bike levam adiante",
  received: "a entrada da bike leva o pedido para cá",
  quote_review: "o envio do orçamento leva para cá; e-mail com o link",
  waiting_customer: "esperando resposta ou retirada do cliente",
  scheduled: "e-mail de horário marcado",
  approved: "a aprovação do orçamento leva para cá; e-mail de início",
  waiting_parts: "e-mail avisando que a peça está a caminho",
  qc: "teste final antes de liberar a bike",
  ready: "e-mail de bike pronta",
  done: "a entrega leva para cá; começa a garantia",
  declined: "orçamento recusado: devolver a bike sem executar",
  canceled: "e-mail de cancelamento",
};

export interface Column {
  id: string;
  name: string;
  color: ColumnColor;
  position: number;
  card_count: number;
  role: ColumnRole | null;
  /** Sempre null: o quadro é um só (resto do modelo antigo, um quadro por serviço). */
  service_id: string | null;
}

export type AnswerValue = string | number | string[] | AddressValue | null;

export interface Answer {
  question_id: string;
  label: string;
  type: QuestionType;
  /** Opções que a pergunta tinha no envio (cópia, para o pedido se ler sozinho). */
  choices?: string[];
  value: AnswerValue;
}

export interface SubmissionSummary {
  id: string;
  form_id: string;
  form_title: string;
  column_id: string;
  position: number;
  title: string;
  client_name: string;
  client_email: string;
  notes: string;
  created_at: number;
  updated_at: number;
  image_count: number;
}

export interface UploadFile {
  id: string;
  content_type: string;
  size: number;
  filename: string;
  /** Quem mandou: cliente (formulário) ou a equipe na entrada / na saída. */
  kind?: "cliente" | "entrada" | "saida";
}

export interface SubmissionDetail extends Omit<SubmissionSummary, "image_count"> {
  answers: Answer[];
  files: UploadFile[];
}

export interface PublicFormData {
  title: string;
  description: string;
  questions: Question[];
  limits: { max_upload_bytes: number; image_types: string[] };
}

export interface PublicSubmissionInput {
  client_name: string;
  client_email: string;
  /** Opcional: sem ele, a API monta o título (tema/primeira resposta curta + nome do cliente). */
  title?: string;
  website?: string; // honeypot
  answers: Record<string, AnswerValue>;
}

export interface ApiErrorBody {
  error: string;
  details?: { fields?: Record<string, string>; needs_move?: boolean };
}

// ---------- Serviços e pedidos (site público)

export type SchedulingMode = "none" | "slot";

/** Serviço como o site mostra: a versão publicada em uso. */
export interface PublicService {
  id: string;
  slug: string;
  version_id: string;
  name: string;
  description: string;
  price_from_cents: number | null;
  scheduling_mode: SchedulingMode;
  duration_min: number | null;
  /** pickup = a equipe vai buscar a bike no horário; service = o cliente vem no horário. */
  appointment_kind: "service" | "pickup";
  questions: Question[];
  page: ServicePage;
  /** Categoria do catálogo (do serviço, não da versão). */
  category_id: string | null;
}

// ---------- Página do serviço no site (preenchida no cadastro do serviço, versionada com ele)

/** Categorias do catálogo (cadastradas no painel, direto no campo Categoria do serviço). */
export interface ServiceCategory {
  /** Slug estável: âncora em /servicos#<id>; não muda ao renomear. */
  id: string;
  label: string;
  icon: CategoryIcon;
  position: number;
  /** Serviços (não arquivados ou arquivados) que usam a categoria. */
  service_count: number;
}

/** Ícones do site (src/site/partials/sprite.html) que uma categoria pode usar. */
export const CATEGORY_ICONS = [
  { id: "wrench", label: "Chave" },
  { id: "brake", label: "Freio" },
  { id: "gear", label: "Engrenagem" },
  { id: "wheel", label: "Roda" },
  { id: "fork", label: "Suspensão" },
  { id: "box", label: "Caixa" },
  { id: "drop", label: "Gota" },
  { id: "truck", label: "Van" },
  { id: "bike", label: "Bike" },
  { id: "shield", label: "Garantia" },
  { id: "tag", label: "Etiqueta" },
  { id: "timer", label: "Cronômetro" },
] as const;
export type CategoryIcon = (typeof CATEGORY_ICONS)[number]["id"];
export const DEFAULT_CATEGORY_ICON: CategoryIcon = "bike";

/** Fotos do site (public/site/fotos/<id>.webp) que o cadastro do serviço pode usar. */
export const SITE_PHOTOS = [
  { id: "oficina", label: "Oficina", alt: "Mecânico regulando o câmbio de uma bike speed no cavalete da oficina" },
  { id: "mecanico", label: "Mecânico", alt: "Mecânico da oficina sorrindo ao lado de uma mountain bike no cavalete" },
  { id: "atendimento", label: "Atendimento", alt: "Mecânicos conversando com uma cliente que trouxe a bike speed" },
  { id: "transmissao", label: "Transmissão", alt: "Mãos de luva lubrificando a corrente e o cassete de uma bike" },
  { id: "corrente", label: "Corrente", alt: "Mecânico trocando a corrente da bike com o extrator" },
  { id: "freios", label: "Freios", alt: "Mecânico regulando a pinça do freio a disco hidráulico" },
  { id: "rodas", label: "Rodas", alt: "Mecânico centrando uma roda no centralizador" },
  { id: "suspensao", label: "Suspensão", alt: "Garfo de suspensão desmontado para revisão na bancada" },
  { id: "montagem", label: "Montagem", alt: "Bike nova saindo da caixa para ser montada na oficina" },
  { id: "lavagem", label: "Lavagem", alt: "Bike coberta de espuma sendo lavada na entrada da oficina" },
  { id: "bikefit", label: "Bike fit", alt: "Ciclista no rolo enquanto o fitter mede o ângulo do joelho" },
  { id: "eletrica", label: "Bike elétrica", alt: "Mecânico testando a bateria e o motor de uma bike elétrica" },
  { id: "viagem", label: "Viagem", alt: "Bike speed desmontada sendo embalada numa mala de viagem" },
  { id: "coleta", label: "Coleta", alt: "Coletor colocando uma bike na van numa rua de Salvador" },
] as const;
export type SitePhoto = (typeof SITE_PHOTOS)[number]["id"];

export interface ServiceFaq { q: string; a: string }

export interface ServicePage {
  /** Foto do topo da página (id de SITE_PHOTOS). */
  photo: SitePhoto;
  /** Título grande da página; vazio = usa o nome do serviço. */
  headline: string;
  /** Texto de abertura (1 ou 2 parágrafos, separados por linha em branco). */
  intro: string;
  /** O que está incluso, um item por linha no editor. */
  includes: string[];
  /** Prazo mostrado ao cliente, ex.: "Pronta no mesmo dia". */
  turnaround: string;
  /** Título no Google (aba do navegador); vazio = "<nome> em <cidade> | <oficina>". */
  seo_title?: string;
  /** Descrição no Google; vazio = início do texto de abertura. */
  seo_description?: string;
  /** Destaque na home (até 6 aparecem lá). */
  featured: boolean;
  faq: ServiceFaq[];
}

export const EMPTY_PAGE: ServicePage = {
  photo: "oficina", headline: "", intro: "", includes: [], turnaround: "", featured: false, faq: [],
};

/** Lê o JSON da coluna page completando o que faltar (versões antigas têm "{}"). */
export function parsePage(json: string | null | undefined): ServicePage {
  let raw: Partial<ServicePage> = {};
  try { raw = JSON.parse(json || "{}") as Partial<ServicePage>; } catch { /* mantém vazio */ }
  // Versões antigas guardavam "category" aqui; hoje a categoria é do serviço (services.category_id).
  const { category: _legacy, ...rest } = raw as Partial<ServicePage> & { category?: unknown };
  const page = { ...EMPTY_PAGE, ...rest };
  if (!SITE_PHOTOS.some((p) => p.id === page.photo)) page.photo = EMPTY_PAGE.photo;
  return page;
}

export interface PublicSlot {
  start_min: number; // minutos desde 00:00 no fuso da oficina
  label: string; // "08:30"
}

export interface PublicDay {
  date: string; // AAAA-MM-DD
  weekday: number;
  slots: PublicSlot[];
}

export interface PublicOrderInput {
  customer: { name: string; phone: string; email?: string };
  bike: BikeInput;
  service_version_id: string;
  extra_service_version_ids?: string[];
  answers: Record<string, AnswerValue>;
  /** Com arrival "pickup", o slot é o da coleta. */
  slot?: { date: string; start_min: number } | null;
  logistics?: Logistics;
  website?: string; // honeypot
}

export interface PublicOrderResult {
  number: number;
  service_name: string;
  slot: { date: string; start_min: number; label: string } | null;
  slot_kind: "service" | "pickup" | null;
  logistics: Logistics;
}

export interface PublicLimits {
  max_upload_bytes: number;
  image_types: readonly string[];
}

/** Pergunta visível de acordo com as respostas (show_if encadeado). Mesma regra no site e na API. */
export function visibleQuestions(questions: Question[], answers: Record<string, AnswerValue>): Question[] {
  const visible = new Set<string>();
  const out: Question[] = [];
  for (const q of questions) {
    const cond = q.show_if;
    if (cond) {
      if (!visible.has(cond.question_id)) continue;
      const v = answers[cond.question_id];
      const vals = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
      if (!vals.some((x) => cond.equals.includes(x))) continue;
    }
    visible.add(q.id);
    out.push(q);
  }
  return out;
}

export const minToLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Telefone BR → só dígitos com DDI 55. Retorna null se não parecer um celular/fixo válido. */
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  if (d.length === 11 && d[2] !== "9") return null;
  return "55" + d;
}

export function formatPhone(e164: string) {
  const d = e164.replace(/^55/, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d[2]} ${d.slice(3, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
}

// ---------- Pedidos (painel)

export type AppointmentStatus = "requested" | "confirmed" | "in_progress" | "done" | "no_show" | "canceled" | "rescheduled";
export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  requested: "Pedido pelo cliente",
  confirmed: "Confirmado",
  in_progress: "Em andamento",
  done: "Concluído",
  no_show: "Cliente ausente",
  canceled: "Cancelado",
  rescheduled: "Remarcado",
};
export const APPOINTMENT_KIND_LABELS = { service: "Atendimento", pickup: "Coleta", delivery: "Entrega" } as const;

export interface AppointmentInfo {
  id: string;
  kind: keyof typeof APPOINTMENT_KIND_LABELS;
  starts_at: number;
  status: AppointmentStatus;
  user_name: string;
}

export interface OrderSummary {
  id: string;
  number: number;
  /** Serviço principal (o do primeiro item). */
  service_id: string | null;
  /** Todos os serviços da OS, na ordem (filtro do quadro). */
  service_ids: string[];
  column_id: string;
  position: number;
  title: string;
  customer_name: string;
  customer_phone: string;
  total_cents: number | null;
  created_at: number;
  updated_at: number;
  service_name: string;
  /** Quantos serviços além do principal. */
  extra_services: number;
  image_count: number;
  district: string | null;
  bike_label: string;
  appointment: AppointmentInfo | null;
  /** Checklist de execução somado de todos os serviços (null quando nenhum serviço tem "inclui"). */
  checklist: { done: number; total: number; flagged: number } | null;
  /** Só o que o cartão precisa: se tem coleta e/ou entrega. */
  logistics: { arrival: Arrival; return: ReturnMode } | null;
  /** Situação do pagamento (null quando ainda não há valor a pagar). */
  payment: PaymentStatus | null;
}

export interface OrderDetail {
  id: string;
  number: number;
  service_id: string | null;
  column_id: string;
  title: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  notes: string;
  total_cents: number | null;
  created_at: number;
  updated_at: number;
  items: {
    id: string; service_id: string; service_name: string; version: number; price_cents: number | null; answers: Answer[];
    /** "O que inclui" da versão do serviço usada no pedido: o checklist do mecânico. */
    checklist: string[];
    execution: ExecutionRecord | null;
    report_kind: ReportKind;
  }[];
  appointments: (AppointmentInfo & { order_item_id: string; ends_at: number; user_id: string; calendar_id: string })[];
  files: UploadFile[];
  staff: { id: string; name: string; calendar_id: string }[];
  bike: Bike | null;
  /** Outras bikes do mesmo cliente (para trocar a bike do pedido). */
  customer_bikes: Bike[];
  lines: OrderLine[];
  events: OrderEvent[];
  quotes: Quote[];
  /** Link do cliente (acompanhar e aprovar). null até a entrada ou o primeiro orçamento. */
  access_token: string | null;
  checkin: CheckinRecord | null;
  delivery: DeliveryRecord | null;
  diagnosis: DiagnosisRecord | null;
  logistics: Logistics;
  /** Null quando nenhum serviço de coleta está publicado (a logística fica só "cliente traz/retira"). */
  pickup: PickupConfig | null;
  payment: PaymentSummary;
  /** Outras visitas da mesma bike, a mais recente primeiro. */
  bike_history: BikeVisit[];
}

// ---------- Pagamento da OS
export type PaymentMethod = "pix" | "credit" | "debit" | "cash" | "other";
export const PAYMENT_METHODS: PaymentMethod[] = ["pix", "credit", "debit", "cash", "other"];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { pix: "Pix", credit: "Cartão de crédito", debit: "Cartão de débito", cash: "Dinheiro", other: "Outro" };
/** deposit = sinal (antes do serviço); payment = pagamento; refund = devolução ao cliente. */
export type PaymentKind = "deposit" | "payment" | "refund";
export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = { deposit: "Sinal", payment: "Pagamento", refund: "Devolução" };
export interface PaymentEntry { id: string; kind: PaymentKind; method: PaymentMethod; amount_cents: number; note: string; at: number; actor: string }
export interface PaymentRecord { discount_cents: number; entries: PaymentEntry[] }
export interface PaymentEntryInput { kind: PaymentKind; method: PaymentMethod; amount_cents: number; note: string }
/** none = nada a pagar ainda; pending = nada pago; partial = sinal ou parte; paid = quitado. */
export type PaymentStatus = "none" | "pending" | "partial" | "paid";
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { none: "Sem valor", pending: "A receber", partial: "Pago em parte", paid: "Pago" };
export interface PaymentSummary {
  /** Valor do serviço: orçamento aprovado (ou o total combinado em pedidos antigos). */
  due_cents: number;
  discount_cents: number;
  paid_cents: number;
  balance_cents: number;
  status: PaymentStatus;
  entries: PaymentEntry[];
}
export function paymentSummary(due: number, rec: PaymentRecord | null): PaymentSummary {
  const entries = rec?.entries ?? [];
  const discount = Math.min(rec?.discount_cents ?? 0, due);
  const paid = entries.reduce((acc, e) => acc + (e.kind === "refund" ? -e.amount_cents : e.amount_cents), 0);
  const balance = due - discount - paid;
  const status: PaymentStatus = due - discount <= 0 && !paid ? "none" : balance <= 0 ? "paid" : paid > 0 ? "partial" : "pending";
  return { due_cents: due, discount_cents: discount, paid_cents: paid, balance_cents: balance, status, entries };
}

// ---------- Histórico da bike e lembretes
export interface BikeVisit {
  id: string;
  number: number;
  created_at: number;
  delivered_at: number | null;
  stage: string;
  services: string[];
  approved_cents: number | null;
  /** Itens sinalizados no checklist (atenção/urgente) e itens recusados no orçamento. */
  recommendations: Recommendation[];
}
export interface Recommendation { text: string; level: "attention" | "urgent"; source: "checklist" | "declined"; return_on: string | null }

export type FollowUpKind = "revision" | "recommendation" | "pickup";
export const FOLLOW_UP_KIND_LABELS: Record<FollowUpKind, string> = { pickup: "Esperando retirada", recommendation: "Recomendações pendentes", revision: "Revisão periódica" };
export type FollowUpAction = "contacted" | "snoozed" | "dismissed";
export interface FollowUp {
  kind: FollowUpKind;
  order_id: string;
  number: number;
  customer_name: string;
  customer_phone: string;
  bike_label: string;
  /** Desde quando o lembrete vale (pode ser no passado: está atrasado). */
  due_at: number;
  /** Data de referência: entrega (revisão, recomendações) ou quando ficou pronta (retirada). */
  since: number;
  recommendations: Recommendation[];
  last_contact_at: number | null;
}
/** Aba Retornos: clientes com itens em Atenção/Urgente cuja bike ainda não voltou. due_at null = sem data (bike ainda na oficina). */
export interface ReturnItem extends Omit<FollowUp, "due_at" | "since"> {
  due_at: number | null;
  since: number;
  delivered: boolean;
  dated: boolean;
  /** Última vez que o cliente fez um serviço (entrega mais recente de qualquer bike dele). null = nunca entregue. */
  last_service_at: number | null;
}
/** Intervalos padrão (editáveis aqui até a oficina definir os dela). */
/** GET /api/follow-ups/customers — aba Clientes (todos os clientes, de quem está há mais tempo sem serviço). */
export interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  bikes: string[];
  orders: number;
  /** Último serviço entregue; null = nenhum concluído ainda. */
  last_service_at: number | null;
  /** Pedido mais recente (para abrir a ficha). */
  last_order_id: string;
  last_order_number: number;
  /** Bike na oficina agora (pedido aberto, não entregue nem cancelado). */
  in_shop: boolean;
  /** Itens em atenção/urgente esperando o cliente voltar. */
  returns: number;
}
export const FOLLOW_UP_DEFAULTS = { revision_months: 6, urgent_days: 7, attention_days: 60, pickup_days: 7, pickup_repeat_days: 7 };

// ---------- Métricas
export interface StageTime { column_id: string; name: string; avg_hours: number; samples: number }
export interface Metrics {
  days: number;
  orders_created: number;
  orders_delivered: number;
  quotes_sent: number;
  quotes_approved: number;
  quotes_partial: number;
  quotes_declined: number;
  /** Aprovados (inteiros ou em parte) ÷ respondidos. null sem respostas. */
  approval_rate: number | null;
  /** Média do aprovado nas OS entregues no período. */
  avg_ticket_cents: number | null;
  received_cents: number;
  receivable_cents: number;
  avg_turnaround_hours: number | null;
  stage_times: StageTime[];
  top_services: { name: string; count: number }[];
}

// ---------- Serviços (painel)

export interface ServiceVersion {
  id: string;
  service_id: string;
  version: number;
  name: string;
  description: string;
  price_from_cents: number | null;
  scheduling_mode: SchedulingMode;
  appointment_kind: "service" | "pickup";
  /** O que o cliente recebe ao fim: relatório de serviço (semáforo) ou laudo técnico (diagnóstico). */
  report_kind: ReportKind;
  calendar_id: string | null;
  duration_min: number | null;
  slot_step_min: number;
  buffer_min: number;
  min_notice_hours: number;
  max_days_ahead: number;
  questions: Question[];
  page: ServicePage;
  /** Checklist do mecânico (separado do "O que está incluso" do site). A execução marca por posição. */
  checklist: string[];
  published_at: number | null;
  created_at: number;
}

export interface ServiceSummary {
  id: string;
  slug: string;
  position: number;
  archived: boolean;
  name: string;
  published_version: number | null;
  scheduling_mode: SchedulingMode | null;
  has_draft: boolean;
  order_count: number;
  /** Foto da página do serviço (capa do cartão no painel). */
  photo: SitePhoto;
}

export interface ServiceAdmin {
  id: string;
  slug: string;
  archived: boolean;
  published: ServiceVersion | null;
  draft: ServiceVersion | null;
  order_count: number;
  /** Categoria do catálogo: muda na hora, sem publicar (não é versionada). */
  category_id: string | null;
}

export type ServiceDraftInput = Omit<ServiceVersion, "id" | "service_id" | "version" | "published_at" | "created_at">;

// ---------- Agenda e equipe (painel)
export type StaffRole = "owner" | "staff" | "mechanic" | "courier";
export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  owner: "Dono(a)", staff: "Atendimento", mechanic: "Mecânico(a)", courier: "Coletor(a)",
};
export const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
export const WEEKDAY_LONG = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;

export interface MinRange { start: number; end: number }
export interface ShiftRow { weekday: number; starts_min: number; ends_min: number }
export interface TimeOff { id: string; user_id: string; starts_at: number; ends_at: number; reason: string }
export interface ScheduleException {
  id: string; calendar_id: string | null; date: string; opens_min: number | null; closes_min: number | null; reason: string;
}
export interface StaffMember {
  id: string; name: string; role: StaffRole; active: boolean;
  /** Acesso ao painel: e-mail (null = sem e-mail real), convite pendente ou senha criada. */
  access: { email: string | null; status: "none" | "invited" | "active"; last_login_at: number | null };
  /** Adm Master (plataforma). */
  admin: boolean;
  /** Escala semanal por agenda (calendar_id → turnos). */
  schedules: Record<string, ShiftRow[]>;
  /** Folgas que ainda não terminaram. */
  time_off: TimeOff[];
}
/** admin = Adm Master (plataforma): acima do dono(a) da oficina; não faz parte das escalas. */
export interface SessionUser { id: string; name: string; email: string; role: StaffRole; admin: boolean }
export const ADMIN_LABEL = "Adm Master";
/** Quem gerencia a equipe e os acessos: Adm Master e dono(a). */
export const canManageTeam = (u: Pick<SessionUser, "role" | "admin"> | null | undefined) => !!u && (u.admin || u.role === "owner");

export interface TeamData { staff: StaffMember[]; exceptions: ScheduleException[]; calendars: { id: string; name: string }[] }

export interface AgendaAppointment {
  id: string; order_id: string; order_number: number; customer_name: string; service_name: string; district: string | null;
  /** Endereço completo (coleta e entrega). */
  address: string | null;
  kind: keyof typeof APPOINTMENT_KIND_LABELS; status: AppointmentStatus; calendar_id: string;
  starts_at: number; ends_at: number; user_id: string;
}
export interface AgendaDay {
  date: string; weekday: number;
  /** Expediente da agenda no dia (já com feriado/horário especial aplicado). */
  hours: MinRange[];
  exception: string | null;
  staff: { user_id: string; shifts: MinRange[]; off: (MinRange & { reason: string })[] }[];
}
export interface AgendaView {
  calendar_id: string;
  days: AgendaDay[];
  staff: { id: string; name: string; role: StaffRole }[];
  appointments: AgendaAppointment[];
}

// ---------- Bikes
export const BIKE_KINDS = ["urbana", "mtb", "speed", "eletrica", "infantil", "outra"] as const;
export type BikeKind = (typeof BIKE_KINDS)[number];
export const BIKE_KIND_LABELS: Record<BikeKind, string> = {
  urbana: "Urbana", mtb: "MTB", speed: "Speed", eletrica: "Elétrica", infantil: "Infantil", outra: "Outra",
};
export const BIKE_RIMS = ["12", "16", "20", "24", "26", "27,5", "29", "700c"] as const;
/** kind_other: o que o cliente escreveu quando o tipo é "Outra" (ex.: "Dobrável"). */
export interface BikeInput { kind: BikeKind; kind_other?: string; brand: string; model: string; rim: string; color: string }
export interface Bike extends BikeInput { id: string; serial: string; notes: string; order_count?: number }
/** "MTB Caloi Explorer · aro 29 · preta" */
export function bikeLabel(b: Partial<BikeInput> | null | undefined) {
  if (!b) return "";
  const kind = b.kind === "outra" && b.kind_other?.trim() ? b.kind_other.trim() : b.kind ? BIKE_KIND_LABELS[b.kind as BikeKind] : "";
  const name = [kind, b.brand, b.model].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
  return [name, b.rim ? `aro ${b.rim}` : "", (b.color ?? "").trim().toLowerCase()].filter(Boolean).join(" · ");
}

// ---------- Orçamento em itens
export type OrderLineKind = "part" | "labor" | "other";
export const ORDER_LINE_KIND_LABELS: Record<OrderLineKind, string> = { part: "Peça", labor: "Mão de obra", other: "Outro" };
/** Procedência da peça (CDC art. 21: sem autorização do cliente, a peça é original e nova). "" = não se aplica. */
export const PART_ORIGINS = ["original", "compatible", "customer"] as const;
export type PartOrigin = (typeof PART_ORIGINS)[number] | "";
export const PART_ORIGIN_LABELS: Record<(typeof PART_ORIGINS)[number], string> = {
  original: "Original, nova", compatible: "Compatível, nova", customer: "Trazida pelo cliente",
};
export interface OrderLineInput {
  kind: OrderLineKind; description: string; quantity: number; unit_cents: number;
  /** Mantém o id de um item que já existia (a aprovação do cliente aponta para ele). */
  id?: string;
  /** Recomendado: o cliente escolhe se aprova ou não. */
  optional?: boolean;
  part_origin?: PartOrigin;
  /** Opcional que o cliente recusou: fica no histórico, fora do total. */
  declined?: boolean;
}
export interface OrderLine extends OrderLineInput { id: string; optional: boolean; part_origin: PartOrigin; declined: boolean }
/** Total do que vai ser cobrado: itens recusados pelo cliente não entram. */
export const linesTotal = (lines: (Pick<OrderLineInput, "quantity" | "unit_cents"> & { declined?: boolean })[]) =>
  lines.reduce((s, l) => s + (l.declined ? 0 : l.quantity * l.unit_cents), 0);

// ---------- Orçamento enviado ao cliente (CDC art. 40): retrato do que o cliente viu e aprovou
export type QuoteStatus = "sent" | "approved" | "rejected" | "superseded";
/** Situação mostrada: "expired" e "partial" são calculadas (validade vencida / aprovou só parte). */
export type QuoteState = QuoteStatus | "expired" | "partial";
export const QUOTE_STATE_LABELS: Record<QuoteState, string> = {
  sent: "Aguardando o cliente", approved: "Aprovado", partial: "Aprovado em parte", rejected: "Recusado",
  expired: "Vencido", superseded: "Substituído",
};
export const QUOTE_CHANNELS = ["link", "whatsapp", "telefone", "presencial", "email"] as const;
export type QuoteChannel = (typeof QUOTE_CHANNELS)[number];
export const QUOTE_CHANNEL_LABELS: Record<QuoteChannel, string> = {
  link: "pelo link", whatsapp: "pelo WhatsApp", telefone: "por telefone", presencial: "na oficina", email: "por e-mail",
};
export const QUOTE_DEFAULTS = { valid_days: 10, warranty_days: 90, payment_terms: "Pix, cartão ou dinheiro na retirada da bike." } as const;
export interface QuoteLine {
  id: string; kind: OrderLineKind; description: string; quantity: number; unit_cents: number; optional: boolean; part_origin: PartOrigin;
}
export interface QuoteTermsInput {
  valid_days: number;
  /** Previsão de início e de término ('AAAA-MM-DD'). */
  starts_on: string;
  ends_on: string;
  payment_terms: string;
  warranty_days: number;
  notes: string;
}
export interface Quote {
  id: string;
  revision: number;
  lines: QuoteLine[];
  /** Soma dos itens obrigatórios. */
  required_cents: number;
  /** Soma de tudo (obrigatórios + opcionais). */
  total_cents: number;
  valid_until: number;
  starts_on: string;
  ends_on: string;
  payment_terms: string;
  warranty_days: number;
  notes: string;
  status: QuoteStatus;
  state: QuoteState;
  sent_at: number;
  responded_at: number | null;
  response_channel: QuoteChannel | null;
  approved_line_ids: string[] | null;
  approved_cents: number | null;
  response_note: string;
}
export const quoteState = (q: Pick<Quote, "status" | "valid_until" | "approved_cents" | "total_cents">, at = Date.now()): QuoteState =>
  q.status === "sent" && q.valid_until < at ? "expired"
  : q.status === "approved" && q.approved_cents != null && q.approved_cents < q.total_cents ? "partial"
  : q.status;
export interface QuoteDecisionInput {
  decision: "approve" | "reject";
  /** Itens opcionais aprovados (os obrigatórios entram sempre). */
  optional_ids?: string[];
  note?: string;
}

// ---------- Entrada da bike (checklist) e entrega com garantia
/** Partes conferidas na entrada (configuráveis em Serviços → Checklist de entrada). Avaria = já existia quando a bike chegou.
 *  archived: some do formulário, mas o nome continua para registros antigos. default_status: como começa marcada. */
export interface CheckinItemDef { id: string; label: string; hint: string; default_status: "ok" | "na"; archived: boolean }
/** Padrão de fábrica (o banco guarda a lista em settings.checkin_items). */
export const CHECKIN_ITEMS: CheckinItemDef[] = [
  { id: "quadro", label: "Quadro e garfo", hint: "trincas, amassados", default_status: "ok", archived: false },
  { id: "pintura", label: "Pintura e adesivos", hint: "riscos, descascados", default_status: "ok", archived: false },
  { id: "rodas", label: "Rodas e pneus", hint: "aro torto, pneu cortado", default_status: "ok", archived: false },
  { id: "freios", label: "Freios", hint: "", default_status: "ok", archived: false },
  { id: "transmissao", label: "Câmbio e transmissão", hint: "", default_status: "ok", archived: false },
  { id: "cockpit", label: "Guidão, manoplas e selim", hint: "", default_status: "ok", archived: false },
  { id: "suspensao", label: "Suspensão", hint: "", default_status: "ok", archived: false },
  { id: "eletrica", label: "Bateria e parte elétrica", hint: "", default_status: "na", archived: false },
];
export type CheckinItemId = string;
/** Linhas de um checklist de entrada na ordem da lista atual; partes que saíram da lista aparecem com o nome guardado. */
export function checkinRows(defs: CheckinItemDef[], items: CheckinInput["items"]) {
  const known = new Set(defs.map((d) => d.id));
  return [
    ...defs.filter((d) => items[d.id]).map((d) => ({ id: d.id, label: d.label, ...items[d.id]! })),
    ...Object.entries(items).filter(([id, v]) => v && !known.has(id)).map(([id, v]) => ({ id, ...v!, label: v!.label || id })),
  ];
}
export type CheckStatus = "ok" | "damage" | "na";
export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = { ok: "OK", damage: "Avaria", na: "Não tem" };
export const ACCESSORIES = [
  "Ciclocomputador ou GPS", "Farol", "Lanterna traseira", "Bolsa ou alforje", "Suporte de caramanhola", "Caramanhola",
  "Pedais de encaixe", "Cadeado", "Bomba", "Carregador da bateria",
] as const;
export interface CheckinInput {
  /** label: nome da parte no momento da entrada (o servidor guarda, para a lista poder mudar depois). */
  items: Partial<Record<CheckinItemId, { status: CheckStatus; note: string; label?: string }>>;
  accessories: string[];
  other_accessories: string;
  /** O que o cliente contou, com as palavras dele (o diagnóstico da oficina é outra coisa). */
  customer_report: string;
  notes: string;
}
export interface CheckinRecord extends CheckinInput { at: number; updated_at: number }
export const WARRANTY_DEFAULT_DAYS = 90;
export interface DeliveryInput { received_by: string; notes: string; warranty_days: number }
export interface DeliveryRecord extends DeliveryInput { at: number; warranty_until: number }
export type UploadKind = "cliente" | "entrada" | "saida";

// ---------- Relatório e laudo
export type ReportKind = "report" | "laudo";
/** Diagnóstico da oficina: o que a equipe constatou (o relato do cliente fica na entrada). */
export interface DiagnosisInput { findings: string; tests: string; cause: string; recommendation: string; technician: string }
export interface DiagnosisRecord extends DiagnosisInput { at: number; updated_at: number }

// ---------- Checklist de execução: o "O que inclui" do serviço vira a lista que o mecânico marca
/** done = feito; ok = conferido, sem problema; attention = precisa de atenção logo; urgent = trocar/consertar agora. */
export type ExecStatus = "done" | "ok" | "attention" | "urgent";
export const EXEC_STATUSES: ExecStatus[] = ["done", "ok", "attention", "urgent"];
export const EXEC_STATUS_LABELS: Record<ExecStatus, string> = { done: "Feito", ok: "OK", attention: "Atenção", urgent: "Urgente" };
/** return_on: quando o cliente deve voltar para revisar o item (AAAA-MM-DD), marcado pelo técnico em Atenção/Urgente. */
export interface ExecTask { status: ExecStatus | null; note: string; return_on?: string }
/** Chave = posição da tarefa na lista "inclui" da versão do serviço. */
export interface ExecutionRecord { tasks: Record<string, ExecTask>; updated_at: number }
export const execProgress = (checklist: string[], ex: ExecutionRecord | null) => ({
  total: checklist.length,
  done: checklist.filter((_, i) => ex?.tasks[i]?.status).length,
  flagged: checklist.filter((_, i) => ex?.tasks[i]?.status === "attention" || ex?.tasks[i]?.status === "urgent").length,
});

// ---------- Logística da OS: como a bike chega e como volta (a Coleta deixou de ser um serviço com fluxo próprio)
export type Arrival = "shop" | "pickup";
export type ReturnMode = "shop" | "delivery";
export const ARRIVAL_LABELS: Record<Arrival, string> = { shop: "Cliente traz", pickup: "A gente busca" };
export const RETURN_LABELS: Record<ReturnMode, string> = { shop: "Cliente retira", delivery: "A gente entrega" };
export interface Logistics {
  arrival: Arrival;
  return: ReturnMode;
  pickup_address: AddressValue | null;
  delivery_address: AddressValue | null;
  /** Portaria, quem recebe, melhor horário… */
  note: string;
}
export const DEFAULT_LOGISTICS: Logistics = { arrival: "shop", return: "shop", pickup_address: null, delivery_address: null, note: "" };
/** Serviço que configura a coleta (agenda, duração, taxa): o publicado com appointment_kind = 'pickup'. */
export interface PickupConfig { service_id: string; name: string; price_from_cents: number | null; duration_min: number | null }
/** "Rua X, 123, apto 2" (endereços antigos já trazem número e complemento na rua). */
export const streetLine = (a: AddressValue) => [a.street, a.number, a.complement].map((x) => x?.trim()).filter(Boolean).join(", ");
export const cityLine = (a: AddressValue) => [a.city, a.state].filter(Boolean).join("/");
export const formatCep = (d: string | undefined) => { const x = (d ?? "").replace(/\D/g, "").slice(0, 8); return x.length > 5 ? `${x.slice(0, 5)}-${x.slice(5)}` : x; };
export const addressText = (a: AddressValue | null | undefined) =>
  a ? [streetLine(a), a.district, cityLine(a), a.cep && `CEP ${formatCep(a.cep)}`, a.reference && `Ref.: ${a.reference}`].filter(Boolean).join(" · ") : "";
/** Busca no mapa: rua e número, bairro, cidade (Salvador quando não informada). */
export const mapQuery = (a: AddressValue) => [streetLine(a), a.district, a.city ? cityLine(a).replace("/", " - ") : "Salvador - BA"].filter(Boolean).join(", ");

/** GET /api/public/os/:token — página do cliente (/acompanhar?c=token). */
export interface PublicOs {
  number: number;
  first_name: string;
  bike_label: string;
  services: string[];
  stage: string;
  stage_role: ColumnRole | null;
  created_at: number;
  /** Orçamentos que o cliente pode ver (sem os substituídos), o mais recente primeiro. */
  quotes: Quote[];
  checkin: { at: number; damages: { label: string; note: string }[]; accessories: string[] } | null;
  delivery: { at: number; warranty_until: number; warranty_days: number } | null;
  logistics: { arrival: Arrival; return: ReturnMode; pickup_at: number | null; delivery_at: number | null };
  /** Relatório de serviço (quando há checklist marcado) e laudo técnico (serviço de diagnóstico com diagnóstico salvo). */
  report: { green: number; yellow: number; red: number } | null;
  laudo: boolean;
}

// ---------- Histórico do pedido
export type OrderEventType = "created" | "stage" | "appointment" | "budget" | "bike" | "notes" | "quote" | "checkin" | "delivery" | "items" | "logistics" | "execution" | "diagnosis" | "payment";
export interface OrderEvent { id: number; type: OrderEventType; data: Record<string, unknown>; actor: string; created_at: number }

/** GET /api/storage: quanto do armazenamento de fotos já foi usado. */
export type StorageStatus = {
  backend: "cloudinary" | "r2" | "d1";
  percent: number | null;
  level: "ok" | "warning" | "full";
  detail: string;
};

// ---------- Dados da oficina para o site e o Google (painel › Serviços › Site e Google)

/**
 * Guardado em site_settings (chave "site"). Tudo é opcional: o que estiver vazio não aparece
 * no site nem nos dados estruturados. Nada aqui é inventado; quem preenche é a oficina.
 */
export interface SiteInfo {
  /** Endereço principal do site, ex.: "https://maisbikexpress.com.br". Vazio = o endereço em que o site foi aberto. */
  site_url: string;
  /** Rua e número da oficina. */
  street: string;
  district: string;
  postal_code: string;
  /** false = oficina só com coleta/entrega (o endereço não aparece no site nem para o Google). */
  show_address: boolean;
  /** Bairros atendidos na coleta e entrega (aparecem na home e no Google como área atendida). */
  areas: string[];
  /** Link do Perfil da Empresa no Google (ex.: https://maps.app.goo.gl/...). */
  google_profile_url: string;
  /** Horário de atendimento (0 = domingo; "08:00"). Vazio = não informa horário ao Google. */
  hours: SiteHours[];
  /** Código da tag de verificação do Google Search Console (só o content="..."). */
  google_verification: string;
}

export interface SiteHours { weekday: number; opens: string; closes: string }

export const EMPTY_SITE_INFO: SiteInfo = {
  site_url: "", street: "", district: "", postal_code: "", show_address: false, areas: [],
  google_profile_url: "", hours: [], google_verification: "",
};

export function parseSiteInfo(json: string | null | undefined): SiteInfo {
  let raw: Partial<SiteInfo> = {};
  try { raw = JSON.parse(json || "{}") as Partial<SiteInfo>; } catch { /* mantém vazio */ }
  return {
    ...EMPTY_SITE_INFO, ...raw,
    areas: Array.isArray(raw.areas) ? raw.areas.filter((a) => typeof a === "string" && a.trim()) : [],
    hours: Array.isArray(raw.hours) ? raw.hours : [],
  };
}

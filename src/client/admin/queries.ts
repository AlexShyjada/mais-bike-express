import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckinItemDef, SessionUser, DiagnosisInput, DiagnosisRecord, CustomerRow, ReturnItem, FollowUp, FollowUpAction, FollowUpKind, Metrics, PaymentEntryInput, PaymentSummary, ExecutionRecord, ExecTask, Logistics, PublicDay, CheckinInput, DeliveryRecord, StorageStatus, BikeInput, OrderLineInput, Quote, QuoteChannel, QuoteDecisionInput, QuoteTermsInput, AgendaView, ScheduleException, ShiftRow, StaffRole, TeamData, AppointmentStatus, Column, ColumnColor, OrderDetail, OrderSummary, ServiceAdmin, ServiceDraftInput, ServiceSummary } from "../../shared/types";
import { api } from "../lib/api";

export const qk = {
  me: ["me"] as const,
  columns: ["columns"] as const,
  orders: ["orders"] as const,
};

/** Troca de sessão: apaga os dados do usuário anterior sem desmontar a consulta "me" observada pelo AuthGate. */
export function setSession(qc: ReturnType<typeof useQueryClient>, user: SessionUser | null) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== qk.me[0] });
  qc.setQueryData(qk.me, user);
}

/** Quem está logado (o AuthGate já carregou; aqui só lê do cache). */
export const useMe = () => useQuery({ queryKey: qk.me, queryFn: () => api<{ user: SessionUser }>("/api/auth/me").then((r) => r.user), staleTime: Infinity, enabled: false }).data ?? null;

/** Uso do armazenamento de fotos (o servidor guarda em cache por 10 min). */
export const useStorageStatus = () =>
  useQuery({ queryKey: ["storage"], queryFn: () => api<StorageStatus>("/api/storage"), staleTime: 10 * 60_000, refetchInterval: 30 * 60_000 });

export const useColumns = () => useQuery({ queryKey: qk.columns, queryFn: () => api<Column[]>("/api/columns") });

export function useSaveColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: string; name: string; color: ColumnColor }) =>
      api(id ? `/api/columns/${id}` : "/api/columns", { method: id ? "PUT" : "POST", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.columns }),
  });
}

export function useReorderColumns() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (order: string[]) => api("/api/columns/order", { method: "PUT", body: { order } }),
    onMutate: async (order) => {
      await qc.cancelQueries({ queryKey: qk.columns });
      const previous = qc.getQueryData<Column[]>(qk.columns);
      if (previous) {
        // Reordena só as etapas deste quadro; as dos outros ficam como estão
        const pos = new Map(order.map((id, i) => [id, i]));
        qc.setQueryData(qk.columns, previous.map((c) => (pos.has(c.id) ? { ...c, position: pos.get(c.id)! } : c)).sort((a, b) => a.position - b.position));
      }
      return { previous };
    },
    onError: (_e, _v, ctx) => ctx?.previous && qc.setQueryData(qk.columns, ctx.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.columns }),
  });
}

export function useDeleteColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, moveTo }: { id: string; moveTo?: string }) =>
      api(`/api/columns/${id}${moveTo ? `?move_to=${encodeURIComponent(moveTo)}` : ""}`, { method: "DELETE" }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.columns });
      qc.invalidateQueries({ queryKey: qk.orders });
    },
  });
}

// ---------- Pedidos

/** Sem busca: o quadro (concluídos e cancelados antigos ficam de fora). Com busca: todos os pedidos. */
export const useOrders = (q = "") =>
  useQuery({
    queryKey: [...qk.orders, "list", q],
    queryFn: () => api<OrderSummary[]>(`/api/orders${q ? `?q=${encodeURIComponent(q)}` : ""}`),
    refetchInterval: q ? false : 60_000,
    placeholderData: (prev) => prev,
  });

export const useOrder = (id: string | null) =>
  useQuery({ queryKey: [...qk.orders, id], queryFn: () => api<OrderDetail>(`/api/orders/${id}`), enabled: !!id });

type OrderPatch = { id: string; column_id?: string; position?: number; notes?: string; total_cents?: number | null };

export function useUpdateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: OrderPatch) => api(`/api/orders/${id}`, { method: "PATCH", body }),
    // Arrastar no quadro: o cartão já fica no lugar novo enquanto o servidor confirma
    onMutate: async ({ id, column_id, position }) => {
      if (column_id === undefined && position === undefined) return;
      await qc.cancelQueries({ queryKey: [...qk.orders, "list"] });
      const previous = qc.getQueriesData<OrderSummary[]>({ queryKey: [...qk.orders, "list"] });
      qc.setQueriesData<OrderSummary[]>({ queryKey: [...qk.orders, "list"] }, (l) =>
        l?.map((o) => (o.id === id ? { ...o, ...(column_id !== undefined && { column_id }), ...(position !== undefined && { position }) } : o))
          .sort((a, b) => a.position - b.position || b.created_at - a.created_at));
      return { previous };
    },
    onError: (_e, _v, ctx) => ctx?.previous?.forEach(([key, data]) => qc.setQueryData(key, data)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: qk.columns });
    },
  });
}

export function useUpdateAppointment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; status?: AppointmentStatus; user_id?: string }) =>
      api(`/api/appointments/${id}`, { method: "PATCH", body }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: ["agenda"] });
    },
  });
}

// ---------- Serviços

export const useServices = () => useQuery({ queryKey: ["services"], queryFn: () => api<ServiceSummary[]>("/api/services") });
export const useService = (id: string) => useQuery({ queryKey: ["services", id], queryFn: () => api<ServiceAdmin>(`/api/services/${id}`) });
export const useCalendars = () =>
  useQuery({ queryKey: ["calendars"], queryFn: () => api<{ id: string; name: string }[]>("/api/calendars"), staleTime: 5 * 60_000 });

export function useServiceAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: "draft" | "discard" | "publish" | "archive" | "unarchive"; body?: ServiceDraftInput }) =>
      action === "draft" ? api<ServiceAdmin>(`/api/services/${id}/draft`, { method: "PUT", body })
      : action === "discard" ? api<ServiceAdmin>(`/api/services/${id}/draft`, { method: "DELETE" })
      : api<ServiceAdmin>(`/api/services/${id}/${action}`, { method: "POST" }),
    onSuccess: (data, v) => qc.setQueryData(["services", v.id], data),
    onSettled: () => qc.invalidateQueries({ queryKey: ["services"], exact: true }),
  });
}

export function useCreateService() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api<{ id: string }>("/api/services", { method: "POST", body: { name } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["services"], exact: true }),
  });
}

// ---------- Agenda e equipe

export const useAgenda = (calendar: string, from: string, days: number) =>
  useQuery({
    queryKey: ["agenda", calendar, from, days],
    queryFn: () => api<AgendaView>(`/api/agenda?calendar=${encodeURIComponent(calendar)}&from=${from}&days=${days}`),
    enabled: !!calendar,
    refetchInterval: 60_000,
    placeholderData: (prev) => (prev?.calendar_id === calendar ? prev : undefined),
  });

export const useTeam = () => useQuery({ queryKey: ["team"], queryFn: () => api<TeamData>("/api/team") });

export type LinkDelivery = "email" | "link";
/** Resposta de convite/redefinição: link só vem quando deliver = "link". */
export interface LinkResult { sent: boolean; link: string | null; hours: number; mail: boolean }

type TeamAction =
  | { kind: "create"; name: string; role: StaffRole; email?: string; invite?: LinkDelivery }
  | { kind: "update"; id: string; name?: string; role?: StaffRole; active?: boolean; email?: string }
  | { kind: "schedule"; id: string; calendar_id: string; rows: ShiftRow[] }
  | { kind: "timeoff"; id: string; starts_at: number; ends_at: number; reason: string }
  | { kind: "timeoff-delete"; id: string }
  | { kind: "invite"; id: string; email: string; deliver: LinkDelivery }
  | { kind: "reset"; id: string; deliver: LinkDelivery }
  | { kind: "revoke"; id: string }
  | { kind: "exception"; body: Omit<ScheduleException, "id"> }
  | { kind: "exception-delete"; id: string };

export function useTeamAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: TeamAction) => {
      switch (a.kind) {
        case "create": { const { kind: _k, ...body } = a; return api<{ id: string } & Partial<LinkResult>>("/api/team", { method: "POST", body }); }
        case "update": { const { kind: _k, id, ...body } = a; return api<{ upcoming?: number }>(`/api/team/${id}`, { method: "PATCH", body }); }
        case "schedule": return api(`/api/team/${a.id}/schedule`, { method: "PUT", body: { calendar_id: a.calendar_id, rows: a.rows } });
        case "timeoff": return api<{ conflicts: number }>(`/api/team/${a.id}/time-off`, { method: "POST", body: { starts_at: a.starts_at, ends_at: a.ends_at, reason: a.reason } });
        case "timeoff-delete": return api(`/api/time-off/${a.id}`, { method: "DELETE" });
        case "invite": return api<LinkResult>(`/api/team/${a.id}/access`, { method: "POST", body: { email: a.email, deliver: a.deliver } });
        case "reset": return api<LinkResult>(`/api/team/${a.id}/reset`, { method: "POST", body: { deliver: a.deliver } });
        case "revoke": return api(`/api/team/${a.id}/access`, { method: "DELETE" });
        case "exception": return api(`/api/exceptions`, { method: "POST", body: a.body });
        case "exception-delete": return api(`/api/exceptions/${a.id}`, { method: "DELETE" });
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["team"] });
      qc.invalidateQueries({ queryKey: ["agenda"] });
    },
  });
}

// ---------- Bike e orçamento do pedido

export function useSaveOrderBike() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string; id: string | null; serial: string; notes: string } & BikeInput) =>
      api(`/api/orders/${orderId}/bike`, { method: "PUT", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

export function useSaveOrderLines() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, lines }: { orderId: string; lines: OrderLineInput[] }) =>
      api<{ total_cents: number | null }>(`/api/orders/${orderId}/lines`, { method: "PUT", body: { lines } }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

/** Envia o orçamento ao cliente: nova revisão + e-mail com o link para aprovar. */
export function useSendQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...terms }: { orderId: string } & QuoteTermsInput) =>
      api<{ revision: number; token: string }>(`/api/orders/${orderId}/quotes`, { method: "POST", body: terms }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

/** Registra a resposta que o cliente deu fora do link (WhatsApp, telefone, na oficina). */
export function useQuoteDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, revision, ...body }: { orderId: string; revision: number; channel: Exclude<QuoteChannel, "link"> } & QuoteDecisionInput) =>
      api<{ quote: Quote }>(`/api/orders/${orderId}/quotes/${revision}/decision`, { method: "POST", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

// ---------- Entrada e entrega da bike

export function useSaveCheckin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string } & CheckinInput) => api(`/api/orders/${orderId}/checkin`, { method: "PUT", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

export function useSaveDiagnosis() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string } & DiagnosisInput) => api<DiagnosisRecord>(`/api/orders/${orderId}/diagnosis`, { method: "PUT", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

export function useSaveDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string; received_by: string; notes: string; warranty_days: number }) =>
      api<{ delivery: DeliveryRecord }>(`/api/orders/${orderId}/delivery`, { method: "PUT", body }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: qk.columns });
    },
  });
}

export function useDeleteOrderPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, fileId }: { orderId: string; fileId: string }) => api(`/api/orders/${orderId}/photos/${fileId}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

/** Depois de um upload feito fora do react-query (XHR com progresso). */
export function useRefreshOrder() {
  const qc = useQueryClient();
  return (id: string) => qc.invalidateQueries({ queryKey: [...qk.orders, id] });
}

// ---------- Serviços da OS

export function useAddOrderItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, service_id }: { orderId: string; service_id: string }) => api(`/api/orders/${orderId}/items`, { method: "POST", body: { service_id } }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

export function useRemoveOrderItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, itemId }: { orderId: string; itemId: string }) => api(`/api/orders/${orderId}/items/${itemId}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

// ---------- Logística: como a bike chega e volta

export function useSaveLogistics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: Logistics & { orderId: string }) => api<Logistics>(`/api/orders/${orderId}/logistics`, { method: "PUT", body }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: ["agenda"] });
    },
  });
}

/** Horários livres dos coletores (para marcar coleta ou entrega). */
export const useLogisticsDays = (orderId: string, kind: "pickup" | "delivery", enabled: boolean) =>
  useQuery({
    queryKey: ["logistics-days", orderId, kind],
    queryFn: () => api<{ days: PublicDay[] }>(`/api/orders/${orderId}/logistics/days?kind=${kind}`),
    enabled,
    staleTime: 30_000,
  });

export function useBookLogistics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string; kind: "pickup" | "delivery"; date: string; start_min: number }) =>
      api(`/api/orders/${orderId}/logistics/appointments`, { method: "POST", body }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: ["agenda"] });
      qc.invalidateQueries({ queryKey: ["logistics-days"] });
    },
  });
}

// ---------- Checklist de execução

export function useSaveExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, itemId, tasks }: { orderId: string; itemId: string; tasks: Record<string, ExecTask> }) =>
      api<ExecutionRecord>(`/api/orders/${orderId}/items/${itemId}/execution`, { method: "PUT", body: { tasks } }),
    onSettled: () => { qc.invalidateQueries({ queryKey: qk.orders }); qc.invalidateQueries({ queryKey: ["follow-ups"] }); },
  });
}

// ---------- Pagamento, lembretes e métricas (etapa 7)

export function useAddPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, ...body }: { orderId: string } & PaymentEntryInput) => api<PaymentSummary>(`/api/orders/${orderId}/payments`, { method: "POST", body }),
    onSettled: () => { qc.invalidateQueries({ queryKey: qk.orders }); qc.invalidateQueries({ queryKey: ["metrics"] }); },
  });
}

export function useRemovePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, entryId }: { orderId: string; entryId: string }) => api<PaymentSummary>(`/api/orders/${orderId}/payments/${entryId}`, { method: "DELETE" }),
    onSettled: () => { qc.invalidateQueries({ queryKey: qk.orders }); qc.invalidateQueries({ queryKey: ["metrics"] }); },
  });
}

export function useSetDiscount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, discount_cents }: { orderId: string; discount_cents: number }) => api<PaymentSummary>(`/api/orders/${orderId}/payment`, { method: "PUT", body: { discount_cents } }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.orders }),
  });
}

export const useFollowUps = () => useQuery({ queryKey: ["follow-ups"], queryFn: () => api<FollowUp[]>("/api/follow-ups"), staleTime: 60_000 });

export const useCustomers = () => useQuery({ queryKey: ["follow-ups", "customers"], queryFn: () => api<CustomerRow[]>("/api/follow-ups/customers"), staleTime: 60_000 });
export const useReturns = () => useQuery({ queryKey: ["follow-ups", "returns"], queryFn: () => api<ReturnItem[]>("/api/follow-ups/returns"), staleTime: 60_000 });

export function useRecordFollowUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { order_id: string; kind: FollowUpKind; action: FollowUpAction; days?: number }) => api("/api/follow-ups", { method: "POST", body }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["follow-ups"] }),
  });
}

export const useMetrics = (days: number) => useQuery({ queryKey: ["metrics", days], queryFn: () => api<Metrics>(`/api/metrics?dias=${days}`) });

// ---------- Partes do checklist de entrada (configuráveis)
export const useCheckinItems = () =>
  useQuery({ queryKey: ["checkin-items"], queryFn: () => api<CheckinItemDef[]>("/api/settings/checkin-items"), staleTime: 5 * 60_000 });

export function useSaveCheckinItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: (Partial<CheckinItemDef> & { label: string })[]) =>
      api<CheckinItemDef[]>("/api/settings/checkin-items", { method: "PUT", body: { items } }),
    onSuccess: (data) => qc.setQueryData(["checkin-items"], data),
  });
}

// ---------- Categorias do catálogo (criadas e excluídas direto no campo Categoria do serviço)

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: () => api<import("../../shared/types").ServiceCategory[]>("/api/categories"), staleTime: 60_000 });

type CategoryOp =
  | { op: "create"; label: string }
  | { op: "update"; id: string; label?: string; icon?: string }
  | { op: "delete"; id: string; moveTo?: string };

export function useCategoryAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: CategoryOp) =>
      a.op === "create" ? api<{ id: string }>("/api/categories", { method: "POST", body: { label: a.label } })
      : a.op === "update" ? api("/api/categories/" + encodeURIComponent(a.id), { method: "PATCH", body: { label: a.label, icon: a.icon } })
      : api("/api/categories/" + encodeURIComponent(a.id) + (a.moveTo ? `?mover_para=${encodeURIComponent(a.moveTo)}` : ""), { method: "DELETE" }),
    onSettled: (_d, _e, a) => {
      qc.invalidateQueries({ queryKey: ["categories"] });
      // Excluir move os serviços: a categoria de cada um pode ter mudado
      if (a.op === "delete") qc.invalidateQueries({ queryKey: ["services"] });
    },
  });
}

export function useSetServiceCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, category_id }: { id: string; category_id: string }) =>
      api<ServiceAdmin>(`/api/services/${id}/category`, { method: "PUT", body: { category_id } }),
    onSuccess: (data, v) => qc.setQueryData(["services", v.id], data),
    onSettled: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });
}

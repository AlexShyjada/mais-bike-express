import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StorageStatus, BikeInput, OrderLineInput, AgendaView, ScheduleException, ShiftRow, StaffRole, TeamData, AppointmentStatus, Column, ColumnColor, OrderDetail, OrderSummary, ServiceAdmin, ServiceDraftInput, ServiceSummary, StockItem, StockItemInput } from "../../shared/types";
import { ApiError, api } from "../lib/api";
import { prepareImage } from "../lib/image";

export const qk = {
  me: ["me"] as const,
  columns: ["columns"] as const,
  orders: ["orders"] as const,
  stock: ["stock"] as const,
};

/** Troca de sessão: apaga os dados do usuário anterior sem desmontar a consulta "me" observada pelo AuthGate. */
export function setSession(qc: ReturnType<typeof useQueryClient>, loggedIn: boolean) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== qk.me[0] });
  qc.setQueryData(qk.me, loggedIn);
}

/** Uso do armazenamento de fotos (o servidor guarda em cache por 10 min). */
export const useStorageStatus = () =>
  useQuery({ queryKey: ["storage"], queryFn: () => api<StorageStatus>("/api/storage"), staleTime: 10 * 60_000, refetchInterval: 30 * 60_000 });

export const useColumns = () => useQuery({ queryKey: qk.columns, queryFn: () => api<Column[]>("/api/columns") });

export function useSaveColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id?: string; name: string; color: ColumnColor; service_id?: string | null }) =>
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

// ---------- Estoque

export const useStock = () => useQuery({ queryKey: qk.stock, queryFn: () => api<StockItem[]>("/api/stock") });

/** URL da foto do item; muda quando o item é salvo (cache longo no navegador). */
export const stockPhotoUrl = (i: StockItem) => (i.has_photo ? `/api/stock/${i.id}/photo?v=${i.updated_at}` : null);

const upsertStock = (qc: ReturnType<typeof useQueryClient>, item: StockItem) =>
  qc.setQueryData<StockItem[]>(qk.stock, (l) => {
    if (!l) return l;
    const next = l.some((x) => x.id === item.id) ? l.map((x) => (x.id === item.id ? item : x)) : [...l, item];
    return next.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  });

async function sendPhoto(id: string, file: File) {
  const img = await prepareImage(file);
  let res: Response;
  try {
    res = await fetch(`/api/stock/${id}/photo`, { method: "PUT", credentials: "same-origin", headers: { "content-type": img.type }, body: img });
  } catch {
    throw new ApiError(0, "Sem conexão com a internet.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || "Não foi possível enviar a foto.");
  return data as StockItem;
}

type SaveStockVars = { id?: string; input: StockItemInput; photo?: File | null; removePhoto?: boolean };

/** Salva o item e, em seguida, a foto (nova ou removida). Se só a foto falhar, o item já fica salvo. */
export function useSaveStockItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input, photo, removePhoto }: SaveStockVars) => {
      let item = await api<StockItem>(id ? `/api/stock/${id}` : "/api/stock", { method: id ? "PUT" : "POST", body: input });
      upsertStock(qc, item);
      if (photo) item = await sendPhoto(item.id, photo).catch((e) => { throw Object.assign(e, { savedItem: item }); });
      else if (removePhoto && item.has_photo) item = await api<StockItem>(`/api/stock/${item.id}/photo`, { method: "DELETE" });
      return item;
    },
    onSuccess: (item) => upsertStock(qc, item),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.stock }),
  });
}

export function useStockUse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, delta }: { id: string; delta: number }) => api<StockItem>(`/api/stock/${id}/use`, { method: "POST", body: { delta } }),
    onSuccess: (item) => upsertStock(qc, item),
  });
}

export function useDeleteStockItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/stock/${id}`, { method: "DELETE" }),
    onSuccess: (_d, id) => qc.setQueryData<StockItem[]>(qk.stock, (l) => l?.filter((x) => x.id !== id)),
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

type TeamAction =
  | { kind: "create"; name: string; role: StaffRole }
  | { kind: "update"; id: string; name?: string; role?: StaffRole; active?: boolean }
  | { kind: "schedule"; id: string; calendar_id: string; rows: ShiftRow[] }
  | { kind: "timeoff"; id: string; starts_at: number; ends_at: number; reason: string }
  | { kind: "timeoff-delete"; id: string }
  | { kind: "exception"; body: Omit<ScheduleException, "id"> }
  | { kind: "exception-delete"; id: string };

export function useTeamAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: TeamAction) => {
      switch (a.kind) {
        case "create": return api<{ id: string }>("/api/team", { method: "POST", body: { name: a.name, role: a.role } });
        case "update": { const { kind: _k, id, ...body } = a; return api<{ upcoming?: number }>(`/api/team/${id}`, { method: "PATCH", body }); }
        case "schedule": return api(`/api/team/${a.id}/schedule`, { method: "PUT", body: { calendar_id: a.calendar_id, rows: a.rows } });
        case "timeoff": return api<{ conflicts: number }>(`/api/team/${a.id}/time-off`, { method: "POST", body: { starts_at: a.starts_at, ends_at: a.ends_at, reason: a.reason } });
        case "timeoff-delete": return api(`/api/time-off/${a.id}`, { method: "DELETE" });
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
    onSettled: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: qk.stock });
    },
  });
}

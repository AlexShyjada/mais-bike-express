import type { ApiErrorBody } from "../../shared/types";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: ApiErrorBody["details"]) {
    super(message);
  }
}

type Options = { method?: string; body?: unknown };

/** fetch com JSON, cookies da sessão e erros em português. */
export async function api<T = unknown>(path: string, { method = "GET", body }: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Sem conexão com a internet.");
  }
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & T;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event("auth:required"));
    throw new ApiError(res.status, data.error || "Algo deu errado.", data.details);
  }
  return data;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado.");

import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckinItemsPage } from "./services/CheckinItemsPage";
import { useEffect } from "react";
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useSearchParams } from "react-router";
import { ApiError, api } from "../lib/api";
import { ToastProvider } from "../ui/Toast";
import { ConfirmProvider } from "../ui/Confirm";
import { ErrorState } from "../ui/Feedback";
import { Spinner } from "../ui/Button";
import { qk, setSession } from "./queries";
import { LoginPage } from "./LoginPage";
import { NewPasswordPage } from "./auth/NewPasswordPage";
import type { SessionUser } from "../../shared/types";
import { Shell } from "./Shell";
import { OrdersPage } from "./orders/OrdersPage";
import { ServicesPage } from "./services/ServicesPage";
import { ServiceEditor } from "./services/ServiceEditor";
import { AgendaPage } from "./agenda/AgendaPage";
import { TeamPage } from "./agenda/TeamPage";
import { SiteInfoPage } from "./site/SiteInfoPage";
import { StaffPage } from "./team/StaffPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, e) => !(e instanceof ApiError && e.status > 0 && e.status < 500) && count < 2,
    },
  },
});

/** Links antigos para /columns: as etapas agora ficam no editor de cada serviço. */
function StagesRedirect() {
  const [params] = useSearchParams();
  const id = params.get("servico");
  return <Navigate to={id ? `/servicos/${id}#etapas` : "/servicos"} replace />;
}

function AuthGate() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: qk.me,
    queryFn: () => api<{ user: SessionUser }>("/api/auth/me").then((r) => r.user).catch((e) => {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }),
    staleTime: Infinity,
  });

  useEffect(() => {
    const onExpired = () => setSession(qc, null);
    window.addEventListener("auth:required", onExpired);
    return () => window.removeEventListener("auth:required", onExpired);
  }, [qc]);

  if (me.isPending) return <div style={{ display: "grid", placeItems: "center", minHeight: "100dvh" }}><Spinner label="Carregando" /></div>;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  if (!me.data) return <LoginPage onSuccess={(user) => { setSession(qc, user); if (location.search) history.replaceState(null, "", location.pathname); }} />;
  return <Outlet />;
}

const router = createBrowserRouter([
  // Link do e-mail (esqueci a senha / convite): abre sem estar logado
  { path: "nova-senha", element: <NewPasswordPage /> },
  {
    element: <AuthGate />,
    children: [
      {
        element: <Shell />,
        children: [
          { index: true, element: <OrdersPage />, handle: { title: "Pedidos" } },
          { path: "columns", element: <StagesRedirect /> },
          { path: "agenda", element: <AgendaPage />, handle: { title: "Agenda" } },
          { path: "agenda/equipe", element: <TeamPage />, handle: { title: "Equipe e escalas", back: "/agenda" } },
          { path: "servicos", element: <ServicesPage />, handle: { title: "Serviços" } },
          { path: "servicos/checklist-entrada", element: <CheckinItemsPage />, handle: { title: "Checklist de entrada", back: "/servicos" } },
          { path: "equipe", element: <StaffPage />, handle: { title: "Equipe" } },
          { path: "servicos/:id", element: <ServiceEditor />, handle: { title: "Editar serviço", back: "/servicos" } },
          { path: "site", element: <SiteInfoPage />, handle: { title: "Site e Google", back: "/servicos" } },
          { path: "*", element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
], { basename: "/painel" });

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ConfirmProvider>
          <RouterProvider router={router} />
        </ConfirmProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

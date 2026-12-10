import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Toast.module.css";

interface ToastOptions {
  type?: "info" | "error";
  /** Ação do snackbar (ex.: "Desfazer"). */
  action?: { label: string; onClick: () => void };
  timeout?: number;
}
type ToastFn = (message: string, options?: ToastOptions) => void;
interface Item extends ToastOptions { id: number; message: string }

const Ctx = createContext<ToastFn>(() => {});
let seq = 0;

/** Diálogos modais deixam o resto da página inerte e acima de tudo (top layer):
 *  o snackbar precisa ser renderizado dentro do diálogo aberto para ficar visível e clicável. */
const topDialog = () => {
  const open = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
  return open.length ? open[open.length - 1] : null;
};

export function ToastProvider({ children, hasNavBar = true }: { children: ReactNode; hasNavBar?: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [host, setHost] = useState<HTMLDialogElement | null>(null);
  useEffect(() => {
    // "close" não borbulha: escuta na captura para voltar ao body quando o diálogo fecha
    const onClose = () => setHost(topDialog());
    document.addEventListener("close", onClose, true);
    return () => document.removeEventListener("close", onClose, true);
  }, []);
  const dismiss = (id: number) => setItems((l) => l.filter((t) => t.id !== id));
  const toast = useCallback<ToastFn>((message, opts = {}) => {
    const id = ++seq;
    setHost(topDialog());
    setItems((l) => [...l.slice(-2), { id, message, ...opts }]);
    setTimeout(() => dismiss(id), opts.timeout ?? (opts.action ? 6000 : 4000));
  }, []);
  return (
    <Ctx.Provider value={toast}>
      {children}
      {createPortal(
      <div className={s.region} role="status" aria-live="polite" data-nonav={!hasNavBar} data-indialog={!!host}>
        {items.map((t) => (
          <div key={t.id} className={[s.toast, t.type === "error" && s.error].filter(Boolean).join(" ")}>
            <span className={s.msg}>{t.message}</span>
            {t.action && (
              <button type="button" className={s.action} onClick={() => { t.action!.onClick(); dismiss(t.id); }}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>,
      host?.isConnected ? host : document.body,
      )}
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);

import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";
import { Button } from "./Button";
import { Sheet } from "./Sheet";

interface ConfirmOptions {
  title: string;
  message: string;
  /** Rótulo descreve a ação ("Excluir pedido"), nunca só "OK". */
  confirmLabel: string;
  danger?: boolean;
}
type ConfirmFn = (o: ConfirmOptions) => Promise<boolean>;

const Ctx = createContext<ConfirmFn>(async () => false);

/** Diálogo básico M3 no celular / modal Airbnb no desktop. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<(v: boolean) => void>(() => {});
  const result = useRef(false);

  const confirm = useCallback<ConfirmFn>((o) => {
    result.current = false;
    setOpts(o);
    return new Promise((resolve) => (resolver.current = resolve));
  }, []);

  const finish = () => {
    resolver.current(result.current);
    setOpts(null);
  };

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {opts && (
        <Sheet
          variant="dialog"
          alert
          title={opts.title}
          onClose={finish}
          footer={
            <>
              <Button variant="link" onClick={(e) => e.currentTarget.closest("dialog")?.close()}>Cancelar</Button>
              <Button
                variant={opts.danger ? "dark" : "primary"}
                danger={opts.danger}
                autoFocus
                onClick={(e) => { result.current = true; e.currentTarget.closest("dialog")?.close(); }}
              >
                {opts.confirmLabel}
              </Button>
            </>
          }
        >
          <p>{opts.message}</p>
        </Sheet>
      )}
    </Ctx.Provider>
  );
}

export const useConfirm = () => useContext(Ctx);

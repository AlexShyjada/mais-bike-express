import { forwardRef, type InputHTMLAttributes, useState } from "react";
import { FloatingInput } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import s from "./Auth.module.css";

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string };

/** Campo de senha com "mostrar/ocultar" (alvo de 44px, rótulo acessível que muda com o estado). */
export const PasswordField = forwardRef<HTMLInputElement, Props>(function PasswordField(props, ref) {
  const [show, setShow] = useState(false);
  return (
    <FloatingInput
      ref={ref}
      {...props}
      type={show ? "text" : "password"}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <button
          type="button"
          className={s.reveal}
          aria-label={show ? "Ocultar senha" : "Mostrar senha"}
          aria-pressed={show}
          onClick={() => setShow((v) => !v)}
        >
          <Icon name={show ? "eyeOff" : "eye"} size={20} />
        </button>
      }
    />
  );
});

/** Regras da senha, marcadas ao vivo enquanto a pessoa digita. Mesmas regras do servidor. */
export function PasswordRules({ value, email }: { value: string; email?: string }) {
  const rules = [
    { ok: value.length >= 8, text: "8 ou mais caracteres" },
    { ok: /\D/.test(value) && value.length > 0, text: "Não pode ser só números" },
    ...(email ? [{ ok: value.length > 0 && value.toLowerCase() !== email.toLowerCase(), text: "Diferente do seu e-mail" }] : []),
  ];
  return (
    <ul className={s.rules} aria-label="Requisitos da senha">
      {rules.map((r) => (
        <li key={r.text} data-ok={r.ok || undefined}>
          <Icon name={r.ok ? "check" : "minus"} size={16} />
          <span>{r.text}</span>
          <span className="sr-only">{r.ok ? ": ok" : ": pendente"}</span>
        </li>
      ))}
    </ul>
  );
}

export const passwordOk = (v: string, email?: string) =>
  v.length >= 8 && /\D/.test(v) && (!email || v.toLowerCase() !== email.toLowerCase());

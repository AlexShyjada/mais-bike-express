import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import s from "./Button.module.css";

export type ButtonVariant = "primary" | "dark" | "outline" | "ghost" | "link";

export interface ButtonStyle {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  block?: boolean;
  danger?: boolean;
}

/** Classe de botão — use em <a>/<Link> que precisam parecer botão. */
export function buttonClass({ variant = "primary", size = "md", block, danger }: ButtonStyle = {}, extra?: string) {
  return [s.btn, s[variant], size === "sm" && s.sm, block && s.block, danger && s.danger, extra].filter(Boolean).join(" ");
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & ButtonStyle & { icon?: IconName; loading?: boolean; children: ReactNode };

export function Button({ variant, size, block, danger, icon, loading, className, children, disabled, type = "button", ...rest }: Props) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, block, danger }, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string };

/** Botão só com ícone: 44×44 (área de toque mínima HIG/Material) e rótulo acessível obrigatório. */
export function IconButton({ icon, label, className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} className={[s.iconBtn, className].filter(Boolean).join(" ")} aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

type FabProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; children: ReactNode };

/** FAB estendido do Material 3 — aparece só no celular. */
export function Fab({ icon, children, className, type = "button", ...rest }: FabProps) {
  return (
    <button type={type} className={[s.fab, className].filter(Boolean).join(" ")} {...rest}>
      <Icon name={icon} size={24} />
      {children}
    </button>
  );
}

export const fabClass = s.fab;
export const iconButtonClass = s.iconBtn;

export function Spinner({ label }: { label?: string }) {
  return <span className={s.spinner} role={label ? "status" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

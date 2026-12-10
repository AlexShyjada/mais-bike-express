import type { AnchorHTMLAttributes, ButtonHTMLAttributes, CSSProperties, ReactNode, SelectHTMLAttributes } from "react";
import type { ColumnColor } from "../../shared/types";
import s from "./Chip.module.css";

export const chipClass = s.chip;

export function Chip({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={[s.chip, className].filter(Boolean).join(" ")} {...p} />;
}

export function ChipSelect({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={[s.chip, s.select, className].filter(Boolean).join(" ")} {...p} />;
}

export function ChipLink(p: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a className={s.chip} {...p} />;
}

export function Badge({ tone, large, children, ...p }: { tone?: "success" | "off"; large?: boolean; children: ReactNode } & AnchorHTMLAttributes<HTMLElement>) {
  const cls = [s.badge, tone && s[tone], large && s.large].filter(Boolean).join(" ");
  return p.href ? <a className={cls} {...p}>{children}</a> : <span className={cls}>{children}</span>;
}

export const colorVar = (color: ColumnColor) => ({ "--c": `var(--col-${color})` }) as CSSProperties;

export function Dot({ color }: { color: ColumnColor }) {
  return <span className={s.dot} style={colorVar(color)} aria-hidden="true" />;
}

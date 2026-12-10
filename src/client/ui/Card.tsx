import type { HTMLAttributes } from "react";
import s from "./Card.module.css";

export function Card({ className, as: Tag = "div", ...p }: HTMLAttributes<HTMLElement> & { as?: "div" | "li" | "article" | "section" }) {
  return <Tag className={[s.card, className].filter(Boolean).join(" ")} {...p} />;
}

import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Button } from "./Button";
import s from "./Feedback.module.css";

export function Skeleton({ style }: { style?: CSSProperties }) {
  return <div className={s.skeleton} style={style} aria-hidden="true" />;
}

export function EmptyState({ icon, title, text, action }: { icon: IconName; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className={s.empty}>
      <Icon name={icon} size={48} />
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <EmptyState
      icon="alert"
      title="Não foi possível carregar"
      text={error instanceof Error ? error.message : "Algo deu errado."}
      action={<Button variant="dark" onClick={onRetry}>Tentar novamente</Button>}
    />
  );
}

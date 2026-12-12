import { type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, forwardRef, useId } from "react";
import { Icon } from "./Icon";
import s from "./Field.module.css";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export interface FieldIds {
  id: string;
  describedBy?: string;
  invalid: boolean;
}

interface FieldProps {
  label: ReactNode;
  help?: ReactNode;
  error?: string;
  required?: boolean;
  optional?: boolean;
  /** "fieldset" para grupos (radios/checkboxes), "div" quando o controle não é um único input. */
  as?: "label" | "fieldset" | "div";
  className?: string;
  children: (ids: FieldIds) => ReactNode;
}

/** Campo com rótulo, ajuda e erro ligados por aria-describedby. */
export function Field({ label, help, error, required, optional, as = "label", className, children }: FieldProps) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;
  const labelContent = (
    <>
      {label}
      {required && <span className={s.req} aria-hidden="true">*</span>}
      {optional && <span className={s.optional}> (opcional)</span>}
    </>
  );
  const body = (
    <>
      {/* Ajuda embaixo do campo (supporting text do Material / helper do Atlassian): campos lado a lado ficam alinhados */}
      {children({ id, describedBy, invalid: !!error })}
      {help && <p className={s.help} id={helpId}>{help}</p>}
      {error && (
        <p className={s.error} id={errorId}>
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </p>
      )}
    </>
  );
  if (as === "fieldset") {
    return (
      <fieldset className={cx(s.field, className)} aria-describedby={describedBy}>
        <legend className={s.label}>{labelContent}</legend>
        {body}
      </fieldset>
    );
  }
  if (as === "div") {
    return (
      <div className={cx(s.field, className)} role="group" aria-labelledby={`${id}-label`}>
        <span className={s.label} id={`${id}-label`}>{labelContent}</span>
        {body}
      </div>
    );
  }
  return (
    <div className={cx(s.field, className)}>
      <label className={s.label} htmlFor={id}>{labelContent}</label>
      {body}
    </div>
  );
}

type Compact = { compact?: boolean };

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & Compact>(function Input({ compact, className, ...p }, ref) {
  return <input ref={ref} className={cx(s.control, compact && s.compact, className)} {...p} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cx(s.control, s.textarea, className)} {...p} />;
});

export function Select({ compact, className, ...p }: SelectHTMLAttributes<HTMLSelectElement> & Compact) {
  return <select className={cx(s.control, s.select, compact && s.compact, className)} {...p} />;
}

type FloatingProps = InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; trailing?: ReactNode };

/** Campo com rótulo flutuante (estilo Airbnb). */
export const FloatingInput = forwardRef<HTMLInputElement, FloatingProps>(function FloatingInput({ label, error, required, trailing, id: idProp, ...p }, ref) {
  const auto = useId();
  const id = idProp ?? auto;
  return (
    <div>
      <div className={cx(s.float, !!trailing && s.hasTrailing)}>
        <input
          ref={ref}
          id={id}
          className={s.control}
          placeholder=" "
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          {...p}
        />
        <label className={s.floatLabel} htmlFor={id}>{label}{required ? " *" : ""}</label>
        {trailing && <div className={s.trailing}>{trailing}</div>}
      </div>
      {error && (
        <p className={s.error} id={`${id}-error`}>
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
});

export function Choice({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={s.choice}>
      <input {...p} />
      {label}
    </label>
  );
}

export const choicesClass = s.choices;

export function Switch({ label, className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }) {
  return (
    <label className={cx(s.switch, className)}>
      <input type="checkbox" role="switch" {...p} />
      <span className={s.track} aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

/** Liga o controle ao Field: <Input {...fieldProps(f)} />. */
export const fieldProps = (f: FieldIds) => ({ id: f.id, "aria-describedby": f.describedBy, "aria-invalid": f.invalid || undefined });

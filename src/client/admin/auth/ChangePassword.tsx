import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ApiError, api, errorMessage } from "../../lib/api";
import { Button } from "../../ui/Button";
import { Sheet, closeNearestDialog } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { PasswordField, PasswordRules, passwordOk } from "./PasswordField";
import s from "./Auth.module.css";

/** Trocar senha estando logado. Os outros aparelhos saem; este continua logado. */
export function ChangePassword({ email, onClose }: { email?: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [v, setV] = useState({ current: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof v, string>>>({});
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setErrors({}); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const form = e.currentTarget as Element;
    if (!v.current) return setErrors({ current: "Digite a senha atual." });
    if (!passwordOk(v.password, email)) return setErrors({ password: "A senha nova ainda não cumpre os requisitos." });
    if (v.confirm !== v.password) return setErrors({ confirm: "As senhas não são iguais." });
    setLoading(true);
    try {
      await api("/api/auth/password", { method: "POST", body: { current: v.current, password: v.password } });
      qc.invalidateQueries({ queryKey: ["me"] });
      toast("Senha trocada. Os outros aparelhos vão pedir login de novo.");
      closeNearestDialog(form);
    } catch (ex) {
      const f = ex instanceof ApiError ? ex.details?.fields : undefined;
      setErrors(f?.current ? { current: f.current } : { password: f?.password ?? errorMessage(ex) });
      setLoading(false);
    }
  }

  return (
    <Sheet variant="dialog" title="Trocar senha" onClose={onClose}>
      <form onSubmit={submit} noValidate className={s.form}>
        <input type="email" name="username" autoComplete="username" value={email ?? ""} readOnly hidden />
        <div className={s.fields}>
          <PasswordField id="cp-current" label="Senha atual" autoComplete="current-password" autoFocus value={v.current} error={errors.current} onChange={set("current")} />
          <PasswordField id="cp-new" label="Nova senha" autoComplete="new-password" value={v.password} error={errors.password} onChange={set("password")} />
          <PasswordField id="cp-confirm" label="Repita a nova senha" autoComplete="new-password" value={v.confirm} error={errors.confirm} onChange={set("confirm")} />
        </div>
        <PasswordRules value={v.password} email={email} />
        <Button type="submit" block loading={loading} className={s.submit}>Salvar nova senha</Button>
      </form>
    </Sheet>
  );
}

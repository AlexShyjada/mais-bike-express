import { type FormEvent, useRef, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { Button } from "../ui/Button";
import { FloatingInput } from "../ui/Field";
import { Logo } from "../ui/Logo";
import s from "./LoginPage.module.css";

export function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password) { setError("Digite a senha."); input.current?.focus(); return; }
    setLoading(true);
    try {
      await api("/api/auth/login", { method: "POST", body: { password } });
      onSuccess();
    } catch (ex) {
      setError(errorMessage(ex));
      setLoading(false);
      input.current?.select();
    }
  }

  return (
    <main className={s.page}>
      <form className={s.box} onSubmit={submit} noValidate>
        <div className={s.logo}><Logo /></div>
        <h1>Entrar no painel</h1>
        <p className={s.sub}>Pedidos, agenda e estoque da oficina.</p>
        <FloatingInput
          ref={input}
          id="password"
          type="password"
          label="Senha de administrador"
          autoComplete="current-password"
          autoFocus
          value={password}
          error={error}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
        />
        <Button type="submit" block loading={loading} className={s.submit}>Continuar</Button>
      </form>
    </main>
  );
}

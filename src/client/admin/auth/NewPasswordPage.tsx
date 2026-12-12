/**
 * /painel/nova-senha?token=…  Link do e-mail de "esqueci a senha" ou de convite.
 * O token sai da barra de endereço assim que a tela abre (não fica no histórico nem em print).
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { SessionUser } from "../../../shared/types";
import { ApiError, api, errorMessage } from "../../lib/api";
import { Button, Spinner, buttonClass } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { setSession } from "../queries";
import { AuthHeader, AuthLayout } from "./AuthLayout";
import { PasswordField, PasswordRules, passwordOk } from "./PasswordField";
import s from "./Auth.module.css";

const tokenFromUrl = () => new URLSearchParams(location.search).get("token") ?? "";

export function NewPasswordPage() {
  const [token] = useState(tokenFromUrl);
  useEffect(() => {
    if (location.search) history.replaceState(history.state, "", location.pathname);
  }, []);
  const info = useQuery({
    queryKey: ["password-token", token],
    queryFn: () => api<{ purpose: "reset" | "invite"; name: string; email: string }>(`/api/auth/token?token=${encodeURIComponent(token)}`),
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
  });

  useEffect(() => { document.title = "Nova senha · Mais Bike"; }, []);

  return (
    <AuthLayout>
      {!token || info.isError ? (
        <Expired message={info.error instanceof ApiError && info.error.status !== 410 ? info.error.message : undefined} />
      ) : !info.data ? (
        <div className={s.loading}><Spinner label="Conferindo o link" /></div>
      ) : (
        <NewPasswordForm token={token} {...info.data} />
      )}
    </AuthLayout>
  );
}

function NewPasswordForm({ token, purpose, name, email }: { token: string; purpose: "reset" | "invite"; name: string; email: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [loading, setLoading] = useState(false);
  const [gone, setGone] = useState(false);
  const passRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const first = name.trim().split(/\s+/)[0];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!passwordOk(password, email)) { setErrors({ password: "A senha ainda não cumpre os requisitos." }); passRef.current?.focus(); return; }
    if (confirm !== password) { setErrors({ confirm: "As senhas não são iguais." }); confirmRef.current?.focus(); return; }
    setLoading(true);
    try {
      const r = await api<{ user: SessionUser }>("/api/auth/reset", { method: "POST", body: { token, password } });
      setSession(qc, r.user);
      navigate("/", { replace: true, state: { welcome: purpose } });
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 410) { setGone(true); return; }
      setErrors({ password: ex instanceof ApiError ? ex.details?.fields?.password ?? ex.message : errorMessage(ex) });
      setLoading(false);
    }
  }

  if (gone) return <Expired />;

  return (
    <form onSubmit={submit} noValidate className={s.form}>
      <AuthHeader
        title={purpose === "invite" ? `Olá, ${first}! Crie sua senha` : "Criar nova senha"}
        text={purpose === "invite"
          ? "Com ela você entra no painel da oficina pelo celular ou pelo computador."
          : "Escolha uma senha que você não usa em outros sites. Depois de salvar, você já entra no painel."}
      />
      {/* Para o gerenciador de senhas salvar junto com o e-mail certo */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <p className={s.account}><Icon name="user" size={18} /><span>{email}</span></p>
      <div className={s.fields}>
        <PasswordField
          ref={passRef} id="new-password" label="Nova senha" autoComplete="new-password" autoFocus
          value={password} error={errors.password}
          onChange={(e) => { setPassword(e.target.value); setErrors({}); }}
        />
        <PasswordField
          ref={confirmRef} id="confirm-password" label="Repita a senha" autoComplete="new-password"
          value={confirm} error={errors.confirm}
          onChange={(e) => { setConfirm(e.target.value); setErrors({}); }}
        />
      </div>
      <PasswordRules value={password} email={email} />
      <Button type="submit" block loading={loading} className={s.submit}>Salvar e entrar</Button>
    </form>
  );
}

function Expired({ message }: { message?: string }) {
  return (
    <div className={s.form}>
      <AuthHeader
        icon={<Icon name="lock" size={24} />}
        title="Este link não vale mais"
        text={message ?? "Links de senha expiram depois de um tempo e só funcionam uma vez. Peça um novo e use o e-mail mais recente."}
      />
      <a className={buttonClass({ block: true }, s.submit)} href="/painel/?esqueci=1">Pedir um novo link</a>
      <a className={s.back} href="/painel/"><Icon name="left" size={18} />Voltar para o login</a>
    </div>
  );
}

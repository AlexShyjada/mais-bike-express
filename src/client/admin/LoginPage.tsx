/**
 * Acesso ao painel: entrar (e-mail + senha), "esqueci a senha" e primeiro acesso.
 * Estrutura e textos curtos como na Papeloteca; cores e foto da Mais Bike.
 */
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { SessionUser } from "../../shared/types";
import { ApiError, api, errorMessage } from "../lib/api";
import { Button } from "../ui/Button";
import { FloatingInput } from "../ui/Field";
import { Icon } from "../ui/Icon";
import { AuthHeader, AuthLayout } from "./auth/AuthLayout";
import { PasswordField, PasswordRules, passwordOk } from "./auth/PasswordField";
import s from "./auth/Auth.module.css";

type Mode = "login" | "forgot" | "sent";
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
const fieldError = (e: unknown, name: string) => (e instanceof ApiError ? e.details?.fields?.[name] : undefined);

export function LoginPage({ onSuccess }: { onSuccess: (user: SessionUser) => void }) {
  const state = useQuery({
    queryKey: ["auth-state"],
    queryFn: () => api<{ setup: boolean; mail: boolean }>("/api/auth/state"),
    staleTime: Infinity,
  });
  const [mode, setMode] = useState<Mode>(() => (new URLSearchParams(location.search).has("esqueci") ? "forgot" : "login"));
  const [email, setEmail] = useState("");

  useEffect(() => {
    document.title = (mode === "login" ? "Entrar" : "Esqueci a senha") + " · Mais Bike";
  }, [mode]);

  return (
    <AuthLayout>
      {state.data?.setup ? (
        <SetupForm onSuccess={onSuccess} />
      ) : mode === "login" ? (
        <LoginForm email={email} setEmail={setEmail} onForgot={() => setMode("forgot")} onSuccess={onSuccess} />
      ) : mode === "forgot" ? (
        <ForgotForm email={email} setEmail={setEmail} onBack={() => setMode("login")} onSent={() => setMode("sent")} />
      ) : (
        <Sent email={email} mail={state.data?.mail ?? true} onBack={() => setMode("login")} />
      )}
    </AuthLayout>
  );
}

function LoginForm({ email, setEmail, onForgot, onSuccess }: {
  email: string; setEmail: (v: string) => void; onForgot: () => void; onSuccess: (u: SessionUser) => void;
}) {
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) { setErrors({ email: email ? "Confira o e-mail." : "Digite seu e-mail." }); emailRef.current?.focus(); return; }
    if (!password) { setErrors({ password: "Digite a senha." }); passRef.current?.focus(); return; }
    setLoading(true);
    try {
      const r = await api<{ user: SessionUser }>("/api/auth/login", { method: "POST", body: { email: email.trim(), password } });
      onSuccess(r.user);
    } catch (ex) {
      setErrors({ password: errorMessage(ex) });
      setLoading(false);
      passRef.current?.select();
    }
  }

  return (
    <form onSubmit={submit} noValidate className={s.form}>
      <AuthHeader title="Entrar no painel" text="Pedidos, agenda e serviços da oficina." />
      <div className={s.fields}>
        <FloatingInput
          ref={emailRef} id="email" type="email" label="E-mail" autoComplete="username" inputMode="email"
          autoCapitalize="none" autoFocus value={email} error={errors.email}
          onChange={(e) => { setEmail(e.target.value); setErrors({}); }}
        />
        <PasswordField
          ref={passRef} id="password" label="Senha" autoComplete="current-password" value={password} error={errors.password}
          onChange={(e) => { setPassword(e.target.value); setErrors({}); }}
        />
      </div>
      <div className={s.inline}>
        <button type="button" className={s.textLink} onClick={onForgot}>Esqueci a senha</button>
      </div>
      <Button type="submit" block loading={loading} className={s.submit}>Continuar</Button>
    </form>
  );
}

function ForgotForm({ email, setEmail, onBack, onSent }: {
  email: string; setEmail: (v: string) => void; onBack: () => void; onSent: () => void;
}) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isEmail(email)) { setError(email ? "Confira o e-mail." : "Digite seu e-mail."); ref.current?.focus(); return; }
    setLoading(true);
    try {
      await api("/api/auth/forgot", { method: "POST", body: { email: email.trim() } });
      onSent();
    } catch (ex) {
      setError(errorMessage(ex));
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className={s.form}>
      <AuthHeader title="Esqueceu a senha?" text="Digite o e-mail que você usa para entrar. Vamos mandar um link para você criar uma senha nova." />
      <div className={s.fields}>
        <FloatingInput
          ref={ref} id="forgot-email" type="email" label="E-mail" autoComplete="username" inputMode="email"
          autoCapitalize="none" autoFocus value={email} error={error}
          onChange={(e) => { setEmail(e.target.value); setError(""); }}
        />
      </div>
      <Button type="submit" block loading={loading} className={s.submit}>Enviar link</Button>
      <button type="button" className={s.back} onClick={onBack}><Icon name="left" size={18} />Voltar para o login</button>
    </form>
  );
}

function Sent({ email, mail, onBack }: { email: string; mail: boolean; onBack: () => void }) {
  const [wait, setWait] = useState(30);
  const [again, setAgain] = useState<"idle" | "sending" | "sent">("idle");
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function resend() {
    setAgain("sending");
    await api("/api/auth/forgot", { method: "POST", body: { email: email.trim() } }).catch(() => {});
    setAgain("sent");
    setWait(60);
  }

  return (
    <div className={s.form} ref={heading} tabIndex={-1} aria-live="polite">
      <AuthHeader
        icon={<Icon name="mail" size={24} />}
        title="Confira seu e-mail"
        text={<>Se <strong>{email.trim()}</strong> tiver acesso ao painel, o link chega em instantes. Ele vale por 1 hora e só funciona uma vez.</>}
      />
      {!mail && (
        <p className={s.notice} role="status">
          <Icon name="alert" size={18} />
          <span>O envio de e-mail ainda não foi configurado. Peça ao dono(a) da oficina ou ao Adm Master um link de redefinição pela aba Equipe.</span>
        </p>
      )}
      <p className={s.hint}>
        Não chegou? Olhe a caixa de spam ou{" "}
        <button type="button" className={s.textLink} disabled={wait > 0 || again === "sending"} onClick={resend}>
          {wait > 0 ? `envie de novo em ${wait}s` : "envie de novo"}
        </button>
        {again === "sent" && wait > 0 && <span className="sr-only"> Link reenviado.</span>}
      </p>
      <Button variant="outline" block onClick={onBack} className={s.submit}>Voltar para o login</Button>
    </div>
  );
}

/** Primeiro acesso: enquanto ninguém tem senha, a senha de instalação (ADMIN_PASSWORD) cria a conta de Adm Master. */
function SetupForm({ onSuccess }: { onSuccess: (u: SessionUser) => void }) {
  const [v, setV] = useState({ setup_password: "", name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof v | "form", string>>>({});
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setErrors({}); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const err: typeof errors = {};
    if (!v.setup_password) err.setup_password = "Digite a senha de instalação.";
    if (v.name.trim().length < 2) err.name = "Digite seu nome.";
    if (!isEmail(v.email)) err.email = "Digite um e-mail válido.";
    if (!passwordOk(v.password, v.email)) err.password = "A senha ainda não cumpre os requisitos.";
    if (Object.keys(err).length) {
      setErrors(err);
      document.getElementById(`setup-${Object.keys(err)[0]}`)?.focus();
      return;
    }
    setLoading(true);
    try {
      const r = await api<{ user: SessionUser }>("/api/auth/setup", { method: "POST", body: { ...v, email: v.email.trim() } });
      onSuccess(r.user);
    } catch (ex) {
      const f = fieldError(ex, "setup_password") ?? fieldError(ex, "password");
      setErrors(fieldError(ex, "setup_password") ? { setup_password: f } : { password: f ?? errorMessage(ex) });
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className={s.form}>
      <AuthHeader
        title="Primeiro acesso"
        text="Crie a conta de Adm Master da plataforma. Depois você cadastra o dono(a) da oficina e a equipe na aba Equipe."
      />
      <div className={s.fields}>
        <PasswordField
          id="setup-setup_password" label="Senha de instalação" autoComplete="off" autoFocus
          value={v.setup_password} error={errors.setup_password} onChange={set("setup_password")}
        />
        <FloatingInput id="setup-name" label="Seu nome" autoComplete="name" value={v.name} error={errors.name} onChange={set("name")} />
        <FloatingInput
          id="setup-email" type="email" label="E-mail" autoComplete="username" inputMode="email" autoCapitalize="none"
          value={v.email} error={errors.email} onChange={set("email")}
        />
        <PasswordField
          id="setup-password" label="Crie uma senha" autoComplete="new-password"
          value={v.password} error={errors.password} onChange={set("password")}
        />
      </div>
      <PasswordRules value={v.password} email={v.email} />
      <Button type="submit" block loading={loading} className={s.submit}>Criar conta e entrar</Button>
      <p className={s.hint}>A senha de instalação é a que foi cadastrada no deploy (ADMIN_PASSWORD). Ela só serve para este primeiro acesso.</p>
    </form>
  );
}

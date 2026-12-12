import type { ReactNode } from "react";
import { Logo } from "../../ui/Logo";
import s from "./Auth.module.css";

/**
 * Moldura das telas de acesso. Estrutura da Papeloteca (cartão com logo, título, texto e campos)
 * + foto da oficina: à esquerda no desktop, faixa no topo no celular.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className={s.page}>
      <div className={s.art} aria-hidden="true">
        <img
          className={s.photo}
          src="/painel/login-oficina-900.webp"
          srcSet="/painel/login-oficina-450.webp 450w, /painel/login-oficina-900.webp 896w"
          sizes="(min-width: 1024px) 50vw, 100vw"
          alt=""
          width={896}
          height={1200}
          decoding="async"
          fetchPriority="high"
        />
        <div className={s.artLogo}><Logo /></div>
        <div className={s.artCaption}>
          <p className={s.kicker}>Oficina de bike · Salvador</p>
          <p className={s.tagline}>Da coleta à entrega, cada bike no lugar certo.</p>
        </div>
      </div>
      <section className={s.panel}>
        <div className={s.box}>
          <div className={s.logo}><Logo /></div>
          {children}
        </div>
      </section>
    </main>
  );
}

export function AuthHeader({ title, text, icon }: { title: string; text?: ReactNode; icon?: ReactNode }) {
  return (
    <header className={s.head}>
      {icon && <div className={s.badge}>{icon}</div>}
      <h1 className={s.title}>{title}</h1>
      {text && <p className={s.sub}>{text}</p>}
    </header>
  );
}

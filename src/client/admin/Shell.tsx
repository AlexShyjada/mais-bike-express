import { type ReactNode, useEffect, useRef, useState } from "react";
import { StorageBanner } from "./StorageBanner";
import { Link, NavLink, Outlet, useLocation, useMatches } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { isIOS, isStandalone, useInstallPrompt, useOnline } from "../lib/pwa";
import { setThemePref, type ThemePref, useThemePref } from "../lib/theme";
import { Icon, type IconName } from "../ui/Icon";
import { IconButton, iconButtonClass } from "../ui/Button";
import { Logo, LogoMark } from "../ui/Logo";
import { Sheet } from "../ui/Sheet";
import { setSession } from "./queries";
import s from "./Shell.module.css";

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: "/", label: "Pedidos", icon: "board" },
  { to: "/agenda", label: "Agenda", icon: "calendar" },
  { to: "/servicos", label: "Serviços", icon: "form" },
  { to: "/estoque", label: "Estoque", icon: "box" },
  { to: "/columns", label: "Etapas", icon: "columns" },
];

type Handle = { title?: string; back?: string };

export function Shell() {
  const matches = useMatches();
  const handle = (matches.at(-1)?.handle ?? {}) as Handle;
  const location = useLocation();
  const online = useOnline();
  const [scrolled, setScrolled] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, []);

  // Ao trocar de tela: título da aba + foco no conteúdo (leitores de tela anunciam a nova página)
  useEffect(() => {
    document.title = `${handle.title ?? "Sistema"} · Mais Bike`;
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname, handle.title]);

  const flush = false; // nenhuma tela usa a área sem margens hoje

  return (
    <div className={s.app}>
      <header className={s.topbar} data-scrolled={scrolled}>
        {handle.back && (
          <Link to={handle.back} className={`${iconButtonClass} ${s.back}`} aria-label="Voltar">
            <Icon name="left" />
          </Link>
        )}
        <Link to="/" className={s.brand} data-has-back={!!handle.back} aria-label="Mais Bike — início">
          <span className={s.brandMark}><LogoMark /></span>
          <span className={s.brandFull}><Logo /></span>
        </Link>
        <span className={s.pageTitle} aria-hidden="true">{handle.title}</span>
        <nav className={s.topnav} aria-label="Principal">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === "/"} className={({ isActive }) => (isActive ? s.active : undefined)}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className={s.actions}>
          <AccountMenu />
        </div>
      </header>

      <main ref={mainRef} className={[s.main, flush && s.mainFlush].filter(Boolean).join(" ")} tabIndex={-1} style={{ outline: "none" }}>
        <StorageBanner />
        <Outlet />
      </main>

      {/* Barra de navegação M3 (só no celular) */}
      <nav className={s.navbar} aria-label="Principal">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === "/"} className={({ isActive }) => [s.navItem, isActive && s.active].filter(Boolean).join(" ")}>
            <span className={s.indicator}><Icon name={n.icon} size={24} /></span>
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>

      {!online && <div className={s.offline} role="status">Você está offline</div>}
    </div>
  );
}

function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const install = useInstallPrompt();
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", onDoc);
    wrap.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus();
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(wrap.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { setOpen(false); wrap.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus(); }
    if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  };

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setSession(qc, false);
  }

  const toggle = () => setOpen((o) => !o);

  return (
    <div className={s.menuWrap} ref={wrap}>
      <IconButton className={s.accountIcon} icon="user" label="Conta" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }} />
      <button className={s.profile} type="button" aria-label="Conta" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }}>
        <Icon name="menu" size={16} />
        <span className={s.avatar}><Icon name="user" size={16} /></span>
      </button>
      {open && (
        <div className={s.menu} role="menu" onKeyDown={onMenuKey}>
          <ThemeChoices />
          <hr className={s.menuSep} />
          {!isStandalone() && (
            <MenuItem icon="download" onClick={async () => { setOpen(false); if (install) await install(); else setInstallHelp(true); }}>
              Instalar app
            </MenuItem>
          )}
          <MenuItem icon="logout" onClick={logout}>Sair</MenuItem>
        </div>
      )}
      {installHelp && <InstallHelp onClose={() => setInstallHelp(false)} />}
    </div>
  );
}

const THEMES: { id: ThemePref; label: string; icon: IconName }[] = [
  { id: "system", label: "Igual ao aparelho", icon: "monitor" },
  { id: "light", label: "Claro", icon: "sun" },
  { id: "dark", label: "Escuro", icon: "moon" },
];

/** Tema: escolha fica salva neste aparelho e vale na hora (o menu continua aberto para comparar). */
function ThemeChoices() {
  const pref = useThemePref();
  return (
    <>
      <div role="group" aria-labelledby="theme-label">
        <span className={s.menuLabel} id="theme-label">Tema</span>
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="menuitemradio"
            aria-checked={pref === t.id}
            className={s.menuItem}
            onClick={() => setThemePref(t.id)}
          >
            <Icon name={t.icon} />
            {t.label}
            {pref === t.id && <Icon name="check" size={18} className={s.menuCheck} />}
          </button>
        ))}
      </div>
    </>
  );
}

function MenuItem({ icon, onClick, children }: { icon: IconName; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitem" className={s.menuItem} onClick={onClick}>
      <Icon name={icon} />
      {children}
    </button>
  );
}

function InstallHelp({ onClose }: { onClose: () => void }) {
  return (
    <Sheet variant="sheet" title="Instalar o app" onClose={onClose}>
      {isIOS() ? (
        <ol className="stack" style={{ paddingLeft: 20, margin: 0 }}>
          <li>Toque em <strong>Compartilhar</strong> <Icon name="share" size={16} /> na barra do Safari.</li>
          <li>Escolha <strong>Adicionar à Tela de Início</strong>.</li>
          <li>Toque em <strong>Adicionar</strong>.</li>
        </ol>
      ) : (
        <p className="muted">
          Abra o menu do navegador (⋮) e escolha <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.
          No computador, use o ícone de instalação na barra de endereço do Chrome ou Edge.
        </p>
      )}
    </Sheet>
  );
}

/** Cabeçalho de página: título + ação no desktop. No celular o título já está no top app bar. */
export function PageHeader({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <>
      <div className={s.pageHead}>
        <div>
          <h1>{title}</h1>
          {text && <p>{text}</p>}
        </div>
        <span className="spacer" />
        {action && <div className={s.pageHeadAction}>{action}</div>}
      </div>
      {text && <p className={s.pageHeadMobileText} aria-hidden="true">{text}</p>}
    </>
  );
}

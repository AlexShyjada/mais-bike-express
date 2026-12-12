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
import { setSession, useMe } from "./queries";
import { ChangePassword } from "./auth/ChangePassword";
import { ADMIN_LABEL, STAFF_ROLE_LABELS, canManageTeam } from "../../shared/types";
import s from "./Shell.module.css";

const NAV: { to: string; label: string; icon: IconName; managers?: boolean }[] = [
  { to: "/", label: "Pedidos", icon: "board" },
  { to: "/agenda", label: "Agenda", icon: "calendar" },
  { to: "/servicos", label: "Serviços", icon: "form" },
  { to: "/equipe", label: "Equipe", icon: "users", managers: true },
];

/** Itens do menu que esta pessoa vê (Equipe: só Adm Master e dono). */
function useNav() {
  const me = useMe();
  return NAV.filter((n) => !n.managers || canManageTeam(me));
}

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

  const nav = useNav();
  const flush = location.pathname === "/"; // quadro de pedidos ocupa a largura toda (como na Papeloteca)

  return (
    <div className={s.app}>
      {/* Desktop/tablet: barra lateral como na Papeloteca (marca no topo, navegação, conta no rodapé) */}
      <aside className={s.sidebar} aria-label="Barra lateral">
        <Link to="/" className={s.sideBrand} aria-label="Mais Bike — início"><Logo /></Link>
        <nav className={s.sideNav} aria-label="Principal">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === "/"} className={({ isActive }) => [s.sideItem, isActive && s.active].filter(Boolean).join(" ")}>
              <Icon name={n.icon} size={20} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <AccountMenu variant="sidebar" />
      </aside>

      {/* Celular: top app bar M3 */}
      <header className={s.topbar} data-scrolled={scrolled}>
        {handle.back && (
          <Link to={handle.back} className={`${iconButtonClass} ${s.back}`} aria-label="Voltar">
            <Icon name="left" />
          </Link>
        )}
        <Link to="/" className={s.brand} data-has-back={!!handle.back} aria-label="Mais Bike — início">
          <LogoMark />
        </Link>
        <span className={s.pageTitle} aria-hidden="true">{handle.title}</span>
        <div className={s.actions}>
          <AccountMenu variant="icon" />
        </div>
      </header>

      <main ref={mainRef} className={[s.main, flush && s.mainFlush].filter(Boolean).join(" ")} tabIndex={-1} style={{ outline: "none" }}>
        <StorageBanner />
        <Outlet />
      </main>

      {/* Barra de navegação M3 (só no celular) */}
      <nav className={s.navbar} aria-label="Principal">
        {nav.map((n) => (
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

function AccountMenu({ variant }: { variant: "icon" | "sidebar" }) {
  const [open, setOpen] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const [changePw, setChangePw] = useState(false);
  const me = useMe();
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
    setSession(qc, null);
  }

  const toggle = () => setOpen((o) => !o);

  return (
    <div className={variant === "sidebar" ? s.accountWrap : s.menuWrap} ref={wrap}>
      {variant === "icon" ? (
        <IconButton icon="user" label="Conta" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }} />
      ) : (
        <button className={s.account} type="button" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(); }}>
          <span className={s.avatar} aria-hidden="true">{(me?.name.trim().charAt(0) || "M").toUpperCase()}</span>
          <span className={s.accountText}>
            <strong>{me?.name ?? "Mais Bike"}</strong>
            <span>{me ? (me.admin ? ADMIN_LABEL : STAFF_ROLE_LABELS[me.role]) : ""}</span>
          </span>
          <span className="sr-only">: abrir menu da conta</span>
        </button>
      )}
      {open && (
        <div className={[s.menu, variant === "sidebar" && s.menuUp].filter(Boolean).join(" ")} role="menu" onKeyDown={onMenuKey}>
          {me && variant === "icon" && (
            <div className={s.menuWho}>
              <strong>{me.name}</strong>
              <span>{me.email}</span>
            </div>
          )}
          <ThemeChoices />
          <hr className={s.menuSep} />
          {!isStandalone() && (
            <MenuItem icon="download" onClick={async () => { setOpen(false); if (install) await install(); else setInstallHelp(true); }}>
              Instalar app
            </MenuItem>
          )}
          <MenuItem icon="lock" onClick={() => { setOpen(false); setChangePw(true); }}>Trocar senha</MenuItem>
          <MenuItem icon="logout" onClick={logout}>Sair</MenuItem>
        </div>
      )}
      {installHelp && <InstallHelp onClose={() => setInstallHelp(false)} />}
      {changePw && <ChangePassword email={me?.email} onClose={() => setChangePw(false)} />}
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

/** Cabeçalho de página (Papeloteca): título + texto curto ao lado + ação à direita. No celular o título fica no top app bar. */
export function PageHeader({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <>
      <div className={s.pageHead}>
        <h1>{title}</h1>
        {text && <p>{text}</p>}
        <span className="spacer" />
        {action && <div className={s.pageHeadAction}>{action}</div>}
      </div>
      {text && <p className={s.pageHeadMobileText} aria-hidden="true">{text}</p>}
    </>
  );
}

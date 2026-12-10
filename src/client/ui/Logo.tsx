import s from "./Logo.module.css";

/** Logo provisório da Mais Bike — substituir pela identidade visual definitiva. */
export function LogoMark() {
  return (
    <svg className={s.mark} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="currentColor" />
      <g fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9.5" cy="19.5" r="4.5" />
        <circle cx="22.5" cy="19.5" r="4.5" />
        <path d="M9.5 19.5l3.5-7h7l2.5 7M13 12.5l3 7h-6.5M20 12.5l-1.2-2.5h-2.6" />
      </g>
    </svg>
  );
}

export function Logo() {
  return (
    <span className={s.logo}>
      <LogoMark />
      <span>mais bike</span>
    </span>
  );
}

export const logoClass = s.logo;

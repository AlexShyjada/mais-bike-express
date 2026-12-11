import s from "./Logo.module.css";
import { BRAND_INK, BRAND_LIME, LOGO_BAR, LOGO_BIKEXPRESS, LOGO_MAIS, LOGO_VIEWBOX } from "./logoPaths";

/** Marca compacta (favicon, barra do celular): M branco e faixa lime sobre preto. */
export function LogoMark() {
  return <img className={s.mark} src="/icons/icon.svg" alt="" width={32} height={32} />;
}

/** Logo Mais Bikexpress. "MAIS" segue a cor do texto (preto no claro, branco no escuro). */
export function Logo() {
  return (
    <svg className={s.logo} viewBox={LOGO_VIEWBOX} role="img" aria-label="Mais Bikexpress">
      <path fill="currentColor" d={LOGO_MAIS} />
      <path fill={BRAND_LIME} d={LOGO_BAR} />
      <path fill={BRAND_INK} d={LOGO_BIKEXPRESS} />
    </svg>
  );
}

export const logoClass = s.logo;

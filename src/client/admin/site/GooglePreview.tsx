import s from "./Seo.module.css";

/** Como a página aparece numa busca do Google (aproximado: o Google pode reescrever título e descrição). */
export function GooglePreview({ url, title, description }: { url: string; title: string; description: string }) {
  const u = new URL(url);
  const crumbs = [u.host, ...u.pathname.split("/").filter(Boolean).map(decodeURIComponent)].join(" › ");
  return (
    <div>
      <p className={s.previewLabel} aria-hidden="true">Prévia no Google</p>
      <div className={s.preview} role="img" aria-label={`Prévia no Google: ${title}. ${description}`}>
        <div className={s.site}>
          <span className={s.fav}><img src="/icons/icon.svg" alt="" /></span>
          <span className={s.siteText}><strong>Mais Bikexpress</strong><span>{crumbs}</span></span>
        </div>
        <p className={s.title}>{title}</p>
        <p className={s.desc}>{description || "Sem descrição: o Google escolhe um trecho da página."}</p>
      </div>
    </div>
  );
}

/** "48 de 60" — fica em destaque quando passa do que o Google costuma mostrar. */
export function CharCount({ value, max, id }: { value: number; max: number; id?: string }) {
  return <span className={s.count} id={id} data-over={value > max} aria-live="polite">{value} de {max} caracteres{value > max ? " · o Google pode cortar" : ""}</span>;
}

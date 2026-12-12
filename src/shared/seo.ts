/** Regras de SEO usadas no site (Worker) e na prévia do Google no painel, para os dois mostrarem o mesmo texto. */
import { SHOP } from "./shop";

/** Descrição para o Google: um parágrafo só, cortado numa palavra inteira (até ~155 caracteres). */
export function metaDescription(text: string, max = 155) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return cut.slice(0, space > max / 2 ? space : cut.length).replace(/[\s,.;:–-]+$/, "") + "…";
}

/** Título padrão da página de um serviço quando o campo "Título no Google" está vazio. */
export const serviceTitle = (name: string) => `${name} em ${SHOP.city} | ${SHOP.name}`;

/** Descrição padrão quando "Descrição no Google", texto de abertura e descrição estão vazios. */
export const serviceFallbackDescription = (name: string) => `${name} na ${SHOP.name}, oficina de bike em ${SHOP.city}. Peça online.`;

/** Limites que o Google costuma mostrar sem cortar (aproximados; ele mede em pixels). */
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 155;

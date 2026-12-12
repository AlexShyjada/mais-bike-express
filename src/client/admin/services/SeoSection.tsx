import type { ServicePage } from "../../../shared/types";
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX, metaDescription, serviceFallbackDescription, serviceTitle } from "../../../shared/seo";
import { Card } from "../../ui/Card";
import { Field, Input, Textarea, fieldProps } from "../../ui/Field";
import { CharCount, GooglePreview } from "../site/GooglePreview";
import s from "./Services.module.css";

/** Aba Página › "No Google": título e descrição da página do serviço nos resultados de busca, com prévia. */
export function SeoSection({ page, name, slug, description, onChange }: {
  page: ServicePage; name: string; slug: string; description: string; onChange: (p: ServicePage) => void;
}) {
  const title = page.seo_title ?? "";
  const desc = page.seo_description ?? "";
  const autoTitle = serviceTitle(name || "Serviço");
  const autoDesc = metaDescription(page.intro || description || serviceFallbackDescription(name || "Serviço"));
  return (
    <section className={s.block} aria-labelledby="sec-google">
      <div className={s.sectionHead}><h2 id="sec-google">No Google</h2></div>
      <Card className="stack">
        <p className={s.explain}>Como a página deste serviço aparece na busca. Vazio = o site monta sozinho a partir do nome e do texto de abertura. Escreva como o cliente procura, por exemplo “revisão de bike em Salvador”.</p>
        <Field label="Título no Google" optional>
          {(f) => (
            <>
              <Input {...fieldProps(f)} maxLength={70} value={title} placeholder={autoTitle} onChange={(e) => onChange({ ...page, seo_title: e.target.value })} />
              <CharCount value={(title || autoTitle).length} max={SEO_TITLE_MAX} />
            </>
          )}
        </Field>
        <Field label="Descrição no Google" optional>
          {(f) => (
            <>
              <Textarea {...fieldProps(f)} rows={3} maxLength={170} value={desc} placeholder={autoDesc} onChange={(e) => onChange({ ...page, seo_description: e.target.value })} />
              <CharCount value={(desc || autoDesc).length} max={SEO_DESCRIPTION_MAX} />
            </>
          )}
        </Field>
        <GooglePreview url={`${location.origin}/servicos/${slug}`} title={title.trim() || autoTitle} description={metaDescription(desc.trim() || autoDesc)} />
      </Card>
    </section>
  );
}

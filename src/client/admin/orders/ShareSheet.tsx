/** Enviar o formulário de pedido ao cliente (mesmo padrão da Papeloteca: menu nativo no celular, copiar no desktop). */
import { Link } from "react-router";
import { Button } from "../../ui/Button";
import { Skeleton } from "../../ui/Feedback";
import { Sheet } from "../../ui/Sheet";
import { useToast } from "../../ui/Toast";
import { useServices } from "../queries";
import s from "./Board.module.css";

export const orderFormUrl = (slug?: string) => `${location.origin}/pedido${slug ? `?servico=${encodeURIComponent(slug)}` : ""}`;

export function useShareLink() {
  const toast = useToast();
  return async (title: string, slug?: string) => {
    const url = orderFormUrl(slug);
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ title, text: `Faça seu pedido na Mais Bike: ${title}`, url }); return; }
      catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); toast("Link copiado"); }
    catch { window.prompt("Copie o link:", url); }
  };
}

export function ShareSheet({ onClose }: { onClose: () => void }) {
  const services = useServices();
  const share = useShareLink();
  const live = services.data?.filter((v) => v.published_version && !v.archived) ?? [];
  return (
    <Sheet variant="sheet" title="Enviar formulário ao cliente" onClose={onClose}>
      {services.isPending ? (
        <Skeleton style={{ height: 120 }} />
      ) : (
        <ul className={s.shareList}>
          <li className={s.shareItem}>
            <div>
              <strong>Formulário completo</strong>
              <p className="muted xsmall">O cliente escolhe o serviço · /pedido</p>
            </div>
            <Button variant="outline" size="sm" icon="share" onClick={() => share("Pedido")}>Enviar</Button>
          </li>
          {live.map((v) => (
            <li key={v.id} className={s.shareItem}>
              <div>
                <strong>{v.name}</strong>
                <p className="muted xsmall">/pedido?servico={v.slug}</p>
              </div>
              <Button variant="outline" size="sm" icon="share" onClick={() => share(v.name, v.slug)}>Enviar</Button>
            </li>
          ))}
          {!live.length && <li className="muted">Nenhum serviço no ar. <Link to="/servicos">Publicar um serviço</Link>.</li>}
        </ul>
      )}
    </Sheet>
  );
}

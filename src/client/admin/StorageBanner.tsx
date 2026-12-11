import { useState } from "react";
import { Icon } from "../ui/Icon";
import { useStorageStatus } from "./queries";
import s from "./StorageBanner.module.css";

const DISMISS_KEY = "storage-warning-dismissed";

/** Aviso no topo do painel quando o armazenamento de fotos passa de 80% ou enche. */
export function StorageBanner() {
  const { data } = useStorageStatus();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISS_KEY) === "1");
  if (!data || data.level === "ok") return null;
  if (data.level === "warning" && dismissed) return null;

  const full = data.level === "full";
  const where = data.backend === "cloudinary" ? "a Cloudinary" : data.backend === "d1" ? "o banco" : "o armazenamento";
  return (
    <section className={s.banner} data-level={data.level} role={full ? "alert" : "status"}>
      <Icon name="alert" size={20} />
      <div className={s.body}>
        <h2 className={s.title}>
          {full ? "O armazenamento de fotos está cheio" : `O armazenamento de fotos está em ${Math.floor(data.percent ?? 0)}%`}
        </h2>
        <p className={s.text}>
          {full
            ? `Fotos novas não estão sendo recebidas: o formulário pede para o cliente seguir sem elas. Libere espaço apagando fotos antigas ou aumente o plano d${where === "a Cloudinary" ? "a Cloudinary" : "o serviço"}.`
            : `Quando chegar a 100%, o sistema para de receber fotos. Vale apagar fotos antigas ou planejar um plano maior.`}
        </p>
        <p className={s.detail}>{data.detail}</p>
      </div>
      {!full && (
        <button
          type="button"
          className={s.close}
          aria-label="Fechar aviso"
          onClick={() => { sessionStorage.setItem(DISMISS_KEY, "1"); setDismissed(true); }}
        >
          <Icon name="close" size={20} />
        </button>
      )}
    </section>
  );
}

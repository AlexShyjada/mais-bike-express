import type { SessionUser } from "../shared/types";

export interface Env {
  DB: D1Database;
  /** Opcional: sem R2 ativado, as imagens vão para o D1 (storage.ts). */
  BUCKET?: R2Bucket;
  /** cloudinary://<api_key>:<api_secret>@<cloud_name> — quando existe, as fotos vão para a Cloudinary. */
  CLOUDINARY_URL?: string;
  /** E-mail pelo Brevo (opcional). Sem a chave ou o remetente, o sistema não manda e-mail. */
  BREVO_API_KEY?: string;
  /** Remetente verificado no Brevo, ex.: pedidos@maisbikexpress.com.br */
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  /** Quem recebe o aviso de pedido novo (um ou mais e-mails separados por vírgula). */
  SHOP_NOTIFY_EMAIL?: string;
  ASSETS: Fetcher;
  /** Senha de instalação: só cria a primeira conta do painel. Depois disso, cada pessoa entra com e-mail e senha. */
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

export type { SessionUser } from "../shared/types";

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };

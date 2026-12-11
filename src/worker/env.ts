export interface Env {
  DB: D1Database;
  /** Opcional: sem R2 ativado, as imagens vão para o D1 (storage.ts). */
  BUCKET?: R2Bucket;
  /** cloudinary://<api_key>:<api_secret>@<cloud_name> — quando existe, as fotos vão para a Cloudinary. */
  CLOUDINARY_URL?: string;
  ASSETS: Fetcher;
  ADMIN_PASSWORD: string;
  SESSION_SECRET?: string;
}

export type AppEnv = { Bindings: Env };

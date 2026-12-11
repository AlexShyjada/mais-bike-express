-- Imagens guardadas no próprio D1 quando o R2 não está ativado na conta (ver src/worker/storage.ts).
CREATE TABLE files (
  key TEXT PRIMARY KEY,
  data BLOB NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

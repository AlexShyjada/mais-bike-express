-- Tentativas de login, primeiro acesso e "esqueci a senha", para limitar força bruta.
-- key = "login-ip:<hash do IP>", "login-email:<e-mail>", "setup-ip:<hash>", "setup", "forgot-ip:<hash>".
-- O IP nunca é guardado em claro; o cron apaga tudo com mais de 1 dia.
CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT NOT NULL,
  at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_key_at ON auth_attempts (key, at);

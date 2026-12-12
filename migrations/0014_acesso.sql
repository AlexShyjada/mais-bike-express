-- Acesso ao painel por pessoa (e-mail + senha), no lugar da senha única.
-- users.password_hash já existia (PBKDF2 "iter$salt$hash"); aqui entram os links de
-- "esqueci a senha" e de convite. Guardamos só o SHA-256 do token: quem lê o banco não consegue usar o link.
CREATE TABLE password_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('reset', 'invite')),
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_password_tokens_user ON password_tokens(user_id, created_at);

ALTER TABLE users ADD COLUMN last_login_at INTEGER;

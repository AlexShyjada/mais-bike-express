-- Adm Master (plataforma): quem instala e mantém o sistema, acima do dono(a) da oficina.
-- É uma marca na conta, não uma função da oficina: não entra em escala nem em agenda.
ALTER TABLE users ADD COLUMN platform_admin INTEGER NOT NULL DEFAULT 0;

-- A primeira conta criada pela senha de instalação (antes desta migração ela virava "dono") passa a ser Adm Master.
UPDATE users SET platform_admin = 1, role = 'staff'
WHERE id = (SELECT id FROM users WHERE password_hash IS NOT NULL ORDER BY created_at LIMIT 1)
  AND (SELECT COUNT(*) FROM users WHERE password_hash IS NOT NULL) = 1;

-- Dados da oficina para o site e o Google (painel › Serviços › Site e Google):
-- endereço principal do site, endereço da oficina, bairros atendidos, Perfil da Empresa no Google,
-- verificação do Search Console. Uma linha por chave, valor em JSON (hoje só a chave "site").
-- (0015 é a migração das categorias, PR #16.)
CREATE TABLE site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

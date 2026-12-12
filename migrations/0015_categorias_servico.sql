-- Categorias de serviço editáveis no painel (antes fixas no código).
-- A categoria passa a ser do SERVIÇO (services.category_id), não da versão: é organização do catálogo,
-- não conteúdo do pedido. Assim dá para mover serviços entre categorias sem mexer em versões publicadas,
-- que continuam imutáveis. O "category" que ficou no JSON de page das versões antigas é ignorado.
-- (0014 está reservado para o acesso por e-mail/senha.)

CREATE TABLE IF NOT EXISTS service_categories (
  id         TEXT PRIMARY KEY,           -- slug estável: é a âncora em /servicos#<id>, não muda ao renomear
  label      TEXT NOT NULL,
  icon       TEXT NOT NULL DEFAULT 'bike', -- ícone do site (sprite i-<icon>)
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO service_categories (id, label, icon, position, created_at) VALUES
  ('revisao',     'Revisões',                 'wrench', 0, 0),
  ('freios',      'Freios',                   'brake',  1, 0),
  ('transmissao', 'Câmbio e transmissão',     'gear',   2, 0),
  ('rodas',       'Rodas e pneus',            'wheel',  3, 0),
  ('suspensao',   'Suspensão e componentes',  'fork',   4, 0),
  ('montagem',    'Montagem e upgrades',      'box',    5, 0),
  ('cuidados',    'Lavagem e bike fit',       'drop',   6, 0),
  ('logistica',   'Coleta, entrega e viagem', 'truck',  7, 0);

ALTER TABLE services ADD COLUMN category_id TEXT REFERENCES service_categories(id);

-- Herda a categoria da versão publicada (ou do rascunho, se nunca publicou)
UPDATE services SET category_id = (
  SELECT c.id FROM service_categories c
  WHERE c.id = COALESCE(
    (SELECT json_extract(v.page, '$.category') FROM service_versions v WHERE v.id = services.current_version_id),
    (SELECT json_extract(d.page, '$.category') FROM service_versions d WHERE d.service_id = services.id AND d.published_at IS NULL)
  )
);
UPDATE services SET category_id = 'revisao' WHERE category_id IS NULL;

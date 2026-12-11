-- Bikes, orçamento em itens e histórico do pedido.

-- ---------- Bikes: cada cliente pode ter várias; o pedido aponta para uma.
CREATE TABLE bikes (
  id          TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL DEFAULT 'outra'
              CHECK (kind IN ('urbana', 'mtb', 'speed', 'eletrica', 'infantil', 'outra')),
  brand       TEXT NOT NULL DEFAULT '',
  model       TEXT NOT NULL DEFAULT '',
  rim         TEXT NOT NULL DEFAULT '',                -- "29", "700c", "" = não sabe
  color       TEXT NOT NULL DEFAULT '',
  serial      TEXT NOT NULL DEFAULT '',                -- nº de série (quadro), preenchido pela equipe
  notes       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_bikes_customer ON bikes(customer_id);

ALTER TABLE orders ADD COLUMN bike_id TEXT REFERENCES bikes(id);
-- Cópia da descrição da bike no momento do pedido ("MTB Caloi Explorer aro 29, preta")
ALTER TABLE orders ADD COLUMN bike_label TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_orders_bike ON orders(bike_id, created_at);

-- ---------- Orçamento em itens. Peça ligada ao estoque dá baixa na quantidade.
-- Com itens, orders.total_cents passa a ser a soma deles (o servidor recalcula).
CREATE TABLE order_lines (
  id            TEXT PRIMARY KEY,
  order_id      TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('part', 'labor', 'other')),
  stock_item_id TEXT REFERENCES stock_items(id) ON DELETE SET NULL,
  description   TEXT NOT NULL,
  quantity      INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_cents    INTEGER NOT NULL DEFAULT 0 CHECK (unit_cents >= 0),
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_order_lines_order ON order_lines(order_id, position);
CREATE INDEX idx_order_lines_stock ON order_lines(stock_item_id) WHERE stock_item_id IS NOT NULL;

-- ---------- Histórico: o que aconteceu com o pedido, quando e por quem.
-- type: created | stage | appointment | budget | bike | notes ; data = JSON com o antes/depois
CREATE TABLE order_events (
  id         INTEGER PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  data       TEXT NOT NULL DEFAULT '{}',
  actor      TEXT NOT NULL DEFAULT '',                 -- "cliente", "painel", "sistema" (vira o usuário quando houver login por pessoa)
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_order_events_order ON order_events(order_id, created_at);

-- Pedidos que já existiam ganham o evento de criação
INSERT INTO order_events (order_id, type, data, actor, created_at)
  SELECT id, 'created', '{}', 'cliente', created_at FROM orders;

-- O formulário agora pergunta a bike num passo fixo: tira as perguntas repetidas dos exemplos
-- (só se nenhum pedido usou essas versões)
UPDATE service_versions SET questions =
  '[{"id":"q-problema","type":"long_text","label":"Algum problema específico?","help":"Barulho, freio fraco, marcha pulando…","required":false,"config":{}},{"id":"q-fotos","type":"images","label":"Fotos da bike","help":"Opcional.","required":false,"config":{"max_files":4}}]'
  WHERE id = 'svv-revisao-1' AND NOT EXISTS (SELECT 1 FROM order_items WHERE service_version_id = 'svv-revisao-1');
UPDATE service_versions SET questions =
  '[{"id":"q-qual","type":"single_choice","label":"O que trocar","help":"","required":true,"config":{"choices":["Pneu","Câmara","Pneu e câmara"]}}]'
  WHERE id = 'svv-pneu-1' AND NOT EXISTS (SELECT 1 FROM order_items WHERE service_version_id = 'svv-pneu-1');

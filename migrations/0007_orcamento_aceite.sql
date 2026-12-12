-- Orçamento com aceite do cliente (CDC arts. 39, VI e 40).
--
-- quotes: cada envio do orçamento ao cliente é uma revisão imutável, como as versões de serviço:
-- o que o cliente viu e aprovou não muda depois. Um item novo encontrado durante o serviço
-- vira uma nova revisão (aditivo). Revisões enviadas e não respondidas ficam "superseded"
-- quando sai uma mais nova. "Vencido" e "aprovado em parte" são calculados na leitura.

-- Itens do orçamento: recomendado (o cliente escolhe), procedência da peça (art. 21) e recusado pelo cliente
ALTER TABLE order_lines ADD COLUMN optional INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_lines ADD COLUMN part_origin TEXT NOT NULL DEFAULT ''
  CHECK (part_origin IN ('', 'original', 'compatible', 'customer'));
ALTER TABLE order_lines ADD COLUMN declined INTEGER NOT NULL DEFAULT 0;

-- Link do cliente para acompanhar a OS e responder ao orçamento (/acompanhar?c=<token>).
-- Criado no primeiro envio de orçamento.
ALTER TABLE orders ADD COLUMN access_token TEXT;
CREATE UNIQUE INDEX idx_orders_access_token ON orders(access_token) WHERE access_token IS NOT NULL;

CREATE TABLE quotes (
  id                TEXT PRIMARY KEY,
  order_id          TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  revision          INTEGER NOT NULL,                  -- 1, 2, 3… por pedido
  lines             TEXT NOT NULL,                     -- JSON: retrato dos itens no envio (id, tipo, descrição, qtd, valor, opcional, procedência)
  required_cents    INTEGER NOT NULL,                  -- soma dos itens obrigatórios
  total_cents       INTEGER NOT NULL,                  -- soma de tudo (obrigatórios + opcionais)
  valid_until       INTEGER NOT NULL,                  -- ms; art. 40 §1º: 10 dias por padrão
  starts_on         TEXT NOT NULL DEFAULT '',          -- previsão de início 'AAAA-MM-DD' (art. 40)
  ends_on           TEXT NOT NULL DEFAULT '',          -- previsão de término
  payment_terms     TEXT NOT NULL DEFAULT '',          -- condições de pagamento (art. 40)
  warranty_days     INTEGER NOT NULL DEFAULT 90,       -- garantia do serviço a partir da entrega (art. 26: 90 dias legais)
  notes             TEXT NOT NULL DEFAULT '',          -- observação para o cliente
  status            TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'approved', 'rejected', 'superseded')),
  sent_at           INTEGER NOT NULL,
  responded_at      INTEGER,
  response_channel  TEXT CHECK (response_channel IN ('link', 'whatsapp', 'telefone', 'presencial', 'email')),
  approved_line_ids TEXT,                              -- JSON: ids dos itens aprovados
  approved_cents    INTEGER,
  response_note     TEXT NOT NULL DEFAULT '',          -- motivo da recusa ou observação de quem registrou
  UNIQUE (order_id, revision),
  CHECK (warranty_days >= 0)
);
CREATE INDEX idx_quotes_order ON quotes(order_id, revision);

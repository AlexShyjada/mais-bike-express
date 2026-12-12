-- Etapa 7: fidelização e gestão.
--  * orders.payment (JSON): pagamento da OS. { discount_cents, entries: [{ id, kind: deposit|payment|refund, method, amount_cents, note, at, actor }] }
--    O valor devido é o do orçamento aprovado (ou o total combinado, em pedidos antigos); o saldo é calculado.
--  * follow_ups: o que a equipe já fez com cada lembrete (avisou, adiou, descartou). Os lembretes em si são calculados:
--      revision       → revisão periódica: N meses depois da última entrega da bike, se ela não voltou
--      recommendation → itens sinalizados no checklist (atenção/urgente) ou recusados no orçamento, se a bike não voltou
--      pickup         → bike pronta (ou recusada) esperando retirada há mais de 7 dias
CREATE TABLE follow_ups (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('revision', 'recommendation', 'pickup')),
  status     TEXT NOT NULL CHECK (status IN ('contacted', 'snoozed', 'dismissed')),
  until      INTEGER,                 -- adiado até (snoozed) ou volta a aparecer em (contacted de retirada)
  actor      TEXT NOT NULL DEFAULT 'painel',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_follow_ups_order ON follow_ups(order_id, kind, created_at);
ALTER TABLE orders ADD COLUMN payment TEXT;

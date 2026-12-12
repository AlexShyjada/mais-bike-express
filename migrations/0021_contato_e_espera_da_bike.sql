-- Pedidos que chegam pelo site precisam de análise e de um contato antes de seguir (pedido do Alex),
-- e depois esperam a bike chegar, pela coleta ou trazida pelo cliente.
--   contact        etapa nova no começo: o formulário público põe o pedido aqui;
--                  "Já falei com o cliente" (ficha da OS) leva para "Aguardando a bike"
--   awaiting_bike  o antigo "Novo pedido": esperando a coleta ou o cliente trazer; o cartão diz qual.
--                  A coleta concluída ou o registro de entrada levam para "Bike na oficina".
UPDATE columns SET position = position + 1 WHERE service_id IS NULL;
INSERT OR IGNORE INTO columns (id, name, color, position, role, service_id, created_at) VALUES
  ('col-contato', 'Pelo site · analisar e contatar', 'blue', 0, 'contact', NULL, 0);
UPDATE columns SET role = 'awaiting_bike' WHERE id = 'col-novo' AND role IS NULL;
UPDATE columns SET name = 'Aguardando a bike', color = 'yellow' WHERE id = 'col-novo' AND name = 'Novo pedido';

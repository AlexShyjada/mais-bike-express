-- Um quadro (kanban) por serviço.
--
-- columns.service_id: a qual serviço a etapa pertence. NULL = MODELO: as etapas copiadas
-- para cada serviço novo (e para serviços que ainda não têm quadro, na primeira vez que
-- o painel ou o site precisam dele — ver ensureBoards no Worker).
-- orders.service_id: em que quadro o pedido aparece (o serviço do primeiro item).
-- O id da etapa copiada é "<id da etapa modelo>@<id do serviço>", então copiar de novo não duplica.

ALTER TABLE columns ADD COLUMN service_id TEXT REFERENCES services(id);
DROP INDEX idx_columns_role;
-- Cada papel (orçamento em avaliação, pronto, entregue…) aparece no máximo uma vez por quadro
CREATE UNIQUE INDEX idx_columns_role ON columns(COALESCE(service_id, ''), role) WHERE role IS NOT NULL;
CREATE INDEX idx_columns_service ON columns(service_id, position);

ALTER TABLE orders ADD COLUMN service_id TEXT REFERENCES services(id);
UPDATE orders SET service_id = (SELECT i.service_id FROM order_items i WHERE i.order_id = orders.id ORDER BY i.position LIMIT 1);
CREATE INDEX idx_orders_service ON orders(service_id, column_id, position);

-- Copia o modelo para todos os serviços que já existem
INSERT INTO columns (id, name, color, position, role, service_id, created_at)
  SELECT c.id || '@' || s.id, c.name, c.color, c.position, c.role, s.id, 0
  FROM services s CROSS JOIN columns c
  WHERE c.service_id IS NULL;

-- Coleta tem um fluxo próprio: a bike precisa ser buscada antes e devolvida depois
UPDATE columns SET name = 'Coleta solicitada'            WHERE id = 'col-novo@svc-coleta';
UPDATE columns SET name = 'Coleta confirmada', position = 1 WHERE id = 'col-agendado@svc-coleta';
UPDATE columns SET name = 'Na oficina · orçando', position = 2 WHERE id = 'col-orcando@svc-coleta';
UPDATE columns SET name = 'Pronta · agendar entrega'    WHERE id = 'col-pronto@svc-coleta';

-- Pedidos passam para a etapa equivalente no quadro do seu serviço
UPDATE orders SET column_id = column_id || '@' || service_id
  WHERE service_id IS NOT NULL AND EXISTS (SELECT 1 FROM columns c WHERE c.id = orders.column_id || '@' || orders.service_id);

-- Etapa 3 do roteiro: o fluxo é da OS, não do serviço. Um quadro só para a oficina.
--
-- Antes: cada serviço tinha o seu quadro (columns.service_id), copiado do modelo (service_id NULL).
-- Agora: as etapas com service_id NULL SÃO o quadro da oficina. Os pedidos vão para a etapa do
-- quadro único com o mesmo papel (role); sem papel, pela etapa do modelo de onde a cópia saiu
-- ("<modelo>@<serviço>"), depois pelo nome; sem correspondência, "Novo pedido".
-- orders.service_id continua = serviço principal (1º item); serve de filtro no painel.
--
-- Papéis novos (nomes e cores continuam editáveis; o papel dá o comportamento):
--   received          bike chegou (o checklist de entrada leva o pedido para cá)
--   waiting_customer  esperando o cliente (resposta, peça trazida, retirada)
--   waiting_parts     esperando peça
--   qc                controle de qualidade (teste antes de liberar)
--   declined          orçamento recusado: devolver a bike sem executar (não é cancelado)

INSERT OR IGNORE INTO columns (id, name, color, position, role, service_id, created_at) VALUES
  ('col-recebida',           'Bike na oficina',          'teal',   0, 'received',         NULL, 0),
  ('col-aguardando-cliente', 'Aguardando cliente',       'yellow', 0, 'waiting_customer', NULL, 0),
  ('col-aguardando-peca',    'Aguardando peça',          'orange', 0, 'waiting_parts',    NULL, 0),
  ('col-qualidade',          'Controle de qualidade',    'purple', 0, 'qc',               NULL, 0),
  ('col-recusado',           'Recusado · devolver bike', 'red',    0, 'declined',         NULL, 0);

-- "Montando orçamento" vira a etapa de diagnóstico (só se ninguém renomeou)
UPDATE columns SET name = 'Diagnóstico e orçamento' WHERE id = 'col-orcando' AND name = 'Montando orçamento';
UPDATE columns SET color = 'gray' WHERE id = 'col-cancelado' AND color = 'red';

-- Ordem do caminho da bike; etapas criadas à mão no modelo vão para o fim, na ordem em que estavam
UPDATE columns SET position = CASE id
    WHEN 'col-novo' THEN 0
    WHEN 'col-recebida' THEN 1
    WHEN 'col-orcando' THEN 2
    WHEN 'col-avaliacao' THEN 3
    WHEN 'col-aguardando-cliente' THEN 4
    WHEN 'col-agendado' THEN 5
    WHEN 'col-execucao' THEN 6
    WHEN 'col-aguardando-peca' THEN 7
    WHEN 'col-qualidade' THEN 8
    WHEN 'col-pronto' THEN 9
    WHEN 'col-entregue' THEN 10
    WHEN 'col-recusado' THEN 11
    WHEN 'col-cancelado' THEN 12
    ELSE 100 + position END
  WHERE service_id IS NULL;

-- Pedidos dos quadros por serviço → quadro único
UPDATE orders SET column_id = COALESCE(
    (SELECT g.id FROM columns c JOIN columns g ON g.service_id IS NULL AND g.role = c.role
       WHERE c.id = orders.column_id AND c.service_id IS NOT NULL AND c.role IS NOT NULL),
    (SELECT g.id FROM columns c JOIN columns g ON g.service_id IS NULL AND g.id = substr(c.id, 1, instr(c.id, '@') - 1)
       WHERE c.id = orders.column_id AND c.service_id IS NOT NULL AND instr(c.id, '@') > 0),
    (SELECT g.id FROM columns c JOIN columns g ON g.service_id IS NULL AND lower(g.name) = lower(c.name)
       WHERE c.id = orders.column_id AND c.service_id IS NOT NULL),
    'col-novo')
  WHERE column_id IN (SELECT id FROM columns WHERE service_id IS NOT NULL);

DELETE FROM columns WHERE service_id IS NOT NULL;

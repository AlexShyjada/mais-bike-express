-- Etapa 4: a coleta vira logística da OS (como a bike chega e como volta), não um serviço com fluxo próprio.
--  * orders.logistics (JSON): { arrival: shop|pickup, return: shop|delivery, pickup_address, delivery_address, note }.
--    NULL = cliente traz e retira.
--  * Compromissos de coleta e entrega ficam no item principal da OS. Um item pode ter, ao mesmo tempo,
--    um compromisso vivo de cada tipo (atendimento, coleta, entrega).
--  * O serviço "Coleta de bike" continua existindo: é a página no site e guarda a agenda, a duração e a taxa.
ALTER TABLE orders ADD COLUMN logistics TEXT;

DROP INDEX IF EXISTS idx_appt_active_item;
CREATE UNIQUE INDEX idx_appt_active_item ON appointments(order_item_id, kind)
  WHERE status IN ('requested', 'confirmed', 'in_progress');

-- Pedidos antigos que tinham o serviço de coleta: a logística sai das respostas dele
-- (1º endereço = buscar; 2º endereço = entregar; resposta com "entreguem" = a gente entrega).
UPDATE orders SET logistics = (
  SELECT json_object(
    'arrival', 'pickup',
    'return', CASE WHEN EXISTS (SELECT 1 FROM json_each(i.answers) e WHERE json_extract(e.value, '$.value') LIKE '%entreguem%') THEN 'delivery' ELSE 'shop' END,
    'pickup_address', json((SELECT json_extract(e.value, '$.value') FROM json_each(i.answers) e WHERE json_extract(e.value, '$.type') = 'address' ORDER BY CAST(e.key AS INTEGER) LIMIT 1)),
    'delivery_address', json(CASE WHEN EXISTS (SELECT 1 FROM json_each(i.answers) e WHERE json_extract(e.value, '$.value') LIKE '%entreguem%') THEN COALESCE(
        (SELECT json_extract(e.value, '$.value') FROM json_each(i.answers) e WHERE json_extract(e.value, '$.type') = 'address' ORDER BY CAST(e.key AS INTEGER) LIMIT 1 OFFSET 1),
        (SELECT json_extract(e.value, '$.value') FROM json_each(i.answers) e WHERE json_extract(e.value, '$.type') = 'address' ORDER BY CAST(e.key AS INTEGER) LIMIT 1)
      ) END),
    'note', COALESCE((SELECT json_extract(e.value, '$.value') FROM json_each(i.answers) e WHERE json_extract(e.value, '$.type') = 'long_text' ORDER BY CAST(e.key AS INTEGER) DESC LIMIT 1), '')
  )
  FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
  WHERE i.order_id = orders.id AND v.appointment_kind = 'pickup'
  ORDER BY i.position LIMIT 1
)
WHERE EXISTS (
  SELECT 1 FROM order_items i JOIN service_versions v ON v.id = i.service_version_id
  WHERE i.order_id = orders.id AND v.appointment_kind = 'pickup'
);

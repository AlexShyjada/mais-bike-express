-- Entrada da bike (checklist), entrega e garantia.
--
-- checkin: JSON do checklist de entrada (estado de cada parte, avarias que já existiam, acessórios deixados,
--          relato do cliente). NULL = entrada ainda não registrada. Protege oficina e cliente em caso de dúvida.
-- delivered_at + warranty_until: a garantia do serviço conta da entrega (CDC art. 26: 90 dias para serviço em bem durável).
-- delivery: JSON com quem retirou e observações.
ALTER TABLE orders ADD COLUMN checkin TEXT;
ALTER TABLE orders ADD COLUMN checkin_at INTEGER;
ALTER TABLE orders ADD COLUMN delivered_at INTEGER;
ALTER TABLE orders ADD COLUMN warranty_until INTEGER;
ALTER TABLE orders ADD COLUMN delivery TEXT;

-- Fotos: quem mandou e quando. cliente = formulário; entrada / saida = equipe, no checklist.
ALTER TABLE uploads ADD COLUMN kind TEXT NOT NULL DEFAULT 'cliente' CHECK (kind IN ('cliente', 'entrada', 'saida'));

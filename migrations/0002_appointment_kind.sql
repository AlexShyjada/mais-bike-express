-- Que tipo de compromisso um serviço com agenda cria: 'pickup' (a equipe vai buscar a bike),
-- 'service' (o cliente traz a bike no horário). Antes isso era deduzido do nome do serviço.
ALTER TABLE service_versions ADD COLUMN appointment_kind TEXT NOT NULL DEFAULT 'service'
  CHECK (appointment_kind IN ('service', 'pickup'));
UPDATE service_versions SET appointment_kind = 'pickup' WHERE id = 'svv-coleta-1';

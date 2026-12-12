-- Tira das perguntas extras o que o formulário já pergunta (tipo da bike, marca/modelo da bike, aro,
-- coleta e endereços). Cria uma versão NOVA e publicada de cada serviço afetado; as versões antigas
-- (e os pedidos feitos com elas) ficam como estão. Rascunhos abertos recebem o mesmo ajuste.

-- Perguntas repetidas: pelo texto (vale para qualquer serviço) ou, no serviço de coleta, todas
-- (a coleta virou pergunta fixa do formulário, com endereço pelo CEP).
CREATE TABLE _mig_dup_rule (label TEXT PRIMARY KEY);
INSERT INTO _mig_dup_rule (label) VALUES
  ('tipo de bike'), ('tipo da bike'), ('aro'), ('aro da roda'), ('marca e modelo da bike'),
  ('quer que a gente busque a caixa?');

CREATE TABLE _mig_dedupe AS
SELECT v.id AS old_id, v.service_id,
  (SELECT MAX(version) FROM service_versions x WHERE x.service_id = v.service_id AND x.published_at IS NOT NULL) + 1 AS new_version,
  CASE WHEN v.appointment_kind = 'pickup' THEN '[]' ELSE (
    SELECT COALESCE(json_group_array(json(
      CASE WHEN json_extract(q.value, '$.show_if.question_id') IN (
        SELECT json_extract(r.value, '$.id') FROM json_each(v.questions) r
        WHERE lower(trim(json_extract(r.value, '$.label'))) IN (SELECT label FROM _mig_dup_rule))
      THEN json_remove(q.value, '$.show_if') ELSE q.value END)), '[]')
    FROM json_each(v.questions) q
    WHERE lower(trim(json_extract(q.value, '$.label'))) NOT IN (SELECT label FROM _mig_dup_rule)
  ) END AS questions
FROM services s JOIN service_versions v ON v.id = s.current_version_id
WHERE v.published_at IS NOT NULL
  AND json_array_length(v.questions) > 0
  AND (v.appointment_kind = 'pickup' OR EXISTS (
    SELECT 1 FROM json_each(v.questions) q WHERE lower(trim(json_extract(q.value, '$.label'))) IN (SELECT label FROM _mig_dup_rule)));

-- Rascunho aberto vai para depois da versão nova (continua sendo "a próxima")
UPDATE service_versions SET version = version + 1
WHERE published_at IS NULL AND service_id IN (SELECT service_id FROM _mig_dedupe);

INSERT INTO service_versions (
  id, service_id, version, name, description, price_from_cents, scheduling_mode, calendar_id, duration_min, slot_step_min,
  buffer_min, min_notice_hours, max_days_ahead, questions, published_at, published_by, created_at, appointment_kind, page, report_kind)
SELECT d.service_id || '-v' || d.new_version || '-sem-repetidas', v.service_id, d.new_version, v.name, v.description, v.price_from_cents,
  v.scheduling_mode, v.calendar_id, v.duration_min, v.slot_step_min, v.buffer_min, v.min_notice_hours, v.max_days_ahead,
  d.questions, CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000,
  v.appointment_kind, v.page, v.report_kind
FROM _mig_dedupe d JOIN service_versions v ON v.id = d.old_id;

UPDATE services SET current_version_id = (SELECT d.service_id || '-v' || d.new_version || '-sem-repetidas' FROM _mig_dedupe d WHERE d.service_id = services.id),
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id IN (SELECT service_id FROM _mig_dedupe);

-- Rascunhos: mesmo filtro (a coleta só perde as perguntas)
UPDATE service_versions SET questions = CASE WHEN appointment_kind = 'pickup' THEN '[]' ELSE (
  SELECT COALESCE(json_group_array(json(q.value)), '[]') FROM json_each(service_versions.questions) q
  WHERE lower(trim(json_extract(q.value, '$.label'))) NOT IN (SELECT label FROM _mig_dup_rule)) END
WHERE published_at IS NULL;

DROP TABLE _mig_dedupe;
DROP TABLE _mig_dup_rule;

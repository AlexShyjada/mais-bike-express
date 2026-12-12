-- Etapa 6: relatório de serviço com semáforo e laudo técnico do Diagnóstico.
--  * service_versions.report_kind: o que o cliente recebe ao fim. 'report' = relatório de serviço (checklist com
--    verde/amarelo/vermelho, peças trocadas, recomendações); 'laudo' = laudo técnico formal (serviço de diagnóstico).
--  * orders.diagnosis (JSON): o diagnóstico da oficina, separado do relato do cliente (checkin.customer_report):
--    { findings, tests, cause, recommendation, technician, at, updated_at }
ALTER TABLE service_versions ADD COLUMN report_kind TEXT NOT NULL DEFAULT 'report' CHECK (report_kind IN ('report', 'laudo'));
UPDATE service_versions SET report_kind = 'laudo' WHERE service_id = 'svc-diagnostico-e-orcamento';
ALTER TABLE orders ADD COLUMN diagnosis TEXT;

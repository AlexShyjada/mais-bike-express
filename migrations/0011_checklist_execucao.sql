-- Etapa 5: pacotes e checklist de execução.
-- O "O que inclui" da página do serviço (service_versions.page.includes, versionado e imutável depois de
-- publicado) é o checklist que o mecânico marca. O resultado fica em cada item da OS:
--   order_items.execution (JSON): { tasks: { "<índice>": { status: done|ok|attention|urgent, note } }, updated_at }
-- Tarefa com "atenção" ou "urgente" pode virar item do orçamento (aditivo, nova revisão para o cliente aprovar).
ALTER TABLE order_items ADD COLUMN execution TEXT;

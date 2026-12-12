-- Checklist do mecânico separado do texto do site ("O que está incluso").
-- Cada versão do serviço guarda o seu checklist; começa igual ao "incluso" que ela já usava
-- (o checklist de execução é indexado pela posição, então os pedidos antigos continuam batendo).
ALTER TABLE service_versions ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]';
UPDATE service_versions SET checklist = COALESCE(json_extract(page, '$.includes'), '[]')
WHERE json_type(page, '$.includes') = 'array';

-- Configurações gerais da oficina (chave → JSON)
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Partes conferidas na entrada da bike (antes fixas no código). archived = some do formulário,
-- mas o nome continua para os registros antigos. default_status = como a parte começa marcada.
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('checkin_items', json('[
  {"id":"quadro","label":"Quadro e garfo","hint":"trincas, amassados","default_status":"ok","archived":false},
  {"id":"pintura","label":"Pintura e adesivos","hint":"riscos, descascados","default_status":"ok","archived":false},
  {"id":"rodas","label":"Rodas e pneus","hint":"aro torto, pneu cortado","default_status":"ok","archived":false},
  {"id":"freios","label":"Freios","hint":"","default_status":"ok","archived":false},
  {"id":"transmissao","label":"Câmbio e transmissão","hint":"","default_status":"ok","archived":false},
  {"id":"cockpit","label":"Guidão, manoplas e selim","hint":"","default_status":"ok","archived":false},
  {"id":"suspensao","label":"Suspensão","hint":"","default_status":"ok","archived":false},
  {"id":"eletrica","label":"Bateria e parte elétrica","hint":"","default_status":"na","archived":false}
]'), CAST(strftime('%s', 'now') AS INTEGER) * 1000);

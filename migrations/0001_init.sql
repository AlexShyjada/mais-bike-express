-- =========================================================================
-- Mais Bike — modelo de dados inicial (Cloudflare D1 / SQLite)
--
-- Princípios:
--  1. Serviço muda com o tempo; pedido não. Cada publicação de um serviço vira
--     uma VERSÃO imutável (service_versions). O item do pedido aponta para a
--     versão usada E guarda uma cópia das perguntas + respostas (answers).
--  2. Nada que um pedido usou é apagado: serviços e perguntas são ARQUIVADOS.
--  3. Agendamento é uma propriedade da versão do serviço (requires_scheduling),
--     e cada item agendável ganha um compromisso (appointments) com início e fim.
--  Datas/horas: INTEGER em milissegundos (UTC). Fuso da oficina: America/Sao_Paulo.
--  Dinheiro: INTEGER em centavos.
-- =========================================================================

-- ---------- Equipe (substitui a senha única do Papeloteca)
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,                       -- PBKDF2 (Web Crypto) "iter$salt$hash"
  role          TEXT NOT NULL CHECK (role IN ('owner', 'staff', 'mechanic')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- ---------- Clientes (um por WhatsApp; os dados também ficam copiados no pedido)
CREATE TABLE customers (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL UNIQUE,                   -- só dígitos, com DDI: 5511999998888
  email      TEXT,
  notes      TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- ---------- Catálogo de serviços
-- O "serviço" é a identidade estável (aparece em filtros e relatórios).
-- O conteúdo (nome exibido, preço, perguntas, agendamento) mora nas versões.
CREATE TABLE services (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  position           INTEGER NOT NULL DEFAULT 0,      -- ordem na tela "Escolha o serviço"
  current_version_id TEXT,                            -- versão publicada em uso (NULL = nunca publicado)
  archived_at        INTEGER,                         -- arquivado: some do site, continua nos pedidos
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

-- Versões: published_at NULL = rascunho (no máximo um por serviço).
-- Depois de publicada, a linha nunca mais é alterada.
CREATE TABLE service_versions (
  id                  TEXT PRIMARY KEY,
  service_id          TEXT NOT NULL REFERENCES services(id),
  version             INTEGER NOT NULL,
  name                TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  price_from_cents    INTEGER,                        -- "a partir de"; NULL = sob orçamento
  -- Agendamento
  requires_scheduling INTEGER NOT NULL DEFAULT 0,     -- 1 = cliente escolhe dia e hora ao pedir
  duration_min        INTEGER,                        -- tempo que ocupa da agenda (obrigatório se agendável)
  min_notice_hours    INTEGER NOT NULL DEFAULT 0,     -- antecedência mínima para marcar
  max_days_ahead      INTEGER NOT NULL DEFAULT 30,    -- até quantos dias à frente pode marcar
  -- Perguntas: JSON [{id, type, label, help, required, config, show_if?}]
  -- id da pergunta é estável entre versões (permite comparar respostas ao longo do tempo).
  questions           TEXT NOT NULL DEFAULT '[]',
  published_at        INTEGER,
  published_by        TEXT REFERENCES users(id),
  created_at          INTEGER NOT NULL,
  UNIQUE (service_id, version),
  CHECK (requires_scheduling = 0 OR duration_min > 0)
);
CREATE UNIQUE INDEX idx_service_one_draft ON service_versions(service_id) WHERE published_at IS NULL;

-- ---------- Etapas do quadro (igual ao Papeloteca; role dá comportamento sem depender do nome)
CREATE TABLE columns (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT 'gray',
  position   INTEGER NOT NULL,
  role       TEXT,                                    -- quote_review | approved | scheduled | ready | done | canceled
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_columns_role ON columns(role) WHERE role IS NOT NULL;

-- ---------- Pedidos
CREATE TABLE orders (
  id             TEXT PRIMARY KEY,
  number         INTEGER NOT NULL UNIQUE,             -- nº amigável mostrado ao cliente (#1042)
  customer_id    TEXT NOT NULL REFERENCES customers(id),
  -- cópia dos dados do cliente no momento do pedido
  customer_name  TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  column_id      TEXT NOT NULL REFERENCES columns(id),
  position       REAL NOT NULL,
  title          TEXT NOT NULL,
  notes          TEXT NOT NULL DEFAULT '',            -- anotações internas
  total_cents    INTEGER,                             -- orçamento final (NULL até orçar)
  ip_hash        TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX idx_orders_column ON orders(column_id, position);
CREATE INDEX idx_orders_customer ON orders(customer_id, created_at);
CREATE INDEX idx_orders_ip ON orders(ip_hash, created_at);

-- Um item por serviço escolhido (hoje o site oferece um; o modelo já aceita vários).
CREATE TABLE order_items (
  id                 TEXT PRIMARY KEY,
  order_id           TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  service_id         TEXT NOT NULL REFERENCES services(id),
  service_version_id TEXT NOT NULL REFERENCES service_versions(id),
  service_name       TEXT NOT NULL,                   -- cópia do nome da versão
  position           INTEGER NOT NULL DEFAULT 0,
  -- JSON [{question_id, label, type, choices?, value}] — cópia autossuficiente
  answers            TEXT NOT NULL DEFAULT '[]',
  price_cents        INTEGER,
  created_at         INTEGER NOT NULL
);
CREATE INDEX idx_order_items_order ON order_items(order_id, position);
CREATE INDEX idx_order_items_service ON order_items(service_id, created_at);

-- ---------- Agenda
-- Horário de funcionamento por dia da semana (0 = domingo). Vários turnos por dia são permitidos.
-- capacity = quantos serviços agendados a oficina executa ao mesmo tempo (mecânicos/bancadas).
CREATE TABLE business_hours (
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens_min  INTEGER NOT NULL,                        -- minutos desde 00:00 (480 = 08:00)
  closes_min INTEGER NOT NULL,
  capacity   INTEGER NOT NULL DEFAULT 1 CHECK (capacity > 0),
  PRIMARY KEY (weekday, opens_min),
  CHECK (closes_min > opens_min)
);

-- Exceções por data: feriado (fechado), horário especial ou capacidade reduzida.
CREATE TABLE schedule_exceptions (
  date       TEXT NOT NULL,                           -- 'AAAA-MM-DD' no fuso da oficina
  opens_min  INTEGER,                                 -- NULL = fechado o dia todo
  closes_min INTEGER,
  capacity   INTEGER,
  reason     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (date, opens_min)
);

-- Compromissos. Remarcar = cancelar o atual (status 'rescheduled') e criar outro: o histórico fica.
CREATE TABLE appointments (
  id               TEXT PRIMARY KEY,
  order_item_id    TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  starts_at        INTEGER NOT NULL,
  ends_at          INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested', 'confirmed', 'in_progress', 'done', 'no_show', 'canceled', 'rescheduled')),
  assigned_user_id TEXT REFERENCES users(id),         -- mecânico responsável (opcional)
  notes            TEXT NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
-- Só um compromisso "vivo" por item de pedido
CREATE UNIQUE INDEX idx_appt_active_item ON appointments(order_item_id)
  WHERE status IN ('requested', 'confirmed', 'in_progress');
-- Consulta de ocupação da agenda (sobreposição de horários)
CREATE INDEX idx_appt_time ON appointments(starts_at, ends_at)
  WHERE status IN ('requested', 'confirmed', 'in_progress');
CREATE INDEX idx_appt_user ON appointments(assigned_user_id, starts_at);

-- ---------- Imagens no R2 (fotos da bike etc.). order_id fica NULL até o pedido ser enviado.
CREATE TABLE uploads (
  id           TEXT PRIMARY KEY,
  order_id     TEXT REFERENCES orders(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  filename     TEXT NOT NULL DEFAULT '',
  ip_hash      TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_uploads_order ON uploads(order_id);
CREATE INDEX idx_uploads_orphans ON uploads(created_at) WHERE order_id IS NULL;
CREATE INDEX idx_uploads_ip ON uploads(ip_hash, created_at);

-- ---------- Estoque de peças e ferramentas (igual ao Papeloteca)
CREATE TABLE stock_items (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('supply', 'durable')),
  quantity     INTEGER NOT NULL DEFAULT 0,
  used         INTEGER NOT NULL DEFAULT 0,
  price_cents  INTEGER NOT NULL DEFAULT 0,
  payback_uses INTEGER,
  photo_key    TEXT,
  photo_type   TEXT,
  photo_size   INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX idx_stock_name ON stock_items(name COLLATE NOCASE);

-- =========================================================================
-- Dados iniciais (editáveis no painel)
-- =========================================================================
INSERT INTO columns (id, name, color, position, role, created_at) VALUES
  ('col-novo',      'Novo pedido',             'blue',   0, NULL,           0),
  ('col-orcando',   'Montando orçamento',      'purple', 1, NULL,           0),
  ('col-avaliacao', 'Orçamento em avaliação',  'yellow', 2, 'quote_review', 0),
  ('col-agendado',  'Agendado',                'teal',   3, 'scheduled',    0),
  ('col-execucao',  'Em execução',             'orange', 4, 'approved',     0),
  ('col-pronto',    'Pronta para retirada',    'green',  5, 'ready',        0),
  ('col-entregue',  'Entregue',                'gray',   6, 'done',         0),
  ('col-cancelado', 'Cancelados',              'red',    7, 'canceled',     0);

-- Seg–sex 08:00–18:00 e sáb 08:00–12:00, 2 serviços ao mesmo tempo
INSERT INTO business_hours (weekday, opens_min, closes_min, capacity) VALUES
  (1, 480, 1080, 2), (2, 480, 1080, 2), (3, 480, 1080, 2), (4, 480, 1080, 2), (5, 480, 1080, 2), (6, 480, 720, 2);

-- Dois serviços de exemplo: um agendável e um "deixe a bike na oficina"
INSERT INTO services (id, slug, position, current_version_id, created_at, updated_at) VALUES
  ('svc-revisao', 'revisao-completa', 0, 'svv-revisao-1', 0, 0),
  ('svc-pneu',    'troca-de-pneu',    1, 'svv-pneu-1',    0, 0);

INSERT INTO service_versions (id, service_id, version, name, description, price_from_cents, requires_scheduling, duration_min, min_notice_hours, max_days_ahead, questions, published_at, created_at) VALUES
  ('svv-revisao-1', 'svc-revisao', 1, 'Revisão completa',
   'Limpeza, regulagem de freios e câmbio, lubrificação e checagem geral.', 18000, 1, 120, 24, 30,
   '[{"id":"q-tipo","type":"single_choice","label":"Tipo de bike","help":"","required":true,"config":{"choices":["Speed","MTB","Urbana","Elétrica","Infantil"]}},{"id":"q-ultima","type":"dropdown","label":"Última revisão","help":"","required":false,"config":{"choices":["Menos de 6 meses","6 a 12 meses","Mais de 1 ano","Nunca fiz"]}},{"id":"q-problema","type":"long_text","label":"Algum problema específico?","help":"Barulho, freio fraco, marcha pulando…","required":false,"config":{}},{"id":"q-fotos","type":"images","label":"Fotos da bike","help":"Opcional. Ajuda a gente a se preparar.","required":false,"config":{"max_files":4}}]',
   0, 0),
  ('svv-pneu-1', 'svc-pneu', 1, 'Troca de pneu ou câmara',
   'Deixe a bike na oficina; avisamos quando estiver pronta.', 4000, 0, NULL, 0, 30,
   '[{"id":"q-aro","type":"dropdown","label":"Aro","help":"Está escrito na lateral do pneu.","required":true,"config":{"choices":["16","20","24","26","27,5","29","700c","Não sei"]}},{"id":"q-qual","type":"single_choice","label":"O que trocar","help":"","required":true,"config":{"choices":["Pneu","Câmara","Pneu e câmara"]}},{"id":"q-roda","type":"multiple_choice","label":"Qual roda","help":"","required":true,"config":{"choices":["Dianteira","Traseira"]}}]',
   0, 0);

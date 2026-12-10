-- =========================================================================
-- Mais Bike — modelo de dados inicial (Cloudflare D1 / SQLite)
--
-- Princípios:
--  1. Serviço muda com o tempo; pedido não. Cada publicação de um serviço vira
--     uma VERSÃO imutável (service_versions). O item do pedido aponta para a
--     versão usada E guarda uma cópia das perguntas + respostas (answers).
--  2. Nada que um pedido usou é apagado: serviços e perguntas são ARQUIVADOS.
--  3. Agendamento é uma propriedade da versão do serviço (scheduling_mode) e usa
--     uma AGENDA (calendars): oficina e coleta têm horários próprios. A
--     disponibilidade vem dos PROFISSIONAIS: cada um tem escala (staff_schedules)
--     e folgas (staff_time_off), e cada compromisso (appointments) é de um
--     profissional. Um horário está livre se algum profissional da agenda está de
--     escala e sem compromisso que se sobreponha a ele.
--  4. Perguntas podem ser condicionais (show_if) e há o tipo "address" (endereço
--     estruturado: rua/nº/complemento, bairro, ponto de referência).
--  Datas/horas: INTEGER em milissegundos (UTC). Fuso da oficina: America/Bahia (Salvador).
--  Dinheiro: INTEGER em centavos.
-- =========================================================================

-- ---------- Equipe e profissionais (substitui a senha única do Papeloteca)
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,                                -- PBKDF2 "iter$salt$hash"; NULL = profissional sem acesso ao sistema
  role          TEXT NOT NULL CHECK (role IN ('owner', 'staff', 'mechanic', 'courier')), -- courier = faz coletas/entregas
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

-- ---------- Agendas: cada uma tem expediente e profissionais próprios
CREATE TABLE calendars (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,                           -- "Oficina", "Coleta e entrega"
  created_at INTEGER NOT NULL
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
  --   none = sem agenda (deixa a bike na oficina)
  --   slot = cliente escolhe dia e hora entre os horários livres; o compromisso ocupa
  --          duration_min (+ buffer_min) de um profissional da agenda.
  --          Ex.: coleta com duration 120 e step 30: quem marca 8h bloqueia 8h30, 9h e 9h30
  --          daquele profissional (os mesmos horários seguem livres se houver outro).
  scheduling_mode     TEXT NOT NULL DEFAULT 'none' CHECK (scheduling_mode IN ('none', 'slot')),
  calendar_id         TEXT REFERENCES calendars(id),  -- qual agenda (e quais profissionais) o serviço usa
  duration_min        INTEGER,                        -- quanto tempo o profissional fica ocupado
  slot_step_min       INTEGER NOT NULL DEFAULT 30,    -- de quanto em quanto tempo os horários aparecem
  buffer_min          INTEGER NOT NULL DEFAULT 0,     -- folga depois (ex.: deslocamento até a próxima coleta)
  min_notice_hours    INTEGER NOT NULL DEFAULT 0,     -- antecedência mínima para marcar
  max_days_ahead      INTEGER NOT NULL DEFAULT 30,    -- até quantos dias à frente pode marcar
  -- Perguntas: JSON [{id, type, label, help, required, config, show_if?}]
  --   show_if = {"question_id": "q-mesmo", "equals": ["Não"]} → só aparece (e só é obrigatória) nesse caso
  --   Encadeia: se a pergunta de referência está oculta, esta também fica oculta
  --   (ex.: retira na oficina? Não → mesmo endereço? Não → endereço de entrega).
  -- id da pergunta é estável entre versões (permite comparar respostas ao longo do tempo).
  questions           TEXT NOT NULL DEFAULT '[]',
  published_at        INTEGER,
  published_by        TEXT REFERENCES users(id),
  created_at          INTEGER NOT NULL,
  UNIQUE (service_id, version),
  CHECK (scheduling_mode = 'none' OR (calendar_id IS NOT NULL AND duration_min > 0)),
  CHECK (slot_step_min > 0 AND buffer_min >= 0)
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
-- Expediente de cada agenda por dia da semana (0 = domingo): limita os horários mostrados
-- ao cliente. Vários turnos por dia são permitidos (ex.: 8h–12h e 13h–18h).
CREATE TABLE business_hours (
  calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens_min   INTEGER NOT NULL,                       -- minutos desde 00:00 (480 = 08:00)
  closes_min  INTEGER NOT NULL,
  PRIMARY KEY (calendar_id, weekday, opens_min),
  CHECK (closes_min > opens_min)
);

-- Escala: em que agenda, dias e horários cada profissional trabalha.
-- A "capacidade" de um horário é quantos profissionais de escala estão livres nele.
CREATE TABLE staff_schedules (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  starts_min  INTEGER NOT NULL,
  ends_min    INTEGER NOT NULL,
  PRIMARY KEY (user_id, calendar_id, weekday, starts_min),
  CHECK (ends_min > starts_min)
);
CREATE INDEX idx_staff_sched_cal ON staff_schedules(calendar_id, weekday);

-- Folgas, férias, consulta médica…: o profissional some da agenda nesse intervalo.
CREATE TABLE staff_time_off (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  starts_at INTEGER NOT NULL,
  ends_at   INTEGER NOT NULL,
  reason    TEXT NOT NULL DEFAULT '',
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_time_off_user ON staff_time_off(user_id, starts_at);

-- Exceções por data: feriado (fechado) ou horário especial da agenda inteira.
CREATE TABLE schedule_exceptions (
  id          TEXT PRIMARY KEY,
  calendar_id TEXT REFERENCES calendars(id) ON DELETE CASCADE, -- NULL = vale para todas as agendas (feriado)
  date        TEXT NOT NULL,                          -- 'AAAA-MM-DD' no fuso da oficina
  opens_min   INTEGER,                                -- NULL = fechado o dia todo
  closes_min  INTEGER,
  reason      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_exceptions_date ON schedule_exceptions(date, calendar_id);

-- Compromissos. Remarcar = marcar o atual como 'rescheduled' e criar outro: o histórico fica.
-- Coleta gera dois ao longo do tempo no mesmo item: pickup (ao pedir) e, depois de concluído, delivery.
CREATE TABLE appointments (
  id               TEXT PRIMARY KEY,
  order_item_id    TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  calendar_id      TEXT NOT NULL REFERENCES calendars(id),
  kind             TEXT NOT NULL DEFAULT 'service' CHECK (kind IN ('service', 'pickup', 'delivery')),
                   -- pickup = buscar a bike; delivery = devolver (marcada pela equipe quando a bike fica pronta)
  starts_at        INTEGER NOT NULL,
  ends_at          INTEGER NOT NULL,                  -- starts_at + duration_min + buffer_min
  status           TEXT NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested', 'confirmed', 'in_progress', 'done', 'no_show', 'canceled', 'rescheduled')),
  user_id          TEXT NOT NULL REFERENCES users(id), -- profissional que fica ocupado (escolhido pelo sistema; a equipe pode trocar)
  notes            TEXT NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
-- Só um compromisso "vivo" por item de pedido
CREATE UNIQUE INDEX idx_appt_active_item ON appointments(order_item_id)
  WHERE status IN ('requested', 'confirmed', 'in_progress');
-- Ocupação de cada profissional (checagem de sobreposição ao marcar).
-- Marcar é UMA instrução condicional (INSERT … SELECT … WHERE NOT EXISTS sobreposição do mesmo
-- profissional), então dois clientes não conseguem pegar o mesmo horário ao mesmo tempo.
CREATE INDEX idx_appt_user_time ON appointments(user_id, starts_at, ends_at)
  WHERE status IN ('requested', 'confirmed', 'in_progress');
CREATE INDEX idx_appt_calendar ON appointments(calendar_id, starts_at);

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

INSERT INTO calendars (id, name, created_at) VALUES
  ('cal-oficina', 'Oficina',          0),
  ('cal-coleta',  'Coleta e entrega', 0);

-- Expediente (valores de exemplo, editáveis no sistema)
INSERT INTO business_hours (calendar_id, weekday, opens_min, closes_min) VALUES
  ('cal-oficina', 1, 480, 1080), ('cal-oficina', 2, 480, 1080), ('cal-oficina', 3, 480, 1080),
  ('cal-oficina', 4, 480, 1080), ('cal-oficina', 5, 480, 1080), ('cal-oficina', 6, 480, 720),
  ('cal-coleta',  1, 480, 1080), ('cal-coleta',  2, 480, 1080), ('cal-coleta',  3, 480, 1080),
  ('cal-coleta',  4, 480, 1080), ('cal-coleta',  5, 480, 1080), ('cal-coleta',  6, 480, 720);

-- Profissionais de exemplo, sem acesso ao sistema (trocar pelos reais)
INSERT INTO users (id, name, email, password_hash, role, active, created_at, updated_at) VALUES
  ('usr-coleta-1', 'Coletor 1',  'coletor1@exemplo.invalid',  NULL, 'courier',  1, 0, 0),
  ('usr-coleta-2', 'Coletor 2',  'coletor2@exemplo.invalid',  NULL, 'courier',  1, 0, 0),
  ('usr-mecanico', 'Mecânico 1', 'mecanico1@exemplo.invalid', NULL, 'mechanic', 1, 0, 0);

-- Escala: coletor 1 seg–sáb de manhã e seg–sex à tarde; coletor 2 só à tarde; mecânico no expediente da oficina
INSERT INTO staff_schedules (user_id, calendar_id, weekday, starts_min, ends_min) VALUES
  ('usr-coleta-1', 'cal-coleta', 1, 480, 1080), ('usr-coleta-1', 'cal-coleta', 2, 480, 1080), ('usr-coleta-1', 'cal-coleta', 3, 480, 1080),
  ('usr-coleta-1', 'cal-coleta', 4, 480, 1080), ('usr-coleta-1', 'cal-coleta', 5, 480, 1080), ('usr-coleta-1', 'cal-coleta', 6, 480, 720),
  ('usr-coleta-2', 'cal-coleta', 1, 780, 1080), ('usr-coleta-2', 'cal-coleta', 2, 780, 1080), ('usr-coleta-2', 'cal-coleta', 3, 780, 1080),
  ('usr-coleta-2', 'cal-coleta', 4, 780, 1080), ('usr-coleta-2', 'cal-coleta', 5, 780, 1080),
  ('usr-mecanico', 'cal-oficina', 1, 480, 1080), ('usr-mecanico', 'cal-oficina', 2, 480, 1080), ('usr-mecanico', 'cal-oficina', 3, 480, 1080),
  ('usr-mecanico', 'cal-oficina', 4, 480, 1080), ('usr-mecanico', 'cal-oficina', 5, 480, 1080), ('usr-mecanico', 'cal-oficina', 6, 480, 720);

-- Serviço real: "Coleta de bike" (formulário da Mais Bike SSA). Nome e telefone vêm do passo
-- "Seus dados"; data e horário vêm do passo "Escolha o horário", que só mostra horários com
-- algum coletor livre. Cada coleta ocupa o coletor por 2h (horários de 30 em 30 min).
-- Os outros dois serviços são exemplos para testar os modos slot e none.
INSERT INTO services (id, slug, position, current_version_id, created_at, updated_at) VALUES
  ('svc-coleta',  'coleta-de-bike',   0, 'svv-coleta-1',  0, 0),
  ('svc-revisao', 'revisao-completa', 1, 'svv-revisao-1', 0, 0),
  ('svc-pneu',    'troca-de-pneu',    2, 'svv-pneu-1',    0, 0);

INSERT INTO service_versions (id, service_id, version, name, description, price_from_cents, scheduling_mode, calendar_id, duration_min, slot_step_min, buffer_min, min_notice_hours, max_days_ahead, questions, published_at, created_at) VALUES
  ('svv-coleta-1', 'svc-coleta', 1, 'Coleta de bike',
   'A gente busca a bike no seu endereço e devolve quando o serviço terminar.', NULL, 'slot', 'cal-coleta', 120, 30, 0, 12, 30,
   '[{"id":"q-coleta-end","type":"address","label":"Endereço de coleta","help":"Rua, número e complemento; bairro; ponto de referência.","required":true,"config":{}},{"id":"q-retira","type":"single_choice","label":"Você vai retirar a bike na oficina?","help":"Se sim, a gente só busca; a devolução é no balcão.","required":true,"config":{"choices":["Sim, retiro na oficina","Não, quero que entreguem"]}},{"id":"q-mesmo-end","type":"single_choice","label":"O endereço de entrega é o mesmo?","help":"","required":true,"config":{"choices":["Sim","Não"]},"show_if":{"question_id":"q-retira","equals":["Não, quero que entreguem"]}},{"id":"q-entrega-end","type":"address","label":"Endereço de entrega","help":"","required":true,"config":{},"show_if":{"question_id":"q-mesmo-end","equals":["Não"]}},{"id":"q-obs","type":"long_text","label":"Observações importantes","help":"Portaria, horário de quem recebe, detalhes da bike…","required":false,"config":{}}]',
   0, 0),
  ('svv-revisao-1', 'svc-revisao', 1, 'Revisão completa',
   'Limpeza, regulagem de freios e câmbio, lubrificação e checagem geral.', 18000, 'slot', 'cal-oficina', 120, 30, 0, 24, 30,
   '[{"id":"q-tipo","type":"single_choice","label":"Tipo de bike","help":"","required":true,"config":{"choices":["Speed","MTB","Urbana","Elétrica","Infantil"]}},{"id":"q-problema","type":"long_text","label":"Algum problema específico?","help":"Barulho, freio fraco, marcha pulando…","required":false,"config":{}},{"id":"q-fotos","type":"images","label":"Fotos da bike","help":"Opcional.","required":false,"config":{"max_files":4}}]',
   0, 0),
  ('svv-pneu-1', 'svc-pneu', 1, 'Troca de pneu ou câmara',
   'Deixe a bike na oficina; avisamos quando estiver pronta.', 4000, 'none', NULL, NULL, 30, 0, 0, 30,
   '[{"id":"q-aro","type":"dropdown","label":"Aro","help":"Está escrito na lateral do pneu.","required":true,"config":{"choices":["16","20","24","26","27,5","29","700c","Não sei"]}},{"id":"q-qual","type":"single_choice","label":"O que trocar","help":"","required":true,"config":{"choices":["Pneu","Câmara","Pneu e câmara"]}}]',
   0, 0);

-- Tipo de bike "Outra": o cliente escreve qual (ex.: "Dobrável", "Cargo"). Vazio nos demais tipos.
ALTER TABLE bikes ADD COLUMN kind_other TEXT NOT NULL DEFAULT '';

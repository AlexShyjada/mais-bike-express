# Mais Bike — site e sistema da oficina

Um projeto, dois apps, 100% na Cloudflare (base reaproveitada do Papeloteca):

- **Site público** (`/`): HTML estático, leve e indexável. Mostra os serviços (o primeiro é a **Coleta de bike**, a partir do formulário real da Mais Bike SSA) e, na próxima etapa, o formulário de pedido em passos.
- **Sistema** (`/painel`): app React instalável (PWA) para a equipe acompanhar pedidos, agenda, estoque e etapas.

> Estado atual: base da plataforma, identidade **provisória** (verde) e o **modelo de dados** completo. O quadro de pedidos, o formulário em etapas, o catálogo de serviços e a agenda vêm nos próximos PRs.

## Stack

- **Front-end:** React 19 + TypeScript, Vite, React Router 7, TanStack Query, CSS Modules.
- **API:** Hono + Zod (mensagens em pt-BR) num Cloudflare Worker.
- **Dados:** D1 (SQLite) e R2 (fotos).

| Pasta | O quê |
|---|---|
| `index.html` + `src/site/` | Site público |
| `painel.html` + `src/client/admin/` | Sistema (rotas em `/painel/*`) |
| `src/client/ui/`, `src/client/styles/` | Design system (tokens + componentes) compartilhado |
| `src/worker/` | API, autenticação, arquivos, cron |
| `src/shared/` | Tipos e regras usados pelo front e pela API |
| `migrations/` | Banco D1 |

## Modelo de dados

Tudo em [`migrations/0001_init.sql`](migrations/0001_init.sql), comentado. Ideias principais:

1. **Serviços versionados.** `services` é a identidade estável; `service_versions` guarda nome, preço, perguntas (JSON) e regras de agendamento. Publicar cria uma versão nova e imutável (um rascunho por vez).
2. **Pedidos não quebram.** Cada `order_items` aponta para a versão usada e guarda uma cópia das perguntas com as respostas. Serviços e perguntas que saem são arquivados, não apagados.
3. **Agendamento por profissional.** Cada versão do serviço diz se é agendável (`scheduling_mode` = `none` ou `slot`), em qual agenda (`calendars`: Oficina, Coleta e entrega), quanto tempo ocupa (`duration_min`), de quanto em quanto os horários aparecem (`slot_step_min`) e a folga depois (`buffer_min`). A disponibilidade vem dos profissionais: escala (`staff_schedules`), folgas (`staff_time_off`) e compromissos (`appointments`, sempre de um profissional). Um horário aparece livre se algum profissional da agenda está de escala e sem compromisso sobreposto. Ex.: coleta de 2h em horários de 30 min: quem marca 8h bloqueia 8h30, 9h e 9h30 daquele coletor; se houver outro coletor livre, esses horários continuam disponíveis. A regra está em [`src/shared/availability.ts`](src/shared/availability.ts). Expediente da agenda em `business_hours`, feriados em `schedule_exceptions`.
4. **Perguntas condicionais e endereço.** `show_if` mostra uma pergunta só quando outra tem certa resposta e encadeia (na coleta: "Você vai retirar a bike na oficina?" = Não → "O endereço de entrega é o mesmo?" = Não → "Endereço de entrega"). O tipo `address` guarda rua/nº/complemento, bairro e ponto de referência separados, para agrupar coletas por bairro.
5. **Equipe com papéis** (`users`: dono, atendente, mecânico) e **clientes** únicos por WhatsApp, com os dados copiados em cada pedido.

Horários em milissegundos UTC (fuso da oficina: America/Bahia); dinheiro em centavos.

## Rodar localmente

```bash
npm install
cp .dev.vars.example .dev.vars   # defina ADMIN_PASSWORD
npm run db:migrate:local
npm run dev                      # site: http://localhost:5173  · sistema: /painel
npm run typecheck
```

## Publicar na conta Cloudflare do dono da Mais Bike (Workers Builds)

O repositório **não tem id de conta nem credencial**. O deploy é feito pelo **Workers Builds**, conectado no painel da conta do dono: cada merge na `main` vai para o ar sozinho.

1. **Banco D1:** *Storage & Databases → D1 → Create*, nome `mais-bike`. Copie o **Database ID** para `database_id` em `wrangler.jsonc` (o ID não é segredo).
2. **Bucket R2:** *R2 → Create bucket*, nome `mais-bike-uploads`.
3. **Worker:** *Workers & Pages → Create → Import a repository*, escolha `mais-bike-express`, branch `main`, nome do projeto **`mais-bike`** (igual ao `name` do `wrangler.jsonc`).
   - Build command: `npm run build`
   - Deploy command: `npm run deploy:ci` (aplica as migrações do D1 e publica)
4. **Permissão de D1 no token de build:** o token criado pelo Workers Builds não inclui D1. Em *My Profile → API Tokens*, edite o token do Workers Builds e adicione *Account → D1 → Edit*.
5. **Segredos:** no Worker, *Settings → Variables and Secrets*, adicione como **Secret** `ADMIN_PASSWORD` e `SESSION_SECRET` (string aleatória longa).
6. Opcional: ligue o domínio da oficina em *Settings → Domains & Routes*.

Para publicar do próprio computador: `npx wrangler login` com a conta do dono e `npm run build && npm run deploy:ci`.

## Design system

Herdado do Papeloteca: tokens em `src/client/styles/tokens.css` (marca → papéis de cor M3 → componentes), modo escuro, componentes acessíveis em `src/client/ui/`. Mobile first com Material Design 3 no celular.

Pendências de design: identidade definitiva (cor, fonte, ícones), linguagem do desktop do sistema (hoje herdada do Airbnb; proposta: densidade do Atlassian) e adaptações à Apple HIG no iOS.

## Segurança (herdada)

Cookie de sessão `HttpOnly; Secure; SameSite=Strict` com HMAC, verificação de origem, limite por IP, imagens privadas com `nosniff` e CSP. O login ainda é por senha única; o próximo passo é usar a tabela `users`.

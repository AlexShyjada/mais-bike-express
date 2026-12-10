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
3. **Agendamento por serviço.** Cada versão diz o modo (`scheduling_mode`): `none` (deixa a bike na oficina), `slot` (hora exata, ocupa `duration_min` da bancada) ou `window` (dia + período, como a coleta). Há uma agenda por tipo de trabalho (`calendars`: Oficina e Coleta e entrega), cada uma com turnos e capacidade em `business_hours`, feriados em `schedule_exceptions` e compromissos em `appointments` (`service`, `pickup` ou `delivery`; um ativo por item; remarcar preserva o histórico).
4. **Perguntas condicionais e endereço.** `show_if` mostra uma pergunta só quando outra tem certa resposta (ex.: "Endereço de entrega" só se "O endereço de entrega é o mesmo?" = Não). O tipo `address` guarda rua/nº/complemento, bairro e ponto de referência separados, para agrupar coletas por bairro.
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

## Publicar na conta Cloudflare do dono da Mais Bike

O repositório **não tem id de conta nem credencial**. Quem publica entra com a conta Cloudflare da Mais Bike:

```bash
npx wrangler login                          # com a conta do dono (ou um membro convidado por ele)
npx wrangler d1 create mais-bike            # copie o database_id para wrangler.jsonc
npx wrangler r2 bucket create mais-bike-uploads
npm run db:migrate:remote
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET      # string aleatória longa
npm run deploy
```

Para publicar por CI, use `CLOUDFLARE_ACCOUNT_ID` e um `CLOUDFLARE_API_TOKEN` criado pelo dono, guardados como segredos do CI. Depois, ligue o domínio da oficina em *Workers → Settings → Domains & Routes*.

## Design system

Herdado do Papeloteca: tokens em `src/client/styles/tokens.css` (marca → papéis de cor M3 → componentes), modo escuro, componentes acessíveis em `src/client/ui/`. Mobile first com Material Design 3 no celular.

Pendências de design: identidade definitiva (cor, fonte, ícones), linguagem do desktop do sistema (hoje herdada do Airbnb; proposta: densidade do Atlassian) e adaptações à Apple HIG no iOS.

## Segurança (herdada)

Cookie de sessão `HttpOnly; Secure; SameSite=Strict` com HMAC, verificação de origem, limite por IP, imagens privadas com `nosniff` e CSP. O login ainda é por senha única; o próximo passo é usar a tabela `users`.

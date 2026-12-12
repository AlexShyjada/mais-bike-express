# Mais Bike — site e sistema da oficina

Um projeto, dois apps, 100% na Cloudflare (base reaproveitada do Papeloteca):

- **Site público** (`/`): HTML estático, leve e indexável. Mostra os serviços (o primeiro é a **Coleta de bike**, a partir do formulário real da Mais Bike SSA) e, na próxima etapa, o formulário de pedido em passos.
- **Sistema** (`/painel`): app React instalável (PWA) para a equipe acompanhar pedidos, agenda, estoque e etapas.

> Estado atual: base da plataforma, identidade **provisória** (verde) e o **modelo de dados** completo. O quadro de pedidos, o formulário em etapas, o catálogo de serviços e a agenda vêm nos próximos PRs.

## Stack

- **Front-end:** React 19 + TypeScript, Vite, React Router 7, TanStack Query, CSS Modules.
- **API:** Hono + Zod (mensagens em pt-BR) num Cloudflare Worker.
- **Dados:** D1 (SQLite). Fotos: Cloudinary se o secret `CLOUDINARY_URL` existir; senão R2; senão no próprio D1.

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
6. **Orçamento com aceite do cliente** ([`0007_orcamento_aceite.sql`](migrations/0007_orcamento_aceite.sql), CDC arts. 39 VI e 40). Cada envio do orçamento é uma revisão imutável em `quotes`: itens (peça com procedência, mão de obra), previsão de início e término, pagamento, validade (10 dias por padrão) e garantia. O cliente abre `/acompanhar?c=<token>`, marca os itens recomendados que quer e aprova ou recusa; a resposta fica gravada com data e canal. Resposta dada por WhatsApp ou telefone é registrada no painel. Item novo encontrado no serviço = nova revisão (aditivo). Recusar não cancela o pedido: a bike ainda precisa voltar ao cliente.
7. **Entrada, entrega e garantia** ([`0008_entrada_entrega_garantia.sql`](migrations/0008_entrada_entrega_garantia.sql), CDC art. 26). `orders.checkin` guarda o checklist de entrada (estado de cada parte, avarias que já existiam, acessórios deixados, relato do cliente); `uploads.kind` separa fotos do cliente das fotos da equipe (entrada e saída). `orders.delivery` guarda quem retirou e a garantia; `delivered_at` e `warranty_until` ficam em colunas para consulta. Mover para "Entregue" pelo quadro também registra a entrega com a garantia padrão (a do orçamento aprovado, senão 90 dias). Comprovante de entrada e ordem de serviço saem em HTML para imprimir ou salvar em PDF (`/api/orders/:id/documento`, e a versão do cliente sem fotos em `/api/public/os/:token/documento`).
8. **Um quadro só para a oficina** ([`0009_quadro_unico.sql`](migrations/0009_quadro_unico.sql)). O fluxo é da OS, não do serviço: as etapas são as linhas de `columns` com `service_id` NULL, e os quadros por serviço foram fundidos nele pelo papel (`role`). Papéis novos: `received` (a entrada leva para cá), `waiting_customer`, `waiting_parts` (e-mail), `qc` e `declined` (orçamento recusado: devolver sem executar, garantia 0). Etapa com papel pode ser renomeada, não excluída. Uma OS pode ter vários serviços (`order_items`): o cliente escolhe serviços a mais no formulário (só os sem horário próprio) e a oficina acrescenta outros na ficha. No painel, as abas por serviço viraram filtros do quadro.
9. **Coleta e entrega como logística da OS** ([`0010_logistica.sql`](migrations/0010_logistica.sql)). `orders.logistics` guarda como a bike chega (`shop` cliente traz, `pickup` a gente busca) e como volta (`shop` cliente retira, `delivery` a gente entrega), com os endereços e um recado. A Coleta deixou de ser um serviço da lista do formulário: virou a etapa "Chegada e volta", e o serviço publicado com `appointment_kind = pickup` só configura a agenda dos coletores, a duração e a taxa (e continua como página no site). Coleta e entrega são `appointments` (`pickup`/`delivery`) no item principal; um item pode ter um compromisso vivo de cada tipo. Coleta concluída leva a OS para "Bike na oficina"; entrega concluída registra a entrega com garantia e leva para "Entregue". Pedidos antigos com o serviço Coleta ganham a logística a partir das respostas dele.
10. **Checklist de execução** ([`0011_checklist_execucao.sql`](migrations/0011_checklist_execucao.sql)). O "O que está incluso" da página do serviço (`service_versions.page.includes`, imutável depois de publicado) é o checklist que o mecânico marca em cada item da OS. O resultado fica em `order_items.execution`: cada tarefa (pela posição na lista) com Feito, OK, Atenção ou Urgente e uma nota. Atenção/Urgente pode virar item do orçamento (recomendado ou obrigatório) e seguir como aditivo: nova revisão para o cliente aprovar. O cartão do quadro mostra o progresso, e com tudo marcado a ficha oferece mover para "Controle de qualidade".
11. **Relatório com semáforo e laudo técnico** ([`0012_relatorio_laudo.sql`](migrations/0012_relatorio_laudo.sql)). Todo serviço com checklist gera o relatório de serviço (`documento?tipo=relatorio`): cada tarefa em verde (feito/OK), amarelo (atenção) ou vermelho (urgente), o que foi feito no orçamento aprovado e as recomendações para a próxima visita (tarefas sinalizadas e itens recusados). O cliente vê o resumo do semáforo e o link no `/acompanhar`. Serviços cuja versão tem `report_kind = laudo` (o Diagnóstico) ganham o bloco "Laudo técnico" na ficha: constatação, testes, causa provável, recomendação e técnico, em `orders.diagnosis`; o laudo (`tipo=laudo`) junta o relato do cliente da entrada e é assinado pelo técnico. O tipo de entrega se escolhe em Serviço › Configurações.
12. **Fidelização e gestão** ([`0013_fidelizacao.sql`](migrations/0013_fidelizacao.sql)). Pagamento da OS em `orders.payment` (desconto e lançamentos de sinal, pagamento e devolução); o valor devido é o do orçamento aprovado e o saldo e a situação (a receber, pago em parte, pago) são calculados. A ficha mostra as visitas anteriores da bike com o que ficou recomendado ou recusado. Os lembretes (`GET /api/follow-ups`) são calculados das OS: bike pronta parada há 7 dias, recomendações pendentes (urgente 7 dias e atenção 60 dias depois da entrega, se a bike não voltou) e revisão periódica (6 meses); `follow_ups` só guarda o que a equipe fez (avisou, adiou, descartou). Intervalos em `FOLLOW_UP_DEFAULTS`. Métricas em `GET /api/metrics?dias=`: pedidos, entregas, aprovação de orçamentos, ticket médio, recebido, a receber, tempo na oficina e em cada etapa (eventos de etapa passam a guardar `to_id`).

Horários em milissegundos UTC (fuso da oficina: America/Bahia); dinheiro em centavos.

## Rodar localmente

```bash
npm install
cp .dev.vars.example .dev.vars   # defina ADMIN_PASSWORD (senha de instalação)
npm run db:migrate:local
npm run dev                      # site: http://localhost:5173  · sistema: /painel
npm run typecheck
```

## Publicar na conta Cloudflare do dono da Mais Bike (GitHub Actions)

O repositório **não tem id de conta nem credencial**. O deploy roda no GitHub Actions (`.github/workflows/deploy.yml` → `scripts/deploy.mjs`) e só precisa de um **API token** da conta do dono. A cada merge na `main` ele:

- descobre a conta pelo token;
- cria o D1 `mais-bike` e o bucket R2 `mais-bike-uploads` se faltarem;
- aplica as migrações, faz o build e publica o Worker `mais-bike`;
- gera o `SESSION_SECRET` uma vez e grava o `ADMIN_PASSWORD`.

Pode rodar quantas vezes quiser: o que já existe é reaproveitado.

### 1. Criar o token (Cloudflare)
*My Profile → API Tokens → Create Token → Create Custom Token*:

| Tipo | Permissão | Nível |
|---|---|---|
| Account | Workers Scripts | Edit |
| Account | D1 | Edit |
| Account | Workers R2 Storage | Edit |
| Account | Account Settings | Read |
| Zone | Workers Routes | Edit (só com domínio próprio) |
| Zone | DNS | Edit (só com domínio próprio) |

- **Account Resources:** só a conta da Mais Bike.
- **Zone Resources:** só o domínio da oficina.

### 2. Guardar no GitHub
No repositório, abra *Settings → Secrets and variables → Actions → New repository secret*:
- `CLOUDFLARE_API_TOKEN`: o token. Nunca cole em chat, issue ou código.
- `ADMIN_PASSWORD`: a senha de instalação do painel. Só serve no primeiro acesso, para criar a conta de Adm Master (plataforma); depois cada pessoa entra com e-mail e senha própria. Funcionários, convites e redefinição de senha ficam na aba Equipe (Adm Master e dono(a) da oficina).
- `CLOUDFLARE_ACCOUNT_ID` (opcional): só se o token enxergar mais de uma conta.
- `BREVO_API_KEY` (opcional): e-mails. Ver [E-mails (Brevo)](#e-mails-brevo).

### 3. Publicar
- Faça merge na `main`, ou abra *Actions → Deploy → Run workflow*.
- O log termina com o endereço no ar.
- O domínio próprio fica em `CUSTOM_DOMAIN`, no workflow, e precisa estar na mesma conta Cloudflare.

Se a conta nunca usou Workers, abra uma vez *Workers & Pages* no painel para criar o subdomínio `*.workers.dev`.

### Plano gratuito
Tudo roda no plano Free da Cloudflare. Os limites que importam aqui:

| Serviço | Limite no plano Free |
|---|---|
| Worker | 100 mil requisições por dia, 10 ms de CPU por requisição |
| D1 | 500 MB por banco |
| R2 | 10 GB de fotos por mês |
| Cron | 5 por conta (usamos 1) |

**Fotos na Cloudinary (recomendado, sem cartão).** Crie uma conta grátis em cloudinary.com, copie a *API environment variable* (`cloudinary://…`) do painel e salve como secret `CLOUDINARY_URL` no GitHub. O próximo deploy passa a mandar as fotos novas para lá, como privadas (só o painel logado vê). O plano grátis dá 25 créditos por mês (1 crédito = 1 GB guardado ou 1 GB visualizado). O painel avisa quando o uso passa de 80% e quando enche; cheio, o formulário pede para o cliente seguir sem foto.

O **R2 é opcional.** Para ativá-lo é preciso abrir *R2 Object Storage* no painel, e a Cloudflare pede um cartão mesmo para o uso gratuito. Sem R2, o deploy segue e as fotos ficam numa tabela do D1 (`files`). O navegador comprime cada foto para ~200–400 KB, então cabem alguns milhares sem apertar os 500 MB, e o limite por foto passa a ser 1,9 MB. Se o R2 for ativado depois, as fotos novas vão para ele e as antigas continuam abrindo.

Do próprio computador: `CLOUDFLARE_API_TOKEN=... ADMIN_PASSWORD=... npm run deploy:ci`.

## E-mails (Brevo)
O sistema manda e-mail pela API do **Brevo**: plano grátis com 300 e-mails por dia, sem cartão. Sem configurar, tudo funciona igual, só não sai e-mail.

| Quando | Para quem |
|---|---|
| Pedido enviado pelo site | Cliente (se deixou e-mail) e oficina (`SHOP_NOTIFY_EMAIL`) |
| Pedido entra numa etapa com papel: orçamento em avaliação, em execução, pronta, entregue, cancelado | Cliente |
| Horário confirmado ou cancelado na agenda | Cliente |

As etapas sem papel (ex.: "Novo pedido", "Montando orçamento") não mandam nada. Os modelos ficam em `src/worker/email/` e usam o logo em `public/brand/logo-email.png`. O cliente responde direto para o e-mail da oficina.

### 1. Conta da oficina
Crie a conta em brevo.com com um e-mail **da oficina** (não use conta pessoal). O plano Free não pede cartão.

### 2. Verificar o domínio (para sair como `pedidos@maisbikexpress.com.br`)
1. No Brevo: *Senders, Domains & Dedicated IPs → Domains → Add a domain* → `maisbikexpress.com.br`.
2. O Brevo mostra 3 ou 4 registros DNS (um TXT `brevo-code`, o DKIM e o DMARC). Crie esses registros **onde o DNS do domínio está hoje** (Registro.br ou o provedor de hospedagem). Se depois o domínio for para a Cloudflare, recrie os mesmos registros lá.
3. Volte no Brevo e clique em *Authenticate*. Pode levar de minutos a algumas horas.
4. Em *Senders*, adicione `pedidos@maisbikexpress.com.br` (nome "Mais Bikexpress").

Enquanto o domínio não está pronto, dá para testar com um remetente avulso (*Senders → Add sender*, o Brevo manda um código para confirmar), mas e-mail de Gmail/Outlook como remetente tende a cair no spam. Para valer, use o domínio.

### 3. Chave de API e GitHub
1. Brevo → *SMTP & API → API keys → Generate a new API key* (começa com `xkeysib-`).
2. GitHub → *Settings → Secrets and variables → Actions*:
   - aba **Secrets**: `BREVO_API_KEY` = a chave. Nunca cole em chat, issue ou código.
   - aba **Variables**: `MAIL_FROM` = `pedidos@maisbikexpress.com.br`, `SHOP_NOTIFY_EMAIL` = quem recebe o aviso de pedido novo (pode ser mais de um, separado por vírgula), e opcional `MAIL_FROM_NAME`.
3. Rode o deploy. O log mostra "BREVO_API_KEY atualizado".

Deixe desligado *Security → Authorized IPs → Block unknown IP addresses*: o Worker da Cloudflare não tem IP fixo, e com o bloqueio ligado o Brevo recusa os envios. Falhas de envio aparecem nos logs do Worker (Cloudflare → Workers → mais-bike → Logs) e nunca impedem o pedido de ser salvo.

Se um dia passar de 300 por dia, o plano Starter do Brevo resolve sem mudar código.

## Design system

Herdado do Papeloteca: tokens em `src/client/styles/tokens.css` (marca → papéis de cor M3 → componentes), modo escuro, componentes acessíveis em `src/client/ui/`. Mobile first com Material Design 3 no celular.

Pendências de design: identidade definitiva (cor, fonte, ícones), linguagem do desktop do sistema (hoje herdada do Airbnb; proposta: densidade do Atlassian) e adaptações à Apple HIG no iOS.

## Segurança (herdada)

Cookie de sessão `HttpOnly; Secure; SameSite=Strict` com HMAC, verificação de origem, limite por IP, imagens privadas com `nosniff` e CSP. O login ainda é por senha única; o próximo passo é usar a tabela `users`.

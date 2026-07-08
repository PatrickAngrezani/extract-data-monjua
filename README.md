# extract-data-monjua

Serviço Node/TypeScript que captura respostas de auditorias de compliance vindas do **Zoho Desk**, calcula a pontuação de cada resposta e persiste os dados em um Data Warehouse SQL Server.

## Sumário

- [Arquitetura](#arquitetura)
- [Fluxos de dados](#fluxos-de-dados)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Pré-requisitos](#pré-requisitos)
- [Configuração](#configuração)
- [Como rodar](#como-rodar)
- [Recuperando auditorias faltantes](#recuperando-auditorias-faltantes)
- [Endpoints](#endpoints)
- [Tabela de pontuação](#tabela-de-pontuação)
- [Banco de dados](#banco-de-dados)

## Arquitetura

```
Zoho Desk ──► (1) Webhook POST /webhook/form ──► formController ──► insertQuestionsDB (DW)

Zoho Desk ──► (2) Cron diário (23:00) ────────► syncTickets ─────► insertQuestionsDB (DW)

Zoho Desk ──► (3) npm run recover (manual) ───► syncTickets ─────► insertQuestionsDB (DW)
```

Existem **três caminhos de ingestão**, todos terminando em `insertQuestionsDB`:

1. **Webhook**: o Zoho dispara um POST com o ticket recém-criado.
2. **Polling agendado**: ao subir o servidor (`npm start`) uma busca inicial é feita e um cron roda todo dia às 23:00.
3. **Recuperação manual** (`npm run recover`): varre o histórico do Zoho e insere qualquer auditoria que esteja faltando no DW.

### Deduplicação

A deduplicação é feita **consultando o DW**: para cada lote de tickets vindo do Zoho, o serviço verifica quais `idTicket` já existem em `dbo.fPontuacaoAuditoria` e insere apenas os que faltam. Isso permite preencher "buracos" no histórico — diferente da lógica antiga, que só aceitava tickets com número maior que o último gravado e ignorava permanentemente qualquer ticket que ficasse para trás.

## Fluxos de dados

### Webhook (`formController` + `formService`)
1. Recebe `req.body` (array de payloads do Zoho).
2. `processFormData` extrai data, ticket, filial e pares pergunta/resposta usando o util `customFields`.
3. `saveToSpreadsheet` adiciona linhas a `spreadsheets/respostas.xlsx` calculando a pontuação por linha.
4. `insertQuestionsDB` grava o registro consolidado em `dbo.fPontuacaoAuditoria`.

### Sincronização (`ticketService.syncTickets`, usado pelo cron e pela recuperação)
1. `zohoService.fetchDepartmentTickets` lista os tickets do departamento com **paginação** (100 por página; `maxPages` controla quanto do histórico varrer).
2. `filterUnsavedTickets` consulta o DW e descarta os tickets já gravados.
3. Para cada ticket restante, busca o detalhe, confirma `customFields["Serviço"] === "Auditoria Compliance"`, normaliza o "Índice de Inventário" (`.` → `,`) e persiste via `insertQuestionsDB`.
4. Em caso de `INVALID_OAUTH`, o `zohoService` chama `refreshToken()` e retenta automaticamente.
5. Retorna um resumo: encontrados, já gravados, inseridos, ignorados e erros.

## Estrutura do projeto

```
src/
├── app.ts                       # Bootstrap do Express + ativa o cron
├── config/
│   └── config.ts                # Carrega .env (DW, departmentId, orgId)
├── controllers/
│   └── formController.ts        # Webhook /webhook/form
├── database/
│   ├── knexDW.ts                # Conexão Knex + mssql
│   └── insertQuestions.ts       # Persistência em fPontuacaoAuditoria
├── jobs/
│   └── ticketsCron.ts           # Busca inicial + cron diário (23:00)
├── routes/
│   └── formRoutes.ts            # Roteador do webhook
├── scripts/
│   └── recoverTickets.ts        # CLI de recuperação (npm run recover)
├── services/
│   ├── authService.ts           # OAuth Zoho (access/refresh token)
│   ├── formService.ts           # Tabela de pontuação + cálculos
│   ├── ticketService.ts         # syncTickets: dedup no DW + inserção
│   └── zohoService.ts           # Cliente da API Zoho (paginação + retry de token)
└── utils/
    ├── customFields.ts          # captureBranchName + captureQuestions (compartilhado)
    └── excelWriter.ts           # Geração de spreadsheets/respostas.xlsx
spreadsheets/
└── respostas.xlsx               # Saída do fluxo do webhook
```

## Pré-requisitos

- Node.js 20+
- Acesso a um SQL Server com a tabela `dbo.fPontuacaoAuditoria`
- App OAuth no Zoho com permissão para o Zoho Desk

## Configuração

Crie um `.env` na raiz com:

```env
# Servidor
PORT=3000

# Data Warehouse (SQL Server)
DW_DB_HOST=...
DW_DB_PORT=1433
DW_DB_NAME=...
DW_DB_USER=...
DW_DB_PASSWORD=...

# Zoho Desk
DEPARTMENT_ID=...
ZOHO_ORG_ID=814785537
CLIENT_ID=...
CLIENT_SECRET=...
ACCESS_TOKEN=...
REFRESH_TOKEN=...
```

## Como rodar

```bash
npm install
npm start
```

O comando `start` usa `tsx` para executar `src/app.ts` diretamente, sem etapa de build. Ao subir, o servidor:

1. Registra o webhook em `/webhook/form`;
2. Executa imediatamente uma busca de tickets no Zoho (últimas 2 páginas = até 200 tickets);
3. Agenda o cron diário das 23:00.

## Recuperando auditorias faltantes

Quando alguma auditoria não aparecer no ranking (índice/pontuação não subiu), rode:

```bash
npm run recover
```

Isso varre as últimas **10 páginas** (até 1000 tickets) do departamento no Zoho e insere no DW apenas os que ainda não existem lá. Para voltar mais no histórico:

```bash
npm run recover -- --pages 30
```

O script imprime um resumo ao final (encontrados, já gravados, inseridos, ignorados, erros) e é **idempotente**: pode ser executado quantas vezes for necessário sem gerar duplicatas.

## Endpoints

| Método | Rota              | Descrição                                              |
|--------|-------------------|--------------------------------------------------------|
| POST   | `/webhook/form`   | Recebe payload do Zoho Desk e persiste DW.  |
| GET    | `/webhook/form`   | Health check simples (responde "Server is running").  |
| GET    | `/callback`       | Callback OAuth do Zoho — apenas loga o `code`.        |

## Tabela de pontuação

A tabela `questionScoreTable` em `src/services/formService.ts` define o peso de cada resposta. Exemplos:

- `"Numerário em caixa está correto conforme Política?"` → `Sim: 15`, `Não: 0`
- `"Confissões de dívida estão assinadas?"` → varia entre `7.5` e `15` conforme quantidade de confissões sem assinatura
- `"Índice de Inventário:"` → faixas calculadas por `calculateInventario` (`<=0.200` → 15 pts; `0.201–0.249` → 7.5 pts; `>0.249` → 0)

Para alterar pesos ou perguntas, edite `questionScoreTable` e, se necessário, ajuste a função `calculateInventario` no mesmo arquivo.

## Banco de dados

Tabela esperada: `dbo.fPontuacaoAuditoria`

Colunas usadas pelo `insertQuestionsDB`:

| Coluna           | Tipo sugerido    | Conteúdo                                  |
|------------------|------------------|-------------------------------------------|
| `data`           | `DATE`/`VARCHAR` | Data formatada `dd/MM/yyyy` (`pt-BR`)     |
| `idTicket`       | `INT`            | Número do ticket Zoho                     |
| `filial`         | `VARCHAR`        | Nome da filial selecionada                |
| `perguntas`      | `NVARCHAR(MAX)`  | JSON com as perguntas                     |
| `respostas`      | `NVARCHAR(MAX)`  | JSON com as respostas                     |
| `pontuacao`      | `NVARCHAR(MAX)`  | JSON com a pontuação por pergunta         |

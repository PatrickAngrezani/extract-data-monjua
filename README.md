# extract-data-monjua

Serviço Node/TypeScript que captura respostas de auditorias de compliance vindas do **Zoho Desk**, calcula a pontuação de cada resposta e persiste os dados em um Data Warehouse SQL Server.

## Sumário

- [Arquitetura](#arquitetura)
- [Fluxos de dados](#fluxos-de-dados)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Pré-requisitos](#pré-requisitos)
- [Configuração](#configuração)
- [Como rodar](#como-rodar)
- [Endpoints](#endpoints)
- [Tabela de pontuação](#tabela-de-pontuação)
- [Banco de dados](#banco-de-dados)

## Arquitetura

```
Zoho Desk ──► (1) Webhook POST /webhook/form ──► formController ─► insertQuestionsDB (DW)

Zoho Desk ──► (2) Cron diário (23:00) ──► retrieveTickets ────► insertQuestionsDB (DW)
```

Existem **dois caminhos de ingestão**, ambos terminam gravando no DW através de `insertQuestionsDB`:

1. **Webhook**: o Zoho dispara um POST com o ticket recém-criado.
2. **Polling agendado**: um cron busca tickets do departamento configurado no endpoint `/api/v1/tickets`, filtra os de "Auditoria Compliance" e processa apenas os com `ticketNumber` superior ao último já gravado.

## Fluxos de dados

### Webhook (`formController` + `formService`)
1. Recebe `req.body` (array de payloads do Zoho).
2. `processFormData` extrai data, ticket, filial e pares pergunta/resposta usando o util `customFields`.
3. `saveToSpreadsheet` adiciona linhas a `spreadsheets/respostas.xlsx` calculando a pontuação por linha.
4. `insertQuestionsDB` grava o registro consolidado em `dbo.fPontuacaoAuditoria`.

### Cron (`ticketsController`)
1. Na inicialização do módulo lê o **último `idTicket`** já presente em `dbo.fPontuacaoAuditoria` (referência para deduplicação).
2. Executa `retrieveTickets()` imediatamente e agenda nova execução para todo dia às 23:00 (`0 23 * * *`).
3. Para cada ticket novo do departamento configurado:
   - Confirma `customFields["Serviço"] === "Auditoria Compliance"`.
   - Extrai pergunta/resposta pelo util `customFields`.
   - Normaliza o "Índice de Inventário" trocando `.` por `,`.
   - Persiste via `insertQuestionsDB`.
4. Em caso de `INVALID_OAUTH`, chama `refreshToken()` e retenta uma vez.

> Observação: o `ticketsController` precisa ser **importado** em `app.ts` para o cron e a busca inicial entrarem no ar (atualmente `app.ts` só registra `formRouter`).

## Estrutura do projeto

```
src/
├── app.ts                       # Bootstrap do Express
├── config/
│   └── config.ts                # Carrega .env e expõe credenciais do DW
├── controllers/
│   ├── formController.ts        # Webhook /webhook/form
│   └── ticketsController.ts     # Polling Zoho + cron diário
├── database/
│   ├── knexDW.ts                # Conexão Knex + mssql
│   └── insertQuestions.ts       # Persistência em fPontuacaoAuditoria
├── routes/
│   └── formRoutes.ts            # Roteador do webhook
├── services/
│   ├── authService.ts           # OAuth Zoho (access/refresh token)
│   └── formService.ts           # Tabela de pontuação + cálculos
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

O comando `start` usa `tsx` para executar `src/app.ts` diretamente, sem etapa de build.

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

Para alterar pesos ou perguntas, edite `questionScoreTable` e, se necessário, ajuste a função `calculateInventario` na mesma arquivo.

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
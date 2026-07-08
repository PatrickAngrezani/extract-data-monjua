import knexDW from "../database/knexDW.js";
import { insertQuestionsDB } from "../database/insertQuestions.js";
import { FormResponse } from "./formService.js";
import {
  captureBranchName,
  captureQuestions,
} from "../utils/customFields.js";
import {
  fetchDepartmentTickets,
  fetchTicketDetail,
  ZohoTicketSummary,
} from "./zohoService.js";

export const normalizeAnswer = (pergunta: string, resposta: unknown) => {
  if (
    pergunta === "Índice de Inventário:" &&
    typeof resposta === "string" &&
    resposta.includes(".")
  ) {
    return resposta.replace(".", ",");
  }
  return resposta as string;
};

export const mapTicketToFormResponse = (ticketDetail: any): FormResponse => {
  const customFields = ticketDetail.customFields;
  const questions = captureQuestions(customFields);

  return {
    idTicket: String(ticketDetail.ticketNumber),
    filial: captureBranchName(customFields),
    formattedDate: new Date(ticketDetail.createdTime).toLocaleDateString(
      "pt-BR"
    ),
    perguntas: questions.map((q) => q.pergunta),
    respostas: questions.map((q) => normalizeAnswer(q.pergunta, q.resposta)),
  };
};

// Consulta o DW e devolve apenas os tickets que ainda não foram gravados.
// Diferente do filtro antigo (> último idTicket), isso recupera "buracos"
// deixados por execuções que falharam ou tickets que ficaram fora da página.
export const filterUnsavedTickets = async (
  tickets: ZohoTicketSummary[]
): Promise<ZohoTicketSummary[]> => {
  if (tickets.length === 0) return [];

  const numbers = tickets.map((t) => Number(t.ticketNumber));
  const rows = await knexDW("dbo.fPontuacaoAuditoria")
    .whereIn("idTicket", numbers)
    .select("idTicket");

  const existing = new Set(rows.map((r: any) => Number(r.idTicket)));
  return tickets.filter((t) => !existing.has(Number(t.ticketNumber)));
};

export interface SyncSummary {
  encontrados: number;
  jaGravados: number;
  inseridos: number[];
  ignorados: number[];
  erros: { ticketNumber: string; erro: string }[];
}

// Fluxo único usado pelo cron diário e pela recuperação manual:
// lista tickets do departamento -> descarta os já gravados no DW ->
// busca o detalhe -> confirma "Auditoria Compliance" -> insere.
export const syncTickets = async (maxPages = 1): Promise<SyncSummary> => {
  const summary: SyncSummary = {
    encontrados: 0,
    jaGravados: 0,
    inseridos: [],
    ignorados: [],
    erros: [],
  };

  const tickets = await fetchDepartmentTickets(maxPages);
  summary.encontrados = tickets.length;

  const unsaved = await filterUnsavedTickets(tickets);
  summary.jaGravados = tickets.length - unsaved.length;

  for (const ticket of unsaved) {
    try {
      const detail = await fetchTicketDetail(ticket.id);

      if (detail.customFields?.["Serviço"] !== "Auditoria Compliance") {
        summary.ignorados.push(Number(ticket.ticketNumber));
        continue;
      }

      const formResponse = mapTicketToFormResponse(detail);
      await insertQuestionsDB(formResponse);
      summary.inseridos.push(Number(formResponse.idTicket));
    } catch (error: any) {
      summary.erros.push({
        ticketNumber: ticket.ticketNumber,
        erro: error.message,
      });
      console.error(
        `Erro ao processar o ticket ${ticket.ticketNumber}:`,
        error.message
      );
    }
  }

  return summary;
};

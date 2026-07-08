import axios from "axios";
import { getAccessToken, refreshToken } from "./authService.js";
import config from "../config/config.js";

const ZOHO_BASE_URL = "https://desk.zoho.com/api/v1";
const PAGE_SIZE = 100;

const zohoGet = async (path: string, params: Record<string, unknown> = {}) => {
  const doRequest = async () =>
    axios.get(`${ZOHO_BASE_URL}${path}`, {
      headers: {
        Authorization: `Zoho-oauthtoken ${await getAccessToken()}`,
        orgId: config.zohoOrgId,
      },
      params,
    });

  try {
    return (await doRequest()).data;
  } catch (error: any) {
    if (error.response?.data?.errorCode === "INVALID_OAUTH") {
      await refreshToken();
      return (await doRequest()).data;
    }
    throw error;
  }
};

export interface ZohoTicketSummary {
  id: string;
  ticketNumber: string;
  departmentId: string;
}

// Percorre as páginas da listagem de tickets do departamento (100 por página).
// maxPages controla até onde voltar no histórico: 1 página para o cron diário,
// mais páginas para recuperação de tickets antigos.
export const fetchDepartmentTickets = async (
  maxPages = 1
): Promise<ZohoTicketSummary[]> => {
  const tickets: ZohoTicketSummary[] = [];

  for (let page = 0; page < maxPages; page++) {
    const data = await zohoGet("/tickets", {
      departmentIds: config.departmentId,
      from: page * PAGE_SIZE,
      limit: PAGE_SIZE,
      sortBy: "-createdTime",
    });

    // Zoho responde 204 (sem corpo) quando a página está vazia
    const pageTickets: ZohoTicketSummary[] = data?.data ?? [];
    tickets.push(...pageTickets);

    if (pageTickets.length < PAGE_SIZE) break;
  }

  return tickets;
};

export const fetchTicketDetail = async (ticketId: string) => {
  return zohoGet(`/tickets/${ticketId}`, { include: "departments" });
};

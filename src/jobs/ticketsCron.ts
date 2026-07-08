import cron from "node-cron";
import { syncTickets } from "../services/ticketService.js";

const runSync = async (label: string) => {
  console.log(`[${label}] Buscando tickets no Zoho Desk...`);
  try {
    const summary = await syncTickets(2);
    console.log(`[${label}] Resultado:`, summary);
  } catch (error: any) {
    console.error(`[${label}] Falha na busca de tickets:`, error.message);
  }
};

cron.schedule("0 23 * * *", () => runSync("cron 23h"));

// busca inicial ao subir o servidor
runSync("inicial");

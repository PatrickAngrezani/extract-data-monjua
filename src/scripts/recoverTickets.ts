// Recupera auditorias que não foram gravadas no DW.
//
// Uso:
//   npm run recover                  -> varre as últimas 10 páginas (até 1000 tickets)
//   npm run recover -- --pages 30    -> volta mais no histórico (até 3000 tickets)
//
// Só insere tickets que ainda não existem em dbo.fPontuacaoAuditoria,
// então é seguro rodar quantas vezes precisar.

import { syncTickets } from "../services/ticketService.js";
import knexDW from "../database/knexDW.js";

const pagesFlag = process.argv.indexOf("--pages");
const maxPages = pagesFlag > -1 ? Number(process.argv[pagesFlag + 1]) : 10;

console.log(`Recuperando tickets (até ${maxPages} páginas de 100)...`);

try {
  const summary = await syncTickets(maxPages);

  console.log("\n===== Resumo da recuperação =====");
  console.log(`Tickets encontrados no Zoho : ${summary.encontrados}`);
  console.log(`Já gravados no DW           : ${summary.jaGravados}`);
  console.log(`Inseridos agora             : ${summary.inseridos.length}`);
  if (summary.inseridos.length > 0) {
    console.log(`  -> ${summary.inseridos.join(", ")}`);
  }
  console.log(`Ignorados (não é auditoria) : ${summary.ignorados.length}`);
  if (summary.erros.length > 0) {
    console.log(`Erros                       : ${summary.erros.length}`);
    summary.erros.forEach((e) =>
      console.log(`  -> ticket ${e.ticketNumber}: ${e.erro}`)
    );
  }
} finally {
  await knexDW.destroy();
}

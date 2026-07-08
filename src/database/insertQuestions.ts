import { calculateScore, FormResponse } from "../services/formService.js";
import knexDW from "./knexDW.js";

export const insertQuestionsDB = async (processedData: FormResponse) => {
  const pontuacoes = processedData.perguntas.map((question, index) =>
    calculateScore(question, processedData.respostas[index])
  );

  await knexDW("dbo.fPontuacaoAuditoria").insert({
    data: processedData.formattedDate,
    idTicket: processedData.idTicket,
    filial: processedData.filial,
    perguntas: JSON.stringify(processedData.perguntas),
    respostas: JSON.stringify(processedData.respostas),
    pontuacao: JSON.stringify(pontuacoes),
  });
};

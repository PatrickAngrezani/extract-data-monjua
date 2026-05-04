export interface Question {
  pergunta: string;
  resposta: unknown;
}

const IGNORED_FIELDS = new Set([
  "Nome para contato",
  "Selecione sua filial",
  "Teste",
  "Serviço",
]);

export function captureBranchName(
  customFields: Record<string, unknown>
): string {
  const entry = Object.entries(customFields).find(
    ([question]) => question === "Selecione sua filial"
  );

  return String(entry?.[1] ?? null);
}

export function captureQuestions(
  customFields: Record<string, unknown>
): Question[] {
  return Object.entries(customFields)
    .filter(
      ([question, response]) =>
        response !== null && !IGNORED_FIELDS.has(question)
    )
    .map(([pergunta, resposta]) => ({ pergunta, resposta }));
}

/** Mensagens automáticas da meta. O cabeçalho deixa a conversa reconhecê-las
 *  na sessão do CLI, que grava tudo como se fosse da pessoa. */

export const GOAL_SENDER = "codebrain:goal";
export const GOAL_MESSAGE_TYPE = "goal_reminder";
const HEADER = /^\[Codebrain \| META \| (?:início|lembrete (\d+))\]/;

export interface GoalTeammate { name: string; status: string; idleSeconds?: number }
export interface GoalPromptInput {
  paneId: string;
  text: string;
  /** 0 = primeira mensagem da meta. */
  reminder: number;
  missing?: string;
  blocked?: boolean;
  /** A pessoa tem uma pergunta deste agente sem resposta. */
  askedUser?: boolean;
  stalls: number;
  team: readonly GoalTeammate[];
}

/** Número do lembrete (0 = início) ou null quando o texto não é da meta. */
export function goalReminderNumber(text: string): number | null {
  const match = HEADER.exec(text);
  return match ? Number(match[1] ?? 0) : null;
}

const STATUS: Record<string, string> = { idle: "parado", working: "trabalhando", waiting: "esperando a pessoa", exited: "encerrado", starting: "abrindo" };

function teamLines(team: readonly GoalTeammate[]): string[] {
  if (!team.length) return [];
  return ["Equipe agora:", ...team.slice(0, 20).map((member) => {
    const minutes = member.status === "idle" && member.idleSeconds ? Math.floor(member.idleSeconds / 60) : 0;
    return `- ${member.name.replace(/[\r\n]+/g, " ")}: ${STATUS[member.status] ?? member.status}${minutes ? ` há ${minutes} min` : ""}`;
  })];
}

export function goalPrompt(input: GoalPromptInput): string {
  const start = input.reminder === 0;
  const call = (args: string) => `goal_judge({ paneId: "${input.paneId}", ${args} })`;
  return [
    start ? "[Codebrain | META | início]" : `[Codebrain | META | lembrete ${input.reminder}]`,
    start
      ? "A pessoa definiu esta meta para você. Ela continua valendo até ser atingida:"
      : "Mensagem automática, não é da pessoa. Você parou e a meta abaixo ainda não foi dada como atingida:",
    "",
    "<meta>",
    input.text,
    "</meta>",
    "",
    ...(input.missing && !start ? [input.blocked ? "Na última revisão você disse que está travado em:" : "Na última revisão você disse que falta:", input.missing, ""] : []),
    ...teamLines(input.team),
    ...(input.team.length ? [""] : []),
    ...(start ? [
      "Divida a meta em entregas verificáveis e comece agora pela primeira.",
    ] : [
      "Revise agora: compare cada parte da meta com o que existe de verdade (arquivos, testes, resultado na tela), não com o que você lembra. Depois faça o que falta, sem refazer o que já está pronto.",
      ...(input.stalls > 1 ? [`Os últimos ${input.stalls} lembretes não geraram trabalho. Não repita a resposta anterior: tente outro caminho ou avance em uma parte independente.`] : []),
    ]),
    "- Não pergunte se pode continuar: esta meta já é a autorização para seguir com o trabalho dela.",
    "- Se você coordena outros agentes, confira quem parou, cobre o resultado e entregue a próxima tarefa a quem está livre.",
    ...(input.askedUser ? ["- A pessoa ainda não respondeu à sua pergunta. Se der para decidir com segurança, decida e registre a escolha; senão, avance no que não depende dela."] : []),
    "- Esta mensagem não aprova ação de risco: pagar, publicar, enviar a terceiros, apagar dados ou mexer em acesso continua precisando do sim da pessoa.",
    `- Meta atingida: ${call('satisfied: true, reason: "cada requisito e a prova de que funciona"')}. É a única forma de encerrar os lembretes.`,
    `- Ainda falta: siga trabalhando. Se precisar parar, registre antes com ${call('satisfied: false, reason: "o que falta"')}. Se só a pessoa pode destravar, acrescente impossible: true e diga o que precisa dela.`,
    '- Se goal_judge não estiver na sua lista, use tool_invoke({ name: "goal_judge", arguments: { ... } }).',
    "Fale com a pessoa no idioma da meta e conte só o que mudou.",
  ].join("\n");
}

import type { ChatStep } from "../../types/chat";
import type { AvatarActivity } from "../ui/ob/AvatarActivity";
import { STEP_VERBS } from "./AgentSteps";

const BY_VERB: Record<string, AvatarActivity> = {
  command: "run", write: "write", edit: "write", todo: "write", read: "read",
  search: "search", web: "web", webSearch: "web", task: "delegate",
};

/** Ferramentas de MCP e de outros CLIs chegam com o nome cru. A ordem decide os empates. */
const BY_NAME: Array<[RegExp, AvatarActivity]> = [
  [/browser|web|fetch|http|url|navigate/i, "web"],
  [/search|grep|glob|find|list|query/i, "search"],
  [/pane_(send|spawn)|agent|delegate|team|task/i, "delegate"],
  [/write|edit|patch|create|update|save/i, "write"],
  [/read|view|get|open/i, "read"],
];

/** O que o avatar encena no passo em andamento; sem passo, o agente está pensando. */
export function activityForStep(step: Pick<ChatStep, "name"> | undefined): AvatarActivity {
  if (!step) return "think";
  const verb = STEP_VERBS[step.name]?.split(".").pop();
  if (verb && BY_VERB[verb]) return BY_VERB[verb];
  return BY_NAME.find(([pattern]) => pattern.test(step.name))?.[1] ?? "run";
}

/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import { getLocale, t } from "@/i18n";
import type { ChatMessage } from "../../types/chat";

/** Uma hora parada também ganha um marcador de tempo. */
export const CHAT_TIME_GAP_MS = 60 * 60 * 1000;
const GROUPING_WINDOW_MS = 5 * 60_000;

function startOfDay(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

function dayDifference(from: Date, to: Date): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);
}

export function dayMarkerLabel(previous: number | undefined, current: number, now = Date.now(), locale: string = getLocale()): string | null {
  const at = new Date(current);
  if (Number.isNaN(at.getTime())) return null;
  if (previous !== undefined && dayDifference(new Date(previous), at) === 0 && current - previous < CHAT_TIME_GAP_MS) return null;
  const age = dayDifference(at, new Date(now));
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (age === 0) return t("chat.day.today", { time });
  if (age === 1) return t("chat.day.yesterday", { time });
  return t("chat.day.date", { date: at.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }), time });
}

/** Mensagens seguidas de quem já estava falando ficam mais juntas. */
export function continuesSenderRun(previous: ChatMessage | undefined, current: ChatMessage | undefined): boolean {
  if (!previous || !current || previous.role !== current.role) return false;
  if (current.role !== "user" && current.role !== "agent") return false;
  return current.createdAt - previous.createdAt <= GROUPING_WINDOW_MS;
}

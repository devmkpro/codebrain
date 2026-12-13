/* Agenda das rotinas: presets legíveis ⇄ expressão cron de cinco campos.
   Mesma ideia do RoutineSchedulePicker do OpenBot (frequência + horário),
   sobre o cron que o Codebrain já guarda. */
import type { TextApi } from "../parts";

export type SchedulePreset = "hourly" | "daily" | "weekdays" | "weekly" | "custom";

export interface ScheduleDraft {
  preset: SchedulePreset;
  /** "HH:MM" */
  time: string;
  /** 0 = domingo … 6 = sábado */
  weekday: number;
  minute: number;
  cron: string;
}

export const DEFAULT_SCHEDULE: ScheduleDraft = { preset: "daily", time: "09:00", weekday: 1, minute: 0, cron: "0 9 * * *" };

function splitTime(time: string): [number, number] {
  const [h, m] = time.split(":").map((part) => Number(part));
  return [Number.isFinite(h) ? Math.min(23, Math.max(0, h!)) : 9, Number.isFinite(m) ? Math.min(59, Math.max(0, m!)) : 0];
}

export function toCron(draft: ScheduleDraft): string {
  const [hour, minute] = splitTime(draft.time);
  switch (draft.preset) {
    case "hourly":
      return `${Math.min(59, Math.max(0, draft.minute))} * * * *`;
    case "daily":
      return `${minute} ${hour} * * *`;
    case "weekdays":
      return `${minute} ${hour} * * 1-5`;
    case "weekly":
      return `${minute} ${hour} * * ${draft.weekday}`;
    default:
      return draft.cron.trim().replace(/\s+/g, " ");
  }
}

const pad = (value: number) => String(value).padStart(2, "0");
const isInt = (value: string | undefined, max: number) => value !== undefined && /^\d+$/.test(value) && Number(value) <= max;

export function fromCron(cron: string): ScheduleDraft {
  const fields = cron.trim().split(/\s+/);
  const base = { ...DEFAULT_SCHEDULE, cron: cron.trim() };
  if (fields.length !== 5) return { ...base, preset: "custom" };
  const [min, hour, dom, month, dow] = fields;
  if (isInt(min, 59) && hour === "*" && dom === "*" && month === "*" && dow === "*") return { ...base, preset: "hourly", minute: Number(min) };
  if (!isInt(min, 59) || !isInt(hour, 23) || dom !== "*" || month !== "*") return { ...base, preset: "custom" };
  const time = `${pad(Number(hour))}:${pad(Number(min))}`;
  if (dow === "*") return { ...base, preset: "daily", time };
  if (dow === "1-5") return { ...base, preset: "weekdays", time };
  if (isInt(dow, 6)) return { ...base, preset: "weekly", time, weekday: Number(dow) };
  return { ...base, preset: "custom" };
}

export function validCron(cron: string): boolean {
  return cron.trim().split(/\s+/).length === 5;
}

export function weekdayName(locale: string, weekday: number): string {
  // 2024-01-07 foi domingo.
  return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, 7 + weekday));
}

function localTime(locale: string, time: string): string {
  const [hour, minute] = splitTime(time);
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2024, 0, 1, hour, minute));
}

export function scheduleSummary(text: TextApi, cron: string): string {
  const draft = fromCron(cron);
  const time = localTime(text.locale, draft.time);
  switch (draft.preset) {
    case "hourly":
      return text.t("routines.summary.hourly", { minute: pad(draft.minute) });
    case "daily":
      return text.t("routines.summary.daily", { time });
    case "weekdays":
      return text.t("routines.summary.weekdays", { time });
    case "weekly":
      return text.t("routines.summary.weekly", { day: weekdayName(text.locale, draft.weekday), time });
    default:
      return text.t("routines.summary.custom", { cron: draft.cron });
  }
}

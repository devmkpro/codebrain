/** C4: estado de login dos CLIs, para o cartão, a sidebar, o seletor de modelo e Configurações. */
import React from "react";
import type { CliLoginStatus } from "../../types/chat";

let cache: CliLoginStatus[] = [];
const listeners = new Set<(statuses: CliLoginStatus[]) => void>();
let subscribed = false;
let inflight: Promise<void> | null = null;

function publish(next: CliLoginStatus[]): void {
  cache = next;
  for (const listener of listeners) listener(cache);
}

export function refreshCliLogin(): Promise<void> {
  const chat = window.codeBrainApp?.chat;
  if (!chat?.loginStatus) return Promise.resolve();
  inflight ??= chat
    .loginStatus()
    .then((statuses) => publish(Array.isArray(statuses) ? statuses : []))
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  window.codeBrainApp?.chat?.onLoginStatus?.((statuses) => publish(Array.isArray(statuses) ? statuses : []));
  window.addEventListener("focus", () => void refreshCliLogin());
  void refreshCliLogin();
}

/** Lista de estados por CLI, atualizada ao focar a janela e quando um login termina. */
export function useCliLogin(): { statuses: CliLoginStatus[]; statusFor: (agent: string | undefined) => CliLoginStatus | undefined; refresh: () => Promise<void> } {
  const [statuses, setStatuses] = React.useState<CliLoginStatus[]>(cache);
  React.useEffect(() => {
    listeners.add(setStatuses);
    ensureSubscribed();
    return () => { listeners.delete(setStatuses); };
  }, []);
  const statusFor = React.useCallback((agent: string | undefined) => {
    const id = agent === "gemini-cli" ? "gemini" : agent;
    return statuses.find((status) => status.agent === id);
  }, [statuses]);
  return { statuses, statusFor, refresh: refreshCliLogin };
}

/** Só para testes. */
export function resetCliLoginCache(): void {
  cache = [];
  subscribed = false;
  inflight = null;
  listeners.clear();
}

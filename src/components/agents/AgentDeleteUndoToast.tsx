import React from "react";
import { useT } from "../../i18n";
import { Toaster } from "../ui/ob";
import { useAgentsUi } from "./use-agents";

/** Tempo do aviso "Agente excluído · Desfazer". Depois dele, a lixeira ainda guarda por 7 dias. */
export const UNDO_TOAST_MS = 8_000;

/** Monte uma vez no shell. Mostra o desfazer de useAgentsUi.removeWithUndo. */
export function AgentDeleteUndoToast() {
  const t = useT();
  const pending = useAgentsUi((state) => state.pendingUndo);
  const conversation = useAgentsUi((state) => state.pendingConversation);
  const undoConversation = useAgentsUi((state) => state.undoConversation);
  const dismiss = useAgentsUi((state) => state.dismissUndo);
  const undo = useAgentsUi((state) => state.undoRemove);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!pending && !conversation) return;
    setError(null);
    const timer = window.setTimeout(dismiss, UNDO_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [pending, conversation, dismiss]);

  const entries = pending
    ? [{
        id: `agent-undo-${pending.agent.id}-${pending.at}`,
        type: "default" as const,
        title: t("agents.undo.title", { name: pending.agent.name }),
        description: t("agents.undo.description"),
        duration: UNDO_TOAST_MS,
        action: {
          label: t("agents.undo.action"),
          onClick: () => {
            void undo().then((result) => { if (!result.ok) setError(result.error ?? t("errors.unknown")); });
          },
        },
      }]
    : conversation
      ? [{
          id: `conversation-undo-${conversation.paneId}`,
          type: "default" as const,
          title: t("agents.conversations.deleted"),
          description: t("agents.conversations.deletedText", { title: conversation.title, name: conversation.agentName }),
          duration: UNDO_TOAST_MS,
          action: {
            label: t("agents.undo.action"),
            onClick: () => { void undoConversation().then((result) => { if (!result.ok) setError(result.error ?? t("errors.unknown")); }); },
          },
        }]
    : error
      ? [{ id: "agent-undo-error", type: "error" as const, title: error, duration: 5_000 }]
      : [];

  return <Toaster className="cb-undo-toast" entries={entries} onDismiss={() => { dismiss(); setError(null); }} closeButton closeLabel={t("common.close")} />;
}

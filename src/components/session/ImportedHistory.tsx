import React from "react";
import { useT } from "../../i18n";
import type { ImportedChatHistory, ImportedChatHistorySummary } from "../../types/chat";
import { MarkdownText } from "../chat/MarkdownText";

/** Histórico global, independente das sessões abertas e disponível somente para leitura. */
export function ImportedHistory() {
  const t = useT();
  const [items, setItems] = React.useState<ImportedChatHistorySummary[]>([]);
  const [selected, setSelected] = React.useState<ImportedChatHistory | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => window.codeBrainApp.chat.listImportedHistory())
      .then((rows) => { if (!cancelled) setItems(rows); })
      .catch(() => { if (!cancelled) setError(t("history.importedLoadError")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [t]);

  async function choose(provider: "claude" | "openclaude" | "codex") {
    setBusy(true); setError("");
    try {
      const result = await window.codeBrainApp.chat.chooseClaudeHistory({ provider });
      if (result.cancelled === false) {
        const conversation = result.conversation;
        setSelected(conversation);
        setItems((previous) => [{ id: conversation.id, provider: conversation.provider, importedAt: conversation.importedAt, messageCount: conversation.messages.length }, ...previous.filter((item) => item.id !== conversation.id)]);
      }
    } catch { setError(t("history.importedImportError")); }
    finally { setBusy(false); }
  }

  async function open(id: string) {
    setBusy(true); setError("");
    try {
      const conversation = await window.codeBrainApp.chat.readImportedHistory({ id });
      if (!conversation) throw new Error("not found");
      setSelected(conversation);
    } catch { setError(t("history.importedReadError")); }
    finally { setBusy(false); }
  }

  return <section className="cb-history-archive cb-imported-history" aria-label={t("history.importedTitle")}>
    <h3>{t("history.importedTitle")}</h3>
    <p>{t("history.importedDescription")}</p>
    <div className="cb-imported-actions">
      <button type="button" disabled={busy || loading} onClick={() => void choose("claude")}>{t("history.importClaude")}</button>
      <button type="button" disabled={busy || loading} onClick={() => void choose("openclaude")}>{t("history.importOpenClaude")}</button>
      <button type="button" disabled={busy || loading} onClick={() => void choose("codex")}>{t("history.importCodex")}</button>
    </div>
    {loading ? <p role="status">{t("history.loadingConversations")}</p> : items.length === 0 && !error ? <p>{t("history.importedEmpty")}</p> : null}
    {error && <p role="alert">{error}</p>}
    {items.length > 0 && <ul className="cb-native-list">{items.map((item) => <li key={item.id}>
      <button type="button" className="ui-button ui-button-variant-ghost cb-native-row" disabled={busy} onClick={() => void open(item.id)}>
        <span><strong>{item.provider === "claude" ? "Claude" : item.provider === "codex" ? "Codex" : "OpenClaude"}</strong><small>{new Date(item.importedAt).toLocaleString()} · {item.messageCount} {t("history.importedMessages")}</small></span>
      </button>
    </li>)}</ul>}
    {selected && <div className="cb-imported-transcript" aria-label={t("history.importedTranscript")}>
      <h4>{t("history.importedTranscript")}</h4><p>{t("history.importedReadOnly")}</p>
      <ol>{selected.messages.map((message, index) => <li key={`${message.id}:${index}`}><strong>{t(message.role === "user" ? "history.importedUser" : "history.importedAgent")}</strong><MarkdownText text={message.text} /></li>)}</ol>
    </div>}
  </section>;
}

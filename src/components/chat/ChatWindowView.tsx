import React from "react";
import { useT } from "../../i18n";
import { ChatView, type ChatPane } from "./ChatView";
import type { ChatAgentState } from "../../types/chat";

/** A second view of the same pane; closing this view does not close the pane. */
export function ChatWindowView({ paneId }: { paneId: string }) {
  const t = useT();
  const [pane, setPane] = React.useState<ChatPane | null>(null);
  const [state, setState] = React.useState<ChatAgentState>();
  const [missing, setMissing] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    const bridge = window.codeBrainApp?.chat;
    if (!bridge) { setMissing(true); return; }
    // Subscribe before the snapshot so an update cannot be lost during startup.
    let received = false;
    const off = bridge.onState(next => { if (next.paneId === paneId) { received = true; setState(next); } });
    const offPane = window.codeBrainApp?.pty?.onPaneAdded?.((info) => {
      if (info.paneId !== paneId) return;
      setPane((current) => current ? { ...current, agent: info.agent ?? current.agent, providerId: info.providerId ?? current.providerId, model: info.model ?? current.model } : current);
    });
    void bridge.state({ paneId }).then(next => { if (active && !received) setState(next); }).catch(() => {});
    void bridge.windowInfo({ paneId }).then(info => { if (active) { setPane(info); setMissing(!info); } }).catch(() => { if (active) setMissing(true); });
    return () => { active = false; off(); offPane?.(); };
  }, [paneId]);
  if (missing) return <main role="alert">{t("chat.window.unavailable")}</main>;
  if (!pane) return <main role="status">{t("chat.window.loading")}</main>;
  return <div style={{ height: "100vh", display: "flex", paddingTop: 38 }}><ChatView pane={pane} state={state} panes={[pane]} /></div>;
}

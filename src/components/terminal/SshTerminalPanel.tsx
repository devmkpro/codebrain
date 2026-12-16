import React from "react";
import { Maximize2, Minimize2, Plus, Server, X } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatPane } from "../chat/ChatView";
import { useChatViewStore } from "../chat/chat-view-store";
import { ActionMenu } from "../ui/ob/ActionMenu";
import { paneDisplayName } from "../panes/pane-identity";
import { TerminalPane } from "./TerminalPane";

export function SshTerminalPanel({ panes, onOpenAccesses }: { panes: ChatPane[]; onOpenAccesses: () => void }) {
  const t = useT();
  const activeId = useChatViewStore((state) => state.sshPaneId);
  const selectedIds = useChatViewStore((state) => state.sshPaneIds);
  const maximized = useChatViewStore((state) => state.maximized);
  const openTerminal = useChatViewStore((state) => state.openSshTerminal);
  const setSidePanel = useChatViewStore((state) => state.setSidePanel);
  const setMaximized = useChatViewStore((state) => state.setMaximized);
  const panesById = new Map(panes.map((pane) => [pane.id, pane]));
  const visible = selectedIds.map((id) => panesById.get(id)).filter((pane): pane is ChatPane => Boolean(pane));
  const available = panes.filter((pane) => !selectedIds.includes(pane.id));
  const title = t(visible.length > 1 ? "sidePanel.ssh.terminals" : "sidePanel.pane.ssh");
  const sizeLabel = t(maximized ? "sidePanel.restore" : "sidePanel.maximize");
  const addLabel = t("sidePanel.ssh.add");
  const activeCell = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    activeCell.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  if (visible.length === 0) return null;
  return (
    <aside className="browser-panel cb-workspace-panel" data-maximized={maximized ? "" : undefined} aria-label={title} data-shown="">
      <header className="file-preview-header side-panel-pane-header">
        <h2>{title}</h2>
        <ActionMenu
          label={addLabel}
          align="end"
          items={[
            ...available.map((pane) => ({
              id: pane.id, label: paneDisplayName(pane).name, onSelect: () => openTerminal(pane.id),
            })),
            { id: "machines", label: t("sidePanel.ssh.openMachines"), icon: <Server aria-hidden />, onSelect: onOpenAccesses },
          ]}
          trigger={<button type="button" className="browser-toolbar-button" aria-label={addLabel} title={addLabel}><Plus className="browser-toolbar-icon" aria-hidden /></button>}
        />
        <button type="button" className="browser-toolbar-button" aria-label={sizeLabel} title={sizeLabel} onClick={() => setMaximized(!maximized)}>
          {maximized ? <Minimize2 className="browser-toolbar-icon" aria-hidden /> : <Maximize2 className="browser-toolbar-icon" aria-hidden />}
        </button>
        <button type="button" className="browser-toolbar-button side-panel-pane-close" aria-label={t("sidePanel.close", { name: title })} onClick={() => setSidePanel(null)}>
          <X className="browser-toolbar-icon" aria-hidden />
        </button>
      </header>
      <div className="cb-workspace-panel-body" data-multiple={visible.length > 1 ? "" : undefined}>
        {visible.map((pane) => (
          <div key={pane.id} ref={pane.id === activeId ? activeCell : undefined} className="cb-ssh-terminal-cell">
            <TerminalPane pane={pane} isActive={pane.id === activeId} onClick={() => openTerminal(pane.id)} />
          </div>
        ))}
      </div>
    </aside>
  );
}

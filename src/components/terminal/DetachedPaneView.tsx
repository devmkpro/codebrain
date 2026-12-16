import React from "react";
import { useT } from "@/i18n";
import type { PtyInfo } from "../../types/electron";
import { paneDisplayName } from "../panes/pane-identity";
import { TerminalPane } from "./TerminalPane";

export function DetachedPaneView({ paneId, workspacePath }: { paneId: string; workspacePath: string }) {
  const t = useT();
  const [info, setInfo] = React.useState<PtyInfo | null>();
  const [exitCode, setExitCode] = React.useState<number>();

  React.useEffect(() => {
    const pty = window.codeBrainApp?.pty;
    if (!pty) {
      setInfo(null);
      return;
    }
    let active = true;
    const off = pty.onExit((id, code) => { if (id === paneId) setExitCode(code); });
    void pty.list().then((result: PtyInfo[] | { panes: PtyInfo[] }) => {
      if (!active) return;
      const panes = Array.isArray(result) ? result : result.panes;
      setInfo(panes?.find((pane) => pane.paneId === paneId) ?? null);
    }).catch(() => { if (active) setInfo(null); });
    return () => { active = false; off(); };
  }, [paneId]);

  React.useEffect(() => {
    if (info) document.title = paneDisplayName(info).name;
  }, [info]);

  return (
    <main className="cb-detached-terminal">
      {exitCode !== undefined && <div className="cb-detached-terminal-status" role="status">{t("pane.detachedExited", { code: exitCode })}</div>}
      {info === undefined && <div className="cb-detached-terminal-status" role="status">{t("pane.detachedLoading")}</div>}
      {info === null && <div className="cb-detached-terminal-status" role="alert">{t("pane.detachedUnavailable")}</div>}
      {info && <TerminalPane pane={{
        ...info, id: paneId, kind: "terminal", workspacePath: info.workspacePath || workspacePath,
        status: exitCode === undefined ? "running" : "exited", externallySpawned: true, ssh: true,
      }} isActive detached onClick={() => {}} />}
    </main>
  );
}

import React from "react";
import { notify } from "../../lib/notify";
import { t } from "@/i18n";
import { CODEBRAIN_FILE_DRAG_TYPE } from "../session/SessionMap";

import { SessionMap } from "../session/SessionMap";
import { Grid } from "../layout/Grid";
import { FloatingFileWindow } from "./FloatingFileWindow";
import { RepositoryPreparation } from "./RepositoryPreparation";

export function WorkspaceView({ workspacePath, view, chrome = "full" }: { workspacePath: string; view: any; chrome?: "full" | "panel" }) {
  const [floatingFiles, setFloatingFiles] = React.useState([]);
  const rootRef = React.useRef(null);
  const zRef = React.useRef(50);

  const bringFloatingFileToFront = React.useCallback(id => {
    const nextZ = ++zRef.current;
    setFloatingFiles(prev => prev.map(f => f.id === id ? { ...f, z: nextZ } : f));
  }, []);

  const openFloatingFile = React.useCallback(async (relPath, point) => {
    const existing = floatingFiles.find(f => f.workspacePath === workspacePath && f.relPath === relPath);
    if (existing) {
      bringFloatingFileToFront(existing.id);
      return;
    }
    const content = await window.codeBrainApp?.files?.read(workspacePath, relPath).catch(() => undefined);
    if (typeof content !== "string") {
      notify(t("workspace.file.readFailed"), undefined, "error");
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    const x = Math.max(12, Math.min((point?.x ?? 320) - (rect?.left ?? 0), Math.max(12, (rect?.width ?? 900) - 520)));
    const y = Math.max(46, Math.min((point?.y ?? 120) - (rect?.top ?? 0), Math.max(46, (rect?.height ?? 700) - 380)));
    setFloatingFiles(prev => [...prev, {
      id: `${relPath}-${Date.now()}`,
      workspacePath,
      relPath,
      content,
      dirty: false,
      x,
      y,
      w: 520,
      h: 360,
      z: ++zRef.current,
    }]);
  }, [bringFloatingFileToFront, floatingFiles, workspacePath]);

  const updateFloatingFile = React.useCallback((id, patch) => {
    setFloatingFiles(prev => prev.map(f => f.id === id ? { ...f, ...patch } : f));
  }, []);

  const closeFloatingFile = React.useCallback(id => {
    setFloatingFiles(prev => prev.filter(f => f.id !== id));
  }, []);

  const saveFloatingFile = React.useCallback(async file => {
    try {
      await window.codeBrainApp.files.write(file.workspacePath, file.relPath, file.content);
      setFloatingFiles(prev => prev.map(current => current.id === file.id && current.content === file.content
        ? { ...current, dirty: false } : current));
    } catch {
      notify(t("settings.saveFailed"), undefined, "error");
    }
  }, []);

  return (
    <div
      ref={rootRef}
      className="relative flex flex-col h-full cb-surface"
      onDragOver={event => {
        if (!event.dataTransfer.types.includes(CODEBRAIN_FILE_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={event => {
        const relPath = event.dataTransfer.getData(CODEBRAIN_FILE_DRAG_TYPE);
        if (!relPath) return;
        event.preventDefault();
        void openFloatingFile(relPath, { x: event.clientX, y: event.clientY });
      }}
    >
      {view?.kind === "map" && (
        <div className="flex-1 min-h-0 flex">
          <SessionMap workspacePath={workspacePath} />
        </div>
      )}

      {view?.kind !== "map" && (
        <div className="flex flex-1 min-h-0">
          <Grid workspacePath={workspacePath} chrome={chrome} />
        </div>
      )}

      {chrome === "full" && (
        <RepositoryPreparation workspacePath={workspacePath} showRecommendation={view?.kind !== "map"} />
      )}

      {floatingFiles.map(file => (
        <FloatingFileWindow
          key={file.id}
          file={file}
          onFocus={() => bringFloatingFileToFront(file.id)}
          onMove={(x, y) => updateFloatingFile(file.id, { x, y })}
          onChange={content => updateFloatingFile(file.id, { content, dirty: true })}
          onSave={() => saveFloatingFile(file)}
          onClose={() => closeFloatingFile(file.id)}
        />
      ))}
    </div>
  );
}

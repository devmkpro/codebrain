import React from "react";
import { ChevronDown, ChevronRight, FolderOpen, Folder } from "../../stores/providers-store";
import { fileIcon, CODEBRAIN_FILE_DRAG_TYPE } from "../session/SessionMap";

import type { FileEntry } from "../../types/electron";

export async function listFiles(workspacePath: string, subPath = ""): Promise<FileEntry[]> {
  const result = await window.codeBrainApp?.files.list(workspacePath, subPath);
  return (result?.items ?? []).map(entry => ({
    ...entry,
    path: subPath ? subPath + "/" + entry.name : entry.name,
  }));
}

export function FileNode({
  workspacePath,
  entry,
  depth,
  onFileClick
}: { workspacePath: string; entry: FileEntry; depth: number; onFileClick?: (path: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [children, setChildren] = React.useState<FileEntry[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const toggle = React.useCallback(async () => {
    if (!entry.isDirectory) {
      onFileClick?.(entry.path);
      return;
    }
    const next = !open;
    setOpen(next);
    if (next && children === null) {
      setLoading(true);
      setChildren(await listFiles(workspacePath, entry.path).catch(() => null));
      setLoading(false);
    }
  }, [entry, open, children, workspacePath, onFileClick]);
  const Chevron = entry.isDirectory ? open ? ChevronDown : ChevronRight : null;
  const FolderIcon = open ? FolderOpen : Folder;
  const fi = entry.isDirectory ? null : fileIcon(entry.name);
  return <div>
      <button onClick={toggle} draggable={!entry.isDirectory} onDragStart={e => {
      if (entry.isDirectory) return;
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData(CODEBRAIN_FILE_DRAG_TYPE, entry.path);
      e.dataTransfer.setData("text/plain", entry.path);
    }} className="w-full flex items-center gap-1.5 px-2 py-0.5 hover:bg-white/5 text-left font-mono text-[11px] text-gray-300 cursor-pointer" style={{
      paddingLeft: 8 + depth * 12
    }}>
        {Chevron ? <Chevron size={12} strokeWidth={1.5} className="text-gray-600 shrink-0" /> : <span className="w-3 shrink-0" />}
        {entry.isDirectory ? <FolderIcon size={14} strokeWidth={1.5} className="text-indigo-500/70 shrink-0" /> : fi && <fi.Icon size={14} strokeWidth={1.5} className={`${fi.color} shrink-0`} />}
        <span className="truncate">{entry.name}</span>
      </button>
      {open && <div>
          {loading && <div className="font-mono text-[10px] text-gray-700" style={{
        paddingLeft: 20 + depth * 12
      }}>
              …
            </div>}
          {children?.map(c => <FileNode key={c.path} workspacePath={workspacePath} entry={c} depth={depth + 1} onFileClick={onFileClick} />)}
        </div>}
    </div>;
}
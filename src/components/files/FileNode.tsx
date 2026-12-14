import React from "react";
import { ChevronDown, ChevronRight, FolderOpen, Folder, FileLock, FileBraces, FileCode, FileText, FileImage, FileType, File } from "../../stores/providers-store";

import type { FileEntry } from "../../types/electron";

function fileIcon(name: string) {
  const lower = name.toLowerCase();
  const ext = lower.includes(".") ? (lower.split(".").pop() ?? "") : "";
  const codeExts = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "hpp", "swift", "kt", "php", "sh", "bash", "zsh", "lua", "sql", "css", "scss", "html", "vue", "svelte", "astro"]);
  const textExts = new Set(["md", "mdx", "txt", "rst", "adoc"]);
  const imgExts = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp"]);
  const lockNames = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "cargo.lock"]);
  if (lockNames.has(lower)) return {
    Icon: FileLock,
    color: "text-yellow-600"
  };
  if (ext === "json") return {
    Icon: FileBraces,
    color: "text-yellow-500"
  };
  if (codeExts.has(ext)) return {
    Icon: FileCode,
    color: "text-blue-400"
  };
  if (textExts.has(ext)) return {
    Icon: FileText,
    color: "text-gray-400"
  };
  if (imgExts.has(ext)) return {
    Icon: FileImage,
    color: "text-pink-400"
  };
  if (ext === "env" || lower.startsWith(".env")) return {
    Icon: FileLock,
    color: "text-orange-500"
  };
  if (ext === "yaml" || ext === "yml" || ext === "toml" || ext === "ini") return {
    Icon: FileType,
    color: "text-purple-400"
  };
  return {
    Icon: File,
    color: "text-gray-500"
  };
}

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
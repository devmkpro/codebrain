import * as fs from "node:fs";
import * as path from "node:path";
import type { ChatMessage } from "../../../../src/types/chat";

const PREVIEW_LIMIT = 12 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif",
};
/** Extensões que o sistema executa ao abrir: estas só são mostradas na pasta. */
const RUNS_WHEN_OPENED = new Set([
  ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".msi", ".msix", ".appx", ".scr", ".pif", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta", ".lnk", ".url", ".reg", ".cpl", ".jar", ".py", ".pyw", ".sh", ".command", ".app", ".desktop", ".scpt", ".chm", ".inf", ".application", ".settingcontent-ms",
]);

/** Arquivo que a conversa do pane de fato anexou; qualquer outro caminho é recusado. */
export function conversationFile(messages: readonly ChatMessage[], requested: string): string | null {
  if (typeof requested !== "string" || !path.isAbsolute(requested)) return null;
  const attached = messages.some((message) => message.attachments?.some((attachment) => attachment.path === requested));
  if (!attached) return null;
  try {
    return fs.statSync(requested).isFile() ? requested : null;
  } catch {
    return null;
  }
}

export function opensSafely(file: string): boolean {
  return !RUNS_WHEN_OPENED.has(path.extname(file).toLowerCase());
}

export async function imagePreview(file: string): Promise<{ ok: boolean; dataUrl?: string; size?: number; error?: string }> {
  const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
  const { size } = await fs.promises.stat(file);
  if (!type) return { ok: false, size, error: "unsupported" };
  if (size > PREVIEW_LIMIT) return { ok: false, size, error: "too-large" };
  const bytes = await fs.promises.readFile(file);
  return { ok: true, size, dataUrl: `data:${type};base64,${bytes.toString("base64")}` };
}

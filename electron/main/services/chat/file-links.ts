import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** O que o programa padrão pode abrir sem executar nada. O resto vai para o editor ou aparece na pasta. */
const OPENS_IN_DEFAULT_APP = /\.(?:pdf|docx?|xlsx?|pptx?|od[tsp]|rtf|csv|txt|log|md|markdown|png|jpe?g|gif|webp|bmp|avif|svg|heic|mp[34]|wav|ogg|webm|mov|mkv|m4a|zip|7z|rar)$/i;
const CODE = /\.(?:[cm]?[jt]sx?|json[c5l]?|php|py|rb|go|rs|java|kt|kts|swift|cs?|cc|cpp|h|hpp|s?css|less|html?|vue|svelte|astro|sql|sh|bash|zsh|ps1|psm1|bat|cmd|ya?ml|toml|ini|conf|env|xml|gradle|lua|dart|tf|nsh|nsi|diff|patch)$/i;

export interface FileLinkRequest { path: string; line?: number }
export type FileLinkAction =
  | { kind: "editor"; url: string; file: string }
  | { kind: "open" | "reveal" | "folder"; file: string }
  | { kind: "missing" };

/** Caminho escrito pelo agente, resolvido na pasta do pane. Compartilhamento de rede é recusado: abrir um envia a credencial do Windows. */
function resolveFile(requested: string, folders: readonly (string | undefined)[]): string | null {
  if (!requested || requested.includes("\0") || /^[\\/]{2}/.test(requested)) return null;
  const home = /^~[\\/]/.test(requested) ? path.join(os.homedir(), requested.slice(2)) : requested;
  const candidates = path.isAbsolute(home) ? [home] : folders.filter((folder): folder is string => Boolean(folder)).map((folder) => path.resolve(folder, home));
  return candidates.find((file) => !/^[\\/]{2}/.test(file) && fs.existsSync(file)) ?? null;
}

export function fileLinkAction(request: FileLinkRequest, folders: readonly (string | undefined)[], editorScheme: string | null): FileLinkAction {
  const file = resolveFile(request.path, folders);
  if (!file) return { kind: "missing" };
  if (fs.statSync(file).isDirectory()) return { kind: "folder", file };
  if (editorScheme && (request.line || CODE.test(file) || !path.extname(file))) {
    const address = file.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join("/");
    return { kind: "editor", file, url: `${editorScheme}://file/${address}${request.line ? `:${request.line}` : ""}` };
  }
  return { kind: OPENS_IN_DEFAULT_APP.test(file) ? "open" : "reveal", file };
}

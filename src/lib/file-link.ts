/* Links de arquivo que os agentes escrevem nas mensagens: `[a.ts](/C:/x/a.ts:12)`,
   `(<C:/Meus docs/a.md>)`, `(src/a.ts#L12)`, `(file:///C:/a.ts)`. */

const TARGET = String.raw`<[^<>\n]+>|\/?[A-Za-z]:[\\/](?:[^()<>\n"]|\([^()\n]*\))+|(?:[^\s()<>]|\([^\s()]*\))+`;
/** Grupos: 1 rótulo, 2 destino. Aceita um nível de colchetes no rótulo. */
export const MARKDOWN_LINK = String.raw`\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]\(\s*(${TARGET})(?:\s+"[^"\n]*")?\s*\)`;

export interface FileLink {
  path: string;
  line?: number;
}

export function linkTarget(raw: string): string {
  return raw.replace(/^<([\s\S]*)>$/, "$1").trim();
}

function decoded(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

/** O arquivo de um destino de link, ou null quando não é um caminho deste computador. */
export function parseFileLink(raw: string): FileLink | null {
  let path = linkTarget(raw);
  const fileUrl = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(path);
  if (fileUrl) path = fileUrl[1];
  path = decoded(path);
  let line: number | undefined;
  const position = /(?::(\d+)(?:[:-]\d+)*|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/.exec(path);
  if (position) {
    line = Number(position[1] ?? position[2]);
    path = path.slice(0, position.index);
  }
  if (/^[\\/][A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  if (!path || /[\0\r\n]/.test(path) || /^[\\/]{2}/.test(path) || path.startsWith("#")) return null;
  const windows = /^[A-Za-z]:[\\/]/.test(path);
  if (!windows && /^[A-Za-z][\w+.-]*:/.test(path)) return null;
  // Sem barra nem extensão é texto comum, como `lista[0](valor)`.
  if (!windows && !/[\\/]/.test(path) && !/\.[A-Za-z]\w*$/.test(path)) return null;
  return line ? { path, line } : { path };
}

export function fileLinkName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const LINKS = new RegExp(MARKDOWN_LINK, "g");

/** Texto corrido, sem o endereço dos links: prévia da barra lateral e leitura em voz alta. */
export function withoutLinkTargets(text: string): string {
  return text.replace(LINKS, (whole, label: string, target: string) =>
    /^https?:\/\//i.test(linkTarget(target)) || parseFileLink(target) ? label : whole);
}

export function releaseNotes(tag, version, changelog) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version) || tag !== `v${version}`) {
    throw new Error("A tag da release deve corresponder à versão do package.json.");
  }
  const lines = changelog.split(/\r?\n/);
  const heading = `## [${version}]`;
  const start = lines.findIndex(line => line === heading || line.startsWith(`${heading} `));
  if (start < 0) throw new Error(`Changelog da versão ${version} não encontrado.`);
  let end = start + 1;
  while (end < lines.length && !/^## \[/.test(lines[end])) end++;
  const notes = lines.slice(start + 1, end).join("\n").trim();
  if (!notes) throw new Error(`Changelog da versão ${version} está vazio.`);
  return notes;
}

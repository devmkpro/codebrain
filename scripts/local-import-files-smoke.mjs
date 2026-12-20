import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temp = mkdtempSync(join(realpathSync(tmpdir()), "cb-import-"));
const rootsFor = home => ({ home, claude: join(home, ".claude"), codex: join(home, ".codex"), codebrain: join(home, ".codebrain"), sources: [
  { id: "claude", label: "Claude Code", skills: [join(home, ".claude", "skills")], agents: [join(home, ".claude", "agents")] },
  { id: "codex", label: "Codex", skills: [join(home, ".codex", "skills"), join(home, ".agents", "skills")], agents: [join(home, ".codex", "agents")] }
] });
const roots = rootsFor(temp);
const write = (file, content) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};
try {
  const output = join(temp, "local-import.cjs");
  await build({
    stdin: { contents: 'export { scanLocalFiles } from "./electron/main/services/local-import-files"; export { scanCatalog, getAgentInstructions } from "./electron/main/services/catalog"', resolveDir: repo },
    bundle: true, format: "cjs", platform: "node", external: ["electron"], outfile: output
  });
  const { scanLocalFiles, scanCatalog, getAgentInstructions } = createRequire(import.meta.url)(output);
  const input = join(roots.claude, "skills", "alpha");
  const md = "---\nname: alpha\n---\nRead references/start.md\n";
  write(join(input, "SKILL.md"), md);
  write(join(input, "references", "start.md"), "API_KEY=fixture-private");
  write(join(input, "references", "auth.json"), '{"password":"do-not-import"}');
  write(join(input, ".env"), "LEAK=secret");
  write(join(temp, ".agents", "skills", "alpha", "SKILL.md"), md);
  write(join(roots.codex, "skills", "alpha", "SKILL.md"), md);
  write(join(roots.codex, "skills", "unsafe", "SKILL.md"), "---\nname: ../outside\n---\nNever import");
  write(join(roots.codex, "agents", "review.toml"), 'name="review"\ndescription="QA"\ndeveloper_instructions="Review changes"\n[env]\nAPI_KEY="fixture-private"');
  write(join(roots.claude, "agents", "lead.md"), "---\nname: lead\n---\nLead tasks");
  write(join(roots.claude, "agents", "changed.md"), "Original");
  write(join(roots.claude, "agents", "occupied.md"), "New");
  write(join(roots.codebrain, "agents", "occupied.md"), "Original");
  write(join(temp, "private", "hidden.md"), "Never import");
  symlinkSync(join(temp, "private"), join(input, "references", "outside"), "junction");
  symlinkSync(join(temp, "private"), join(roots.codex, "skills", "external"), "junction");
  const preview = await scanLocalFiles(roots);
  const get = (name, source) => preview.find(c => c.item.name === name && (!source || c.item.source === source));
  assert.equal(existsSync(join(roots.codebrain, "skills")), false);
  assert.equal(JSON.stringify(preview).includes("fixture-private"), false);
  assert.equal(preview.filter(c => c.item.name === "alpha").length, 2);
  assert.equal(get("unsafe").item.status, "unsupported");
  assert.equal(get("occupied").item.status, "conflict");
  assert.equal(await get("occupied").apply(), false);
  assert.equal(readFileSync(join(roots.codebrain, "agents", "occupied.md"), "utf8"), "Original");
  write(join(roots.claude, "agents", "changed.md"), "Different");
  assert.equal(await get("changed").apply(), false);
  assert.equal(await get("alpha", "claude").apply(), true);
  assert.equal(await get("alpha", "codex").apply(), false);
  assert.equal(await get("review").apply(), true);
  assert.equal(await get("lead").apply(), true);
  const installed = join(roots.codebrain, "skills", "alpha");
  assert.equal(existsSync(join(installed, "references", "outside")), false);
  assert.equal(existsSync(join(installed, ".env")), false);
  assert.equal(existsSync(join(installed, "references", "auth.json")), false);
  assert.doesNotMatch(readFileSync(join(installed, "references", "start.md"), "utf8"), /fixture-private/);
  const after = await scanLocalFiles(roots);
  for (const name of ["alpha", "review", "lead"]) assert(after.some(c => c.item.name === name && c.item.status === "existing"));
  assert(scanCatalog(temp).some(c => c.kind === "skill" && c.name === "alpha"));
  assert.equal(getAgentInstructions("review", temp), "Review changes\n");
  assert.equal(getAgentInstructions("lead", temp), "Lead tasks\n");
  const trap = join(temp, "trap");
  symlinkSync(join(temp, "private"), trap, "junction");
  const blocked = await scanLocalFiles({ ...roots, codebrain: trap });
  assert.equal(await blocked.find(c => c.item.name === "lead").apply(), false);
  assert(!existsSync(join(temp, "private", "agents")));
  console.log("PASS local import, consent, conflicts, changed sources, symlinks, safe resources, catalog");
  if (process.argv.includes("--real")) {
    const real = await scanLocalFiles({ ...rootsFor(homedir()), codebrain: join(temp, "real", ".codebrain") });
    const counts = {};
    for (const { item } of real) {
      const label = [item.source, item.kind, item.status].join("/");
      counts[label] = (counts[label] || 0) + 1;
    }
    console.log(counts);
    for (const kind of ["skill", "agent"]) {
      const candidate = real.find(c => c.item.kind === kind && c.item.status === "available");
      if (candidate) assert.equal(await candidate.apply(), true);
    }
    console.log("PASS isolated real source import");
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}

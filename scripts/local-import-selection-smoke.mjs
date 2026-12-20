import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(realpathSync(tmpdir()), "cb-local-selection-"));
try {
  const output = join(temp, "selection.cjs");
  await build({ entryPoints: ["electron/main/services/local-imports.ts"], bundle: true, format: "cjs", platform: "node", external: ["electron"], outfile: output });
  const { createLocalImports, localRoots } = createRequire(import.meta.url)(output);
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
  const roots = localRoots(temp);
  for (const dir of [roots.codex, roots.claude]) {
    mkdirSync(join(dir, "skills", "review"), { recursive: true });
    writeFileSync(join(dir, "skills", "review", "SKILL.md"), "---\nname: review\n---\n" + (dir === roots.codex ? "First" : "Second"));
  }
  const bridge = createLocalImports(() => roots);
  const { items } = await bridge.scan();
  assert.equal(items.length, 2);
  assert.equal((await bridge.apply(items.map(item => item.id))).skipped.length, 2);
  assert.equal((await bridge.apply(["../bad"])).imported.length, 0);
  assert.equal((await bridge.apply([null])).ok, false);
  assert(!existsSync(roots.codebrain));
  const ids = [items[0].id];
  const results = await Promise.all([bridge.apply(ids), bridge.apply(ids)]);
  assert.deepEqual(results.map(r => r.imported.length), [1, 0]);
  assert.deepEqual((await bridge.scan()).items.map(item => item.status).sort(), ["conflict", "existing"]);
  console.log("PASS local selection, conflicts, invalid requests and concurrent imports");
  if (process.argv.includes("--real")) {
    const real = createLocalImports(() => ({ ...localRoots(), codebrain: join(temp, "real", ".codebrain") }));
    const available = (await real.scan()).items.filter(item => item.status === "available");
    const byName = new Map(available.map(item => [item.kind + "/" + item.name.toLowerCase(), item]));
    const chosen = new Map([...byName.values()].map(item => [item.source + "/" + item.kind, item.id]));
    const selection = [...chosen.values()];
    const first = await real.apply(selection);
    const repeat = await real.apply(selection);
    assert.equal(first.imported.length, selection.length);
    assert.equal(repeat.imported.length, 0);
    assert.equal(repeat.skipped.length, selection.length);
    console.log("PASS isolated profile", { available: available.length, groups: [...chosen.keys()], imported: first.imported.length, repeated: repeat.imported.length });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}

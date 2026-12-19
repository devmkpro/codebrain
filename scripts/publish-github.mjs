import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, openAsBlob, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const { CI_COMMIT_TAG, CI_API_V4_URL, CI_PROJECT_ID, GITHUB_USER, GITHUB_TOKEN, RECOVER_GITHUB_PIPELINE } = process.env;
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = "v" + version;
if (!GITHUB_TOKEN || !GITHUB_USER || !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Invalid release configuration");
const repository = GITHUB_USER + "/codebrain";
const api = "https://api.github.com/repos/" + repository;
const headers = { Authorization: "Bearer " + GITHUB_TOKEN, Accept: "application/vnd.github+json" };

async function checked(response, operation) {
  if (!response.ok) throw new Error(operation + " failed with HTTP " + response.status);
  return response.json();
}

async function restoreArtifacts(id) {
  if (!/^\d+$/.test(id)) throw new Error("Invalid pipeline ID");
  const base = CI_API_V4_URL + "/projects/" + CI_PROJECT_ID;
  const sha = execFileSync("git", ["rev-parse", "refs/tags/" + tag + "^{commit}"], { encoding: "utf8" }).trim();
  const packages = await checked(await fetch(base + "/packages?package_name=updates&package_type=generic"), "Read packages");
  const pkg = packages.find(p => p.name === "updates" && p.version === "latest");
  if (!pkg) throw new Error("Missing update package");
  const records = await checked(await fetch(base + "/packages/" + pkg.id + "/package_files?order_by=id&sort=desc&per_page=20"), "Read package files");
  const selected = records.filter(file => file.pipelines.some(p => String(p.id) === id && p.ref === tag && p.sha === sha));
  if (selected.length !== 5) throw new Error("Expected five release files from pipeline " + id);
  mkdirSync("dist");
  for (const file of selected) {
    const name = file.file_name;
    if (!/^[a-zA-Z0-9_.-]+\.(exe|deb|AppImage|yml)$/.test(name)) continue;
    const response = await fetch(base + "/packages/generic/updates/latest/" + name);
    if (!response.ok) throw new Error(name + " download failed with HTTP " + response.status);
    const data = new Uint8Array(await response.arrayBuffer());
    if (createHash("sha256").update(data).digest("hex") !== file.file_sha256) throw new Error("Registry mismatch for " + name);
    writeFileSync("dist/" + name, data);
    console.log("Restored", name, sha);
  }
}

if (CI_COMMIT_TAG) {
  if (CI_COMMIT_TAG !== tag) throw new Error("Tag differs from package version");
} else {
  await restoreArtifacts(RECOVER_GITHUB_PIPELINE);
}

const files = readdirSync("dist");
const names = ["latest.yml", "latest-linux.yml"];
for (const ext of [".exe", ".AppImage", ".deb"]) {
  const matches = files.filter(name => name.startsWith("Codebrain-" + version + "-") && name.endsWith(ext));
  if (matches.length !== 1) throw new Error("Expected one installer for " + ext);
  names.push(matches[0]);
}
const lookup = await fetch(api + "/releases/tags/" + tag, { headers });
// Sem a tag lá, o GitHub criaria uma nova na ponta da master.
if (lookup.status === 404) await checked(await fetch(api + "/git/ref/tags/" + tag, { headers }), "Read mirrored tag");
const release = lookup.status === 404
  ? await checked(await fetch(api + "/releases", {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ tag_name: tag, name: "Codebrain " + tag, body: "Release " + tag })
    }), "Create release")
  : await checked(lookup, "Read release");
if (release.tag_name !== tag || !Number.isSafeInteger(release.id)) throw new Error("Invalid release");
for (const name of names) {
  const path = "dist/" + name;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const digest = "sha256:" + hash.digest("hex");
  const existing = release.assets.find(asset => asset.name === name);
  const url = "https://uploads.github.com/repos/" + repository + "/releases/" + release.id + "/assets?name=" + encodeURIComponent(name);
  const asset = existing ?? await checked(await fetch(url, {
    method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream" },
    body: await openAsBlob(path)
  }), "Upload " + name);
  if (asset.state !== "uploaded" || asset.digest !== digest) throw new Error("Asset verification failed for " + name);
  console.log("Verified", name, digest);
}

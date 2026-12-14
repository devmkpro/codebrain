import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";

const home = mkdtempSync(join(tmpdir(), "cb-oauth-"));
let issuer, resource, challenge, callback, refreshes = 0;
const provider = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const send = data => res.end(JSON.stringify(data));
  if (req.url === "/.well-known/oauth-protected-resource/finder/mcp") return send({
    resource, authorization_servers: [issuer], scopes_supported: ["finder:read"]
  });
  if (req.url === "/.well-known/oauth-authorization-server/finder") return send({
    issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
    registration_endpoint: issuer + "/register", response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
    grant_types_supported: ["authorization_code", "refresh_token"]
  });
  let text = "";
  for await (const chunk of req) text += chunk;
  if (req.url === "/finder/register") {
    const client = JSON.parse(text);
    callback = client.redirect_uris[0];
    assert.equal(client.token_endpoint_auth_method, "none");
    res.statusCode = 201;
    return send({ ...client, client_id: "fixture" });
  }
  if (req.url === "/finder/token") {
    const body = new URLSearchParams(text);
    if (body.get("grant_type") === "refresh_token") {
      assert.equal(body.get("refresh_token"), "fixture-refresh");
      refreshes++;
      return send({ token_type: "Bearer", access_token: "fixture-renewed", expires_in: 3600 });
    }
    assert.equal(body.get("code"), "fixture-code");
    assert.equal(body.get("redirect_uri"), callback);
    assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), challenge);
    return send({ token_type: "Bearer", access_token: "fixture-token", refresh_token: "fixture-refresh", expires_in: 5 });
  }
  res.writeHead(404).end();
});
try {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  issuer = "http://127.0.0.1:" + provider.address().port + "/finder";
  resource = issuer + "/mcp";
  const outfile = join(home, "oauth.cjs");
  await build({ stdin: { contents: 'export * from "./electron/main/services/mcp-settings"; export * from "./electron/main/services/mcp-oauth"', resolveDir: process.cwd() }, bundle: true, platform: "node", outfile });
  const { McpOAuth, createMcpSettings } = createRequire(import.meta.url)(outfile);
  const storage = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(Buffer.from(text).toString("base64")), decryptString: buf => Buffer.from(buf.toString(), "base64").toString() };
  const open = async address => {
    const link = new URL(address);
    assert.equal(link.pathname, "/finder/authorize");
    assert.equal(link.searchParams.get("scope"), "finder:read");
    assert.equal(link.searchParams.get("resource"), resource);
    assert.equal(link.searchParams.get("code_challenge_method"), "S256");
    challenge = link.searchParams.get("code_challenge");
    const state = link.searchParams.get("state");
    assert(state);
    assert.equal((await fetch(callback + "?state=bad&code=bad")).status, 400);
    assert.equal((await fetch(callback + "?state=" + state + "&code=fixture-code")).status, 200);
  };
  const file = join(home, "mcp.json");
  const oauth = new McpOAuth(home, storage, open);
  const run = createMcpSettings(file, async () => true, async server => {
    assert.equal(server.headers.Authorization, "Bearer fixture-renewed");
    return 7;
  }, {}, oauth);
  const definition = { name: "Hubbi-MCP", transport: "http", url: resource };
  const preview = await run({ action: "preview", definition });
  assert.equal(preview.requiresLogin, true);
  assert.deepEqual(preview.entries, []);
  const saved = await run({ action: "save", definition });
  assert.equal(saved.entries[0].oauth, "available");
  const request = { name: definition.name, revision: saved.entries[0].revision };
  const connected = await run({ action: "login", ...request });
  assert.equal(connected.tools, 7, JSON.stringify(connected));
  assert.equal(connected.entries[0].oauth, "connected");
  assert.equal(refreshes, 1);
  assert.doesNotMatch(readFileSync(file, "utf8") + JSON.stringify(connected), /fixture-/);
  assert.equal(await new McpOAuth(home, storage, open).token(definition), "fixture-renewed");
  const disconnect = oauth.logout(definition);
  assert.equal(await oauth.token(definition), undefined);
  await disconnect;
  assert.equal(await new McpOAuth(home, storage, open).token(definition), undefined);
  const failedProbe = createMcpSettings(file, async () => true, async () => { throw new Error(); }, {}, oauth);
  const signedIn = await failedProbe({ action: "login", ...request });
  assert.equal(signedIn.entries[0].oauth, "connected");
  assert.equal(signedIn.tools, undefined);
  assert.equal((await run({ action: "logout", ...request })).entries[0].oauth, "available");
  assert.equal(await oauth.token(definition), undefined);
  const cancelling = new McpOAuth(home, storage, async () => cancelling.cancel());
  assert.equal(await cancelling.login(definition, async () => true), false);
  if (process.argv.includes("--finder")) {
    const finder = await run({ action: "save", definition: { ...definition, name: "Finder", url: "http://rotinas-mcp.hubbi.app/finder/mcp" } });
    const entry = finder.entries.find(item => item.name === "Finder");
    assert.equal(entry.definition.url, "https://rotinas-mcp.hubbi.app/finder/mcp");
    assert.equal(entry.oauth, "available");
    console.log("PASS Finder HTTPS and public OAuth metadata");
  }
  console.log("PASS OAuth discovery, sign-in, state, PKCE, refresh, restore, logout and cancellation");
} finally {
  provider.close();
  provider.closeAllConnections();
  rmSync(home, { recursive: true, force: true });
}

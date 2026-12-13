import assert from "node:assert/strict";
import { createAccessHandlers } from "../packages/mcp/bridge/access-handlers.js";
import { createCodebrainMCPServer } from "../packages/mcp/index.js";
import { useProtectedGitLabToken } from "../electron/main/services/protected-env-gitlab";

const input = { name: "GITLAB_HUBBI_TOKEN", urlName: "GITLAB_HUBBI_URL" };
const credential = "test-only-token";
const url = "https://gitlab.example.org/group/api/v4/";
let env = { [input.name]: credential, [input.urlName]: url };
let allow = false;
let sends = 0;
let code = 200;
let onApprove = () => {};
const server = createCodebrainMCPServer(createAccessHandlers({
  accessSecretCheckGitlab: async args => ({ ok: true, ...await useProtectedGitLabToken(args, {
    read: () => env,
    approve: async dest => {
      assert.equal(dest, "https://gitlab.example.org/group/api/v4/user");
      onApprove();
      return allow;
    },
    fetch: async (endpoint, init) => {
      sends++;
      assert.equal(endpoint, "https://gitlab.example.org/group/api/v4/user");
      assert.equal(init.redirect, "manual");
      assert.equal(init.headers["PRIVATE-TOKEN"], credential);
      assert.equal(init.method ?? "GET", "GET");
      return Response.json({id: 42, username: "hidden-fixture"}, {status:code, headers:{location:"https://example.invalid"}});
    },
  }) }),
}));
try {
  const tool = server._registeredTools.access_secret_check_gitlab;
  assert(tool.enabled);
  assert.throws(() => tool.inputSchema.parse({ ...input, urlName: "https://example.invalid" }));
  const clean = tool.inputSchema.parse({ ...input, value: credential, endpoint: "https://example.invalid" });
  assert.deepEqual(clean, input);
  const check = async expected => {
    const response = await tool.handler(clean, {});
    assert.deepEqual(JSON.parse(response.content[0].text), { ok:true, result:expected });
  };
  await check("denied");
  env[input.urlName] = "gitlab.example.org/group";
  await check("denied");
  allow = true;
  for (const bad of ["http://gitlab.example.org", "https://user:pass@example.org", "https://example.org/?key=private"]) {
    env[input.urlName] = bad;
    await check("invalid_configuration");
  }
  env[input.urlName] = url;
  onApprove = () => { env[input.urlName] = "https://other.invalid"; };
  await check("changed");
  env[input.urlName] = url;
  onApprove = () => { env[input.name] = "replacement"; };
  await check("changed");
  env[input.name] = credential;
  onApprove = () => {};
  assert.equal(sends, 0);
  for (const [status, expected] of [[200,"accepted"], [401,"rejected"], [403,"forbidden"], [302,"unavailable"], [500,"unavailable"]]) {
    code = status;
    await check(expected);
  }
  assert.equal(sends,5);
  console.log("PASS direct GitLab authentication, approval, recipient change, rotation, redirection and response privacy");
} finally { await server.close(); }

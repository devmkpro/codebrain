// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createAccessHandlers } from "./access-handlers.js";
import { createCodebrainMCPServer } from "../index.js";

describe("ferramentas SSH distribuídas com a skill", () => {
  it("lists environment variable names without values", async () => {
    const handler = vi.fn(async () => ({ ok: true, names: ["API_KEY"] }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretList: handler }));
    try {
      const tool = server._registeredTools.access_secret_list;
      expect(tool.enabled).toBe(true);
      const result = await tool.handler(tool.inputSchema.parse({}), {});
      expect(JSON.parse(result.content[0].text)).toEqual({ ok: true, names: ["API_KEY"] });
    } finally { await server.close(); }
  });
  it("requests creation with a name only and never forwards a value", async () => {
    const handler = vi.fn(async () => ({ ok: true, created: true }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretCreate: handler }));
    try {
      const tool = server._registeredTools.access_secret_create;
      const args = tool.inputSchema.parse({ name: "API_KEY", value: "fixture-secret" });
      const response = await tool.handler(args, {});
      expect(handler).toHaveBeenCalledWith({ name: "API_KEY" });
      expect(JSON.stringify(response)).not.toContain("fixture-secret");
      expect(() => tool.inputSchema.parse({ name: "bad=name" })).toThrow();
    } finally { await server.close(); }
  });
  it("estão registradas e habilitadas já na primeira sessão", async () => {
    const api = createAccessHandlers();
    const server = createCodebrainMCPServer(api);
    try {
      for (const name of ["access_host_list", "access_host_save", "access_ssh_open", "access_ssh_tunnel_open"]) {
        expect(server._registeredTools[name]?.enabled).toBe(true);
      }
      const response = await server._registeredTools.access_host_list.handler({}, {});
      expect(JSON.parse(response.content[0].text)).toMatchObject({ ok: false, code: "VAULT_UNAVAILABLE" });
      expect(response.isError).toBe(true);
    } finally { await server.close(); }
  });
  it("cadastro aceita só metadados e não possui método de revelar segredo", async () => {
    const accessHostSave = vi.fn(async (input) => ({ ok: true, host: input }));
    const api = createAccessHandlers({ accessHostSave });
    const server = createCodebrainMCPServer(api);
    try {
      const schema = server._registeredTools.access_host_save.inputSchema;
      const input = schema.parse({ label: "QA", hostname: "192.0.2.1", username: "qa", port: 22, useSshConfig: true,
        password: "must-not-reach-service", allowAgentAccess: true });
      await server._registeredTools.access_host_save.handler(input, {});
      expect(accessHostSave).toHaveBeenCalledWith({ label: "QA", hostname: "192.0.2.1", username: "qa", port: 22, useSshConfig: true });
      expect(Object.keys(api).some((key) => /(?:reveal|read|get)(?:secret|password|credential)/i.test(key))).toBe(false);
    } finally { await server.close(); }
  });
  it("não serializa exceções nativas nem conteúdo de credenciais", async () => {
    const api = createAccessHandlers({ accessSshOpen: async () => { throw new Error("private-key-sensitive-content"); } });
    const result = await api.accessSshOpen({ hostId: "x" });
    expect(result).toMatchObject({ ok: false, code: "VAULT_OPERATION_FAILED" });
    expect(JSON.stringify(result)).not.toContain("private-key-sensitive-content");
  });
  it("encaminha parâmetros validados do túnel sem aceitar opções SSH arbitrárias", async () => {
    const accessSshTunnelOpen = vi.fn(async input => ({ ok: true, paneId: "tunnel-1", input }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSshTunnelOpen }));
    try {
      const tool = server._registeredTools.access_ssh_tunnel_open;
      const input = tool.inputSchema.parse({ hostId: "de296b89-f75e-48ac-88ad-905899fdbfb7", direction: "local", listenPort: 11435, targetPort: 11434, sshOption: "bad" });
      await tool.handler(input, {});
      expect(accessSshTunnelOpen).toHaveBeenCalledWith({ hostId: input.hostId, direction: "local", listenPort: 11435, targetPort: 11434 });
      expect(() => tool.inputSchema.parse({ ...input, listenPort: 0 })).toThrow();
    } finally { await server.close(); }
  });
  it("checks a GitHub credential using its name only", async () => {
    const handler = vi.fn(async () => ({ ok: true, result: "accepted" }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretCheckGithub: handler }));
    try {
      const tool = server._registeredTools.access_secret_check_github;
      expect(tool.enabled).toBe(true);
      const input = tool.inputSchema.parse({ name: "TOKEN", value: "fixture-secret", url: "https://other.invalid" });
      const result = await tool.handler(input, {});
      expect(handler).toHaveBeenCalledWith({ name: "TOKEN" });
      expect(JSON.stringify(result)).not.toContain("fixture-secret");
    } finally { await server.close(); }
  });
  it("makes protected HTTPS reads discoverable without accepting a raw credential", async () => {
    const handler = vi.fn(async () => ({ ok: true, status: 200, body: '{"zones":[]}' }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretHttpGet: handler }));
    try {
      const tool = server._registeredTools.access_secret_http_get;
      expect(tool.enabled).toBe(true);
      const args = { name: "OPTICK_TRADE", url: "https://optick-trade.com/v1/zones", auth: "bearer", filter: { path: "zones.*", where: [{ field: "open", value: true }], fields: ["id"] } };
      const result = await tool.handler(tool.inputSchema.parse({ ...args, token: "ignored", method: "POST" }), {});
      expect(handler).toHaveBeenCalledWith(args);
      expect(JSON.parse(result.content[0].text)).toEqual({ ok: true, status: 200, body: '{"zones":[]}' });
    } finally { await server.close(); }
  });
  it("copies protected names using only metadata", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretCopyProtected: handler }));
    try {
      const tool = server._registeredTools.access_secret_copy_protected;
      expect(tool.enabled).toBe(true);
      const args = tool.inputSchema.parse({ source: "SOURCE", destination: "NEW", value: "do-not-send" });
      const result = await tool.handler(args, {});
      expect(handler).toHaveBeenCalledWith({ source: "SOURCE", destination: "NEW" });
      expect(JSON.stringify(result)).not.toContain("do-not-send");
    } finally { await server.close(); }
  });
  it("encaminha apenas os nomes e retorna somente o resultado da comparação", async () => {
    const handler = vi.fn(async () => ({ ok: true, equal: false }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretCompare: handler }));
    try {
      const tool = server._registeredTools.access_secret_compare;
      expect(tool.enabled).toBe(true);
      const args = tool.inputSchema.parse({ left: "ACTIVE_KEY", right: "STAGED_KEY", value: "ignored" });
      expect(() => tool.inputSchema.parse({ ...args, right: "literal=invalid" })).toThrow();
      const result = await tool.handler(args, {});
      expect(handler).toHaveBeenCalledWith({ left: "ACTIVE_KEY", right: "STAGED_KEY" });
      expect(JSON.parse(result.content[0].text)).toEqual({ ok: true, equal: false });
    } finally { await server.close(); }
  });

  it("exposes protected-copy metadata without accepting a secret value", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessSecretCopyEnv: handler }));
    try {
      const tool = server._registeredTools.access_secret_copy_env;
      expect(tool.enabled).toBe(true);
      const args = tool.inputSchema.parse({ hostId: "de296b89-f75e-48ac-88ad-905899fdbfb7", name: "TESTE_VAR", remotePath: "/srv/.env", value: "secret-should-be-ignored" });
      const result = await tool.handler(args, {});
      expect(handler).toHaveBeenCalledWith({ hostId: args.hostId, name: args.name, remotePath: args.remotePath });
      expect(JSON.stringify(result)).not.toContain("secret-should-be-ignored");
    } finally { await server.close(); }
  });

  it("deixa as escritas protegidas fora do catálogo inicial, no grupo access_write, e encaminha só nomes", async () => {
    const accessGitlabCiVar = vi.fn(async () => ({ ok: true, exists: true }));
    const accessSshKeygen = vi.fn(async () => ({ ok: true, publicKey: "ssh-ed25519 AAAA", fingerprint: "SHA256:x" }));
    const server = createCodebrainMCPServer(createAccessHandlers({ accessGitlabCiVar, accessSshKeygen }));
    try {
      const tool = server._registeredTools.access_gitlab_ci_var;
      const keygen = server._registeredTools.access_ssh_keygen;
      expect(tool.enabled).toBe(false);
      expect(keygen.enabled).toBe(false);
      expect(server._registeredTools.access_secret_read.enabled).toBe(false);
      expect(server._registeredTools.access_ssh_upload.enabled).toBe(false);
      const enabled = await server._registeredTools.enable_tool_group.handler({ group: "access_write" }, {});
      expect(enabled.content[0].text).toContain("access_gitlab_ci_var");
      expect(tool.enabled).toBe(true);
      const args = { op: "create", tokenName: "GITLAB_ROT_TOKEN", project: "grupo/app", key: "SSH_PRIVATE_KEY", environment: "homolog", sourceName: "DEPLOY_KEY", type: "file", protected: true };
      const parsed = tool.inputSchema.parse({ ...args, value: "-----BEGIN OPENSSH PRIVATE KEY-----", callerPaneId: "spoofed" });
      await tool.handler(parsed, {});
      expect(accessGitlabCiVar).toHaveBeenCalledWith(args);
      expect(() => tool.inputSchema.parse({ ...args, op: "rotate" })).toThrow();
      expect(() => tool.inputSchema.parse({ ...args, tokenName: "DEPLOY_KEY" })).toThrow();
      const result = await keygen.handler(keygen.inputSchema.parse({ name: "DEPLOY_KEY", comment: "deploy@homolog", privateKey: "x" }), {});
      expect(accessSshKeygen).toHaveBeenCalledWith({ name: "DEPLOY_KEY", comment: "deploy@homolog" });
      expect(JSON.parse(result.content[0].text)).toEqual({ ok: true, publicKey: "ssh-ed25519 AAAA", fingerprint: "SHA256:x" });
    } finally { await server.close(); }
  });
});

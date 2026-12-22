// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ agent: { id: "a1", name: "Theo", yolo: false }, reveal: vi.fn() }));
vi.mock("electron", () => ({ app: { getPath: () => "C:/fixture" }, dialog: { showMessageBox: vi.fn() }, safeStorage: {} }));
vi.mock("../context", () => ({ safeSend: vi.fn() }));
vi.mock("../ipc/register-agents", () => ({ getAgentsService: () => ({ agentForPane: (pane: string) => (pane === "p1" ? "a1" : null), get: () => mocks.agent }) }));
vi.mock("./access-vault", () => ({
  AccessVaultError: class extends Error { constructor(public code: string, message: string) { super(message); } },
  createAccessVault: () => ({ revealCredential: mocks.reveal }),
}));
import { readGlobalSecret } from "./access-vault-runtime";

const SECRET = "valor-super-secreto";
const CREDENTIAL = "de296b89-f75e-48ac-88ad-905899fdbfb7";
let dir: string;
let ctx: any;
const audit = () => fs.existsSync(path.join(dir, "access-audit.jsonl")) ? fs.readFileSync(path.join(dir, "access-audit.jsonl"), "utf8") : "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-secret-read-"));
  mocks.agent.yolo = false;
  mocks.reveal.mockReset().mockResolvedValue({ label: "Prod", kind: "password", value: SECRET });
  ctx = { DATA_DIR: dir, ptyManager: { hasPane: () => true }, configStore: { getPublic: () => ({ globalEnvProtected: true }), getGlobalEnvironment: () => ({ API_TOKEN: SECRET }) } };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("recusa a leitura fora do YOLO, sem pane confiável e no pane de outro", async () => {
  await expect(readGlobalSecret(ctx, { name: "API_TOKEN" }, "p1")).rejects.toMatchObject({ code: "YOLO_REQUIRED" });
  mocks.agent.yolo = true;
  await expect(readGlobalSecret(ctx, { name: "API_TOKEN" })).rejects.toMatchObject({ code: "YOLO_REQUIRED" });
  await expect(readGlobalSecret(ctx, { credentialId: CREDENTIAL }, "p2")).rejects.toMatchObject({ code: "YOLO_REQUIRED" });
  expect(mocks.reveal).not.toHaveBeenCalled();
  expect(audit()).toBe("");
});

it("no YOLO entrega variável e credencial, com auditoria sem o valor", async () => {
  mocks.agent.yolo = true;
  expect(await readGlobalSecret(ctx, { name: "API_TOKEN" }, "p1")).toEqual({ name: "API_TOKEN", value: SECRET });
  expect(await readGlobalSecret(ctx, { credentialId: CREDENTIAL }, "p1")).toMatchObject({ kind: "password", value: SECRET });
  expect(audit().trim().split("\n")).toHaveLength(2);
  expect(audit()).toContain('"operation":"read_value"');
  expect(audit()).not.toContain(SECRET);
  await expect(readGlobalSecret(ctx, { name: "constructor" }, "p1")).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(readGlobalSecret(ctx, { name: "API_TOKEN", credentialId: CREDENTIAL }, "p1")).rejects.toMatchObject({ code: "INVALID_INPUT" });
});

it("não entrega se o YOLO for desligado durante a leitura", async () => {
  mocks.agent.yolo = true;
  mocks.reveal.mockImplementation(async () => { mocks.agent.yolo = false; return { label: "Prod", kind: "password", value: SECRET }; });
  await expect(readGlobalSecret(ctx, { credentialId: CREDENTIAL }, "p1")).rejects.toMatchObject({ code: "YOLO_REQUIRED" });
});

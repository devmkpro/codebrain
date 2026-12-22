// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENT_TRASH_MS } from "../../../../src/types/agents";
import { AgentsService } from "./agents-store";
import { parseSkillFrontmatter, scanAgentSkills } from "./agent-skills";

let dir: string;
let clock: number;
let seq: number;
const make = (onChanged?: (n: number) => void) =>
  new AgentsService({ dataDir: dir, now: () => clock, newId: () => `agt_${String(++seq).padStart(12, "0")}`, onChanged: onChanged ? (list) => onChanged(list.length) : undefined });
const abs = process.platform === "win32" ? "C:\\proj\\app" : "/proj/app";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb-agents-"));
  clock = 1_000_000;
  seq = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("AgentsService (C2)", () => {
  it("modo YOLO só muda por setYolo: update, create e cópia não o ligam", () => {
    const service = make();
    const agent = service.create({ name: "A", yolo: true } as never).agent!;
    expect(agent.yolo).toBe(false);
    expect(service.update(agent.id, { yolo: true } as never).agent?.yolo).toBe(false);
    expect(service.setYolo(agent.id, true).agent?.yolo).toBe(true);
    expect(new AgentsService({ dataDir: dir }).get(agent.id)?.yolo).toBe(true);
    expect(service.attachPane(agent.id, "pane-1").ok).toBe(true);
    expect(service.isYoloPane("pane-1")).toBe(true);
    expect(service.isYoloPane("other")).toBe(false);
    expect(service.duplicate(agent.id).agent?.yolo).toBe(false);
    expect(service.setYolo(agent.id, false).agent?.yolo).toBe(false);
    expect(service.isYoloPane("pane-1")).toBe(false);
    expect(service.setYolo("agt_missing00000", true).ok).toBe(false);
  });

  it("persiste v?nculos e migra registros antigos sem v?nculos", () => {
    const service = make();
    const a = service.create({ name: "A" }).agent!;
    const b = service.create({ name: "B" }).agent!;
    expect(a.talksTo).toEqual([]);
    expect(service.update(a.id, { talksTo: [b.id, b.id] }).ok).toBe(true);
    expect(new AgentsService({ dataDir: dir }).get(a.id)?.talksTo).toEqual([b.id]);
    expect(service.update(a.id, { talksTo: ["bad id"] }).ok).toBe(false);
  });
  it("cria com padrões, persiste e recarrega", () => {
    const changes: number[] = [];
    const svc = make((n) => changes.push(n));
    const result = svc.create({ name: "  Revisor  ", workspacePath: abs });
    expect(result.ok).toBe(true);
    const agent = result.agent!;
    expect(agent.id).toMatch(/^agt_.{12}$/);
    expect(agent.name).toBe("Revisor");
    expect(agent.folderAccess).toEqual({ mode: "workspace", folders: [] });
    expect(agent.skills).toEqual([]);
    expect(agent.avatar.seed).toBeTruthy();
    expect(agent.status).toBe("offline");
    expect(changes).toEqual([1]);
    const again = make();
    expect(again.list().map((a) => a.name)).toEqual(["Revisor"]);
    const file = JSON.parse(fs.readFileSync(path.join(dir, "agents.json"), "utf8"));
    expect(file.schemaVersion).toBe(1);
    expect(file.agents[0].status).toBeUndefined();
  });

  it("recusa nome vazio, campo acima do limite, caminho relativo e caractere de controle", () => {
    const svc = make();
    expect(svc.create({ name: " " }).error).toMatch(/nome/);
    expect(svc.create({ name: "x".repeat(61) }).ok).toBe(false);
    expect(svc.create({ name: "a", instructions: "x".repeat(20_001) }).ok).toBe(false);
    expect(svc.create({ name: "a", workspacePath: "relativo/pasta" }).error).toMatch(/absoluto/);
    expect(svc.create({ name: "a", folderAccess: { mode: "workspace+folders", folders: [{ path: `${abs}\u0007`, write: true }] } }).ok).toBe(false);
    expect(svc.list()).toHaveLength(0);
  });

  it("update muda só os campos enviados e grava .bak da versão anterior", () => {
    const svc = make();
    const { agent } = svc.create({ name: "A", title: "t", instructions: "x" });
    clock += 10;
    const updated = svc.update(agent!.id, { title: "novo" });
    expect(updated.agent!.title).toBe("novo");
    expect(updated.agent!.instructions).toBe("x");
    expect(updated.agent!.updatedAt).toBe(clock);
    const bak = JSON.parse(fs.readFileSync(path.join(dir, "agents.json.bak"), "utf8"));
    expect(bak.agents[0].title).toBe("t");
    expect(svc.update("agt_inexistente", { title: "x" }).ok).toBe(false);
  });

  it("duplica com id novo e sufixo, sem panes", () => {
    const svc = make();
    const { agent } = svc.create({ name: "Backend" });
    svc.attachPane(agent!.id, "p1");
    const copy = svc.duplicate(agent!.id).agent!;
    expect(copy.id).not.toBe(agent!.id);
    expect(copy.name).toBe("Backend (cópia)");
    expect(copy.paneIds).toEqual([]);
    expect(svc.get(agent!.id)!.paneIds).toEqual(["p1"]);
  });

  it("conversa: renomeia, apaga para a lixeira, não volta sozinha, restaura no lugar e some de vez", () => {
    const svc = make();
    const a = svc.create({ name: "A" }).agent!;
    svc.attachPane(a.id, "p1");
    clock += 1000;
    svc.attachPane(a.id, "p2");
    expect(svc.renameConversation(a.id, "p1", "  Corrigir\nlogin ").agent?.conversations?.[1].title).toBe("Corrigir login");
    expect(svc.renameConversation(a.id, "nada", "x").ok).toBe(false);
    expect(svc.removeConversation(a.id, "p1").agent?.conversations?.map((item) => item.paneId)).toEqual(["p2"]);
    expect(svc.agentForPane("p1")).toBeNull();
    expect(svc.attachPane(a.id, "p1").ok).toBe(false);
    const reopened = make();
    expect(reopened.listTrash()).toMatchObject([{ id: "p1", name: "Corrigir login", conversationOf: { agentId: a.id, agentName: "A" } }]);
    expect(reopened.restoreConversation(a.id, "p1").agent?.conversations?.map((item) => item.paneId)).toEqual(["p2", "p1"]);
    reopened.removeConversation(a.id, "p1");
    reopened.removeConversation(a.id, "p2");
    reopened.purge(["p1"]);
    expect(reopened.listTrash().map((item) => item.id)).toEqual(["p2"]);
    expect(reopened.restoreConversation(a.id, "p1").ok).toBe(false);
    clock += AGENT_TRASH_MS + 1;
    expect(reopened.restoreConversation(a.id, "p2").ok).toBe(false);
  });

  it("excluir vai para a lixeira, solta o pane e restaurar desfaz; após 7 dias some", () => {
    const svc = make();
    const a = svc.create({ name: "A" }).agent!;
    const b = svc.create({ name: "B" }).agent!;
    svc.attachPane(a.id, "p1");
    expect(svc.remove(a.id).ok).toBe(true);
    expect(svc.list().map((x) => x.name)).toEqual(["B"]);
    expect(svc.agentForPane("p1")).toBeNull();
    const reopened = make();
    expect(reopened.listTrash()).toMatchObject([{ id: a.id, name: "A", workspacePath: null, expiresAt: clock + AGENT_TRASH_MS }]);
    expect(reopened.restore(a.id).agent?.conversations).toMatchObject([{ paneId: "p1" }]);
    expect(reopened.list().map((x) => x.name)).toEqual(["A", "B"]);
    expect(reopened.listTrash()).toEqual([]);
    reopened.remove(b.id);
    clock += AGENT_TRASH_MS + 1;
    expect(reopened.listTrash()).toEqual([]);
    expect(reopened.restore(b.id).ok).toBe(false);
  });

  it("persiste silenciamento e mant?m sess?es existentes", () => {
    const svc = make();
    const agent = svc.create({ name: "A" }).agent!;
    svc.attachPane(agent.id, "p1");
    svc.attachPane(agent.id, "p2");
    expect(svc.update(agent.id, { notificationsMuted: true }).ok).toBe(true);
    expect(svc.get(agent.id)).toMatchObject({ notificationsMuted: true, paneIds: ["p1", "p2"] });
    expect(make().get(agent.id)?.notificationsMuted).toBe(true);
    expect(svc.update(agent.id, { notificationsMuted: false }).agent?.notificationsMuted).toBe(false);
    expect(svc.update(agent.id, { notificationsMuted: "yes" as any }).ok).toBe(false);
  });

  it("attach/detach calculam status e paneIds", () => {
    const svc = make();
    const a = svc.create({ name: "A" }).agent!;
    expect(svc.attachPane(a.id, "p1").ok).toBe(true);
    expect(svc.get(a.id)).toMatchObject({ status: "ready", paneIds: ["p1"] });
    svc.detachPane("p1");
    expect(svc.get(a.id)).toMatchObject({ status: "offline", paneIds: [] });
    expect(svc.attachPane("agt_x", "p2").ok).toBe(false);
  });

  it("restores separate conversations for their owner after restarting the store", () => {
    const service = make();
    const agent = service.create({ name: "A", workspacePath: abs }).agent!;
    const other = service.create({ name: "B" }).agent!;
    service.attachPane(agent.id, "first");
    clock += 1;
    service.attachPane(agent.id, "second");
    service.detachPane("first");

    const reopened = make();
    expect(reopened.get(agent.id)).toMatchObject({ status: "offline", paneIds: [], conversations: [
      { paneId: "second", workspacePath: abs }, { paneId: "first", workspacePath: abs },
    ] });
    expect(reopened.attachPane(other.id, "first").ok).toBe(false);
    expect(reopened.attachPane(agent.id, "first").ok).toBe(true);
    expect(reopened.get(agent.id)?.conversations).toHaveLength(2);
    expect(service.duplicate(agent.id).agent?.conversations).toEqual([]);
  });

  it("migra lista antiga preservando campos desconhecidos", () => {
    fs.writeFileSync(path.join(dir, "agents.json"), JSON.stringify([{ id: "agt_old000000000", name: "Antigo", futuro: { x: 1 } }]));
    const svc = make();
    const [agent] = svc.list();
    expect(agent).toMatchObject({ id: "agt_old000000000", name: "Antigo", cli: "claude", folderAccess: { mode: "workspace", folders: [] } });
    svc.update(agent.id, { title: "t" });
    const file = JSON.parse(fs.readFileSync(path.join(dir, "agents.json"), "utf8"));
    expect(file.schemaVersion).toBe(1);
    expect(file.agents[0].futuro).toEqual({ x: 1 });
  });

  it("mantém o agente e a conversa em uso quando a gravação falha", () => {
    const service = make();
    const agent = service.create({ name: "Revisor" }).agent!;
    service.attachPane(agent.id, "active");
    fs.mkdirSync(path.join(dir, `agents.json.${process.pid}.${clock}.tmp`));
    expect(() => service.remove(agent.id)).toThrow();
    expect(service.get(agent.id)?.paneIds).toEqual(["active"]);
    expect(service.agentForPane("active")).toBe(agent.id);
    clock += 1;
    service.create({ name: "Outro" });
    expect(make().get(agent.id)?.conversations?.[0].paneId).toBe("active");
  });

  it("não trata um erro de leitura como arquivo corrompido", () => {
    const target = path.join(dir, "agents.json");
    fs.mkdirSync(target);
    expect(() => make().list()).toThrow();
    expect(fs.statSync(target).isDirectory()).toBe(true);
  });

  it("arquivo ilegível é renomeado para .corrupt-<ms> e nunca apagado", () => {
    fs.writeFileSync(path.join(dir, "agents.json"), "{ quebrado");
    const svc = make();
    expect(svc.list()).toEqual([]);
    const corrupt = fs.readdirSync(dir).find((name) => name.startsWith("agents.json.corrupt-"));
    expect(corrupt).toBe(`agents.json.corrupt-${clock}`);
    expect(fs.readFileSync(path.join(dir, corrupt!), "utf8")).toBe("{ quebrado");
  });

  it("não deixa arquivo temporário para trás", () => {
    const svc = make();
    svc.create({ name: "A" });
    svc.create({ name: "B" });
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});

describe("skills do agente", () => {
  it("lê nome e descrição do frontmatter, inclusive em bloco dobrado", () => {
    expect(parseSkillFrontmatter("---\nname: x\ndescription: \"y z\"\n---\ncorpo")).toEqual({ name: "x", description: "y z" });
    expect(parseSkillFrontmatter("---\nname: a\ndescription: >-\n  linha 1\n  linha 2\n---")).toEqual({ name: "a", description: "linha 1 linha 2" });
    expect(parseSkillFrontmatter("sem frontmatter")).toEqual({});
  });

  it("varre as quatro pastas, sem repetir id", () => {
    const home = path.join(dir, "home");
    const data = path.join(home, ".codebrain");
    const put = (root: string, id: string, desc: string) => {
      fs.mkdirSync(path.join(root, id), { recursive: true });
      fs.writeFileSync(path.join(root, id, "SKILL.md"), `---\nname: ${id}\ndescription: ${desc}\n---\n`);
    };
    put(path.join(data, "skills"), "deploy", "publica");
    put(path.join(home, ".claude", "skills"), "deploy", "duplicada");
    put(path.join(home, ".agents", "skills"), "review", "revisa");
    fs.mkdirSync(path.join(home, ".codex", "skills", "vazia"), { recursive: true });
    const skills = scanAgentSkills(home, data);
    expect(skills).toEqual([
      { id: "deploy", name: "deploy", description: "publica", source: "codebrain" },
      { id: "review", name: "review", description: "revisa", source: "agents" },
    ]);
  });
});

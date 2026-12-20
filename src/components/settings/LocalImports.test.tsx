import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalImports } from "../../stores/local-imports-store";
import type { LocalImportItem } from "../../types/local-imports";
import { ImportPicker, LocalImportSettings } from "./LocalImports";

const item = (kind: LocalImportItem["kind"], name: string, source = "claude", status: LocalImportItem["status"] = "available"): LocalImportItem =>
  ({ id: `${kind}-${name}-${source}`, kind, name, source, sourceLabel: source === "claude" ? "Claude Code" : "Gemini CLI", status });

describe("Importação local", () => {
  let items: LocalImportItem[];
  const apply = vi.fn(async (ids: string[]) => { const taken = new Set(items.filter((entry) => ids.includes(entry.id)).map((entry) => entry.kind + entry.name)); items = items.map((entry) => ids.includes(entry.id) ? { ...entry, status: "existing" } : taken.has(entry.kind + entry.name) ? { ...entry, status: "conflict" } : entry); return { ok: true, imported: ids, skipped: [] }; });
  beforeEach(() => {
    items = [item("skill", "revisar"), item("skill", "revisar", "gemini"), item("skill", "traduzir", "gemini"), item("skill", "velha", "claude", "existing"), item("agent", "caixa"), item("mcp", "banco")];
    apply.mockClear();
    vi.stubGlobal("codeBrainApp", { localImports: { scan: vi.fn(async () => ({ ok: true, items })), apply } });
    useLocalImports.setState({ items: [], scanned: false, busy: null, failed: null, result: null, notice: 0, folder: null });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const names = () => [...document.querySelectorAll(".cb-import-item bdi")].map((node) => node.textContent);

  it("separa por tipo, junta nomes repetidos e deixa o que já existe fora da lista", async () => {
    render(<LocalImportSettings />);
    await settle();
    expect(names()).toEqual(["revisar", "traduzir"]);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar 1 já importados ou incompatíveis" }));
    expect(names()).toEqual(["revisar", "traduzir", "velha"]);
    fireEvent.click(screen.getByRole("tab", { name: /Agentes/ }));
    expect(names()).toEqual(["caixa"]);
  });

  it("importa a origem escolhida e só o que foi marcado", async () => {
    render(<LocalImportSettings />);
    await settle();
    fireEvent.click(screen.getByLabelText("Selecionar disponíveis (2)"));
    const origin = document.querySelector<HTMLElement>('.cb-import-origins [aria-label="Gemini CLI"]')!;
    fireEvent.click(origin);
    fireEvent.click(screen.getByRole("button", { name: "Importar (2)" }));
    await settle();
    expect(apply.mock.calls[0][0].sort()).toEqual(["skill-revisar-gemini", "skill-traduzir-gemini"]);
  });

  it("servidor MCP nunca vem marcado e pede confirmação", async () => {
    render(<ImportPicker kinds={["mcp"]} preselect />);
    await settle();
    expect(screen.getByRole("button", { name: "Importar (0)" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("checkbox", { name: /banco/ }));
    expect(screen.getByRole("button", { name: "Importar (1)" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("checkbox", { name: /Confio nestes servidores/ }));
    expect(screen.getByRole("button", { name: "Importar (1)" })).toHaveProperty("disabled", false);
  });

  it("no onboarding tudo vem marcado, e o que a pessoa desmarca continua assim", async () => {
    render(<ImportPicker kinds={["skill", "agent"]} preselect />);
    await settle();
    expect(screen.getByText("Selecionados: 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /traduzir/ }));
    fireEvent.click(screen.getByRole("button", { name: "Importar (2)" }));
    await settle();
    await settle();
    expect(names()).toEqual(["traduzir"]);
    expect(screen.getByText("Selecionados: 0")).toBeTruthy();
  });
});

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ChatApprovalRequest } from "../../types/chat";
import { ApprovalCard } from "./ApprovalCard";

afterEach(() => cleanup());

it("usa os rótulos da pergunta ao enviar a opção escolhida", async () => {
  const respond = vi.fn(async () => ({ ok: true }));
  render(<ApprovalCard approval={{ ...command, kind: "question", title: "Qual branch?", options: [{ id: "opt-0", kind: "allow-once", label: "Usar main" }] }} respond={respond} />);
  fireEvent.click(screen.getByRole("button", { name: "Usar main" }));
  expect(respond).toHaveBeenCalledWith("opt-0");
});

const command: ChatApprovalRequest = {
  id: "perm_1",
  paneId: "p",
  kind: "command",
  title: "rm -rf dist",
  cwd: "C:/ws",
  options: [
    { id: "allow-once", kind: "allow-once", label: "Permitir" },
    { id: "allow-always", kind: "allow-always", label: "Sempre permitir" },
    { id: "reject-once", kind: "reject-once", label: "Recusar" },
  ],
  createdAt: 1,
};

it("shows the command and answers with the chosen option, OpenBot order", async () => {
  const respond = vi.fn().mockResolvedValue({ ok: true });
  render(<ApprovalCard approval={command} agentName="Backend" respond={respond} />);
  expect(screen.getByRole("heading", { name: "Rodar um comando" })).toBeTruthy();
  expect(screen.getByText("rm -rf dist")).toBeTruthy();
  expect(screen.getByText("ws")).toBeTruthy();
  expect(screen.getByText("Backend quer fazer isto. O turno espera a sua decisão.")).toBeTruthy();
  const labels = [...document.querySelectorAll(".ui-block-actions button")].map((button) => button.textContent);
  expect(labels).toEqual(["Recusar", "Permitir sempre", "Permitir"]);
  fireEvent.click(screen.getByRole("button", { name: "Permitir" }));
  await waitFor(() => expect(respond).toHaveBeenCalledWith("allow-once"));
});

it("shows the error and enables the buttons again when the answer fails", async () => {
  const respond = vi.fn().mockResolvedValue({ ok: false, error: "Este pedido já foi respondido." });
  render(<ApprovalCard approval={{ ...command, kind: "tool", title: "codebrain: pane_send", detail: "Mandar a tarefa ao QA" }} respond={respond} />);
  expect(screen.getByRole("heading", { name: "Usar uma ferramenta" })).toBeTruthy();
  expect(screen.getByText("Mandar a tarefa ao QA")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Este pedido já foi respondido.");
  expect((screen.getByRole("button", { name: "Recusar" }) as HTMLButtonElement).disabled).toBe(false);
});

it("shows paths with single separators, relative to the project", async () => {
  const { displayPath, relativeIn } = await import("./ApprovalCard");
  expect(displayPath("C:\\\\Users\\\\me\\\\ws-chat")).toBe("C:\\Users\\me\\ws-chat");
  expect(displayPath("C:\\Users\\me\\ws-chat", "C:/Users/me/ws-chat")).toBe("ws-chat");
  expect(displayPath("C:\\Users\\me\\ws-chat\\src\\a.ts", "C:\\Users\\me\\ws-chat")).toBe("src\\a.ts");
  expect(relativeIn("Cria a pasta mock-dir C:\\Users\\me\\ws-chat\\mock-dir", "C:\\Users\\me\\ws-chat")).toBe("Cria a pasta mock-dir mock-dir");
  expect(relativeIn("Lê D:\\outro\\x.txt", "C:\\Users\\me\\ws-chat")).toBe("Lê D:\\outro\\x.txt");
});

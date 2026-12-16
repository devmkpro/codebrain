import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n/runtime";
import { useNavStore } from "../../stores/nav-store";
import { usePanesStore } from "../../stores/panes-store";
import { appStorage } from "../../stores/persist-storage";
import { useShellStore } from "../../stores/shell-store";
import { useChatViewStore } from "../../components/chat/chat-view-store";
import { AccessPage, accessRows, badgeOf, hostInput } from "./AccessPage";

const detection = {
  at: 1,
  tools: { ssh: { found: true } },
  items: [
    { id: "ssh-host:prod", kind: "ssh-host", name: "prod", detail: "deploy@10.0.0.5:2222", state: "unknown", source: "~/.ssh/config", command: "ssh prod", knownHost: false },
    { id: "ssh-host:salvo", kind: "ssh-host", name: "salvo", state: "unknown", source: "~/.ssh/config", command: "ssh salvo" },
    { id: "aws:corp", kind: "aws", name: "corp", detail: "SSO", state: "unknown", source: "~/.aws", command: "aws sso login --profile corp" },
    { id: "glab:gitlab.com", kind: "glab", name: "GitLab", detail: "gitlab.com · mk", state: "ready", source: "glab" },
    { id: "gh:missing", kind: "gh", name: "GitHub CLI", state: "missing", source: "gh", install: "winget install GitHub.cli" },
    { id: "ssh-key:id_ed25519", kind: "ssh-key", name: "id_ed25519", detail: "ed25519 · SHA256:x", state: "ready", source: "~/.ssh" },
  ],
} as const;

const vaultHost = {
  id: "h1",
  label: "Salvo",
  hostname: "salvo",
  port: 22,
  username: "root",
  credentialId: "c1",
  useSshConfig: true,
  ssmTunnel: { instanceId: "i-1", region: "us-east-1", profile: "corp", localPort: 2201 },
  allowAgentAccess: false,
  createdAt: "",
  updatedAt: "",
};
let app: any;

beforeEach(() => {
  setLocale("pt-BR");
  useChatViewStore.setState({ sidePanel: null, sshPaneId: null, sshPaneIds: [], maximized: false });
  useShellStore.setState({ hiddenSshAccessIds: [] });
  app = {
    notify: vi.fn(),
    workspaces: { recent: vi.fn(async () => []) },
    access: {
      detect: vi.fn(async () => ({ ok: true, detection })),
      test: vi.fn(async ({ id, connect }: { id: string; connect?: boolean }) =>
        id === "aws:corp"
          ? { ok: false, state: "expired", summary: "Sessão expirada" }
          : connect
            ? { ok: false, state: "unknown", hostKey: "unknown", summary: "deploy@10.0.0.5:2222" }
            : { ok: true, state: "unknown", summary: "deploy@10.0.0.5:2222" },
      ),
    },
    accessVault: {
      status: vi.fn(async () => ({ ok: true, status: { available: true, backend: "dpapi" } })),
      list: vi.fn(async () => ({ ok: true, hosts: [vaultHost], credentials: [] })),
      saveHost: vi.fn(async () => ({ ok: true })),
      saveCredential: vi.fn(async () => ({ ok: true, credential: {} })),
      importSsmLauncher: vi.fn(async () => ({ ok: true, imported: 1, skipped: 0 })),
      deleteHost: vi.fn(async () => ({ ok: true })),
      openSsh: vi.fn(async () => ({ ok: true })),
    },
    pty: { spawn: vi.fn(async () => ({ ok: true, paneId: "sh1" })), write: vi.fn() },
  };
  (window as any).codeBrainApp = app;
  useNavStore.setState({ tabs: [{ id: "t", workspacePath: "C:\\proj", view: { kind: "workspace" } }], activeTabIndex: 0 } as any);
});

afterEach(() => {
  cleanup();
  delete (window as any).codeBrainApp;
});

async function openMenu(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Ações de ${name}` }));
}

describe("dados", () => {
  it("cofre primeiro e sem repetir o host do ssh config já salvo", () => {
    const rows = accessRows(detection as any, [vaultHost]);
    expect(rows[0]).toMatchObject({ id: "vault:h1", kind: "vault", command: "ssh salvo" });
    expect(rows.some((row) => row.id === "ssh-host:salvo")).toBe(false);
  });

  it("selos: conectado, não testado, desconectado (deslogado não é erro)", () => {
    expect(badgeOf("ready")).toBe("ready");
    expect(badgeOf("unknown")).toBe("untested");
    expect(badgeOf("expired")).toBe("disconnected");
    expect(badgeOf("signed-out")).toBe("disconnected");
  });

  it("o desfazer recria o host com credencial e túnel SSM", () => {
    expect(hostInput(vaultHost as any)).toMatchObject({ credentialId: "c1", ssmTunnel: vaultHost.ssmTunnel, useSshConfig: true });
  });
});

describe("Acessos", () => {
  it("abas Máquinas, Nuvem e Git, com contagem e sem jargão no topo", async () => {
    render(<AccessPage />);
    expect(await screen.findByRole("tab", { name: "Máquinas 3" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Nuvem 1" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Git 2" })).toBeNull();
    expect(screen.queryByText(/dpapi|Criptografia do sistema/)).toBeNull();
    expect(screen.getByRole("button", { name: "Salvo, Cofre, Não testado" })).toBeTruthy();

  });

  it("menu …: testar conexão não aceita host desconhecido", async () => {
    render(<AccessPage />);
    fireEvent.click(await screen.findByRole("button", { name: "prod, SSH, Não testado" }));
    const panel = await screen.findByRole("complementary", { name: "prod" });
    fireEvent.click(within(panel).getByRole("button", { name: "Testar conexão" }));
    expect(await within(panel).findByText(/ainda não foi confirmada/)).toBeTruthy();
    expect(app.access.test).toHaveBeenCalledWith({ id: "ssh-host:prod", connect: true });
    expect(screen.getByRole("button", { name: "prod, SSH, Erro" })).toBeTruthy();
  });

  it("remove hosts e chaves detectados da lista e oferece restauração", async () => {
    const page = render(<AccessPage />);
    for (const name of ["prod", "id_ed25519"]) {
      await openMenu(name);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Remover da lista" }));
      expect(screen.queryByRole("button", { name: `Ações de ${name}` })).toBeNull();
    }
    expect(app.accessVault.deleteHost).not.toHaveBeenCalled();
    expect(await appStorage.getItem("codebrain.shell")).toMatchObject({
      state: { hiddenSshAccessIds: ["ssh-host:prod", "ssh-key:id_ed25519"] },
    });
    page.unmount();

    render(<AccessPage />);
    const hidden = await screen.findByRole("button", { name: "Mostrar ocultos (2)" });
    expect(screen.queryByRole("button", { name: "Ações de prod" })).toBeNull();
    fireEvent.click(hidden);
    expect(screen.getByRole("button", { name: "prod, SSH, Oculto" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "id_ed25519, Chave SSH, Oculto" })).toBeTruthy();
    await openMenu("prod");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Restaurar na lista" }));
    expect(screen.getByRole("button", { name: "prod, SSH, Não testado" })).toBeTruthy();
  });

  it("conceder a agentes e editar mantêm os campos do host", async () => {
    render(<AccessPage />);
    await openMenu("Salvo");
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Conceder a agentes" }).catch(() => screen.getByRole("menuitem", { name: "Conceder a agentes" })));
    await waitFor(() => expect(app.accessVault.saveHost).toHaveBeenCalledWith(expect.objectContaining({ id: "h1", allowAgentAccess: true, credentialId: "c1", ssmTunnel: vaultHost.ssmTunnel })));
    await openMenu("Salvo");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Editar" }));
    const panel = await screen.findByRole("complementary", { name: "Editar Salvo" });
    expect((within(panel).getByLabelText("Instância EC2") as HTMLInputElement).value).toBe("i-1");
    fireEvent.change(within(panel).getByLabelText("Porta"), { target: { value: "2200" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(app.accessVault.saveHost).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: "h1", port: 2200, credentialId: "c1", ssmTunnel: { instanceId: "i-1", region: "us-east-1", profile: "corp", localPort: 2201 } }),
      ),
    );
  });

  it("credencial: o valor só sai do campo para o cofre e o campo fica limpo", async () => {
    render(<AccessPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Adicionar acesso" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Credencial" }));
    const panel = await screen.findByRole("complementary", { name: "Nova credencial" });
    fireEvent.change(within(panel).getByLabelText("Nome"), { target: { value: "Chave prod" } });
    const secret = within(panel).getByLabelText(/Caminho completo da chave/) as HTMLInputElement;
    fireEvent.change(secret, { target: { value: "C:\\Users\\x\\.ssh\\id_ed25519" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Salvar" }));
    await waitFor(() =>
      expect(app.accessVault.saveCredential).toHaveBeenCalledWith({ label: "Chave prod", kind: "ssh-key-path", allowAgentAccess: false, secret: "C:\\Users\\x\\.ssh\\id_ed25519" }),
    );
    expect(secret.value).toBe("");
  });

  it("importa o .bat do SSM pelo menu Adicionar acesso", async () => {
    const { container } = render(<AccessPage />);
    await screen.findByRole("button", { name: "Salvo, Cofre, Não testado" });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["aws ssm start-session --target i-1"], "tunel.bat");
    Object.defineProperty(file, "text", { value: async () => "aws ssm start-session --target i-1" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(app.accessVault.importSsmLauncher).toHaveBeenCalledWith({ contents: "aws ssm start-session --target i-1" }));
    expect(await screen.findByText("Túneis SSM configurados para 1 hosts. Ignorados: 0.")).toBeTruthy();
  });

  it("excluir pede confirmação e oferece desfazer", async () => {
    app.accessVault.deleteHost.mockImplementation(async () => {
      app.accessVault.list.mockResolvedValue({ ok: true, hosts: [], credentials: [] });
      return { ok: true };
    });
    render(<AccessPage />);
    await openMenu("Salvo");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Excluir" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.getByRole("dialog"));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Excluir" }));
    });
    await waitFor(() => expect(app.accessVault.deleteHost).toHaveBeenCalledWith({ id: "h1", confirmed: true }));
    expect(await screen.findByRole("button", { name: "Mostrar ocultos (1)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ações de salvo" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(app.accessVault.saveHost).toHaveBeenCalledWith(expect.objectContaining({ label: "Salvo", hostname: "salvo", credentialId: "c1" })));
    expect(useShellStore.getState().hiddenSshAccessIds).toEqual([]);
  });

  it("adiciona a sessão SSH retornada pelo cofre sem navegar para outro projeto", async () => {
    app.accessVault.openSsh.mockResolvedValue({ ok: true, paneId: "ssh-1" });
    const previous = (usePanesStore.getState() as { panes: unknown[] }).panes;
    usePanesStore.setState({ panes: [{ id: "ssh-0", ssh: true, cwd: "C:/proj" }, { id: "ssh-1", ssh: true, cwd: "C:/outro" }] } as any);
    useChatViewStore.getState().openSshTerminal("ssh-0");
    try {
      render(<AccessPage />);
      await openMenu("Salvo");
      fireEvent.click(await screen.findByRole("menuitem", { name: /Abrir terminal/i }));
      await waitFor(() => expect(useChatViewStore.getState()).toMatchObject({ sidePanel: "ssh", sshPaneId: "ssh-1", sshPaneIds: ["ssh-0", "ssh-1"] }));
      expect(useNavStore.getState().tabs.map((tab) => tab.workspacePath)).toEqual(["C:\\proj"]);
      expect(app.accessVault.openSsh).toHaveBeenCalledWith({ hostId: "h1" });
      expect(app.pty.spawn).not.toHaveBeenCalled();
    } finally {
      useChatViewStore.getState().setSidePanel(null);
      usePanesStore.setState({ panes: previous } as any);
    }
  });

  it("Git em configura??es mostra os CLIs sem as abas de acessos", async () => {
    render(<AccessPage initialTab="git" gitSettings />);
    expect(await screen.findByRole("button", { name: "GitLab, GitLab CLI, Conectado" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /M?quinas/ })).toBeNull();
  });

  it.each([["gh", "GitHub", "github.com"], ["glab", "GitLab", "gitlab.example.com"]])("inicia login %s no terminal com servidor informado", async (kind, name, host) => {
    app.access.detect.mockResolvedValue({ ok: true, detection: { at: 1, tools: {}, items: [{ id: `${kind}:signed-out`, kind, name, detail: kind === "gh" ? "github.com" : "gitlab.com", state: "signed-out", source: kind }] } });
    render(<AccessPage initialTab="git" gitSettings />);
    fireEvent.click(await screen.findByRole("button", { name: `${name}, ${name} CLI, Desconectado` }));
    const panel = await screen.findByRole("complementary", { name });
    fireEvent.change(within(panel).getByLabelText("Servidor"), { target: { value: host } });
    fireEvent.click(within(panel).getByRole("button", { name: "Conectar" }));
    await waitFor(() => expect(app.pty.write).toHaveBeenCalledWith("sh1", `${kind} auth login --hostname ${host}\r`));
  });

  it("GitHub CLI ausente oferece o comando sem abrir terminal", async () => {
    render(<AccessPage initialTab="git" />);
    fireEvent.click(await screen.findByRole("button", { name: "GitHub CLI, GitHub CLI, N\u00e3o instalado" }));
    const panel = await screen.findByRole("complementary", { name: "GitHub CLI" });
    expect(within(panel).getByText(/winget install GitHub.cli/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /Copiar/ })).toBeTruthy();
    expect(app.pty.spawn).not.toHaveBeenCalled();
  });

  it("AWS expirada vira Erro e mostra o comando de entrar", async () => {
    render(<AccessPage initialTab="cloud" />);
    fireEvent.click(await screen.findByRole("button", { name: "corp, AWS, Não testado" }));
    const panel = await screen.findByRole("complementary", { name: "corp" });
    fireEvent.click(within(panel).getByRole("button", { name: "Testar" }));
    expect(await within(panel).findByText(/aws sso login --profile corp/, { selector: ".ob-tone" })).toBeTruthy();
  });

  it("deslogado é Desconectado com Entrar; Docker com nome humano; credencial fora da contagem", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    app.access.detect.mockResolvedValue({
      ok: true,
      detection: {
        at: 1,
        tools: {},
        items: [
          { id: "gcloud:", kind: "gcloud", name: "Google Cloud", state: "signed-out", source: "gcloud", command: "gcloud auth login" },
          { id: "docker:default", kind: "docker", name: "default", detail: "npipe:////./pipe/docker_engine", state: "unknown", source: "docker", meta: { context: "default", current: true, endpoint: "npipe:////./pipe/docker_engine", desktop: true } },
        ],
      },
    });
    app.accessVault.list.mockResolvedValue({ ok: true, hosts: [vaultHost], credentials: [{ id: "c1", label: "Chave", kind: "ssh-key-path", allowAgentAccess: false, hasSecret: true, createdAt: "", updatedAt: "" }] });
    render(<AccessPage initialTab="cloud" />);
    expect(await screen.findByRole("tab", { name: "Máquinas 1" })).toBeTruthy();
    const docker = await screen.findByRole("button", { name: "Docker Desktop, Docker, Não testado" });
    expect(docker.textContent).toMatch(/Contexto padrão \(em uso\)/);
    expect(docker.textContent).not.toMatch(/npipe/);
    fireEvent.click(screen.getByRole("button", { name: "Google Cloud, Google Cloud, Desconectado" }));
    const panel = await screen.findByRole("complementary", { name: "Google Cloud" });
    expect(within(panel).queryByText("Erro")).toBeNull();
    expect(within(panel).getByText(/gcloud auth login/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /Copiar/ })).toBeTruthy();
    expect(app.pty.spawn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("menu …: Testar conexão de um host do cofre mostra Erro com o motivo", async () => {
    app.access.test.mockResolvedValue({ ok: false, state: "unknown", summary: "root@salvo · sem resposta (tempo esgotado)" });
    render(<AccessPage />);
    await openMenu("Salvo");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Testar conexão" }));
    await waitFor(() => expect(app.access.test).toHaveBeenCalledWith({ id: "vault:h1", connect: true }));
    const row = await screen.findByRole("button", { name: "Salvo, Cofre, Erro" });
    expect(row.textContent).toMatch(/tempo esgotado/);
  });

  it("Saiba mais leva o que é técnico", async () => {
    render(<AccessPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Saiba mais" }));
    expect(await screen.findByText(/cifradas pelo sistema operacional \(dpapi\)/)).toBeTruthy();
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describeShell, inferShellBusyFromPrompt, paneSafety, shellWriteGuard } from "./pane-safety.js";

const ptyWith = (lines) => ({ list: () => [{ paneId: "ssh", agent: "shell" }], read: () => lines });
const opts = { paneConfigs: new Map([["ssh", { agent: "shell", ownerPaneId: "worker" }]]) };

describe("inferShellBusyFromPrompt", () => {
  it.each([
    "deploy@example-host:~$",
    "root@example-host:/var/www# ",
    "(venv) user@host:~/app$ ",
    "[deploy@web01 current]$",
    "PS C:\\Users\\dev> ",
    "C:\\Projetos>",
  ])("reconhece prompt ocioso: %s", (prompt) => {
    expect(inferShellBusyFromPrompt(ptyWith(["Last login: x", prompt, "", "   "]), "ssh")).toBe(false);
  });

  it.each([
    "deploy@example-host:~$ sleep 100",
    ">>> ",
    "mysql> ",
    "[sudo] password for deploy:",
    "Building assets... 42%",
  ])("mantém desconhecido fora de um prompt de shell: %s", (line) => {
    expect(inferShellBusyFromPrompt(ptyWith(["user@host:~$", line]), "ssh")).toBeNull();
  });

  it("remove sequências ANSI antes de comparar", () => {
    expect(inferShellBusyFromPrompt(ptyWith(["\x1b[01;32muser@host\x1b[00m:\x1b[01;34m~\x1b[00m$ "]), "ssh")).toBe(false);
  });

  it("reconhece um prompt repetido por redraw, mas não saída arbitrária", () => {
    expect(inferShellBusyFromPrompt(ptyWith(["user@host:~$\ruser@host:~$"]), "ssh")).toBe(false);
    expect(inferShellBusyFromPrompt(ptyWith(["program output\ruser@host:~$"]), "ssh")).toBeNull();
  });

  it("reconhece o prompt conhecido após saída sem quebra de linha", () => {
    const lines = ["maike@aiparts:~$ cat state.json", '{"id":"arena"}maike@aiparts:~$ '];
    expect(inferShellBusyFromPrompt(ptyWith(lines), "ssh")).toBe(false);
  });

  it("não aceita um sufixo de prompt sem comando anterior correspondente", () => {
    expect(inferShellBusyFromPrompt(ptyWith(["output maike@aiparts:~$ "]), "ssh")).toBeNull();
    expect(inferShellBusyFromPrompt(ptyWith(["other@host:~$ cat file", "output maike@aiparts:~$ "]), "ssh")).toBeNull();
    expect(inferShellBusyFromPrompt(ptyWith(["maike@aiparts:~$ cat file", "output maike@aiparts:~$ still running"]), "ssh")).toBeNull();
  });

  it("sem buffer legível o estado continua desconhecido", () => {
    expect(inferShellBusyFromPrompt({}, "ssh")).toBeNull();
    expect(inferShellBusyFromPrompt(ptyWith([]), "ssh")).toBeNull();
  });
});

describe("paneSafety com terminal SSH sem estado explícito", () => {
  it("libera o dono quando o prompt está ocioso", () => {
    const info = paneSafety(ptyWith(["deploy@example-host:~$"]), opts, "ssh");
    expect(info.shellBusy).toBe(false);
    expect(shellWriteGuard(info, "worker")).toEqual({ ok: true });
    expect(shellWriteGuard(info, "other")).toMatchObject({ ok: false, code: "shell_owner_mismatch" });
  });

  it("recusa enquanto um comando ainda produz saída", () => {
    const info = paneSafety(ptyWith(["deploy@example-host:~$ tail -f app.log", "[info] request"]), opts, "ssh");
    expect(shellWriteGuard(info, "worker")).toMatchObject({ ok: false, code: "shell_state_unknown" });
  });

  it("estado explícito ocupado vence o prompt", () => {
    const busy = { paneConfigs: new Map([["ssh", { agent: "shell", ownerPaneId: "worker", shellBusy: true }]]) };
    const info = paneSafety(ptyWith(["deploy@example-host:~$"]), busy, "ssh");
    expect(shellWriteGuard(info, "worker")).toMatchObject({ ok: false, code: "shell_busy" });
  });
});

describe("describeShell", () => {
  const pty = (lines) => ({ read: () => lines });
  it("tells a password prompt, a confirmation, a finished prompt and a running command apart", () => {
    expect(describeShell(pty(["$ sudo find /", "[sudo] password for devmk: "]), "p").state).toBe("password");
    expect(describeShell(pty(["Are you sure you want to continue connecting (yes/no/[fingerprint])? "]), "p").state).toBe("confirm");
    expect(describeShell(pty(["devmk@tom:~$ ls", "a b", "devmk@tom:~$ "]), "p").state).toBe("idle");
    expect(describeShell(pty(["devmk@tom:~$ sudo find / -name x", "/usr/x"]), "p")).toEqual({ state: "running", lastLine: "/usr/x" });
  });
  it("explains why a write was refused", () => {
    const base = { agent: "shell", ownerPaneId: "me", shellBusy: null, readOnly: false };
    const password = shellWriteGuard({ ...base, waiting: "password", lastLine: "[sudo] password for devmk:" }, "me");
    expect(password).toMatchObject({ ok: false, code: "shell_state_unknown", waiting: "password" });
    expect(password.error).toMatch(/senha/);
    expect(shellWriteGuard({ ...base, waiting: "running" }, "me").error).toMatch(/rodando/);
  });
});

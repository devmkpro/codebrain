// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildPtyEnvironment } from "../../pty-environment";
import { applyNoAutoUpdateEnv, withCodexNoUpdateArgs } from "./cli-update-guard";

describe("CLIs nunca se atualizam sozinhos", () => {
  it("desliga o autoatualizador do Claude Code, OpenClaude, Copilot e CLIs npm em todo PTY", () => {
    const env = buildPtyEnvironment({ PATH: "/bin" }, {}, "linux");
    expect(env.DISABLE_AUTOUPDATER).toBe("1");
    expect(env.COPILOT_AUTO_UPDATE).toBe("false");
    expect(env.NO_UPDATE_NOTIFIER).toBe("1");
  });

  it("um override explícito do pane continua valendo", () => {
    const env = buildPtyEnvironment({}, { DISABLE_AUTOUPDATER: "0" }, "linux");
    expect(env.DISABLE_AUTOUPDATER).toBe("0");
  });

  it("Codex: desliga atualização, checagem de versão e o daemon que se atualiza", () => {
    const args = withCodexNoUpdateArgs(["--no-alt-screen"]);
    expect(args).toEqual([
      "--no-alt-screen",
      "--disable", "in_app_updates",
      "--disable", "daemon_auto_start",
      "-c", "check_for_update_on_startup=false",
      "--no-daemon",
    ]);
  });

  it("Codex: não duplica flags que já vieram e funciona após `resume <id>`", () => {
    const once = withCodexNoUpdateArgs(["resume", "abc", "--disable=in_app_updates"]);
    expect(once.slice(0, 2)).toEqual(["resume", "abc"]);
    expect(once.filter((arg) => arg.includes("in_app_updates"))).toHaveLength(1);
    expect(withCodexNoUpdateArgs(once)).toEqual(once);
  });

  it("app dev isolado: LOCALAPPDATA vai para dentro do HOME da sandbox", () => {
    const env = buildPtyEnvironment(
      { USERPROFILE: "C:\\sandbox\\home", LOCALAPPDATA: "C:\\Users\\real\\AppData\\Local" },
      {},
      "win32",
    );
    expect(env.LOCALAPPDATA).toBe("C:\\sandbox\\home\\AppData\\Local");
    expect(env.LOCALAPPDATA.toLowerCase()).not.toContain("\\users\\real\\");
  });

  it("instalação normal: LOCALAPPDATA dentro do perfil não muda", () => {
    const env = applyNoAutoUpdateEnv({ USERPROFILE: "C:\\Users\\ana", LOCALAPPDATA: "C:\\Users\\Ana\\AppData\\Local" }, "win32");
    expect(env.LOCALAPPDATA).toBe("C:\\Users\\Ana\\AppData\\Local");
    expect(applyNoAutoUpdateEnv({ HOME: "/home/ana" }, "linux").LOCALAPPDATA).toBeUndefined();
  });
});

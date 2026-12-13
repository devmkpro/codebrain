// @vitest-environment node
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMainLocale } from "../i18n";
import { classify, createInstaller, scriptUrlFromCommand, UAC_DECLINED, type InstallRunner } from "./cli-installer";

const KIMI = `powershell -ExecutionPolicy Bypass -c "irm https://code.kimi.com/kimi-code/install.ps1 | iex"`;

describe("instalador de CLI", () => {
  let temp: string;
  let run: ReturnType<typeof vi.fn>;
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    setMainLocale("pt-BR");
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "cb-installer-test-"));
    run = vi.fn<InstallRunner>(async () => ({ code: 0, output: "==> Done." }));
    fetcher = vi.fn(async () => new Response("Write-Host 'instalando'"));
  });
  afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));
  const installer = () => createInstaller({ run: run as unknown as InstallRunner, fetch: fetcher as unknown as typeof fetch, tempDir: temp, platform: "win32" });

  it("extrai a URL só de comandos irm | iex em https", () => {
    expect(scriptUrlFromCommand(KIMI)).toBe("https://code.kimi.com/kimi-code/install.ps1");
    expect(scriptUrlFromCommand(`powershell -c "iex (irm https://hermes-agent.nousresearch.com/install.ps1)"`)).toBe("https://hermes-agent.nousresearch.com/install.ps1");
    expect(scriptUrlFromCommand(`powershell -c "irm 'https://cursor.com/install?win32=true' | iex"`)).toBe("https://cursor.com/install?win32=true");
    expect(scriptUrlFromCommand(`powershell -c "irm http://evil.test/x.ps1 | iex"`)).toBeNull();
    expect(scriptUrlFromCommand("npm install -g x")).toBeNull();
  });

  it("baixa o script para um arquivo e roda com -File, sem irm | iex na linha de comando", async () => {
    let seenFile = "";
    run.mockImplementation(async (_file: string, args: string[]) => {
      seenFile = args[args.indexOf("-File") + 1];
      expect(fs.readFileSync(seenFile, "utf8")).toBe("\uFEFFWrite-Host 'instalando'");
      return { code: 0, output: "ok" };
    });
    await expect(installer().installFromScript("Kimi Code", KIMI)).resolves.toEqual({ ok: true });
    const [file, args] = run.mock.calls[0];
    expect(file).toBe("powershell.exe");
    expect(args).toEqual(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", seenFile]);
    expect(args.join(" ")).not.toMatch(/iex|irm|RunAs/i);
    expect(fs.existsSync(seenFile)).toBe(false);
  });

  it("acesso negado na instalação por usuário pede admin, sem elevar sozinho", async () => {
    run.mockResolvedValue({ code: 1, output: "Move-Item : Access to the path is denied." });
    const result = await installer().installFromScript("Kimi Code", KIMI);
    expect(result).toMatchObject({ ok: false, code: "accessDenied", needsAdmin: true, error: "O Windows negou a instalação de Kimi Code sem permissão de administrador." });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("EPERM ao criar o processo também conta como falta de permissão", () => {
    expect(classify({ code: null, output: "", error: Object.assign(new Error("spawn EPERM"), { code: "EPERM" }) }, "Kimi Code", false)).toMatchObject({ code: "accessDenied", needsAdmin: true });
  });

  it("com elevated, roda pelo Start-Process -Verb RunAs e trata a recusa do UAC", async () => {
    run.mockResolvedValue({ code: UAC_DECLINED, output: "" });
    const result = await installer().installFromScript("Kimi Code", KIMI, { elevated: true });
    const args: string[] = run.mock.calls[0][1];
    const script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
    expect(script).toContain("-Verb RunAs");
    expect(script).toContain("install.ps1");
    expect(result).toMatchObject({ ok: false, code: "elevationDeclined", error: "A instalação de Kimi Code foi cancelada porque a permissão de administrador não foi concedida." });
    expect(result.needsAdmin).toBeUndefined();
  });

  it("falha de download vira mensagem humana", async () => {
    fetcher.mockResolvedValue(new Response("x", { status: 503 }));
    await expect(installer().installFromScript("Kimi Code", KIMI)).resolves.toMatchObject({ ok: false, code: "download", error: expect.stringContaining("Não foi possível baixar o instalador de Kimi Code (HTTP 503)") });
    expect(run).not.toHaveBeenCalled();
  });

  it("tempo esgotado e erro comum, em português e inglês", () => {
    expect(classify({ code: null, output: "", timedOut: true }, "Kimi Code", false).error).toBe("A instalação de Kimi Code passou de 10 minutos e foi interrompida.");
    setMainLocale("en");
    expect(classify({ code: 2, output: "\x1B[31merror: checksum mismatch\x1B[0m" }, "Kimi Code", false).error).toBe("The Kimi Code install failed: error: checksum mismatch");
  });

  it("winget: escopo do usuário, já instalado é sucesso, pacote só de máquina pede admin", async () => {
    await installer().installTool("gh");
    expect(run.mock.calls[0]).toEqual(["winget.exe", expect.arrayContaining(["install", "--id", "GitHub.cli", "--scope", "user", "--disable-interactivity"]), expect.any(Number)]);
    run.mockResolvedValueOnce({ code: -1978335189, output: "" });
    await expect(installer().installTool("aws")).resolves.toEqual({ ok: true });
    run.mockResolvedValueOnce({ code: -1978335216, output: "" });
    await expect(installer().installTool("gcloud")).resolves.toMatchObject({ code: "accessDenied", needsAdmin: true });
    run.mockResolvedValueOnce({ code: null, output: "", error: Object.assign(new Error("x"), { code: "ENOENT" }) });
    await expect(installer().installTool("gh")).resolves.toMatchObject({ code: "wingetMissing" });
  });

  it("winget elevado não usa --scope user e passa pelo RunAs", async () => {
    await installer().installTool("gcloud", { elevated: true });
    const args: string[] = run.mock.calls[0][1];
    const script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
    expect(script).toContain("'winget.exe' -Verb RunAs");
    expect(script).toContain("'Google.CloudSDK'");
    expect(script).not.toContain("--scope");
  });

  it("recusa ferramenta desconhecida", async () => {
    await expect(installer().installTool("rm -rf")).resolves.toMatchObject({ ok: false, code: "unsupported" });
    expect(run).not.toHaveBeenCalled();
  });
});

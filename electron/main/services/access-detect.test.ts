// @vitest-environment node
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { __resetAccessCache, awsProfiles, detectAccess, knownHostNames, parseSshConfig, testAccess, type Runner } from "./access-detect";

const HOME = path.join("/fake", "home");
afterEach(() => {
  __resetAccessCache();
  vi.unstubAllEnvs();
});

const SSH_CONFIG = `
Host *
  ServerAliveInterval 30
Host prod prod-alias
  HostName 10.0.0.5
  User deploy
  Port 2222
  ProxyJump bastion
  IdentityFile ~/.ssh/id_ed25519
Host bastion
  HostName bastion.example.com
  User ec2-user
Match host foo
  User nobody
`;

const files: Record<string, string> = {
  [path.join(HOME, ".ssh", "config")]: SSH_CONFIG,
  [path.join(HOME, ".ssh", "known_hosts")]: "bastion.example.com ssh-ed25519 AAAA\n|1|hash= ssh-rsa AAAA\n[10.0.0.5]:2222 ssh-ed25519 AAAA\n",
  [path.join(HOME, ".aws", "config")]: "[default]\nregion = us-east-1\n[profile corp]\nsso_start_url = https://x.awsapps.com/start\n[sso-session corp]\nsso_region = us-east-1\n",
  [path.join(HOME, ".aws", "credentials")]: "[default]\naws_access_key_id = AKIA_NAO_DEVE_SAIR\naws_secret_access_key = SEGREDO_NAO_DEVE_SAIR\n[legacy]\naws_access_key_id = X\n",
};

function fakeRunner(found: string[], answers: Record<string, { code?: number; stdout?: string; stderr?: string }> = {}): Runner & { calls: string[][] } {
  const calls: string[][] = [];
  const run = (async (command: string, args: string[]) => {
    calls.push([command, ...args]);
    if (command === "where.exe" || command === "which") {
      return found.includes(args[0]!) ? { code: 0, stdout: `/bin/${args[0]}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    }
    const key = [path.basename(command), ...args].join(" ");
    const answer = Object.entries(answers).find(([prefix]) => key.startsWith(prefix))?.[1];
    return { code: answer?.code ?? 0, stdout: answer?.stdout ?? "", stderr: answer?.stderr ?? "" };
  }) as Runner & { calls: string[][] };
  run.calls = calls;
  return run;
}

const env = (run: Runner) => ({
  home: HOME,
  platform: "linux" as NodeJS.Platform,
  run,
  readFile: (file: string) => files[file] ?? null,
  listDir: (dir: string) => (dir === path.join(HOME, ".ssh") ? ["config", "known_hosts", "id_ed25519", "id_ed25519.pub", "orphan.pub", "credentials"] : []),
  exists: (file: string) => file === path.join(HOME, ".aws"),
});

describe("parsers", () => {
  it("ssh config: só hosts nomeados, com os campos de cada um", () => {
    const hosts = parseSshConfig(SSH_CONFIG);
    expect(hosts.map((host) => host.alias)).toEqual(["prod", "prod-alias", "bastion"]);
    expect(hosts[0]).toEqual({ alias: "prod", hostname: "10.0.0.5", user: "deploy", port: "2222", proxyJump: "bastion", identityFile: "id_ed25519" });
  });

  it("known_hosts: ignora entradas com hash e entende [host]:porta", () => {
    const names = knownHostNames(files[path.join(HOME, ".ssh", "known_hosts")]!);
    expect(names.has("bastion.example.com")).toBe(true);
    expect(names.has("10.0.0.5:2222")).toBe(true);
    expect([...names].some((name) => name.startsWith("|"))).toBe(false);
  });

  it("aws: nomes de perfil e SSO, sem tocar nos valores", () => {
    const profiles = awsProfiles(files[path.join(HOME, ".aws", "config")]!, files[path.join(HOME, ".aws", "credentials")]!);
    expect(profiles).toEqual([
      { name: "default", sso: false },
      { name: "corp", sso: true },
      { name: "legacy", sso: false },
    ]);
  });
});

describe("detectAccess", () => {
  it.each(["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"])("detecta gh instalado em %s fora do PATH", async (variable) => {
    const installDir = "D:\\Aplicativos";
    const executable = `${installDir}\\GitHub CLI\\gh.exe`;
    vi.stubEnv(variable, installDir);
    const run = fakeRunner([]);
    const auth = vi.fn<Runner>(async (command, args) => command === executable
      ? { code: 1, stdout: "", stderr: "You are not logged into any GitHub hosts." }
      : run(command, args));
    const options = { ...env(auth), platform: "win32" as const, exists: (file: string) => file === executable };

    const detection = await detectAccess(options);

    expect(detection.tools.gh).toEqual({ found: true });
    expect(detection.items.filter((item) => item.kind === "gh")).toMatchObject([{ id: "gh:github.com", state: "signed-out" }]);
    expect(run.calls).toContainEqual(["where.exe", "gh"]);
    expect(auth).toHaveBeenCalledWith(executable, ["auth", "status"], 20_000);
    expect(await testAccess("gh:github.com", options)).toMatchObject({ ok: false, state: "signed-out" });
    expect(auth.mock.calls.filter(([command]) => command === executable)).toHaveLength(2);
  });

  it("junta ssh, chaves, aws, gcloud e glab, e sugere instalar o que falta", async () => {
    const run = fakeRunner(["ssh", "ssh-keygen", "gcloud", "glab", "aws"], {
      "ssh-keygen -l -f": { stdout: "256 SHA256:abcDEF user@pc (ED25519)\n" },
      "gcloud auth list": { stdout: JSON.stringify([{ account: "dev@example.com", status: "ACTIVE" }]) },
      "gcloud config configurations list": { stdout: JSON.stringify([{ name: "default", properties: { core: { account: "dev@example.com", project: "meu-projeto" } } }]) },
      "glab auth status": { stdout: "gitlab.com\n  ✓ Logged in to gitlab.com as devmk\n" },
    });
    const detection = await detectAccess(env(run));
    const byId = Object.fromEntries(detection.items.map((item) => [item.id, item]));
    expect(byId["ssh-host:prod"]).toMatchObject({ detail: "deploy@10.0.0.5:2222 · via bastion", knownHost: true, command: "ssh prod" });
    expect(byId["ssh-host:bastion"]).toMatchObject({ knownHost: true });
    expect(byId["ssh-key:id_ed25519"]).toMatchObject({ detail: "ed25519 · SHA256:abcDEF" });
    expect(byId["ssh-key:orphan"]).toBeUndefined();
    expect(byId["ssh-key:credentials"]).toBeUndefined();
    expect(byId["aws:corp"]).toMatchObject({ detail: "SSO", command: "aws sso login --profile corp" });
    expect(byId["gcloud:dev@example.com"]).toMatchObject({ state: "ready", detail: "meu-projeto", meta: { active: true, project: "meu-projeto" } });
    expect(byId["glab:gitlab.com"]).toMatchObject({ state: "ready", detail: "gitlab.com · devmk" });
    expect(byId["gh:missing"]).toMatchObject({ state: "missing", name: "GitHub CLI" });
    // Nenhum segredo sai daqui, e só a chave pública é aberta.
    expect(JSON.stringify(detection)).not.toMatch(/NAO_DEVE_SAIR|AKIA/);
    const keygen = run.calls.filter((call) => call[0] === "ssh-keygen");
    expect(keygen.every((call) => call.at(-1)!.endsWith(".pub"))).toBe(true);
  });

  it("um CLI que falha não derruba a detecção", async () => {
    const run = fakeRunner(["gcloud"], { "gcloud auth list": { code: 1, stdout: "not json" } });
    const detection = await detectAccess(env(run));
    expect(detection.items.find((item) => item.kind === "gcloud")).toMatchObject({ state: "signed-out", command: "gcloud auth login" });
    expect(detection.items.some((item) => item.id === "ssh-host:prod")).toBe(true);
  });
});

describe("testAccess", () => {
  it("ssh: resolve pelo -G e, ao conectar, usa BatchMode e StrictHostKeyChecking", async () => {
    const run = fakeRunner([], {
      "ssh -G prod": { stdout: "user deploy\nhostname 10.0.0.5\nport 2222\n" },
      "ssh -o BatchMode=yes": { code: 255, stderr: "No ED25519 host key is known for [10.0.0.5]:2222 and you have requested strict checking.\nHost key verification failed.\n" },
    });
    expect(await testAccess("ssh-host:prod", env(run))).toMatchObject({ ok: true, summary: "deploy@10.0.0.5:2222" });
    const result = await testAccess("ssh-host:prod", { ...env(run), connect: true });
    expect(result).toMatchObject({ ok: false, hostKey: "unknown" });
    const probe = run.calls.find((call) => call.includes("BatchMode=yes"))!;
    expect(probe).toEqual(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes", "prod", "true"]);
  });

  it("ssh: recusa host fora do config e nomes com caracteres de comando", async () => {
    const run = fakeRunner([]);
    expect((await testAccess("ssh-host:outro", env(run))).ok).toBe(false);
    expect((await testAccess("ssh-host:prod;rm -rf /", env(run))).error).toBe("Acesso inválido.");
    expect(run.calls).toHaveLength(0);
  });

  it("host do cofre: testa com BatchMode, sem ~/.ssh/config quando não pedido, e explica a falha", async () => {
    const run = fakeRunner([], { "ssh -o BatchMode=yes": { code: 255, stderr: "ssh: connect to host 10.0.0.9 port 22: Connection timed out" } });
    const result = await testAccess("vault:0b6f-uuid", { ...env(run), vaultHost: { hostname: "10.0.0.9", username: "deploy", port: 22 } });
    expect(result).toEqual({ ok: false, state: "unknown", summary: "deploy@10.0.0.9 · sem resposta (tempo esgotado)" });
    expect(run.calls[0]).toEqual(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes", "-p", "22", "-l", "deploy", "-F", "none", "10.0.0.9", "true"]);
    expect((await testAccess("vault:x", { ...env(run), vaultHost: { hostname: "a;b", username: "u", port: 22 } })).error).toBe("Acesso inválido.");
  });

  it("aws: devolve só a conta e o papel", async () => {
    const run = fakeRunner([], { "aws sts get-caller-identity": { stdout: JSON.stringify({ Account: "123456789012", Arn: "arn:aws:sts::123456789012:assumed-role/Dev/sessao", UserId: "AROA:x" }) } });
    expect(await testAccess("aws:corp", env(run))).toEqual({ ok: true, state: "ready", summary: "123456789012 · Dev" });
  });
});

/* Teste real, só leitura, com as contas instaladas neste Windows (ACCESS.md).
   Roda só com CODEBRAIN_REAL_ACCESS=1 e imprime contagens, não nomes. */
describe.skipIf(process.env.CODEBRAIN_REAL_ACCESS !== "1")("contas reais (só leitura)", () => {
  it("detecta no HOME real", async () => {
    const detection = await detectAccess({ home: os.homedir(), fresh: true });
    const count: Record<string, Record<string, number>> = {};
    for (const item of detection.items) {
      count[item.kind] ??= {};
      count[item.kind]![item.state] = (count[item.kind]![item.state] ?? 0) + 1;
    }
    console.log("REAL_ACCESS", JSON.stringify({ tools: Object.fromEntries(Object.entries(detection.tools).map(([k, v]) => [k, v.found])), count }));
    expect(detection.items.length).toBeGreaterThan(0);
    const host = detection.items.find((item) => item.kind === "ssh-host");
    const aws = detection.items.find((item) => item.kind === "aws");
    const results = {
      sshResolve: host ? (await testAccess(host.id, { home: os.homedir() })).ok : null,
      aws: aws ? (await testAccess(aws.id, { home: os.homedir() })).state : null,
    };
    console.log("REAL_TEST", JSON.stringify(results));
  }, 60_000);
});

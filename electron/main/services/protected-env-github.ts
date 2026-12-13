import { request } from "node:https";

type Result = "accepted" | "rejected" | "unavailable";
/** The only permitted network operation is a GET to GitHub's authenticated-user endpoint. */
export function checkGithubToken(token: string, timeoutMs = 10_000): Promise<Result> {
  if (!/^[\x21-\x7e]{1,4096}$/.test(token)) return Promise.resolve("unavailable");
  return new Promise((resolve) => {
    let finished = false;
    const finish = (result: Result) => { if (finished) return; finished = true; clearTimeout(timer); resolve(result); };
    const req = request({ protocol: "https:", hostname: "api.github.com", port: 443, path: "/user", method: "GET",
      headers: { authorization: `Bearer ${token}`, "user-agent": "Codebrain", accept: "application/vnd.github+json" },
      agent: false }, (response) => {
      // No response body, headers, redirect or error detail is exposed to the agent.
      const status = response.statusCode;
      response.destroy();
      finish(status === 200 ? "accepted" : status === 401 ? "rejected" : "unavailable");
    });
    const timer = setTimeout(() => { req.destroy(); finish("unavailable"); }, timeoutMs);
    req.on("error", () => finish("unavailable"));
    req.end();
  });
}

export async function useProtectedGithubToken(name: string, ports: {
  read(): Record<string, string>;
  approve(name: string): Promise<boolean>;
  check(token: string): Promise<Result>;
}): Promise<{ ok: true; result: Result }> {
  if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) throw new Error("Invalid name");
  const env = ports.read();
  if (!Object.prototype.hasOwnProperty.call(env, name) || !/^[\x21-\x7e]{1,4096}$/.test(env[name])) throw new Error("Secret unavailable or unsupported format");
  if (!await ports.approve(name)) throw new Error("Approval denied");
  const current = ports.read();
  if (!Object.prototype.hasOwnProperty.call(current, name) || current[name] !== env[name]) throw new Error("Secret changed during approval");
  return { ok: true, result: await ports.check(current[name]) };
}

// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { publicLookup } from "./protected-env-http";
import { sendGitLabRequest } from "./protected-gitlab-vars";

const https = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => ({ ...https, default: https }));

function respond(status: number, body: string, headers: Record<string, string> = {}) {
  const written: Buffer[] = [];
  https.request.mockImplementationOnce((_url: URL, options: Record<string, unknown>, callback: (response: EventEmitter & { statusCode: number; headers: Record<string, string>; destroy(): void }) => void) => {
    const req = Object.assign(new EventEmitter(), {
      options,
      write: (chunk: Buffer) => { written.push(Buffer.from(chunk)); },
      end: () => {
        const response = Object.assign(new EventEmitter(), { statusCode: status, headers, destroy: () => {} });
        callback(response);
        response.emit("data", Buffer.from(body));
        response.emit("end");
        req.emit("close");
      },
      destroy: () => {},
    });
    return req;
  });
  return written;
}

describe("transporte HTTPS do GitLab", () => {
  beforeEach(() => https.request.mockReset());

  it("envia o token no PRIVATE-TOKEN e o corpo JSON com a quebra de linha, só para endereço público", async () => {
    const written = respond(201, '{"key":"K","value":"x"}');
    const value = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n";
    const response = await sendGitLabRequest({ method: "POST", url: new URL("https://gitlab.example.test/api/v4/projects/1/variables"), token: "glpat-token-0000000000", body: { key: "K", value } });
    expect(response).toEqual({ status: 201, json: { key: "K", value: "x" } });
    const [, options] = https.request.mock.calls[0]!;
    expect(options).toMatchObject({ method: "POST", rejectUnauthorized: true, lookup: publicLookup, family: 4, headers: expect.objectContaining({ "private-token": "glpat-token-0000000000", "content-type": "application/json" }) });
    expect(JSON.parse(Buffer.concat(written).toString("utf8")).value).toBe(value);
  });

  it("não segue redirecionamento e recusa HTTP", async () => {
    respond(302, "", { location: "https://evil.example.test/" });
    await expect(sendGitLabRequest({ method: "GET", url: new URL("https://gitlab.example.test/api/v4/projects/1"), token: "glpat-token-0000000000" })).resolves.toEqual({ status: 302 });
    expect(https.request).toHaveBeenCalledTimes(1);
    await expect(sendGitLabRequest({ method: "GET", url: new URL("http://gitlab.example.test/api/v4/projects/1"), token: "glpat-token-0000000000" })).rejects.toMatchObject({ code: "GITLAB_UNAVAILABLE" });
    expect(https.request).toHaveBeenCalledTimes(1);
  });
});

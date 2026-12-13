import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => ({ request: fake.request, default: { request: fake.request } }));
import { checkGithubToken } from "./protected-env-github";

describe("GitHub token transport", () => {
  it.each([[200, "accepted"], [401, "rejected"], [302, "unavailable"], [403, "unavailable"]] as const)("returns only a bounded result for HTTP %i", async (status, expected) => {
    const response = { statusCode: status, destroy: vi.fn() };
    const child = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
    fake.request.mockImplementationOnce((_options, callback) => { queueMicrotask(() => callback(response)); return child; });
    expect(await checkGithubToken("fixture-token")).toBe(expected);
    const options = fake.request.mock.calls.at(-1)?.[0];
    expect(options).toMatchObject({ protocol: "https:", hostname: "api.github.com", port: 443, path: "/user", method: "GET", agent: false });
    expect(options.headers.authorization).toBe("Bearer fixture-token");
    expect(response.destroy).toHaveBeenCalledOnce();
    expect(child.end).toHaveBeenCalledOnce();
  });
  it("does not start a request for header injection", async () => {
    fake.request.mockClear();
    expect(await checkGithubToken("invalid\nvalue")).toBe("unavailable");
    expect(fake.request).not.toHaveBeenCalled();
  });
});

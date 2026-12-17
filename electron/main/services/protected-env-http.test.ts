import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { isPublicApiAddress, useProtectedHttp } from "./protected-env-http";

const https = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => ({ ...https, default: https }));

const secret = "fixture-sensitive-api-token";
const input = { name: "OPTICK_TRADE", url: "https://api.example.test/v1/zones?limit=2" };

function ports() {
  return {
    read: vi.fn(() => ({ OPTICK_TRADE: secret })),
    approve: vi.fn(async () => true),
    mask: vi.fn(async (body: string) => body),
    get: vi.fn(async () => ({ status: 200, body: `{"zones":[42],"reflected":"${secret}"}` })),
  };
}

describe("protected API reads", () => {
  it("approves the exact URL, injects the credential at the transport and masks reflected secrets", async () => {
    const deps = ports();
    const result = await useProtectedHttp(input, deps);
    expect(deps.approve).toHaveBeenCalledWith(input.url, "authorization");
    expect(deps.get).toHaveBeenCalledWith(expect.objectContaining({ href: input.url }), "authorization", `Bearer ${secret}`);
    expect(JSON.parse(result.body!)).toEqual({ zones: [42], reflected: "[protegido]" });
  });

  it("sends the raw value in a custom header the user approves", async () => {
    const deps = ports();
    await useProtectedHttp({ ...input, header: "X-Enterprise-Token" }, deps);
    expect(deps.approve).toHaveBeenCalledWith(input.url, "x-enterprise-token");
    expect(deps.get).toHaveBeenCalledWith(expect.anything(), "x-enterprise-token", secret);
  });

  it("refuses transport headers and header together with auth", async () => {
    for (const header of ["Host", "Cookie", "Proxy-Authorization", "Transfer-Encoding", "x y", "Sec-Fetch-Site"]) {
      const deps = ports();
      await expect(useProtectedHttp({ ...input, header }, deps)).rejects.toMatchObject({ code: "API_INVALID_HEADER" });
      expect(deps.approve).not.toHaveBeenCalled();
    }
    await expect(useProtectedHttp({ ...input, header: "X-Token", auth: "bearer" }, ports())).rejects.toMatchObject({ code: "API_INVALID_HEADER" });
  });

  it("supports an API key header and refuses to send a changed or unapproved credential", async () => {
    const deps = ports();
    deps.approve.mockResolvedValueOnce(false);
    await expect(useProtectedHttp(input, deps)).rejects.toMatchObject({ code: "APPROVAL_DENIED" });
    deps.read.mockReturnValueOnce({ OPTICK_TRADE: secret }).mockReturnValueOnce({ OPTICK_TRADE: "rotated-api-token" });
    await expect(useProtectedHttp(input, deps)).rejects.toMatchObject({ code: "CONFIG_CHANGED" });
    expect(deps.get).not.toHaveBeenCalled();
    await useProtectedHttp({ ...input, auth: "x-api-key" }, deps);
    expect(deps.get).toHaveBeenCalledWith(expect.objectContaining({ href: input.url }), "x-api-key", secret);
  });

  it.each([
    "http://api.example.test/zones",
    "https://127.0.0.1/zones",
    "https://0x7f000001/zones",
    "https://[::1]/zones",
    "https://user:pass@api.example.test/zones",
    "https://api.example.test:8443/zones",
    "https://api.example.test/zones#fragment",
    `https://api.example.test/zones?token=${secret}`,
  ])("refuses an unsupported or credential-bearing destination", async url => {
    const deps = ports();
    await expect(useProtectedHttp({ ...input, url }, deps)).rejects.toMatchObject({ code: "API_INVALID_REQUEST" });
    expect(deps.approve).not.toHaveBeenCalled();
    expect(deps.get).not.toHaveBeenCalled();
  });

  it("rejects private, local and special addresses returned by DNS", () => {
    expect(["127.0.0.1", "169.254.169.254", "10.0.0.1", "100.64.0.1", "192.168.0.1", "::ffff:127.0.0.1"]
      .every(address => !isPublicApiAddress(address))).toBe(true);
    expect(isPublicApiAddress("1.1.1.1")).toBe(true);
  });

  it("never follows redirects or returns their headers", async () => {
    https.request.mockImplementationOnce((_url, _options, onResponse) => {
      const req = new EventEmitter();
      const response = { statusCode: 302, headers: { location: "https://another.example.test/" }, destroy: () => req.emit("close") };
      return Object.assign(req, { end: () => onResponse(response) });
    });
    const { read, approve, mask } = ports();
    expect(await useProtectedHttp(input, { read, approve, mask })).toEqual({ status: 302 });
    expect(https.request).toHaveBeenCalledOnce();
    expect(https.request).toHaveBeenCalledWith(expect.objectContaining({ href: input.url }), expect.objectContaining({
      method: "GET", rejectUnauthorized: true, headers: expect.objectContaining({ authorization: `Bearer ${secret}` }),
    }), expect.any(Function));
    expect(mask).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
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
  beforeEach(() => { https.request.mockReset(); });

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

  const catalog = JSON.stringify({ result: { blitz: { actives: Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [String(i), {
    name: `front.PAIR${i}${i % 2 ? "-OTC" : ""}`, enabled: i !== 3, reflected: secret, filler: "x".repeat(200),
    option: { profit: { commission: i % 20 }, expiration_times: i % 4 === 1 ? [30, 60] : [60] },
  }])) } } });
  const large = () => { const deps = ports(); deps.get.mockResolvedValue({ status: 200, body: catalog }); return deps; };

  it("filters a large response before the size limit", async () => {
    const result = await useProtectedHttp({ ...input, filter: {
      path: "result.blitz.actives.*", limit: 2,
      where: [{ field: "name", op: "contains", value: "otc" }, { field: "enabled", value: true }, { field: "option.expiration_times", op: "contains", value: 30 }],
      fields: ["name", "option.profit.commission", "missing"],
    } }, large());
    expect(Date.parse(result.fetchedAt!)).not.toBeNaN();
    expect(JSON.parse(result.body!)).toEqual({ found: 2_000, matched: 500, items: [
      { $key: "1", name: "front.PAIR1-OTC", "option.profit.commission": 1, missing: null },
      { $key: "5", name: "front.PAIR5-OTC", "option.profit.commission": 5, missing: null },
    ] });
  });

  it("returns only the outline of a response that does not fit", async () => {
    const result = await useProtectedHttp(input, large());
    expect(result).toMatchObject({ status: 200, tooLarge: true });
    expect(result.body).toBeUndefined();
    const actives = JSON.parse(result.outline!).result.blitz.actives;
    expect(actives.$keys).toBe(2_000);
    expect(actives["*"].option.expiration_times).toEqual({ $list: 1, "*": "number" });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(await useProtectedHttp({ ...input, filter: { path: "result.blitz.actives.*" } }, large())).toMatchObject({ tooLarge: true });
  });

  it("does not let a filter probe the credential, and refuses invalid filters before asking the user", async () => {
    const probe = await useProtectedHttp({ ...input, filter: { path: "result.blitz.actives.*", where: [{ field: "reflected", op: "contains", value: secret.slice(0, 5) }] } }, large());
    expect(JSON.parse(probe.body!).matched).toBe(0);
    for (const filter of [{ path: "a..b" }, { fields: [] }, { where: [{ field: "a", op: "regex", value: "x" }] }, { where: [{ field: "a" }] }, { limit: 0 }, []]) {
      const deps = ports();
      await expect(useProtectedHttp({ ...input, filter: filter as never }, deps)).rejects.toMatchObject({ code: "API_INVALID_FILTER" });
      expect(deps.approve).not.toHaveBeenCalled();
    }
    const text = ports();
    text.get.mockResolvedValue({ status: 200, body: "plain" });
    await expect(useProtectedHttp({ ...input, filter: { path: "a" } }, text)).rejects.toMatchObject({ code: "API_NOT_JSON" });
  });

  it("stops the download above 8 MiB", async () => {
    https.request.mockImplementationOnce((_url, _options, onResponse) => {
      const req = Object.assign(new EventEmitter(), { destroy: () => {} });
      const response = Object.assign(new EventEmitter(), { statusCode: 200, headers: { "content-type": "application/json" }, destroy: () => req.emit("close") });
      return Object.assign(req, { end: () => { onResponse(response); for (let i = 0; i < 9; i += 1) response.emit("data", Buffer.alloc(1024 * 1024)); } });
    });
    const { read, approve, mask } = ports();
    await expect(useProtectedHttp(input, { read, approve, mask })).rejects.toMatchObject({ code: "API_RESPONSE_TOO_LARGE" });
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

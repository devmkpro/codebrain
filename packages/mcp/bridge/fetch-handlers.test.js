// @vitest-environment node
import net from "node:net";
import { describe, expect, it } from "vitest";
import { createFetchHandlers } from "./fetch-handlers.js";

describe("HTTP fetch diagnostics", () => {
  it("reports a refused connection without exposing the URL query", async () => {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    const result = await createFetchHandlers({}).browserFetch({ url: `http://127.0.0.1:${port}/?secret=private`, timeout_ms: 1000 });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/connection refused/i);
    expect(result.error).not.toContain("private");
  });
});

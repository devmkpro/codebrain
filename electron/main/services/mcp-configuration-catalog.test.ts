import { describe, expect, it } from "vitest";
import { configurationCatalog } from "./mcp-configuration-catalog";
describe("configuration catalog", () => {
  it("exposes models and CLI presence without provider secrets or account data", () => {
    const result = configurationCatalog({ claude: { found: true, account: "account-private" } }, [{ id: "x", label: "X", host: "claude", models: ["example"], env: { API_KEY: "secret-private" }, baseUrl: "https://private.test" }]);
    expect(result).toEqual({ clis: [{ id: "claude", found: true }], providers: [{ id: "x", label: "X", host: "claude", models: ["example"] }] });
    expect(JSON.stringify(result)).not.toMatch(/private/);
  });
});

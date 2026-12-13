import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCodebrainMCPServer } from "../packages/mcp/index.js";

async function readCatalog(client) {
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools({ cursor });
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return { count: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools)) };
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, `${name} failed for ${args.group ?? "all groups"}`);
  return JSON.parse(result.content[0].text);
}

export async function measureToolCatalog() {
  const server = createCodebrainMCPServer({});
  const client = new Client({ name: "offline-catalog-budget", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(right);
    await client.connect(left);
    const initial = await readCatalog(client);
    const { groups } = await call(client, "tool_groups", {});
    const lookup = await call(client, "tool_groups", { group: "coordination", includeTools: true });
    assert.ok(lookup.groups[0].tools.includes("handoff_submit"));
    assert.deepEqual(await readCatalog(client), initial, "Group discovery loaded additional schemas");
    await call(client, "enable_tool_group", { group: "coordination" });
    const coordination = await readCatalog(client);
    assert.ok(coordination.count > initial.count, "Coordination tools must load on demand");
    for (const { name, enabled } of groups) {
      if (!enabled && name !== "coordination") await call(client, "enable_tool_group", { group: name });
    }
    const allGroups = await readCatalog(client);
    const { total } = await call(client, "tool_groups", {});
    assert.equal(allGroups.count, total, "Some registered tools were not exposed by their groups");
    return { initial, coordination, allGroups };
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

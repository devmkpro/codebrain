import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { TransportMcpServer } from "./chat/transports/types";

class ProbeStdioTransport extends StdioClientTransport {
  private closing?: Promise<void>;

  override close() {
    return this.closing ??= super.close();
  }
}

function connectionTransport(server: TransportMcpServer, signal: AbortSignal) {
  if (server.command && !server.url && (!server.transport || server.transport === "stdio")) {
    return new ProbeStdioTransport({
      command: server.command, args: server.args, env: server.env, stderr: "ignore",
    });
  }
  if (!server.url || server.command || server.transport === "stdio") throw new Error();
  const url = new URL(server.url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) throw new Error();
  const options = {
    requestInit: { headers: server.headers },
    fetch: async (address: string | URL, init?: RequestInit) => {
      const target = new URL(address);
      if (target.origin !== url.origin || target.username || target.password) throw new Error();
      const signals = [signal];
      if (init?.signal) signals.push(init.signal);
      if (init?.method === "DELETE") signals.push(AbortSignal.timeout(1000));
      return fetch(target, { ...init, signal: AbortSignal.any(signals), credentials: "omit", redirect: "error" });
    },
  };
  return server.transport === "sse"
    ? new SSEClientTransport(url, options)
    : new StreamableHTTPClientTransport(url, options);
}

async function countTools(client: Client, signal: AbortSignal): Promise<number> {
  if (!client.getServerCapabilities()?.tools) return 0;
  let count = 0;
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    signal.throwIfAborted();
    const page = await client.request({ method: "tools/list", params: { cursor } }, ListToolsResultSchema, { signal });
    count += page.tools.length;
    cursor = page.nextCursor;
    if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error();
    if (cursor) seen.add(cursor);
  } while (cursor);
  return count;
}

export async function testMcpConnection(server: TransportMcpServer): Promise<number> {
  const controller = new AbortController();
  const client = new Client({ name: "codebrain-connection-test", version: "1" });
  const deadline = setTimeout(() => controller.abort(), 10000);
  try {
    const transport = connectionTransport(server, controller.signal);
    const expired = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error()), { once: true });
    });
    try {
      await Promise.race([client.connect(transport, { signal: controller.signal }), expired]);
      return await Promise.race([countTools(client, controller.signal), expired]);
    } finally {
      if (transport instanceof StreamableHTTPClientTransport && transport.sessionId) {
        await transport.terminateSession().catch(() => {});
      }
      if (transport instanceof ProbeStdioTransport) await transport.close();
    }
  } catch {
    throw new Error("Não foi possível verificar a conexão MCP.");
  } finally {
    clearTimeout(deadline);
    controller.abort();
    await client.close().catch(() => {});
  }
}

"use strict";

const http = require("node:http");
const runtimePaths = require("./runtime-paths.js");
const { randomUUID } = require("node:crypto");
const { createCodebrainMCPServer, registerBrowserTools, registerFetchTools } = require("./index.js");
const { createMCPBridge } = require("./bridge.js");

// ── Session tracking with activity timestamps ──
// Prevents stale sessions from accumulating and enables health monitoring.
const SESSION_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const SESSION_CLEANUP_INTERVAL_MS = 30 * 1000;   // 30 seconds
// Access methods that receive the pane bound to this MCP endpoint, never a pane ID from tool arguments.
const PANE_BOUND_ACCESS = [
  "accessSecretCopyLocal", "accessSecretHttpGet", "accessSecretCopyEnv", "accessSecretCopyProtected",
  "accessSecretCompare", "accessSecretCheckGitlab", "accessSecretCheckGithub", "accessGitlabCiVar",
  "accessSshKeygen", "accessSshOpen", "accessSshTunnelOpen", "accessSshDownload", "accessSshUpload",
  "accessHostList", "accessHostSave", "accessSecretRead", "configureAgentAccess",
];

/**
 * Bridge of one MCP session. A pane endpoint is bound to its pane. Any other
 * client (Claude Desktop, an IDE) has no pane, so the shells it opens get a
 * logical owner made from its client name. The name survives reconnections,
 * while the session ID does not. This is coordination only: it never reaches
 * the trusted pane argument and grants no access.
 */
function createSessionBridge(bridge, callerPane, clientName) {
  const owner = () => callerPane || `mcp-client-${String(clientName() || "unknown").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 100)}`;
  const methods = {};
  const browserOwner = callerPane || randomUUID();
  if (typeof bridge.nativeBrowser === "function") methods.nativeBrowser = { value: input => bridge.nativeBrowser(input, browserOwner) };
  if (typeof bridge.nativeDesktop === "function") methods.nativeDesktop = { value: input => bridge.nativeDesktop(input, callerPane) };
  for (const name of ["scrapingSessionStart", "scrapingSessionStop", "scrapingStatus", "scrapingNavigate"]) {
    if (typeof bridge[name] === "function") methods[name] = { value: input => bridge[name](input, browserOwner) };
  }
  if (callerPane) {
    for (const method of PANE_BOUND_ACCESS) {
      if (typeof bridge[method] === "function") methods[method] = { value: input => bridge[method](input, callerPane) };
    }
  } else if (typeof bridge.accessSshOpen === "function") {
    methods.accessSshOpen = { value: input => bridge.accessSshOpen({ ...input, callerPaneId: input?.callerPaneId || owner() }) };
  }
  if (typeof bridge.writePane === "function") {
    methods.writePane = { value: (paneId, text, submit, context) =>
      bridge.writePane(paneId, text, submit, { ...context, defaultOwnerId: owner() }) };
  }
  return Object.create(bridge, methods);
}

/**
 * Persist the active MCP port to ~/.codebrain/mcp-port so CLIs can
 * discover the correct URL even when the port falls back to a random one.
 */
/**
 * Starts the CodeBrain MCP server on a local HTTP port.
 * Supports both SSE (deprecated) and Streamable HTTP transports.
 *
 * @param {Object} ptyManager - PtyManager instance
 * @param {Object} opts
 * @param {number} [opts.port=0] - Port to listen on (0 = random available port)
 * @param {function} opts.onPaneCreated - callback when MCP spawns a pane
 * @returns {Promise<{ port: number, sseUrl: string, streamableHttpUrl: string, close: function }>}
 */
async function startMCPServer(ptyManager, opts = {}) {
  const bridge = createMCPBridge(ptyManager, opts);
  // Expose the enriched bridge back to the caller so IPC handlers (e.g. register-recipe.ts)
  // can access handler methods via ctx._mcpBridge.
  // Without this, ctx._mcpBridge only has the basic opts from buildMcpBridge().
  if (opts._exposeBridge) opts._exposeBridge(bridge);

  const mcpServer = createCodebrainMCPServer(bridge);
  // Browser + Fetch tools are now lazy-loaded via enable_tool_group meta-tool
  // to reduce per-request token cost (~62% savings for non-browser sessions)

  // Use CJS require (not ESM import) so it works inside Electron asar in production builds
  const { SSEServerTransport } = require("@modelcontextprotocol/sdk/server/sse.js");
  const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
  const { isInitializeRequest, isJSONRPCRequest } = require("@modelcontextprotocol/sdk/types.js");

  // ── Tracked session registry (activity timestamps for stale cleanup) ──
  const transports = Object.create(null);
  const sessionActivity = Object.create(null); // sid → last activity Date.now()
  const sessionPaths = new Map();
  const agentPaths = new Map();
  const panePaths = new Map();
  const removePanePath = (paneId) => {
    agentPaths.delete(panePaths.get(paneId));
    panePaths.delete(paneId);
  };
  ptyManager.on?.("exit", removePanePath);

  function touchSession(sid) {
    if (sid) sessionActivity[sid] = Date.now();
  }

  function removeSession(sid) {
    if (sid) {
      delete transports[sid];
      delete sessionActivity[sid];
      sessionPaths.delete(sid);
    }
  }

  // Periodic cleanup: evict sessions idle for > SESSION_IDLE_TIMEOUT_MS
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    let cleaned = 0;
    for (const sid in sessionActivity) {
      if (now - sessionActivity[sid] > SESSION_IDLE_TIMEOUT_MS) {
        try { transports[sid]?.close(); } catch {}
        removeSession(sid);
        cleaned++;
      }
    }
    if (cleaned > 0) {
      console.log(`[MCP] Session cleanup: evicted ${cleaned} idle sessions. Active: ${Object.keys(transports).length}`);
    }
  }, SESSION_CLEANUP_INTERVAL_MS);

  // Ensure cleanup timer doesn't prevent process exit
  if (cleanupTimer.unref) cleanupTimer.unref();

  const serverStartTime = Date.now();

  // Create HTTP server
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost`);

    // ── Streamable HTTP endpoint: /mcp ──
    const callerPane = agentPaths.get(url.pathname);
    if (url.pathname === "/mcp" || callerPane) {
      try {
        const sessionId = req.headers["mcp-session-id"];
        let transport;
        let parsedBody = undefined;

        // Read body once for POST requests
        if (req.method === "POST") {
          const rawBody = await readBody(req);
          try { parsedBody = JSON.parse(rawBody); } catch { parsedBody = null; }
        }

        if (sessionId && transports[sessionId] && sessionPaths.get(sessionId) === url.pathname) {
          transport = transports[sessionId];
          touchSession(sessionId);
          if (!(transport instanceof StreamableHTTPServerTransport)) {
            if (!res.headersSent) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({
                jsonrpc: "2.0",
                error: { code: -32000, message: "Session uses different transport" },
                id: null,
              }));
            }
            return;
          }
        } else if (sessionId) {
          // ── Session ID provided but not found (stale session from old server) ──
          // Return 404 with a hint so the client can re-initialize.
          console.warn("[MCP] Session not found; client should re-initialize");
          if (!res.headersSent) {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32001, message: "Session not found. Re-initialize without the Mcp-Session-Id header." },
              id: isJSONRPCRequest(parsedBody) ? parsedBody.id : null,
            }));
          }
          return;
        } else if (!sessionId && req.method === "POST" && parsedBody && isInitializeRequest(parsedBody)) {
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sid) => {
              transports[sid] = transport;
              sessionPaths.set(sid, url.pathname);
              touchSession(sid);
              console.log(`[MCP] New session initialized: ${sid}. Active: ${Object.keys(transports).length}`);
            },
          });
          transport.onclose = () => {
            const sid = transport.sessionId;
            removeSession(sid);
            console.log(`[MCP] Session closed: ${sid}. Active: ${Object.keys(transports).length}`);
          };
          const sessionServer = createCodebrainMCPServer(
            createSessionBridge(bridge, callerPane, () => parsedBody.params?.clientInfo?.name));
          // Browser + Fetch tools lazy-loaded via enable_tool_group
          await sessionServer.connect(transport);
        } else if (!sessionId && req.method === "POST" && isJSONRPCRequest(parsedBody) && parsedBody.method === "tools/list") {
          // The default catalog is read-only. Allow discovery without keeping
          // a session, while existing sessions retain their own enabled groups.
          const catalogServer = createCodebrainMCPServer(bridge);
          const catalogTransport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
          try {
            await catalogServer.connect(catalogTransport);
            await catalogTransport.handleRequest(req, res, parsedBody);
          } finally {
            await catalogServer.close();
          }
          return;
        } else {
          if (!res.headersSent) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32000, message: "Bad Request" },
              id: null,
            }));
          }
          return;
        }

        // Touch session on every successful request routing
        touchSession(transport.sessionId);

        if (!res.headersSent) {
          await transport.handleRequest(req, res, parsedBody);
        }
      } catch (err) {
        console.error("[MCP] Error handling /mcp:", err);
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          }));
        }
      }
      return;
    }

    // ── SSE endpoint: /sse (deprecated, for backwards compat) ──
    if (url.pathname === "/sse" && req.method === "GET") {
      const transport = new SSEServerTransport("/messages", res);
      transports[transport.sessionId] = transport;
      touchSession(transport.sessionId);
      console.log(`[MCP] New SSE session: ${transport.sessionId}. Active: ${Object.keys(transports).length}`);
      res.on("close", () => {
        removeSession(transport.sessionId);
      });
      res.on("error", (err) => {
        console.warn("[MCP] SSE response error (client disconnected):", err.code || err.message);
      });
      const sessionServer = createCodebrainMCPServer(
        createSessionBridge(bridge, null, () => sessionServer.server.getClientVersion()?.name));
      // Browser + Fetch tools lazy-loaded via enable_tool_group
      try {
        await sessionServer.connect(transport);
      } catch (err) {
        console.warn("[MCP] SSE connect error:", err.message);
      }
      return;
    }

    // ── SSE message endpoint: /messages ──
    if (url.pathname === "/messages" && req.method === "POST") {
      const sessionId = url.searchParams.get("sessionId");
      const transport = transports[sessionId];
      if (transport instanceof SSEServerTransport) {
        try {
          const body = JSON.parse(await readBody(req));
          await transport.handlePostMessage(req, res, body);
        } catch (err) {
          console.warn("[MCP] SSE message error:", err.message);
          if (!res.headersSent) res.writeHead(500).end("Internal error");
        }
      } else {
        if (!res.headersSent) res.writeHead(400).end("No SSE transport for sessionId");
      }
      return;
    }

    // ── Health check (with active session info) ──
    if (url.pathname === "/health") {
      const toolInfo = getToolStats(mcpServer);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        service: "codebrain-mcp",
        tools: toolInfo.names,
        toolsEnabled: toolInfo.enabled,
        toolsTotal: toolInfo.total,
        activeSessions: Object.keys(transports).length,
        uptime: Math.floor((Date.now() - serverStartTime) / 1000),
      }));
      return;
    }

    res.writeHead(404).end("Not found");
  });

  const preferredPort = opts.port ?? (process.env.CODEBRAIN_MCP_PORT ? parseInt(process.env.CODEBRAIN_MCP_PORT, 10) : 61010);

  function doListen(port) {
    return new Promise((resolve, reject) => {
      let started = false;
      server.listen(port, "127.0.0.1", () => {
        started = true;
        const actualPort = server.address().port;
        const info = {
          port: actualPort,
          sseUrl: `http://127.0.0.1:${actualPort}/sse`,
          streamableHttpUrl: `http://127.0.0.1:${actualPort}/mcp`,
          agentStreamableHttpUrl: (paneId) => {
            if (!panePaths.has(paneId)) {
              const route = "/agent-mcp/" + randomUUID();
              panePaths.set(paneId, route);
              agentPaths.set(route, paneId);
            }
            return `http://127.0.0.1:${actualPort}${panePaths.get(paneId)}`;
          },
          listToolNames: () => getToolStats(mcpServer).names,
          activeSessions: () => Object.keys(transports).length,
          close: () => {
            const commandDrain = opts.disposeCommands?.();
            clearInterval(cleanupTimer);
            ptyManager.removeListener?.("exit", removePanePath);
            agentPaths.clear();
            panePaths.clear();
            // Close all tracked transports
            const allSids = Object.keys(transports);
            for (const sid of allSids) {
              try { transports[sid]?.close(); } catch {}
            }
            allSids.forEach(removeSession);
            runtimePaths.clearPortFile(actualPort);
            server.close();
            return commandDrain;
          },
        };
        console.log(`[MCP] CodeBrain MCP server listening on http://127.0.0.1:${actualPort}`);
        console.log(`[MCP]   SSE: ${info.sseUrl}`);
        console.log(`[MCP]   Streamable HTTP: ${info.streamableHttpUrl}`);
        console.log(`[MCP]   Session idle timeout: ${SESSION_IDLE_TIMEOUT_MS / 60000}min`);
        runtimePaths.writePortFile(actualPort);
        resolve(info);
      });
      server.on("error", (err) => {
        // Non-fatal socket errors (client disconnect, headers already sent) — just log
        if (err.code === "ECONNRESET" || err.code === "ERR_HTTP_HEADERS_SENT" || err.code === "EPIPE") {
          console.warn("[MCP] Non-fatal server error (client disconnect):", err.code);
          return;
        }
        // Fatal only during startup
        if (!started) reject(err);
        else console.error("[MCP] Server error:", err);
      });
    });
  }

  // Try preferred fixed port first; if busy, close + retry with next ports, then fallback to random.
  return doListen(preferredPort).catch(async (err) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`[MCP] Port ${preferredPort} in use — trying next ports...`);
      // Must close server before re-listening after EADDRINUSE
      try { server.close(); } catch {}
      server.removeAllListeners("error");
      await new Promise(r => setTimeout(r, 500));

      // Try a few sequential ports before falling back to random
      const portsToTry = [preferredPort + 1, preferredPort + 2, preferredPort + 3, 0];
      for (const port of portsToTry) {
        try {
          console.log(`[MCP] Trying port ${port === 0 ? "random" : port}...`);
          return await doListen(port);
        } catch (retryErr) {
          if (retryErr.code === "EADDRINUSE") {
            console.warn(`[MCP] Port ${port} also in use`);
            try { server.close(); } catch {}
            server.removeAllListeners("error");
            continue;
          }
          throw retryErr;
        }
      }
      throw new Error("All MCP ports exhausted");
    }
    throw err;
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function getToolStats(mcpServer) {
  try {
    const tools = mcpServer._registeredTools || mcpServer._tools || mcpServer.tools || {};
    const allNames = Object.keys(tools);
    const enabledNames = Object.entries(tools)
      .filter(([, t]) => t.enabled !== false)
      .map(([name]) => name);
    return { names: enabledNames, enabled: enabledNames.length, total: allNames.length };
  } catch {
    return { names: [], enabled: 0, total: 0 };
  }
}

module.exports = { startMCPServer };

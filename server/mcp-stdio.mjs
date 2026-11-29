#!/usr/bin/env node
// Bridges an MCP client that only speaks stdio (Claude Desktop, for one) to the studio's
// HTTP endpoint. The studio must be running.
//   node server/mcp-stdio.mjs [http://127.0.0.1:8420/mcp]
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const url = new URL(process.argv[2] ?? process.env.STUDIO_MCP_URL ?? "http://127.0.0.1:8420/mcp");
const local = new StdioServerTransport();
const remote = new StreamableHTTPClientTransport(url);

local.onmessage = (message) => {
  remote.send(message).catch((err) => {
    // Answer requests, so the client shows why instead of waiting.
    if ("id" in message && "method" in message) {
      void local.send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: `Video Studio is not reachable at ${url.href}: ${err.message}` },
      });
    }
  });
};
remote.onmessage = (message) => void local.send(message);
remote.onerror = (err) => console.error(`video-studio bridge: ${err.message}`);
local.onclose = () => void remote.close().finally(() => process.exit(0));

await remote.start();
await local.start();

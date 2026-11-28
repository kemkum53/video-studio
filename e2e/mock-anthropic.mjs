// A stand-in for the Anthropic Messages API, enough for the agent in the end-to-end tests.
// It plays one fixed turn: when the message carries marks it first asks to run a command
// (which the test denies), then reports the marks done, then answers. Usage numbers are
// fixed so the cost display has something to show.
import fs from "node:fs";
import http from "node:http";

const USAGE_IN = 1200;
const USAGE_OUT = 40;

function lastUser(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return messages[i];
  return null;
}

function blocks(msg) {
  return typeof msg?.content === "string" ? [{ type: "text", text: msg.content }] : (msg?.content ?? []);
}

// Mark numbers from the edit list in the conversation, e.g. "#3 NOTE ...".
function refsIn(messages) {
  const refs = new Set();
  for (const m of messages) {
    if (m.role !== "user") continue;
    for (const b of blocks(m)) if (b.type === "text") for (const x of b.text.matchAll(/^#(\d+) /gm)) refs.add(Number(x[1]));
  }
  return [...refs];
}

function toolName(messages, id) {
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of blocks(m)) if (b.type === "tool_use" && b.id === id) return b.name;
  }
  return null;
}

let seq = 0;

export function reply(body) {
  const tools = (body.tools ?? []).map((t) => t.name);
  const messages = body.messages ?? [];
  if (!tools.includes("mcp__studio__mark_edits_done")) return { text: "ok" };
  const results = blocks(lastUser(messages)).filter((b) => b.type === "tool_result");
  const refs = refsIn(messages);
  if (!results.length) {
    if (!refs.length) return { text: "Hello from the test model." };
    return { tool: { name: "Bash", input: { command: "rm -rf out", description: "Clean the output folder" } } };
  }
  const after = toolName(messages, results.at(-1).tool_use_id);
  if (after === "Bash") return { tool: { name: "mcp__studio__mark_edits_done", input: { refs, note: "Done in the test" } } };
  return { text: `Marked ${refs.map((r) => `#${r}`).join(", ")} done.` };
}

function sse(res, model, r) {
  const id = `msg_test_${++seq}`;
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  send("message_start", {
    message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: USAGE_IN, output_tokens: 1 } },
  });
  if (r.tool) {
    send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_test_${seq}`, name: r.tool.name, input: {} } });
    send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(r.tool.input) } });
  } else {
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: r.text } });
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: r.tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: USAGE_OUT } });
  send("message_stop", {});
  res.end();
}

function json(res, model, r) {
  const content = r.tool
    ? [{ type: "tool_use", id: `toolu_test_${++seq}`, name: r.tool.name, input: r.tool.input }]
    : [{ type: "text", text: r.text }];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: `msg_test_${++seq}`,
      type: "message",
      role: "assistant",
      model,
      content,
      stop_reason: r.tool ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: USAGE_IN, output_tokens: USAGE_OUT },
    }),
  );
}

export function startMock(port) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "POST" && url.pathname.endsWith("/v1/messages/count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ input_tokens: 10 }));
      }
      if (req.method === "POST" && url.pathname.endsWith("/v1/messages")) {
        const body = JSON.parse(raw || "{}");
        const r = reply(body);
        if (process.env.E2E_MOCK_LOG) {
          const tools = (body.tools ?? []).map((t) => t.name).join(",");
          fs.appendFileSync(process.env.E2E_MOCK_LOG, `${url.pathname} tools=[${tools}] -> ${JSON.stringify(r)}\n`);
        }
        return body.stream ? sse(res, body.model, r) : json(res, body.model, r);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

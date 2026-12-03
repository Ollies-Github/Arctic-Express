import { callDatasetTool, datasetTools, isRecord } from "../../lib/lab-mcp";

const maxMessageBytes = 32_768;
const serverInfo = { name: "arctic-dataset-lab", version: "1.0.0" };
const headers = { "Cache-Control": "no-store" };
type Id = string | number | null;

function rpcError(id: Id, code: number, message: string, status = 200) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers });
}

async function readMessage(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return { tooLarge: false, text: "" };

  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { tooLarge: false, text: text + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > maxMessageBytes) {
        await reader.cancel();
        return { tooLarge: true, text: "" };
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

// Sites authenticates the connection and verifies the caller can view this Site.
// It reads published inputs and processes caller-supplied tables without storing them.
export async function POST(request: Request) {
  let message: unknown;
  try {
    const body = await readMessage(request);
    if (body.tooLarge) return rpcError(null, -32600, "MCP request exceeds 32 KiB.", 413);
    message = JSON.parse(body.text);
  } catch {
    return rpcError(null, -32700, "Invalid JSON.", 400);
  }

  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(null, -32600, "Expected a JSON-RPC 2.0 request.", 400);
  }
  if (!Object.hasOwn(message, "id")) return new Response(null, { status: 204, headers });

  const id = message.id;
  if (id !== null && typeof id !== "string" && !(typeof id === "number" && Number.isFinite(id))) {
    return rpcError(null, -32600, "Invalid JSON-RPC request ID.", 400);
  }

  const reply = (result: object) => Response.json({ jsonrpc: "2.0", id, result }, { headers });
  switch (message.method) {
    case "server/discover":
      return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, serverInfo });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: datasetTools });
    case "tools/call":
      if (!isRecord(message.params) || typeof message.params.name !== "string") {
        return rpcError(id, -32602, "Provide params.name and an optional params.arguments object.");
      }
      const { name, arguments: args = {} } = message.params;
      return reply(await callDatasetTool(name, args));
    default:
      return rpcError(id, -32601, "Unknown MCP method.");
  }
}

// PLA-I76-1: Plania's proxy for a run's remote connections (GitHub, Neon…). The run's config points here with its own
// run token; Plania adds the connection's key on the way out and streams the answer back. The key never reaches the
// run: not its environment, not its config, not a header it could print. The proxy also refuses any tools/call for a
// tool the run may not use, so a call made around Claude (curl with the run token) gets no more than the run's hook
// would let through.
import { Hono } from "hono";
import { resolveBearer } from "../auth/bearer.js";
import { withDb } from "../db/client.js";
import { proxyTarget, runModes } from "../runner/conexiones-store.js";
import { SERVER_NAME } from "../runner/conexiones.js";


type Fetch = (url: string, init: RequestInit) => Promise<Response>;
let upstreamFetch: Fetch = (url, init) => fetch(url, init);
/** Tests: the outside call. */
export function setProxyFetch(f: Fetch | null): void {
  upstreamFetch = f ?? ((url, init) => fetch(url, init));
}

// The request headers an MCP client sends that the upstream needs; nothing else passes (no cookie, no Plania token).
const PASS_IN = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const PASS_OUT = ["content-type", "mcp-session-id", "cache-control"];

type RpcCall = { method?: unknown; params?: { name?: unknown } };
/** The tool names a JSON-RPC body calls (one message or a batch); null when the body is not JSON. */
export function calledTools(body: string): string[] | null {
  if (!body.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const msgs = (Array.isArray(parsed) ? parsed : [parsed]) as RpcCall[];
  return msgs.filter((m) => m && m.method === "tools/call").map((m) => (typeof m.params?.name === "string" ? m.params.name : ""));
}

export const mcpConexion = new Hono();

mcpConexion.all("/mcp-conexion/:server", async (c) => {
  const server = c.req.param("server");
  if (!SERVER_NAME.test(server)) return c.json({ error: "NOT_FOUND" }, 404);
  const auth = await withDb((db) => resolveBearer(db, c.req.header("Authorization")));
  const runId = auth?.identity?.runId;
  if (!runId) return c.json({ error: "UNAUTHORIZED" }, 401);
  const target = await withDb((db) => proxyTarget(db, runId, server, runModes.get(runId) ?? null));
  if (!target) return c.json({ error: "FORBIDDEN" }, 403);
  const body = ["GET", "HEAD", "DELETE"].includes(c.req.method) ? "" : await c.req.text();
  const tools = calledTools(body);
  if (tools === null) return c.json({ error: "INVALID_BODY" }, 400);
  const refused = tools.filter((t) => !target.allow.includes(t));
  if (refused.length) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32601, message: `Plania: this run may not use ${refused.join(", ")}` } }, 403);
  const headers: Record<string, string> = { ...target.headers };
  for (const h of PASS_IN) {
    const v = c.req.header(h);
    if (v) headers[h] = v;
  }
  let res: Response;
  try {
    res = await upstreamFetch(target.url, { method: c.req.method, headers, ...(body ? { body } : {}) });
  } catch {
    return c.json({ error: "UPSTREAM_UNREACHABLE" }, 502);
  }
  const out = new Headers();
  for (const h of PASS_OUT) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers: out });
});

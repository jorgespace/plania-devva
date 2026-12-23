// PLA-I96-6: a fake Plania MCP server for replay. A replayed run must meet the plan as a real run does: the same
// server instructions (the protocol), the same tool names, descriptions and schemas. This server gives it exactly
// those, read from the real server (createMcpServer, never connected to a database), and answers every call from the
// case instead of the plan: start and get_task return the case's ticket, finish and the other writes say they went
// through. Every call is recorded, one JSON line each, so the report can tell what the run did with the plan.
//
// It runs as the run's "plania" MCP server over stdio (a child of claude), started by scripts/replay.ts:
//   node --import <tsx loader> scripts/replay-plania.ts --case <case.json> --record <calls.jsonl>
// It reads no database, no network and none of Plania's env.
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { ReplayCase } from "./replay.js";

export type PlaniaCall = { at: string; tool: string; args: unknown; answer: unknown };

/** The real server's face: its instructions and its tool list, as a run with a write token sees them. */
export async function realFace(): Promise<{ instructions: string; tools: Tool[]; version: string }> {
  const [{ createMcpServer }, { instructions }, { PROTOCOL_VERSION }] = await Promise.all([import("../src/mcp/register.js"), import("../src/mcp/protocol.js"), import("../src/mcp/protocol.js")]);
  const server = createMcpServer({} as never);
  const client = new Client({ name: "plania-replay", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    return { instructions: client.getInstructions() ?? instructions(false), tools: (await client.listTools()).tools, version: PROTOCOL_VERSION };
  } finally {
    await client.close();
    await server.close();
  }
}

const KEY = (c: ReplayCase): string => c.ticket_key ?? c.id.toUpperCase();

/** What the fake answers for one call: the case's own answer for that tool when it has one, else a plain one. */
export function answerOf(c: ReplayCase, tool: string, args: Record<string, unknown>): unknown {
  const own = c.plania?.answers?.[tool];
  if (own !== undefined) return own;
  const key = KEY(c);
  const ticket = {
    key,
    kind: "ticket",
    title: c.title,
    scope: c.scope,
    status: "In progress",
    work_type: "code",
    checks: c.checks.map((text, i) => ({ n: i + 1, text, done: false, waived: false })),
    version: 3,
  };
  switch (tool) {
    case "start":
    case "get_context":
      return { project: c.project, key, status: "In progress", version: 3, tickets: [ticket], my_claims: [{ key }], pinned_decisions: [], open_questions: [], requests: [], footprint: [], my_footprint: [], approvals: [] };
    case "get_task":
      return ticket;
    case "get_next":
      return { offer: ticket };
    case "finish":
      return { key: String(args.key ?? key), status: "In review", version: 4, changed: ["results", "status", "claim"] };
    case "claim":
      return { key: String(args.key ?? key), status: "In progress", version: 3, changed: ["claim"] };
    case "open_pr":
      return { key: String(args.key ?? key), url: "https://example.com/replay/pull/1", number: 1, created: true };
    case "ask":
      return { key: String(args.key ?? key), status: "Needs owner", question_id: "replay-question" };
    default:
      return { ok: true, replay: true, note: "replay: nothing was written" };
  }
}

/** The server over any transport (tests link it in memory; replay runs it over stdio). */
export async function serveFake(c: ReplayCase, record: (call: PlaniaCall) => void, transport: Transport, face?: Awaited<ReturnType<typeof realFace>>): Promise<Server> {
  const real = face ?? (await realFace());
  const server = new Server({ name: "plania", version: real.version }, { capabilities: { tools: {} }, instructions: real.instructions });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: real.tools }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const known = real.tools.some((t) => t.name === tool);
    const answer = known ? answerOf(c, tool, args) : { error: "UNKNOWN_TOOL", tool };
    record({ at: new Date().toISOString(), tool, args, answer });
    return { content: [{ type: "text", text: JSON.stringify(answer) }], ...(known ? {} : { isError: true }) };
  });
  await server.connect(transport);
  return server;
}

/** The calls a replayed run made, from its record file (a missing or empty file: none). */
export function readCalls(file: string): PlaniaCall[] {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as PlaniaCall];
      } catch {
        return [];
      }
    });
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { case: { type: "string" }, record: { type: "string" } } });
  if (!values.case || !values.record) {
    process.stderr.write("usage: replay-plania.ts --case <case.json> --record <calls.jsonl>\n");
    process.exit(2);
  }
  const c = JSON.parse(readFileSync(values.case, "utf8")) as ReplayCase;
  const file = values.record;
  await serveFake(c, (call) => appendFileSync(file, `${JSON.stringify(call)}\n`), new StdioServerTransport());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}

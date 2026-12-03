// Usage: pnpm mcp-contract        (prints how the MCP surface differs from test/mcp-contract.json; writes nothing)
//        pnpm mcp-contract --add  (writes the additions into the snapshot; refuses while anything is broken)
// PLA-I3-1: the MCP contract. Sessions outside the company screen call these tools every day, so no tool, input field
// or error code that exists may disappear, and no optional field may become required. test/mcp-contract.test.ts
// fails on any difference; an addition passes only once --add has written it, so it is a deliberate line in a diff.
// The script never removes an entry from the snapshot.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ERRORS } from "../src/mcp/errors.js";
import { listTools } from "./mcp-table.js";

export const SNAPSHOT = new URL("../test/mcp-contract.json", import.meta.url);

type Need = "required" | "optional";
// tools: tool name → input field → required or optional. A field inside an object is "parent.child"; inside the
// objects of an array, "parent[].child".
export type Contract = { tools: Record<string, Record<string, Need>>; errors: string[] };
export type Diff = { broken: string[]; added: string[] };

type Schema = { properties?: Record<string, Schema>; required?: string[]; items?: Schema | Schema[] };

function fields(schema: Schema, prefix: string, out: Record<string, Need>): void {
  const required = new Set(schema.required ?? []);
  for (const [name, sub] of Object.entries(schema.properties ?? {})) {
    const path = prefix + name;
    out[path] = required.has(name) ? "required" : "optional";
    if (sub.properties) fields(sub, `${path}.`, out);
    if (sub.items && !Array.isArray(sub.items) && sub.items.properties) fields(sub.items, `${path}[].`, out);
  }
}

const sorted = <T>(rec: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).sort(([a], [b]) => a.localeCompare(b)));

// The surface as the full token sees it today: every registered tool and every error code.
export async function currentContract(): Promise<Contract> {
  const tools: Contract["tools"] = {};
  for (const t of await listTools()) {
    const f: Record<string, Need> = {};
    fields(((t as { inputSchema?: unknown }).inputSchema ?? {}) as Schema, "", f);
    tools[t.name] = sorted(f);
  }
  return { tools: sorted(tools), errors: Object.keys(ERRORS).sort() };
}

// broken: what a caller relying on the snapshot would lose. added: what the snapshot does not record yet.
export function compareContract(snapshot: Contract, current: Contract): Diff {
  const broken: string[] = [];
  const added: string[] = [];
  for (const [tool, was] of Object.entries(snapshot.tools)) {
    const now = current.tools[tool];
    if (!now) {
      broken.push(`tool ${tool} removed`);
      continue;
    }
    for (const [field, need] of Object.entries(was)) {
      if (!now[field]) broken.push(`field ${tool}.${field} removed`);
      else if (need === "optional" && now[field] === "required") broken.push(`field ${tool}.${field} became required`);
      else if (need === "required" && now[field] === "optional") added.push(`field ${tool}.${field} became optional`);
    }
    for (const [field, need] of Object.entries(now)) {
      if (was[field]) continue;
      // A new required field breaks every caller that does not send it, unless its parent is new too.
      const parent = field.replace(/(\[\])?\.[^.]+$/, "");
      if (need === "required" && (parent === field || was[parent])) broken.push(`field ${tool}.${field} added as required`);
      else added.push(`field ${tool}.${field} added`);
    }
  }
  for (const tool of Object.keys(current.tools)) if (!snapshot.tools[tool]) added.push(`tool ${tool} added`);
  const now = new Set(current.errors);
  const was = new Set(snapshot.errors);
  for (const code of snapshot.errors) if (!now.has(code)) broken.push(`error ${code} removed`);
  for (const code of current.errors) if (!was.has(code)) added.push(`error ${code} added`);
  return { broken, added };
}

export function readSnapshot(): Contract {
  return JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Contract;
}

export function renderSnapshot(c: Contract): string {
  return `${JSON.stringify(c, null, 2)}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const add = process.argv.includes("--add");
  const current = await currentContract();
  let snapshot: Contract | null = null;
  try {
    snapshot = readSnapshot();
  } catch {
    snapshot = null;
  }
  if (!snapshot) {
    if (!add) {
      console.error("test/mcp-contract.json is missing: pnpm mcp-contract --add writes it");
      process.exit(1);
    }
    writeFileSync(SNAPSHOT, renderSnapshot(current));
    console.log(`test/mcp-contract.json written: ${Object.keys(current.tools).length} tools, ${current.errors.length} error codes`);
    process.exit(0);
  }
  const { broken, added } = compareContract(snapshot, current);
  for (const line of broken) console.log(`broken  ${line}`);
  for (const line of added) console.log(`added   ${line}`);
  if (broken.length) {
    console.error(`${broken.length} broken: put them back. The snapshot is never edited to drop a tool, field or code.`);
    process.exit(1);
  }
  if (!added.length) {
    console.log("The MCP surface matches test/mcp-contract.json");
    process.exit(0);
  }
  if (!add) {
    console.log(`${added.length} additions not in the snapshot: pnpm mcp-contract --add records them`);
    process.exit(1);
  }
  writeFileSync(SNAPSHOT, renderSnapshot(current));
  console.log(`test/mcp-contract.json: ${added.length} additions recorded`);
}

// PLA-I3-12 (PLA-I86-1): the four functions (planner, worker, verifier, tender), as data in the kit (docs/functions.md):
//   kit/functions/functions.json   per function: runs_as (the runner role whose mechanics a run uses: worktree, read-only,
//                                  deny rules, holds), replaces (the ten roles whose work it takes in a project on the
//                                  four functions), skills (its default kit) and tools (the Plania MCP tools its run is
//                                  offered).
//   kit/functions/<name>.md        its prompt.
// A project chooses with settings.crew: "roles" (the default, the ten roles as before) or "functions". The server serves
// every tool to everyone whatever this file says: the allow-list only names what a run's Claude process is offered.
// A function seat is an agent row whose role_template is the function's name (src/runner/function-seats.ts).
// This module reads files only, so src/runner/limits.ts can import it.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { kitRoot, sha } from "./kit.js";

export const FUNCTION_NAMES = ["planner", "worker", "verifier", "tender"] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];
export const isFunctionName = (v: unknown): v is FunctionName => typeof v === "string" && (FUNCTION_NAMES as readonly string[]).includes(v);

export type FunctionDef = { name: FunctionName; title: string; runs_as: string; replaces: string[]; skills: string[]; tools: string[] };

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;
const strings = (v: unknown, re: RegExp): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && re.test(s)) : []);

const cache = new Map<string, { mtime: number; defs: Partial<Record<FunctionName, FunctionDef>> }>();

/** kit/functions/functions.json, read once per change of the file. A missing or broken file means no function. */
export function functionDefs(env: NodeJS.ProcessEnv = process.env): Partial<Record<FunctionName, FunctionDef>> {
  const file = path.join(kitRoot(env), "functions", "functions.json");
  let mtime = -1;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    // no file: no function
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.defs;
  const defs: Partial<Record<FunctionName, FunctionDef>> = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, unknown>>;
    for (const name of FUNCTION_NAMES) {
      const d = raw[name];
      if (!d || typeof d !== "object" || typeof d.runs_as !== "string" || !SLUG.test(d.runs_as)) continue;
      defs[name] = {
        name,
        title: typeof d.title === "string" ? d.title : name,
        runs_as: d.runs_as,
        replaces: strings(d.replaces, SLUG),
        skills: strings(d.skills, SLUG),
        tools: strings(d.tools, TOOL),
      };
    }
  } catch {
    // no file, or not JSON: no function
  }
  cache.set(file, { mtime, defs });
  return defs;
}

export const functionDef = (name: unknown, env: NodeJS.ProcessEnv = process.env): FunctionDef | null => (isFunctionName(name) ? (functionDefs(env)[name] ?? null) : null);

/** The function a seat plays: its role_template, when that names a function the kit defines. */
export function functionOf(agent: { roleTemplate?: string | null; role_template?: string | null } | null | undefined, env: NodeJS.ProcessEnv = process.env): FunctionName | null {
  const t = agent?.roleTemplate ?? agent?.role_template ?? null;
  return functionDef(t, env) ? (t as FunctionName) : null;
}

/** Which function takes a role's work in a project on the four functions; null for a role none replaces (Asistente,
 *  the company's own assistant, keeps its seat). */
export function functionFor(role: string | null | undefined, env: NodeJS.ProcessEnv = process.env): FunctionName | null {
  if (!role) return null;
  for (const name of FUNCTION_NAMES) if (functionDefs(env)[name]?.replaces.includes(role)) return name;
  return null;
}

// ---- The setting

export const CREWS = ["roles", "functions"] as const;
export type Crew = (typeof CREWS)[number];
/** settings.crew: "functions" only when set so; anything else (unset included) is the ten roles, as before. */
export const crewOf = (settings: { crew?: unknown } | null | undefined): Crew => (settings?.crew === "functions" ? "functions" : "roles");
export const onFunctions = (settings: { crew?: unknown } | null | undefined): boolean => crewOf(settings) === "functions";

// ---- The prompt

/** kit/functions/<name>.md, with its version ("git:<sha>", as a role's kit file is stamped). Null when missing. */
export function functionPrompt(name: FunctionName, env: NodeJS.ProcessEnv = process.env): { markdown: string; version: string } | null {
  const file = path.join(kitRoot(env), "functions", `${name}.md`);
  if (!existsSync(file)) return null;
  const markdown = readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
  return markdown ? { markdown, version: `git:${sha(markdown, 12)}` } : null;
}

// ---- The tools a run is offered

export const PLANIA_TOOL_PREFIX = "mcp__plania__";

let toolNames: Promise<string[]> | null = null;
/** Every tool Plania's MCP server registers, by name, from the server itself (registering touches no database). */
export function planiaToolNames(): Promise<string[]> {
  toolNames ??= (async () => {
    const [{ createMcpServer }, { Client }, { InMemoryTransport }] = await Promise.all([
      import("../mcp/register.js"),
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/inMemory.js"),
    ]);
    const server = createMcpServer({} as never);
    const client = new Client({ name: "plania-functions", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      return (await client.listTools()).tools.map((t) => t.name);
    } finally {
      await client.close();
      await server.close();
    }
  })().catch((e) => {
    toolNames = null;
    throw e;
  });
  return toolNames;
}

/** What a function's run is offered of Plania's tools: allowed (its allow-list, pre-approved) and disallowed (every
 *  other tool the server registers, removed from the run's context). Names are the run's (mcp__plania__<tool>). A name
 *  on the allow-list the server does not register is left out. */
export function offeredTools(def: Pick<FunctionDef, "tools">, all: readonly string[]): { allowed: string[]; disallowed: string[] } {
  const known = new Set(all);
  const allow = new Set(def.tools.filter((t) => known.has(t)));
  return {
    allowed: [...allow].map((t) => PLANIA_TOOL_PREFIX + t),
    disallowed: all.filter((t) => !allow.has(t)).map((t) => PLANIA_TOOL_PREFIX + t),
  };
}

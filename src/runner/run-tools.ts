// PLA-I95-3: which built-in tools each role called in the run logs, against the role's --tools list (ROLE_TOOLS in
// limits.ts). Read by scripts/run-tools.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ROLE_TOOLS, type RunnerRole } from "./limits.js";

/** The init event names the subagent tool Task; --tools takes Agent. */
const canonical = (name: string) => (name === "Task" ? "Agent" : name);

/** The role a run log belongs to, from the agent slug in its file name (<stamp>-<slug>-<run8>.jsonl). */
export function roleOfLog(file: string): RunnerRole | null {
  const slug = /^\d{4}-\d\d-\d\dT[\d-]+Z-(.+)-[0-9a-f]{8}\.jsonl$/.exec(file)?.[1];
  if (!slug) return null;
  if (slug === "asistente") return "asistente";
  if (slug.startsWith("po-") || slug.startsWith("planner-")) return "product-owner";
  for (const role of ["taller", "research", "artist", "qa", "copy", "seguridad", "marketing", "data"] as const) if (slug === role || slug.startsWith(`${role}-`)) return role;
  if (slug.startsWith("worker-")) return "taller";
  return null;
}

/** The built-in tools one run log offered and called. */
export function toolsInLog(text: string): { offered: Set<string>; called: Map<string, number> } {
  const offered = new Set<string>();
  const called = new Map<string, number>();
  for (const line of text.split("\n")) {
    if (!line.includes('"init"') && !line.includes('"tool_use"')) continue;
    let e: { type?: string; subtype?: string; tools?: unknown; message?: { content?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === "system" && e.subtype === "init" && Array.isArray(e.tools)) for (const t of e.tools) if (typeof t === "string" && !t.startsWith("mcp__")) offered.add(canonical(t));
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const part of e.message.content as { type?: string; name?: unknown }[]) {
      if (part?.type !== "tool_use" || typeof part.name !== "string" || part.name.startsWith("mcp__")) continue;
      const name = canonical(part.name);
      called.set(name, (called.get(name) ?? 0) + 1);
    }
  }
  return { offered, called };
}

export type RoleTools = { role: RunnerRole; runs: number; called: Record<string, number>; missing: string[] };

/** Every role's calls over the logs newer than `since`, and the offered tools it called that its list lacks. */
export function toolsByRole(dir: string, since: Date, lists: Record<RunnerRole, readonly string[]> = ROLE_TOOLS): RoleTools[] {
  const by = new Map<RunnerRole, { runs: number; called: Map<string, number> }>();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".jsonl")) continue;
    const role = roleOfLog(file);
    const full = path.join(dir, file);
    if (!role || statSync(full).mtime < since) continue;
    const { offered, called } = toolsInLog(readFileSync(full, "utf8"));
    const row = by.get(role) ?? { runs: 0, called: new Map() };
    row.runs += 1;
    // Only real tools: what the init offered, or a built-in tool's shape (WebFetch sits behind ToolSearch and is not in
    // the init's list). Invented names (bash, bash_placeholder, a Plania tool called without its mcp__ prefix) and the
    // CLI's own are left out.
    for (const [name, n] of called) if ((offered.has(name) || /^[A-Z][A-Za-z]+$/.test(name)) && !CLI_OWN.has(name)) row.called.set(name, (row.called.get(name) ?? 0) + n);
    by.set(role, row);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([role, r]) => ({
      role,
      runs: r.runs,
      called: Object.fromEntries([...r.called.entries()].sort((a, b) => b[1] - a[1])),
      missing: [...r.called.keys()].filter((t) => !lists[role].includes(t)),
    }));
}

/** Tools the CLI adds on its own (a --json-schema's answer, a subagent's return), never named in --tools. */
const CLI_OWN = new Set(["StructuredOutput", "SubagentHandback"]);

// PLA-I95-5: how a builder run ended. A successful run (its result event says success) that called none of finish,
// ask, handoff or deliver_stage stopped in one of the wrong places kit/endings.md names.
const ENDING_TOOLS = ["finish", "ask", "handoff", "deliver_stage"].map((t) => `mcp__plania__${t}`);

/** For one run log: whether it ended with a success result, and whether it called an ending tool. */
export function endingOf(text: string): { success: boolean; ended: boolean } {
  let success = false;
  let ended = false;
  for (const line of text.split("\n")) {
    if (line.includes('"type":"result"')) {
      try {
        const e = JSON.parse(line) as { type?: string; subtype?: string; is_error?: boolean };
        if (e.type === "result") success = e.subtype === "success" && !e.is_error;
      } catch {
        /* a cut line */
      }
    }
    if (!ended && ENDING_TOOLS.some((t) => line.includes(`"name":"${t}"`))) ended = true;
  }
  return { success, ended };
}

/** Builder runs (taller and worker seats) newer than `since`: successful ones, and those that ended with no ending tool. */
export function builderEndings(dir: string, since: Date): { successful: number; noEnding: number; share: number } {
  let successful = 0;
  let noEnding = 0;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".jsonl") || roleOfLog(file) !== "taller") continue;
    const full = path.join(dir, file);
    if (statSync(full).mtime < since) continue;
    const e = endingOf(readFileSync(full, "utf8"));
    if (!e.success) continue;
    successful += 1;
    if (!e.ended) noEnding += 1;
  }
  return { successful, noEnding, share: successful ? noEnding / successful : 0 };
}

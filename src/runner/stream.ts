// PLA-I29-2: read claude's stream-json output, one JSON object per line.
// The result event carries modelUsage (per model, subagents included), num_turns, session_id and subtype.
// rate_limit_event carries the plan windows (decision dec6d6f1: the runner's usage source).
// Assistant events give live turns and tokens while the run is still going.
// PLA-I96-1: a run's tokens are its own usage (model_usage_since_last_result), never the session's running total;
// src/lib/run-tokens.ts is the one place that reads and sums them.

import { ownModelUsage, sumTokens, type ModelTokens } from "../lib/run-tokens.js";
import { addTally, splitMcpName, type McpTally } from "./conexiones.js";
import type { ActivityTracker } from "./activity.js";

export { totalOf, parseModelUsage, type ModelTokens } from "../lib/run-tokens.js";

export type PlanWindowReading = {
  status: string | null;
  fiveHourPct: number | null;
  sevenDayPct: number | null;
  fiveHourResetsAt: Date | null;
  sevenDayResetsAt: Date | null;
  overageStatus: string | null;
  // PLA-264: which window an allowed_warning is about (the event's rateLimitType), and whether every unified window
  // said «allowed». Null when the event does not say (a /usage probe, an older CLI).
  warningWindow?: "five_hour" | "seven_day" | null;
  windowsAllowed?: boolean | null;
};

export type RunResult = {
  subtype: string;
  isError: boolean;
  numTurns: number;
  sessionId: string | null;
  // PLA-I96-1: the run's own usage per model when ownUsage; otherwise the session's running total (an older CLI), which
  // the runner reduces by the session's earlier runs before recording it.
  models: ModelTokens[];
  ownUsage: boolean;
  hasModelUsage: boolean;
  // PLA-I41-3: with --json-schema the result event carries the validated object as structured_output
  // (confirmed on CLI 2.1.302; result holds the same JSON as a string). undefined when absent.
  structuredOutput: unknown;
  resultText: string | null;
  // PLA-I103-8 (H-8): why the last turn stopped, as the result line says it (end_turn, refusal, ...; null: an older
  // CLI), and when the model declined to go on (stop reason refusal), the category its stop details name (cyber,
  // bio, ...; null when it names none).
  stopReason: string | null;
  refusal: { category: string | null } | null;
  /** PLA-I100-2: when this machine's Claude sign-in ends (the result event's credential_expires_at); null when absent. */
  credentialExpiresAt?: string | null;
};

/** PLA-I103-8: the stop reason a refused run is recorded with (agent_runs.stop_reason). */
export const REFUSAL_STOP = "refusal";
const categoryOf = (details: unknown): string | null => {
  const c = details && typeof details === "object" ? (details as { category?: unknown }).category : null;
  return typeof c === "string" && /^[a-z][a-z0-9_-]{0,39}$/i.test(c.trim()) ? c.trim().toLowerCase() : null;
};

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const pct = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1000) / 10 : null);
const epoch = (value: unknown): Date | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value * 1000) : null);

// utilization is a fraction (0.83); readings are stored as percent (83).
export function parseRateLimit(raw: unknown): PlanWindowReading | null {
  if (!raw || typeof raw !== "object") return null;
  const info = (raw as { rate_limit_info?: Record<string, unknown> }).rate_limit_info;
  if (!info || typeof info !== "object") return null;
  const windows = (info.unifiedWindows ?? {}) as Record<string, { utilization?: unknown; resetsAt?: unknown; status?: unknown } | undefined>;
  const five = windows.five_hour;
  const seven = windows.seven_day;
  const fallbackReset = info.rateLimitType === "five_hour" ? epoch(info.resetsAt) : null;
  return {
    status: str(info.status),
    fiveHourPct: pct(five?.utilization),
    sevenDayPct: pct(seven?.utilization),
    fiveHourResetsAt: epoch(five?.resetsAt) ?? fallbackReset,
    sevenDayResetsAt: epoch(seven?.resetsAt),
    overageStatus: str(info.overageStatus),
    warningWindow: info.status === "allowed_warning" && (info.rateLimitType === "five_hour" || info.rateLimitType === "seven_day") ? info.rateLimitType : null,
    windowsAllowed: windowsAllowed(windows),
  };
}

// PLA-264: true when every unified window that carries a status says «allowed»; null when none carries one.
function windowsAllowed(windows: Record<string, { status?: unknown } | undefined>): boolean | null {
  const said = Object.values(windows).filter((w): w is { status: string } => typeof w?.status === "string");
  return said.length ? said.every((w) => w.status === "allowed") : null;
}

// Accumulates one run's stream. feed() takes raw chunks; lines may split across chunks.
/** PLA-I95-2: the names of the init event's plugins that came from the account, not from Plania's kit or the CLI. */
export function userPluginsOf(plugins: unknown[]): string[] {
  const out: string[] = [];
  for (const p of plugins) {
    const { name, source } = (p ?? {}) as { name?: unknown; source?: unknown };
    if (typeof name !== "string" || !name) continue;
    const src = typeof source === "string" ? source : "";
    if (src.endsWith("@inline") || src.endsWith("@builtin")) continue;
    out.push(name.slice(0, 60));
  }
  return out.slice(0, 20);
}

/** PLA-I100-1: one tool call of a run that failed (its result was an error) or was refused by a permission rule. */
export type ToolFailure = { tool: string; command: string | null; text: string; denied: boolean };
const FAILURE_TEXT = 1200;
// What a call was about, for the rules: a shell command, or the file a read or an edit named.
const commandOf = (input: Record<string, unknown>): string | null => {
  const v = typeof input.command === "string" ? input.command : typeof input.file_path === "string" ? input.file_path : null;
  return v ? v.slice(0, 600) : null;
};

export class StreamReader {
  result: RunResult | null = null;
  readings: PlanWindowReading[] = [];
  sessionId: string | null = null;
  // AUDIT-2: the skills the run invoked (the Skill tool, or a read of a skill's SKILL.md), without the plugin prefix.
  skillsUsed = new Set<string>();
  // PLA-I67-4: every file the run read (the Read tool's file_path), so its end can say which references it opened.
  filesRead = new Set<string>();
  // AUDIT-7: the context the last top-level turn carried (input + cache read + cache create). Null before any turn.
  contextTokens: number | null = null;
  // PLA-I103-8: how the run's own last message stopped.
  private lastStop: { reason: string; category: string | null } | null = null;
  // PLA-I75: every mcp__ call by its tool_use id (server, tool, and what its result said), and the ids the CLI's result
  // event lists as permission denials. The run log is the record of what an agent did with a connection, never its own
  // account of it.
  private mcpCalls = new Map<string, { server: string; tool: string; outcome: "pending" | "ok" | "failed" | "blocked" }>();
  // PLA-301: what the CLI's init event said of the plan server's connection ("connected", "failed", "pending"…), null
  // when the stream never showed it.
  planServer: string | null = null;
  // PLA-I95-2: the account's own plugins the init event listed (names), empty when isolation kept them out.
  userPlugins: string[] = [];
  private denied = new Set<string>();
  // PLA-I100-1: every tool call of the run by id (its name and, for a shell call, the command or the file), and the
  // ones that failed or were refused, with the start of what the result said. src/runner/env-failures.ts sorts them by
  // kind at the run's end; the agent is never asked.
  private toolCalls = new Map<string, { tool: string; command: string | null }>();
  private failed = new Map<string, ToolFailure>();
  private buffer = "";
  private messages = new Map<string, { input: number; output: number; cacheRead: number; cacheCreate: number }>();

  // PLA-I88-8: when set, the run's own tool calls (not a subagent's) feed it, and onActivity hears each change.
  activity: ActivityTracker | null = null;
  onActivity: (() => void) | null = null;

  constructor(private readonly onReading?: (reading: PlanWindowReading) => void) {}

  feed(chunk: string): void {
    this.buffer += chunk;
    let at = this.buffer.indexOf("\n");
    while (at !== -1) {
      this.line(this.buffer.slice(0, at));
      this.buffer = this.buffer.slice(at + 1);
      at = this.buffer.indexOf("\n");
    }
  }

  end(): void {
    if (this.buffer.trim()) this.line(this.buffer);
    this.buffer = "";
  }

  /** PLA-I75: the run's mcp__ calls by server and tool: ran, failed (or never answered), or blocked by a rule. */
  mcpTally(): McpTally {
    const out: McpTally = {};
    for (const [id, c] of this.mcpCalls) addTally(out, c.server, c.tool, this.denied.has(id) || c.outcome === "blocked" ? "blocked" : c.outcome === "ok" ? "ok" : "failed");
    return out;
  }

  /** PLA-I100-1: the run's tool calls that failed or were refused, in the order the stream showed them. */
  toolFailures(): ToolFailure[] {
    return [...this.failed.values()];
  }

  private fail(id: string, tool: string, command: string | null, text: string, denied: boolean): void {
    const had = this.failed.get(id);
    if (had) {
      had.denied = had.denied || denied;
      if (!had.text && text) had.text = text.slice(0, FAILURE_TEXT);
      return;
    }
    if (this.failed.size < 500) this.failed.set(id, { tool, command, text: text.slice(0, FAILURE_TEXT), denied });
  }

  /** PLA-301: the run never reached the plan server: its init said the connection was not up and no plania call was
   *  answered. Such a run did nothing on the plan; it is a lost wake, not the worker's turn. */
  planUnreachable(): boolean {
    if (this.planServer == null || this.planServer === "connected") return false;
    for (const c of this.mcpCalls.values()) if (c.server === "plania" && c.outcome === "ok") return false;
    return true;
  }

  // Live counts while the run goes: one turn per assistant message, its latest usage.
  get liveTurns(): number {
    return this.messages.size;
  }

  get liveTokens(): { input: number; output: number; cacheRead: number; cacheCreate: number } {
    return sumTokens([...this.messages.values()]);
  }

  private line(text: string): void {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{")) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    const sid = str(event.session_id);
    if (sid) this.sessionId = sid;
    if (event.type === "system" && event.subtype === "init") {
      // PLA-I95-2: plugins that are neither Plania's kit (@inline) nor Claude Code's own (@builtin) came from the
      // account the server runs as: run isolation is off.
      if (Array.isArray(event.plugins)) this.userPlugins = userPluginsOf(event.plugins);
      if (Array.isArray(event.mcp_servers)) {
        const plan = (event.mcp_servers as { name?: unknown; status?: unknown }[]).find((m) => m?.name === "plania");
        if (plan) this.planServer = typeof plan.status === "string" ? plan.status : "unknown";
      }
      return;
    }
    if (event.type === "rate_limit_event") {
      const reading = parseRateLimit(event);
      if (reading) {
        this.readings.push(reading);
        this.onReading?.(reading);
      }
      return;
    }
    if (event.type === "assistant") {
      const message = event.message as { id?: unknown; usage?: Record<string, unknown>; content?: unknown } | undefined;
      for (const part of Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : []) {
        if (part?.type !== "tool_use") continue;
        const input = (part.input ?? {}) as Record<string, unknown>;
        if (part.name === "Skill" && typeof input.skill === "string" && input.skill.trim()) this.skillsUsed.add(input.skill.trim().replace(/^[a-z0-9-]+:/, "").slice(0, 60));
        const file = part.name === "Read" && typeof input.file_path === "string" ? /[\\/]skills[\\/]([a-z][a-z0-9-]{0,39})[\\/]SKILL\.md$/.exec(input.file_path) : null;
        if (file) this.skillsUsed.add(file[1]!);
        if (part.name === "Read" && typeof input.file_path === "string" && this.filesRead.size < 500) this.filesRead.add(input.file_path.slice(0, 1000));
        const mcp = typeof part.name === "string" ? splitMcpName(part.name) : null;
        if (mcp && typeof part.id === "string" && this.mcpCalls.size < 5000) this.mcpCalls.set(part.id, { ...mcp, outcome: "pending" });
        if (typeof part.id === "string" && typeof part.name === "string" && this.toolCalls.size < 5000) this.toolCalls.set(part.id, { tool: part.name, command: commandOf(input) });
        if (this.activity && event.parent_tool_use_id == null && typeof part.name === "string" && this.activity.call(typeof part.id === "string" ? part.id : null, part.name, input)) this.onActivity?.();
      }
      // PLA-I103-8: the run's own last message says when the model declined (its stop details carry the category).
      if (event.parent_tool_use_id == null) {
        const m = message as { stop_reason?: unknown; stop_details?: unknown } | undefined;
        if (typeof m?.stop_reason === "string") this.lastStop = { reason: m.stop_reason, category: categoryOf(m.stop_details) };
      }
      const id = str(message?.id);
      if (!id) return;
      const usage = message?.usage ?? {};
      // A subagent's turns (parent_tool_use_id set) carry their own, smaller context.
      if (event.parent_tool_use_id == null) this.contextTokens = num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens);
      this.messages.set(id, {
        input: num(usage.input_tokens),
        output: num(usage.output_tokens),
        cacheRead: num(usage.cache_read_input_tokens),
        cacheCreate: num(usage.cache_creation_input_tokens),
      });
      return;
    }
    if (event.type === "user") {
      const message = event.message as { content?: unknown } | undefined;
      for (const part of Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : []) {
        if (part?.type !== "tool_result" || typeof part.tool_use_id !== "string") continue;
        if (this.activity?.result(part.tool_use_id)) this.onActivity?.();
        const text = typeof part.content === "string" ? part.content : Array.isArray(part.content) ? (part.content as { text?: unknown }[]).map((c) => (typeof c?.text === "string" ? c.text : "")).join(" ") : "";
        const any = this.toolCalls.get(part.tool_use_id);
        if (any && part.is_error === true) this.fail(part.tool_use_id, any.tool, any.command, text, DENIED_TEXT.test(text));
        const call = this.mcpCalls.get(part.tool_use_id);
        if (!call) continue;
        call.outcome = part.is_error !== true ? "ok" : DENIED_TEXT.test(text) ? "blocked" : "failed";
      }
      return;
    }
    if (event.type === "result") {
      for (const d of Array.isArray(event.permission_denials) ? (event.permission_denials as Record<string, unknown>[]) : []) {
        if (typeof d?.tool_use_id === "string") this.denied.add(d.tool_use_id);
        const name = typeof d?.tool_name === "string" ? splitMcpName(d.tool_name) : null;
        if (name && typeof d?.tool_use_id === "string" && !this.mcpCalls.has(d.tool_use_id)) this.mcpCalls.set(d.tool_use_id, { ...name, outcome: "blocked" });
        if (typeof d?.tool_use_id === "string" && typeof d?.tool_name === "string") this.fail(d.tool_use_id, d.tool_name, this.toolCalls.get(d.tool_use_id)?.command ?? commandOf((d.tool_input ?? {}) as Record<string, unknown>), "", true);
      }
      const usage = ownModelUsage(event);
      // PLA-I103-8: the result line's stop reason; an older CLI's line has none, so the last message's stands in.
      const stopReason = str(event.stop_reason) ?? this.lastStop?.reason ?? null;
      const refusal = stopReason === REFUSAL_STOP ? { category: categoryOf(event.stop_details) ?? (this.lastStop?.reason === REFUSAL_STOP ? this.lastStop.category : null) } : null;
      this.result = {
        stopReason,
        refusal,
        subtype: str(event.subtype) ?? "unknown",
        isError: event.is_error === true,
        numTurns: num(event.num_turns),
        sessionId: sid,
        models: usage.models,
        ownUsage: usage.own,
        hasModelUsage: usage.hasUsage,
        structuredOutput: "structured_output" in event ? event.structured_output : undefined,
        resultText: typeof event.result === "string" ? event.result : null,
        credentialExpiresAt: str(event.credential_expires_at),
      };
    }
  }
}

// The CLI's text for a call a permission rule refused (a deny rule, or no one to approve it in an unattended run).
const DENIED_TEXT = /permission to use .* (has been|was) denied|denied by (a )?permission|requires approval|permission denied/i;

export function parseStream(text: string): StreamReader {
  const reader = new StreamReader();
  reader.feed(text);
  reader.end();
  return reader;
}

// The free /usage probe (num_turns 0, modelUsage {}): its result text names the session and week rows.
// "Current session: 83% used · resets …" and "Current week (all models): 19% used · resets …".
export function parseUsageText(text: string): PlanWindowReading | null {
  const session = /Current session:\s*(\d{1,3})%\s*used/i.exec(text);
  const week = /Current week \(all models\):\s*(\d{1,3})%\s*used/i.exec(text);
  if (!session) return null;
  const five = Number(session[1]);
  return {
    status: five >= 100 ? "rejected" : null,
    fiveHourPct: five,
    sevenDayPct: week ? Number(week[1]) : null,
    fiveHourResetsAt: null,
    sevenDayResetsAt: null,
    overageStatus: null,
  };
}

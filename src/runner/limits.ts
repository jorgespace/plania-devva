// PLA-I29-6/7/8: the limits a run must pass before it starts.
// - No token budgets (PLA-21): the week's usage is shown, never checked.
// - PLA-25: guard_override (a screen switch) lets runs go on past the guard; only status "rejected" still stops.
// - The plan guard: no new run when the last reading is rejected, or the 5-hour window is at or over the guard
//   (default 70%). No reading, or a stale one, is unknown = stop. PLA-264: an allowed_warning stops only when the window
//   it warns about is at or over the guard, or a unified window is not «allowed»; a reading that does not say which
//   window warned (older rows, older CLI) stops as before.
// - Company and project switches (runs_paused). Only the owner's screen session writes any of these.
import { sumTokens, totalOf } from "../lib/run-tokens.js";
import type { Db } from "../db/client.js";
import type { AgentRun, PlanReading, RunnerSettings } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { storeOf, readerOf, uowOf } from "../store/port.js";
import type { UnitOfWork } from "../store/types.js";
import { functionDef } from "./functions.js";

// ---- Writes from a handle

// Company rows (the roster, runner settings, runs, plan readings) belong to no project. A write of them
// that no project's write carries goes to the store under this id, the empty slug the bus uses for the company.
export const COMPANY = "";

// A store write from a handle: the write the handle is already in, else a new serialized write on the
// plain Db. Never call it with the plain Db from inside another write: it would wait on the lock that write holds.
export async function writeVia<T>(q: Q, fn: (uow: UnitOfWork) => Promise<T>, projectId = COMPANY): Promise<T> {
  let uow: UnitOfWork | null;
  try {
    uow = uowOf(q);
  } catch {
    uow = null;
  }
  return uow ? fn(uow) : storeOf(q as Db).write(projectId, {}, fn);
}

// A reading older than this, or past its 5-hour reset, says nothing about now.
export const READING_TTL_MS = 30 * 60_000;

// PLA-I32-2: the specialists (qa, copy, seguridad, marketing, data) are runner roles too, once a team has one.
export const RUNNER_ROLES = ["product-owner", "taller", "research", "artist", "asistente", "qa", "copy", "seguridad", "marketing", "data"] as const;
export type RunnerRole = (typeof RUNNER_ROLES)[number];

export const PROMPT_DOCS: Record<RunnerRole, string> = {
  "product-owner": "Prompt: Product owner",
  taller: "Prompt: Taller",
  research: "Prompt: Research",
  artist: "Prompt: Artist",
  asistente: "Prompt: Asistente",
  qa: "Prompt: QA",
  copy: "Prompt: Copy",
  seguridad: "Prompt: Seguridad",
  marketing: "Prompt: Marketing",
  data: "Prompt: Data",
};

// PLA-I95-3: the built-in tools each role is offered (--tools). The default offers 24, and in 392 runs 18 were never
// called; an empty isolated run starts at about 15.6k tokens with a role's list against 31.9k with the default. Each
// list is what that role called in the last 30 days of run logs (scripts/run-tools.ts checks it), plus Grep and Glob
// for the roles that read code. Agent is the subagent tool (the init event names it Task). WebFetch sits behind
// ToolSearch when the list is long; it is still offered. MCP tools (Plania's, a connection's) are not affected.
const BASE_TOOLS = ["Bash", "Read", "Write", "Edit", "ToolSearch", "Skill"] as const;
const WEB_TOOLS = ["WebFetch", "WebSearch"] as const;
const SEARCH_TOOLS = ["Grep", "Glob"] as const;
export const ROLE_TOOLS: Record<RunnerRole, readonly string[]> = {
  "product-owner": [...BASE_TOOLS],
  taller: [...BASE_TOOLS, ...SEARCH_TOOLS, "Monitor", "TaskStop", "Agent", ...WEB_TOOLS],
  research: [...BASE_TOOLS, ...SEARCH_TOOLS, "Agent", ...WEB_TOOLS],
  artist: [...BASE_TOOLS, "Monitor", "TaskStop", "Agent", ...WEB_TOOLS],
  asistente: [...BASE_TOOLS],
  qa: [...BASE_TOOLS, ...SEARCH_TOOLS],
  copy: [...BASE_TOOLS, ...SEARCH_TOOLS, ...WEB_TOOLS],
  seguridad: [...BASE_TOOLS, ...SEARCH_TOOLS, ...WEB_TOOLS],
  marketing: [...BASE_TOOLS, ...SEARCH_TOOLS, ...WEB_TOOLS],
  data: [...BASE_TOOLS, ...SEARCH_TOOLS, ...WEB_TOOLS],
};

const ROLE_SET = new Set<string>(RUNNER_ROLES);
export const isRunnerRole = (v: string | null | undefined): v is RunnerRole => !!v && ROLE_SET.has(v);

// PLA-I32-2: role_template first (every team member has one); the older slug and capability rules
// stay for rows made before 0041.
/** PLA-I86-1: a function seat (planner, worker, verifier, tender). Its roleOf is the role it runs as, so a picker that
 *  wants one of the ten roles' own seats (the project's PO above all) leaves it out: a project switched back to the
 *  ten roles must find its PO, never the planner whose slug sorts first. */
export const isFunctionSeat = (agent: { roleTemplate?: string | null; role_template?: string | null }): boolean => !!functionDef(agent.roleTemplate ?? agent.role_template ?? null);

export function roleOf(agent: { slug: string; role: string; capabilities: string[]; roleTemplate?: string | null; role_template?: string | null }): RunnerRole | null {
  const template = agent.roleTemplate ?? agent.role_template ?? null;
  if (isRunnerRole(template)) return template;
  // PLA-I3-12 (PLA-I86-1): a function seat runs with the mechanics of the role kit/functions/functions.json names (runs_as).
  const fn = functionDef(template);
  if (fn) return isRunnerRole(fn.runs_as) ? fn.runs_as : null;
  const caps = new Set(agent.capabilities);
  if (agent.role === "product-owner" || agent.slug.startsWith("po-")) return "product-owner";
  if (agent.slug === "asistente" || agent.role === "chief-of-staff") return "asistente";
  if (agent.slug === "research" || caps.has("research")) return "research";
  if (agent.slug === "artist" || caps.has("design")) return "artist";
  if (agent.slug === "taller" || agent.slug === "claude-code" || agent.role === "cto" || agent.role === "engineer" || caps.has("engineering")) return "taller";
  return null;
}

import { screenTz } from "../locale.js"; // PLA-I2-3: one place
export { screenTz };

// The one settings row; made when missing (the migration seeds it, so that is a fresh database only).
export async function loadSettings(db: Q): Promise<RunnerSettings> {
  const row = await readerOf(db).get("runnerSettings", { id: 1 });
  if (row) return row;
  return writeVia(db, async (uow) => (await uow.get("runnerSettings", { id: 1 })) ?? uow.insert("runnerSettings", { id: 1 }));
}

// ---- Week

// The wall clock of an instant in a time zone, as the UTC instant with the same digits.
function wallClock(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) + (at.getTime() % 1000);
}

// The instant a wall clock time (given as UTC digits) has in a time zone. Two passes settle the offset across a
// daylight-saving change.
function fromWallClock(wall: number, tz: string): Date {
  let at = wall - (wallClock(new Date(wall), tz) - wall);
  at = wall - (wallClock(new Date(at), tz) - at);
  return new Date(at);
}

// Monday 00:00 of now's week in the time zone, and the Monday after (what date_trunc('week') did in SQL).
export async function weekBounds(_db: Q, now: Date, tz = screenTz()): Promise<{ startsAt: Date; resetsAt: Date }> {
  const wall = new Date(wallClock(now, tz));
  const day = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate());
  const monday = day - ((wall.getUTCDay() + 6) % 7) * 86_400_000;
  return { startsAt: fromWallClock(monday, tz), resetsAt: fromWallClock(monday + 7 * 86_400_000, tz) };
}

// ---- Usage this week
// PLA-21: weekly token budgets are gone (the owner, 2026-11-12). The week's tokens are only shown, never checked.

// A project's usage is its team's; Asistente's runs (role asistente) count apart.
export type UsageScope = { kind: "project"; projectId: string } | { kind: "asistente" } | { kind: "all" };
// PLA-I96-1: used is every kind of token (src/lib/run-tokens.ts), the run's own figure; the four kinds stay apart so
// a screen can say how much of it was the prompt cache (PLA-I46-5 counted input + output only).
export type WeekUsage = { used: number; input: number; output: number; cache_read: number; cache_create: number };
// PLA-23: a card shows last week next to this week, so the number has something to compare with.
export type CardUsage = { used: number; last_week: number };

export function inScope(scope: UsageScope, run: Pick<AgentRun, "role" | "projectId">): boolean {
  if (scope.kind === "asistente") return run.role === "asistente";
  if (scope.kind === "all") return true;
  return run.projectId === scope.projectId && run.role !== "asistente";
}

const COUNTED = ["running", "ok", "fail", "stopped"];

// Tokens from weekStart (to weekEnd when given), ended and running runs alike.
export async function weekUsage(db: Q, scope: UsageScope, weekStart: Date, weekEnd?: Date): Promise<WeekUsage> {
  const where = scope.kind === "asistente" ? { role: "asistente", status: COUNTED } : scope.kind === "all" ? { status: COUNTED } : { projectId: scope.projectId, status: COUNTED };
  const runs = await readerOf(db).find("agentRuns", where);
  const counted = runs.filter((r) => {
    const at = (r.startedAt ?? r.queuedAt).getTime();
    return inScope(scope, r) && at >= weekStart.getTime() && !(weekEnd && at >= weekEnd.getTime());
  });
  const { input, output, cacheRead, cacheCreate } = sumTokens(counted.map((r) => ({ input: Number(r.inputTokens), output: Number(r.outputTokens), cacheRead: Number(r.cacheReadTokens), cacheCreate: Number(r.cacheCreateTokens) })));
  return { used: totalOf({ input, output, cacheRead, cacheCreate }), input, output, cache_read: cacheRead, cache_create: cacheCreate };
}

// ---- Plan guard

export type PlanState = "ok" | "warn" | "stopped" | "unknown";
export type PlanView = {
  // PLA-144: null when the last reading is stale (its five-hour reset has passed, or older than READING_TTL_MS with
  // no reset time): an old figure must never read as the current one. read_at still says when the last one was taken.
  five_hour_pct: number | null;
  seven_day_pct: number | null;
  resets_at: string | null;
  seven_day_resets_at: string | null;
  guard_pct: number;
  status: string | null;
  state: PlanState;
  read_at: string | null;
  source: string | null;
  // PLA-25: the owner's screen switch. While on, the percentage, a warning and an unknown reading do not stop a wake.
  override: boolean;
  // PLA-264: the window an allowed_warning is about, and when the window that stops runs resets (a seven-day warning
  // holds until the week's reset, not the five-hour one). hold_until is null while nothing stops.
  warning_window: string | null;
  hold_until: string | null;
};

export async function lastReading(db: Q): Promise<PlanReading | null> {
  const [row] = await readerOf(db).find("planReadings", {}, { orderBy: [{ column: "at", desc: true }], limit: 1 });
  return row ?? null;
}

// PLA-56: a "rejected" reading speaks for its five-hour window: until its reset, or READING_TTL_MS with no reset.
export const rejectedStillHolds = (reading: PlanReading, now: Date): boolean =>
  reading.fiveHourResetsAt != null ? reading.fiveHourResetsAt.getTime() > now.getTime() : now.getTime() - reading.at.getTime() <= READING_TTL_MS;

// PLA-144: a reading speaks for its own five-hour window only.
export const readingStale = (reading: PlanReading | null, now: Date): boolean =>
  !reading ||
  now.getTime() - reading.at.getTime() > READING_TTL_MS ||
  (reading.fiveHourResetsAt != null && reading.fiveHourResetsAt.getTime() <= now.getTime());

export function planView(reading: PlanReading | null, guardPct: number, now: Date, override = false): PlanView {
  const stale = readingStale(reading, now);
  const weekGone = reading?.sevenDayResetsAt != null && reading.sevenDayResetsAt.getTime() <= now.getTime();
  const base = {
    five_hour_pct: stale ? null : (reading?.fiveHourPct ?? null),
    seven_day_pct: weekGone ? null : (reading?.sevenDayPct ?? null),
    resets_at: reading?.fiveHourResetsAt?.toISOString() ?? null,
    seven_day_resets_at: reading?.sevenDayResetsAt?.toISOString() ?? null,
    guard_pct: guardPct,
    status: reading?.status ?? null,
    read_at: reading?.at.toISOString() ?? null,
    source: reading?.source ?? null,
    override,
    warning_window: reading?.warningWindow ?? null,
    hold_until: null as string | null,
  };
  const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
  const fiveReset = iso(reading?.fiveHourResetsAt);
  const stop = (until: string | null) => ({ ...base, state: "stopped" as const, hold_until: until });
  // PLA-25: with the switch on only a real "rejected" stops (the run would fail anyway).
  // PLA-56: and only while it is still true: its five-hour reset is ahead, or (with no reset time) it is fresh.
  // An old "rejected" stopped every run for hours after its reset, and with no run no new reading ever came.
  if (override) return reading?.status === "rejected" && rejectedStillHolds(reading, now) ? stop(fiveReset) : { ...base, state: "ok" };
  if (!reading || stale) return { ...base, state: "unknown" };
  if (reading.status === "rejected") return stop(fiveReset);
  if (reading.status === "allowed_warning") {
    const warned = warnedWindow(reading);
    if (reading.windowsAllowed === false || !warned || warned.pct == null || warned.pct >= guardPct) return stop(iso(warned?.resets) ?? fiveReset);
  }
  if (reading.fiveHourPct == null) return { ...base, state: "unknown" };
  if (reading.fiveHourPct >= guardPct) return stop(fiveReset);
  if (reading.fiveHourPct >= guardPct - 10) return { ...base, state: "warn" };
  return { ...base, state: "ok" };
}

// PLA-264: the window an allowed_warning names, with its figure and reset; null when the reading does not say.
function warnedWindow(r: PlanReading): { pct: number | null; resets: Date | null } | null {
  if (r.warningWindow === "five_hour") return { pct: r.fiveHourPct, resets: r.fiveHourResetsAt };
  if (r.warningWindow === "seven_day") return { pct: r.sevenDayPct, resets: r.sevenDayResetsAt };
  return null;
}

export function planGuardSummary(view: PlanView): string {
  const until = view.hold_until ?? view.resets_at;
  const resets = until ? `, resetsAt ${until}` : "";
  if (view.state === "unknown") return "skipped: plan guard (usage unknown)";
  if (view.status === "allowed_warning" || view.status === "rejected") return `skipped: plan guard (status ${view.status}${view.warning_window ? ` ${view.warning_window}` : ""}${resets})`;
  return `skipped: plan guard (five_hour ${view.five_hour_pct}% >= ${view.guard_pct}%${resets})`;
}

export async function recordReading(
  db: Db,
  reading: {
    source: "stream" | "usage_probe";
    status: string | null;
    fiveHourPct: number | null;
    sevenDayPct: number | null;
    fiveHourResetsAt: Date | null;
    sevenDayResetsAt: Date | null;
    overageStatus: string | null;
    warningWindow?: string | null;
    windowsAllowed?: boolean | null;
    runId?: string | null;
    at?: Date;
  },
): Promise<void> {
  await writeVia(db, (uow) =>
    uow.insert("planReadings", {
      at: reading.at ?? uow.now,
      source: reading.source,
      status: reading.status,
      fiveHourPct: reading.fiveHourPct,
      sevenDayPct: reading.sevenDayPct,
      fiveHourResetsAt: reading.fiveHourResetsAt,
      sevenDayResetsAt: reading.sevenDayResetsAt,
      overageStatus: reading.overageStatus,
      warningWindow: reading.warningWindow ?? null,
      windowsAllowed: reading.windowsAllowed ?? null,
      runId: reading.runId ?? null,
    }),
  );
}

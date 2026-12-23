// PLA-I100-1: what a run tripped on that was its environment, not the product, counted by kind without asking the
// agent. In a month of run logs a fifth of everything runs wrote was about this (photographing, a Plania tool refused,
// a missing key, tests timing out under load, no browser, commands denied) and it had no place to go: the thread, the
// delivery's result, or a question to the owner that the technical-words guard refuses.
//
// The runner already reads every tool result of a run (src/runner/stream.ts). At the run's end the failed results and
// the permission refusals are sorted by fixed rules, no model, and the counts are stored on the run
// (agent_runs.env_failures). Máquinas reads them by kind for a project, together with what was
// already marked as the machine's: a QA lane's qa.retry and qa.error with machine: true (PLA-I99-5) and a photo pass
// the machine broke (probador.pass with machine: true, PLA-308). A kind that repeats raises one card for whoever runs
// Plania, per kind and project, never one per occurrence.
import type { Project } from "../db/schema.js";
import type { Db } from "../db/client.js";
import type { Ctx } from "../mcp/tx.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { gte, notNull } from "../store/types.js";
import { say } from "../words.js";
import type { Language } from "../language.js";
import { TROPIEZO_KINDS, TROPIEZO_WORDS, isTropiezoKind, type TropiezoKind, type TropiezoRow, type TropiezosRead } from "../../ui/src/lib/tropiezos.js";
import type { ToolFailure } from "./stream.js";

export type EnvFailureKind = TropiezoKind;
export type EnvFailureCounts = Partial<Record<EnvFailureKind, number>>;

/** The window Máquinas shows and a card counts over. */
export const ENV_FAILURE_DAYS = 7;
/** A kind is a card once it showed in this many runs or passes of a project inside the window. */
export const ENV_FAILURE_REPEATS = 2;
const DAY = 86_400_000;

const PLAN_TOOL = /^mcp__plania__/;
const ENV_FILE = /(^|[\s/"'=])\.env(\.[a-z.]+)?(\b|$)/i;
const NO_TOOL = /No such tool available|Tool [\w.-]+ not found|Method not found|MCP server [\w."-]+ (is )?(not connected|unavailable|disconnected)/i;
// A Plania tool that refused the caller rather than the call's content: a tool kept from this role, or a question the
// technical-words guard kept from the owner.
const PLAN_REFUSED = /"error"\s*:\s*"([A-Z_]+_FORBIDDEN|OWNER_QUESTION_TECHNICAL|RESERVE_NOT_ALLOWED)"/;
const SAMPLE_SPEC = /"error"\s*:\s*"MUESTRA_[A-Z_]+"/;
const NO_BROWSER = /Executable doesn.t exist at|browserType\.launch|playwright install|Could not find (Chrome|Chromium|a browser)|Failed to launch (the )?(browser|chrome)|No usable sandbox|chrom(e|ium)[^\n]{0,40}(not found|is not installed)/i;
const TEST_COMMAND = /\b(pnpm|npm|yarn|bun|npx)\s+(run\s+)?(-\S+\s+)*(test|vitest|jest|playwright|e2e)\b|\bnode\s[^|;&]*--test\b|\b(vitest|jest|pytest|playwright test|go test|cargo test)\b/;
const TIMED_OUT = /timed out|timeout of \d+|ETIMEDOUT|Timeout \d+\s?ms exceeded|exceeded timeout|test timeout/i;
const TOOL_MISSING = /(^|[\s:])[\w./+-]+: command not found|sh: \d+: [\w./+-]+: not found|spawn [\w./+-]+ ENOENT|env: [\w./+-]+: No such file or directory|is not recognized as an internal or external command/im;
const MISSING_KEY =
  /(missing|required|undefined|not set|not defined)[^\n]{0,60}(env(ironment)? variable|API key|DATABASE_URL|\b[A-Z][A-Z0-9]+_(KEY|TOKEN|SECRET|URL|ID)\b)|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b[^\n]{0,20}(is not set|is not defined|is required|is missing|must be set|is undefined)|Missing env/;
const DATABASE = /ECONNREFUSED[^\n]{0,60}:54\d\d|database "[^"\n]+" does not exist|role "[^"\n]+" does not exist|could not connect to server|connection to server at[^\n]{0,80}failed|too many clients already|the database system is (starting up|shutting down)/i;
const PHOTO_COMMAND = /capture|screenshot|playwright|puppeteer|chrom(e|ium)|\bphoto|\bfoto/i;
const SIGN_IN = /(log.?in|sign.?in|test user|credentials?|password)[^\n]{0,80}(fail|timed out|timeout|invalid|incorrect|401|403|could not)|(fail|timed out|timeout|invalid|could not)[^\n]{0,80}(log.?in|sign.?in|test user)/i;
const COPY_DOWN = /ERR_CONNECTION_REFUSED|ECONNREFUSED|EADDRINUSE|address already in use|Failed to connect to (localhost|127\.0\.0\.1)|Connection refused/i;

/**
 * The kind of one failed or refused tool call, or null when it is not the environment's (a test that fails on the
 * product, a grep with no match, a write Plania refused for what it said). Fixed rules, first match wins.
 */
export function classifyFailure(f: ToolFailure): EnvFailureKind | null {
  const command = f.command ?? "";
  const text = f.text ?? "";
  if (f.denied) return ENV_FILE.test(command) ? "env_file" : PLAN_TOOL.test(f.tool) ? "plan_tool" : "denied";
  if (NO_TOOL.test(text)) return "plan_tool";
  if (PLAN_TOOL.test(f.tool)) return SAMPLE_SPEC.test(text) ? "sample_spec" : PLAN_REFUSED.test(text) ? "plan_tool" : null;
  if (NO_BROWSER.test(text)) return "no_browser";
  if (TEST_COMMAND.test(command) && TIMED_OUT.test(text)) return "test_timeout";
  if (TOOL_MISSING.test(text)) return "tool_missing";
  if (DATABASE.test(text)) return "database";
  if (MISSING_KEY.test(text)) return "missing_key";
  if (PHOTO_COMMAND.test(command) && SIGN_IN.test(text)) return "copy_sign_in";
  if (COPY_DOWN.test(text)) return "copy_start";
  return null;
}

/** A run's counts by kind, null when nothing was the environment's. */
export function envFailuresOf(failures: readonly ToolFailure[]): EnvFailureCounts | null {
  const out: EnvFailureCounts = {};
  for (const f of failures) {
    const kind = classifyFailure(f);
    if (kind) out[kind] = (out[kind] ?? 0) + 1;
  }
  return Object.keys(out).length ? out : null;
}

/** The first failure of a kind, shortened, for the card's example. */
export function exampleOf(failures: readonly ToolFailure[], kind: EnvFailureKind): string | null {
  const f = failures.find((x) => classifyFailure(x) === kind);
  if (!f) return null;
  const said = [f.command, f.text].filter(Boolean).join(" → ").replace(/\s+/g, " ").trim();
  return said ? said.slice(0, 300) : null;
}

type Tally = Map<EnvFailureKind, { count: number; times: number; last: Date | null }>;
const add = (t: Tally, kind: EnvFailureKind, n: number, at: Date | null) => {
  const had = t.get(kind) ?? { count: 0, times: 0, last: null };
  t.set(kind, { count: had.count + n, times: had.times + 1, last: !had.last || (at && at > had.last) ? at : had.last });
};

/** A project's counts since a time: its runs' own, then what the QA lane and the photo pass already marked. */
async function tally(db: Db, projectId: string, since: Date): Promise<Tally> {
  const t: Tally = new Map();
  const r = readerOf(db);
  const runs = await r.find("agentRuns", { projectId, envFailures: notNull(), endedAt: gte(since) });
  for (const run of runs) for (const [kind, n] of Object.entries(run.envFailures ?? {})) if (isTropiezoKind(kind) && typeof n === "number" && n > 0) add(t, kind, n, run.endedAt);
  const marked = await r.find("events", { projectId, type: ["qa.retry", "qa.error", "probador.pass"], createdAt: gte(since) });
  for (const e of marked) {
    if (e.payload.machine !== true) continue;
    if (e.type === "probador.pass") {
      if (e.payload.ok === false) add(t, "copy_start", 1, e.createdAt);
    } else add(t, "checks_cut", 1, e.createdAt);
  }
  return t;
}

const cardTitle = (p: Pick<Project, "title">, kind: EnvFailureKind, language?: Language) => {
  const w = say(TROPIEZO_WORDS, language);
  return w.card.title(p.title, w.kind[kind]);
};

async function homeOf(db: Db, p: Pick<Project, "id" | "slug">, env: NodeJS.ProcessEnv): Promise<Pick<Project, "id" | "slug">> {
  const own = env.PLANIA_PROMPTS_PROJECT || "plania";
  const found = await readerOf(db).get("projects", { slug: own });
  return found ?? p;
}

/** Máquinas: a project's environment failures by kind over the last ENV_FAILURE_DAYS, the largest first. */
export async function envFailuresRead(db: Db, p: Pick<Project, "id" | "slug" | "title">, o: { now?: Date; env?: NodeJS.ProcessEnv; language?: Language } = {}): Promise<TropiezosRead> {
  const now = o.now ?? new Date();
  const t = await tally(db, p.id, new Date(now.getTime() - ENV_FAILURE_DAYS * DAY));
  const home = await homeOf(db, p, o.env ?? process.env);
  const titles = new Map([...t.keys()].map((k) => [cardTitle(p, k, o.language), k] as const));
  const open = titles.size
    ? (await readerOf(db).find("tasks", { projectId: home.id, title: [...titles.keys()] })).filter((c) => c.status !== ST.done && c.status !== ST.wontDo)
    : [];
  const cards = new Map(open.map((c) => [titles.get(c.title)!, c.key] as const));
  const kinds: TropiezoRow[] = [...t.entries()]
    .map(([kind, v]) => ({ kind, count: v.count, times: v.times, last_at: v.last ? v.last.toISOString() : null, card: cards.get(kind) ?? null }))
    .sort((a, b) => b.count - a.count || TROPIEZO_KINDS.indexOf(a.kind) - TROPIEZO_KINDS.indexOf(b.kind));
  return { project: p.slug, days: ENV_FAILURE_DAYS, total: kinds.reduce((n, k) => n + k.count, 0), kinds };
}

// SYSTEM_ACTOR of src/mcp/tx.ts, spelled here: a value import of tx.ts from the runner is an import cycle.
const CTX: Ctx = { actor: { agent: "plania", session_id: "system" }, system: true, tool: "runner.env_failures" };

export type EnvCardOutcome = { kind: EnvFailureKind; action: "raised" | "kept"; key: string };

/**
 * One card per kind and project once a kind repeats: a ticket in Plania's own project (PLANIA_PROMPTS_PROJECT, else
 * the run's project), for whoever runs Plania. A kind whose card is open writes nothing, however many times it
 * happens; after a card is closed only what happened since then counts toward a new one. `kinds` narrows the look to
 * the kinds the run that just ended showed. Never throws into the runner (the caller catches).
 */
export async function raiseEnvCards(
  db: Db,
  p: Pick<Project, "id" | "slug" | "title">,
  o: { now?: Date; env?: NodeJS.ProcessEnv; language?: Language; kinds?: readonly EnvFailureKind[]; failures?: readonly ToolFailure[] } = {},
): Promise<EnvCardOutcome[]> {
  const now = o.now ?? new Date();
  const env = o.env ?? process.env;
  const w = say(TROPIEZO_WORDS, o.language);
  const windowStart = new Date(now.getTime() - ENV_FAILURE_DAYS * DAY);
  const all = await tally(db, p.id, windowStart);
  const home = await homeOf(db, p, env);
  const out: EnvCardOutcome[] = [];
  for (const kind of TROPIEZO_KINDS) {
    if (o.kinds && !o.kinds.includes(kind)) continue;
    const seen = all.get(kind);
    if (!seen || seen.times < ENV_FAILURE_REPEATS) continue;
    const title = cardTitle(p, kind, o.language);
    const [last] = await readerOf(db).find("tasks", { projectId: home.id, title }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
    if (last && last.status !== ST.done && last.status !== ST.wontDo) {
      out.push({ kind, action: "kept", key: last.key });
      continue;
    }
    let count = seen.count;
    let times = seen.times;
    if (last) {
      // Closed before: only what happened after it was closed counts.
      const closed = last.resolvedAt ?? last.updatedAt;
      const since = closed > windowStart ? (await tally(db, p.id, closed)).get(kind) : seen;
      if (!since || since.times < ENV_FAILURE_REPEATS) continue;
      [count, times] = [since.count, since.times];
    }
    const { createTask } = await import("../mcp/writes.js");
    const example = o.failures ? exampleOf(o.failures, kind) : null;
    const scope = w.card.scope(p.title, w.kind[kind], count, times, ENV_FAILURE_DAYS);
    const input = (withExample: boolean) =>
      ({
        project: home.slug,
        title,
        summary: w.card.summary(count, times, ENV_FAILURE_DAYS),
        scope: withExample && example ? `${scope}\n\n${w.card.example(example)}` : scope,
        work_type: "ops",
        origin: "discovered",
        status: ST.backlog,
        checks: [w.card.check],
      }) as never;
    // The example is the run's own output: a write the secret guard refuses is made again without it.
    const made = (await createTask(db, input(true), CTX).catch(() => createTask(db, input(false), CTX))) as { key: string };
    out.push({ kind, action: "raised", key: made.key });
  }
  return out;
}

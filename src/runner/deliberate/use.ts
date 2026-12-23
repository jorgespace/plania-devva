// PLA-I3-16 «Pensarlo mejor» (PLA-I86-5): a use, on the store. requestUse checks who asks, the ticket's level and the caps, and
// queues the use (one deliberations row) before any run starts; runUse runs the procedure (procedure.ts), keeps every
// run's record (deliberation_runs) and, when the judge's answer passes the code's checks, asks the owner one human-only
// question with at most two options. A use that fails anywhere ends as failed and shows the owner nothing.
//
// Who may start a use (starterOf): the owner's screen (the cookie, human), or a planner's live run on its own ticket
// (the planner function, or the product owner on the ten roles), known from the connection's run token, never from the
// actor a caller sends. A worker, a verifier, the tender, another run, a plain agent token: DELIBERATE_FORBIDDEN.
// Only work at «Siempre»: the ticket's kind and effective level from src/asking/ (classifyTask, effectiveLevel); a
// lighter level is DELIBERATE_BELOW_ALWAYS.
// PLA-I86-5 (00-macbook M5): these runs do not pass through admission's queue, so a memory check before each run is
// their admission: no room, and the use ends failed («held») before another run starts. A use lost to a restart is
// marked interrupted by the next request after an hour, and its temp folders go with it.
import { readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { Identity } from "../../auth/tokens.js";
import type { Db } from "../../db/client.js";
import type { Deliberation, DeliberationResult, Project, Task } from "../../db/schema.js";
import { installLanguage } from "../../language.js";
import { classifyTask } from "../../asking/facts.js";
import { effectiveLevel } from "../../asking/levels.js";
import { ToolError } from "../../mcp/errors.js";
import { findProject, requireTask } from "../../mcp/queries.js";
import { AskGuarded, ask } from "../../mcp/questions.js";
import { SYSTEM_ACTOR, writeTx, type Ctx, type Q } from "../../mcp/tx.js";
import { readerOf, uowOf } from "../../store/port.js";
import { gte, lt } from "../../store/types.js";
import { questionOf, type PensarloView } from "../../../ui/src/lib/pensarlo.js";
import { lastReading, loadSettings, planView, weekBounds, writeVia } from "../limits.js";
import { memoryRoom, readMachine, type MachineFacts } from "../admission.js";
import { DRAFTS_MAX, DRAFTS_MIN, RUNS_PER_USE, STALE_AFTER_MS, runsFor } from "./caps.js";
import { claudeThink, stopThinking, thinkRoot, type ThinkEngine } from "./engine.js";
import { sidesOf, type Side } from "./kit.js";
import { deliberate, type Facts } from "./procedure.js";

export type Starter = { kind: "owner" } | { kind: "planner"; runId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FACT_MAX = 600;
const FACTS_MAX = 12;

/** Who is asking, as the server knows it, for this ticket; DELIBERATE_FORBIDDEN for anyone else. */
export async function starterOf(db: Q, input: { human?: boolean; identity?: Pick<Identity, "runId"> | null }, p: Pick<Project, "id">, t: Pick<Task, "key">): Promise<Starter> {
  if (input.human) return { kind: "owner" };
  const runId = input.identity?.runId;
  const run = runId && UUID.test(runId) ? await readerOf(db).get("agentRuns", { id: runId }) : undefined;
  const planner = !!run && (run.function ? run.function === "planner" : run.role === "product-owner");
  if (!run || !planner || !["starting", "running"].includes(run.status) || run.lane !== "work" || run.trigger === "trial" || run.projectId !== p.id || run.taskKey !== t.key) {
    throw new ToolError("DELIBERATE_FORBIDDEN", { key: t.key, hint: "a planner's run may ask for it on its own ticket; the owner may from the screen" });
  }
  return { kind: "planner", runId: run.id };
}

/** The level that holds for the ticket's work; DELIBERATE_BELOW_ALWAYS when it is lighter than «Siempre». */
export async function requireAlways(db: Q, p: Project, t: Task): Promise<void> {
  const c = await classifyTask(db, p, t);
  const e = effectiveLevel(p.settings as never, c);
  if (e.level !== "always") throw new ToolError("DELIBERATE_BELOW_ALWAYS", { key: t.key, kind: c.kind, level: e.level });
}

/** The sides asked for (default: the kit's), or INVALID_FILTER / DELIBERATE_CAP before anything is written. */
export function resolveSides(keys: string[] | undefined, env: NodeJS.ProcessEnv = process.env): Side[] {
  const kit = sidesOf(env);
  const asked = keys?.length ? [...new Set(keys)] : kit.default;
  const unknown = asked.filter((k) => !kit.sides[k]);
  if (unknown.length) throw new ToolError("INVALID_FILTER", { field: "sides", hint: `sides from the kit: ${Object.keys(kit.sides).join(", ")}`, unknown });
  if (asked.length < DRAFTS_MIN) throw new ToolError("INVALID_FILTER", { field: "sides", hint: `${DRAFTS_MIN} or ${DRAFTS_MAX} different sides` });
  if (asked.length > DRAFTS_MAX || runsFor(asked.length) > RUNS_PER_USE) throw new ToolError("DELIBERATE_CAP", { cap: "runs_per_use", limit: RUNS_PER_USE, asked: runsFor(asked.length) });
  return asked.map((k) => kit.sides[k]!);
}

/** Uses that count against the week: every one queued since Monday, except one that failed before any run. */
export async function usesThisWeek(db: Q, now: Date): Promise<number> {
  const { startsAt } = await weekBounds(db, now);
  const rows = await readerOf(db).find("deliberations", { createdAt: gte(startsAt) });
  return rows.filter((r) => r.status !== "failed" || r.runs > 0).length;
}

/** The ticket's use that is still open: queued, running, or done with its question not yet answered. */
async function openUse(db: Q, taskId: string): Promise<{ id: string; status: Deliberation["status"] } | null> {
  const r = readerOf(db);
  for (const d of await r.find("deliberations", { taskId, status: ["queued", "running", "done"] })) {
    if (d.status === "done" && (!d.questionId || (await r.get("questions", { id: d.questionId }))?.answeredAt)) continue;
    return { id: d.id, status: d.status };
  }
  return null;
}

export type UseRequest = { project: string; key: string; question: string; facts?: string[]; sides?: string[] };

/** Checks, then queues one use. Every refusal happens here, before any run starts. */
export async function requestUse(
  db: Db,
  input: UseRequest,
  who: { human?: boolean; identity?: Pick<Identity, "runId"> | null },
  ctx: Ctx,
  opts: { now?: Date; env?: NodeJS.ProcessEnv } = {},
): Promise<{ id: string; status: "queued"; runs_planned: number; sides: string[] }> {
  const p = await findProject(db, input.project);
  const t = await requireTask(db, p.id, input.key);
  const starter = await starterOf(db, who, p, t);
  if (t.kind !== "ticket") throw new ToolError("DELIBERATE_BELOW_ALWAYS", { key: t.key, hint: "a ticket's step, not an initiative" });
  await requireAlways(db, p, t);
  const question = (input.question ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!question) throw new ToolError("INVALID_QUESTION", { field: "question" });
  const sides = resolveSides(input.sides, opts.env);
  const facts = (input.facts ?? []).map((f) => String(f ?? "").replace(/\s+/g, " ").trim().slice(0, FACT_MAX)).filter(Boolean).slice(0, FACTS_MAX);
  const now = opts.now ?? new Date();
  const row = await writeTx(db, p, ctx, async (tx, emit) => {
    // A use whose process was lost (a restart) ends as failed, so it neither blocks the ticket nor stays running.
    const uow = uowOf(tx);
    await uow.update("deliberations", { status: ["queued", "running"], createdAt: lt(new Date(now.getTime() - STALE_AFTER_MS)) }, { status: "failed", reason: "interrupted", endedAt: uow.now });
    const open = await openUse(tx, t.id);
    if (open) throw new ToolError("DELIBERATE_OPEN", { id: open.id, status: open.status });
    const d = await uow.insert("deliberations", {
      projectId: p.id,
      taskId: t.id,
      taskKey: t.key,
      question,
      facts,
      sides: sides.map((s) => s.key),
      status: "queued",
      via: starter.kind === "owner" ? "screen" : "planner",
      requestedBy: ctx.actor,
    });
    await emit("deliberation.queued", t, { deliberation_id: d.id, via: d.via, sides: d.sides, ...(starter.kind === "planner" ? { run_id: starter.runId } : {}) });
    return d;
  });
  sweepFolders(thinkRoot(), now);
  return { id: row.id, status: "queued", runs_planned: runsFor(sides.length), sides: row.sides };
}

// Restart hygiene: a run folder left by a lost process (a restart between mkdir and rm) goes after an hour.
function sweepFolders(root: string, now: Date): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const n of names) {
    const dir = path.join(root, n);
    try {
      if (now.getTime() - statSync(dir).mtimeMs > STALE_AFTER_MS) rmSync(dir, { recursive: true, force: true });
    } catch {
      // gone already
    }
  }
}

export type RunDeps = {
  engine?: ThinkEngine;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  machine?: () => Promise<MachineFacts | null> | MachineFacts | null;
  /** Tests: runs after the judge answered and before the owner's question is written (PLA-I86-11's stop race). */
  beforeAsk?: () => Promise<void>;
};
let seams: RunDeps = {};
/** Tests replace the engine (a fake: no real claude) and the clock; null puts the real ones back. */
export const setDeliberateDeps = (d: RunDeps | null): void => {
  seams = d ?? {};
};

const SYSTEM_CTX: Ctx = { actor: SYSTEM_ACTOR, system: true, tool: "deliberate" };

// PLA-I86-11: only a use still running ends here. One «Parar todo» stopped (stopUses) keeps its stop: a run that
// finishes afterwards never turns it into done or another failure, and asks the owner nothing.
async function end(db: Db, d: Deliberation, patch: Partial<Deliberation>, event: string, payload: Record<string, unknown>): Promise<boolean> {
  const p = await readerOf(db).get("projects", { id: d.projectId });
  return writeTx(db, p!, SYSTEM_CTX, async (tx, emit) => {
    const uow = uowOf(tx);
    const ended = await uow.update("deliberations", { id: d.id, status: "running" }, { ...patch, endedAt: uow.now });
    if (!ended.length) return false;
    await emit(event, { id: d.taskId, key: d.taskKey }, { deliberation_id: d.id, ...payload });
    return true;
  });
}

const stillRunning = async (db: Db, id: string): Promise<boolean> => (await readerOf(db).get("deliberations", { id }))?.status === "running";

// PLA-I86-11 «Parar todo»: the reason a use the owner stopped ends with. It shows nothing, as every failed use.
export const STOPPED_REASON = "stopped";

/**
 * «Parar todo»: every use still queued or running ends failed with reason «stopped» (nothing half-judged reaches the
 * owner), and every thinking run this process supervises is stopped. «Reanudar» starts none of them again. Returns the
 * question and the project of each use it stopped.
 */
export async function stopUses(db: Db): Promise<{ what: string; project: string }[]> {
  const r = readerOf(db);
  const open = await r.find("deliberations", { status: ["queued", "running"] });
  const projects = new Map(open.length ? (await r.find("projects", { id: [...new Set(open.map((d) => d.projectId))] })).map((p) => [p.id, p]) : []);
  const out: { what: string; project: string }[] = [];
  for (const d of open) {
    const p = projects.get(d.projectId);
    if (!p) continue;
    const stopped = await writeTx(db, p, SYSTEM_CTX, async (tx, emit) => {
      const uow = uowOf(tx);
      const rows = await uow.update("deliberations", { id: d.id, status: ["queued", "running"] }, { status: "failed", reason: STOPPED_REASON, detail: "Parar todo", endedAt: uow.now });
      if (!rows.length) return false;
      await emit("deliberation.failed", { id: d.taskId, key: d.taskKey }, { deliberation_id: d.id, reason: STOPPED_REASON });
      return true;
    });
    if (stopped) out.push({ what: d.question, project: p.title });
  }
  stopThinking();
  return out;
}

// PLA-I86-5 (M5): room for one more `claude` now, as admission reckons it; true when the reading is off (tests).
async function roomForOne(db: Db, deps: RunDeps, env: NodeJS.ProcessEnv): Promise<boolean> {
  const facts = deps.machine ? await deps.machine() : await readMachine(thinkRoot(), env);
  if (!facts) return true;
  const settings = await loadSettings(db);
  const minFreeMb = env.PLANIA_MIN_FREE_MB !== undefined ? Number(env.PLANIA_MIN_FREE_MB) : settings.minFreeMb;
  return memoryRoom(facts, minFreeMb);
}

class Held extends Error {}

/** Runs one queued use to its end: done with the owner's question asked, or failed with nothing shown. */
export async function runUse(db: Db, id: string, deps: RunDeps = {}): Promise<Deliberation["status"]> {
  // Claimed by one update: a second runUse on the same id finds no queued row and stops.
  const r = readerOf(db);
  const asked = await r.get("deliberations", { id });
  if (!asked) return "failed";
  const [d] = await writeVia(db, (uow) => uow.update("deliberations", { id, status: "queued" }, { status: "running" }), asked.projectId);
  if (!d) return (await r.get("deliberations", { id }))?.status ?? "failed";
  const p = await r.get("projects", { id: d.projectId });
  const t = await r.get("tasks", { id: d.taskId });
  if (!p || !t) return "failed";
  deps = { ...seams, ...deps };
  const env = deps.env ?? process.env;
  // Runs wait while the company is paused or the plan guard stops them, as every run does: the use fails before its
  // first run and does not count against the week.
  const settings = await loadSettings(db);
  const plan = planView(await lastReading(db), settings.planGuardPct, deps.now?.() ?? new Date(), settings.guardOverride);
  if (settings.companyPaused || p.runsPaused || plan.state === "stopped") {
    await end(db, d, { status: "failed", reason: "held" }, "deliberation.failed", { reason: "held" });
    return "failed";
  }
  const kit = sidesOf(env);
  const sides = d.sides.map((k) => kit.sides[k]).filter((s): s is Side => !!s);
  const pinned = (await r.find("decisions", { projectId: p.id, pinned: true, retiredAt: null }, { orderBy: [{ column: "createdAt" }] })).map((x) => ({ id: x.id, line: x.line.slice(0, 400) }));
  const facts: Facts = { step: { title: t.title, scope: t.scope ?? null }, question: d.question, facts: d.facts, pinned };
  const language = installLanguage(env);
  let out;
  try {
    const engine = deps.engine ?? claudeThink({ env });
    // The memory check before each run (M5): no room ends the use before that run starts.
    const roomed: ThinkEngine = async (call) => {
      // PLA-I86-11: a use «Parar todo» stopped starts no further run.
      if (!(await stillRunning(db, d.id))) throw new Error(`${call.label} stopped by the owner`);
      if (!(await roomForOne(db, deps, env))) throw new Held(`${call.label}: no room in memory`);
      return engine(call);
    };
    out = await deliberate({ facts, sides, language }, roomed, {
      env,
      onRun: async (run) => {
        // A held run never started: no record of it (the use ends held below).
        if (!run.ok && run.error?.endsWith(": no room in memory")) return;
        await writeVia(db, async (uow) => {
          await uow.insert("deliberationRuns", { deliberationId: d.id, projectId: p.id, taskId: t.id, seq: run.seq, step: run.step, label: run.label, side: run.side, systemVersion: run.systemVersion, prompt: run.prompt, output: run.output as never, tokens: run.tokens, ok: run.ok, error: run.error });
          await uow.update("deliberations", { id: d.id }, { runs: run.seq });
        }, p.id);
      },
    });
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await end(db, d, { status: "failed", reason: "refused", detail }, "deliberation.failed", { reason: "refused" });
    return "failed";
  }
  if (!out.ok && out.runs.some((x) => !x.ok && x.error?.endsWith(": no room in memory"))) {
    await end(db, d, { status: "failed", reason: "held", detail: "no room in memory" }, "deliberation.failed", { reason: "held" });
    return "failed";
  }
  if (!out.ok) {
    await end(db, d, { status: "failed", reason: out.reason, detail: out.detail }, "deliberation.failed", { reason: out.reason });
    return "failed";
  }
  const result: DeliberationResult = { options: out.judge.options.map(({ from: _from, ...o }) => o), pick: out.judge.pick, why: out.judge.why };
  const q = questionOf(d.question, result, language);
  await deps.beforeAsk?.();
  // PLA-I86-11: the use turns done inside the question's own write, serialized with the write «Parar todo»'s
  // stopUses makes. A use stopped first is not running there: the guard refuses, nothing is written and no question
  // reaches the owner. A stop that comes after finds the use done and leaves it.
  try {
    await ask(db, { project: p.slug, key: t.key, question: q.question, options: q.options, human_only: true, urgency: "soon" }, SYSTEM_CTX, {
      guard: async (tx) => (await uowOf(tx).update("deliberations", { id: d.id, status: "running" }, { status: "done", result })).length > 0,
      // In the same write, so a use never reads done without its question.
      asked: async (tx, emit, questionId) => {
        const uow = uowOf(tx);
        await uow.update("deliberations", { id: d.id }, { questionId, endedAt: uow.now });
        await emit("deliberation.done", { id: d.taskId, key: d.taskKey }, { deliberation_id: d.id, question_id: questionId });
      },
    });
  } catch (e) {
    if (e instanceof AskGuarded) return "failed";
    const code = e instanceof ToolError ? e.code : e instanceof Error ? e.message : String(e);
    await end(db, d, { status: "failed", reason: "ask_failed", detail: String(code).slice(0, 500) }, "deliberation.failed", { reason: "ask_failed" });
    return "failed";
  }
  return "done";
}

/** Queues a use and runs it in the background; the reply comes back once it is queued. */
export async function startUse(db: Db, input: UseRequest, who: { human?: boolean; identity?: Pick<Identity, "runId"> | null }, ctx: Ctx, given: RunDeps = {}) {
  const deps = { ...seams, ...given };
  const queued = await requestUse(db, input, who, ctx, { env: deps.env, now: deps.now?.() });
  void runUse(db, queued.id, deps).catch((e) => console.error(`[deliberate] ${queued.id}: ${e instanceof Error ? e.message : String(e)}`));
  return queued;
}

/** What a route for the screen returns of a ticket's uses: never the runs, the drafts or the critic's notes. */
export function viewOf(d: Deliberation): PensarloView {
  return {
    id: d.id,
    status: d.status,
    question: d.question,
    result: d.status === "done" ? (d.result ?? null) : null,
    question_id: d.questionId,
    failed: d.status === "failed",
    created_at: d.createdAt.toISOString(),
    ended_at: d.endedAt?.toISOString() ?? null,
  };
}

// PLA-I86-5: whether the screen's button may start a use now, and why not, read before a click. The same rules
// requestUse applies (the starter aside: the screen is the owner), in the order the owner can act on: the kind of
// work, then a use still open on this ticket. PLA-284: no weekly cap.
export type PensarloWhy = "below_always" | "open";
async function allowanceOf(db: Q, p: Project, t: Task): Promise<{ allowed: boolean; why: PensarloWhy | null }> {
  if (t.kind !== "ticket") return { allowed: false, why: "below_always" };
  try {
    await requireAlways(db, p, t);
  } catch (e) {
    if (e instanceof ToolError && e.code === "DELIBERATE_BELOW_ALWAYS") return { allowed: false, why: "below_always" };
    throw e;
  }
  if (await openUse(db, t.id)) return { allowed: false, why: "open" };
  return { allowed: true, why: null };
}

export async function usesOf(db: Q, slug: string, key: string): Promise<{ key: string; uses: PensarloView[]; uses_this_week: number; allowed: boolean; why: PensarloWhy | null }> {
  const p = await findProject(db, slug);
  const t = await requireTask(db, p.id, key);
  const rows = await readerOf(db).find("deliberations", { taskId: t.id }, { orderBy: [{ column: "createdAt", desc: true }] });
  const used = await usesThisWeek(db, new Date());
  return { key: t.key, uses: rows.map(viewOf), uses_this_week: used, ...(await allowanceOf(db, p, t)) };
}

// PLA-I3-16 «Pensarlo mejor»: a use, on the store. requestUse checks who asks, the ticket's level and the caps, and
// queues the use (one deliberations row) before any run starts; runUse runs the procedure (procedure.ts), keeps every
// run's record (deliberation_runs) and, when the judge's answer passes the code's checks, asks the owner one human-only
// question with at most two options. A use that fails anywhere ends as failed and shows the owner nothing.
//
// Who may start a use (starterOf): the owner's screen (the cookie, human), or a planner's live run on its own ticket
// (the planner function, or the product owner on the ten roles), known from the connection's run token, never from the
// actor a caller sends. A worker, a verifier, the tender, another run, a plain agent token: DELIBERATE_FORBIDDEN.
// Only work at «Siempre»: the ticket's kind and effective level from src/asking/ (classifyTask, effectiveLevel); a
// lighter level is DELIBERATE_BELOW_ALWAYS.
import type { Identity } from "../../auth/tokens.js";
import type { Db } from "../../db/client.js";
import type { Deliberation, DeliberationResult, Project, Task } from "../../db/schema.js";
import { installLanguage } from "../../language.js";
import { classifyTask } from "../../asking/facts.js";
import { effectiveLevel } from "../../asking/levels.js";
import { ToolError } from "../../mcp/errors.js";
import { findProject, requireTask } from "../../mcp/queries.js";
import { ask } from "../../mcp/questions.js";
import { SYSTEM_ACTOR, writeTx, type Ctx, type Q } from "../../mcp/tx.js";
import { readerOf, uowOf } from "../../store/port.js";
import { gte } from "../../store/types.js";
import { questionOf, type PensarloView } from "../../../ui/src/lib/pensarlo.js";
import { lastReading, loadSettings, planView, weekBounds, writeVia } from "../limits.js";
import { DRAFTS_MAX, DRAFTS_MIN, RUNS_PER_USE, STALE_AFTER_MS, USES_PER_WEEK, runsFor } from "./caps.js";
import { claudeThink, type ThinkEngine } from "./engine.js";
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
  return rows.filter((r) => !(r.status === "failed" && r.runs === 0)).length;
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
    const uow = uowOf(tx);
    // A use whose process was lost (a restart) ends as failed, so it neither blocks the ticket nor stays running.
    for (const r of await uow.find("deliberations", { status: ["queued", "running"] })) {
      if (now.getTime() - r.createdAt.getTime() > STALE_AFTER_MS) await uow.update("deliberations", { id: r.id }, { status: "failed", reason: "interrupted", endedAt: uow.now });
    }
    for (const r of await uow.find("deliberations", { taskId: t.id })) {
      const waiting = r.status === "done" && r.questionId ? !(await uow.get("questions", { id: r.questionId }))?.answeredAt : false;
      if (r.status === "queued" || r.status === "running" || waiting) throw new ToolError("DELIBERATE_OPEN", { id: r.id, status: r.status });
    }
    const used = await usesThisWeek(tx, now);
    if (used >= USES_PER_WEEK) throw new ToolError("DELIBERATE_CAP", { cap: "uses_per_week", limit: USES_PER_WEEK, used });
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
  return { id: row.id, status: "queued", runs_planned: runsFor(sides.length), sides: row.sides };
}

export type RunDeps = { engine?: ThinkEngine; env?: NodeJS.ProcessEnv; now?: () => Date };
let seams: RunDeps = {};
/** Tests replace the engine (a fake: no real claude) and the clock; null puts the real ones back. */
export const setDeliberateDeps = (d: RunDeps | null): void => {
  seams = d ?? {};
};

const SYSTEM_CTX: Ctx = { actor: SYSTEM_ACTOR, system: true, tool: "deliberate" };

async function end(db: Db, d: Deliberation, patch: Partial<Deliberation>, event: string, payload: Record<string, unknown>): Promise<void> {
  const p = (await readerOf(db).get("projects", { id: d.projectId }))!;
  await writeTx(db, p, SYSTEM_CTX, async (tx, emit) => {
    await uowOf(tx).update("deliberations", { id: d.id }, { ...patch, endedAt: uowOf(tx).now });
    await emit(event, { id: d.taskId, key: d.taskKey }, { deliberation_id: d.id, ...payload });
  });
}

/** Runs one queued use to its end: done with the owner's question asked, or failed with nothing shown. */
export async function runUse(db: Db, id: string, deps: RunDeps = {}): Promise<Deliberation["status"]> {
  const r = readerOf(db);
  const d = await r.get("deliberations", { id });
  if (!d || d.status !== "queued") return d?.status ?? "failed";
  const p = await r.get("projects", { id: d.projectId });
  const t = await r.get("tasks", { id: d.taskId });
  if (!p || !t) return "failed";
  await writeVia(db, (uow) => uow.update("deliberations", { id }, { status: "running" }), p.id);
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
  const pinned = (await r.find("decisions", { projectId: p.id, pinned: true, retiredAt: null })).map((x) => ({ id: x.id, line: x.line.slice(0, 400) }));
  const facts: Facts = { step: { title: t.title, scope: t.scope ?? null }, question: d.question, facts: d.facts, pinned };
  const language = installLanguage(env);
  let out;
  try {
    out = await deliberate({ facts, sides, language }, deps.engine ?? claudeThink({ env }), {
      env,
      onRun: async (run) => {
        await writeVia(
          db,
          async (uow) => {
            await uow.insert("deliberationRuns", { deliberationId: d.id, projectId: p.id, taskId: t.id, seq: run.seq, step: run.step, label: run.label, side: run.side, systemVersion: run.systemVersion, prompt: run.prompt, output: run.output as never, tokens: run.tokens, ok: run.ok, error: run.error });
            await uow.update("deliberations", { id: d.id }, { runs: run.seq });
          },
          p.id,
        );
      },
    });
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await end(db, d, { status: "failed", reason: "refused", detail }, "deliberation.failed", { reason: "refused" });
    return "failed";
  }
  if (!out.ok) {
    await end(db, d, { status: "failed", reason: out.reason, detail: out.detail }, "deliberation.failed", { reason: out.reason });
    return "failed";
  }
  const result: DeliberationResult = { options: out.judge.options.map(({ from: _from, ...o }) => o), pick: out.judge.pick, why: out.judge.why };
  const q = questionOf(d.question, result, language);
  let questionId: string;
  try {
    const asked = (await ask(db, { project: p.slug, key: t.key, question: q.question, options: q.options, human_only: true, urgency: "soon" }, SYSTEM_CTX)) as { question_id: string };
    questionId = asked.question_id;
  } catch (e) {
    const code = e instanceof ToolError ? e.code : e instanceof Error ? e.message : String(e);
    await end(db, d, { status: "failed", reason: "ask_failed", detail: String(code).slice(0, 500) }, "deliberation.failed", { reason: "ask_failed" });
    return "failed";
  }
  await end(db, d, { status: "done", result, questionId }, "deliberation.done", { question_id: questionId });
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

export async function usesOf(db: Q, slug: string, key: string): Promise<{ key: string; uses: PensarloView[]; uses_this_week: number; uses_per_week: number }> {
  const p = await findProject(db, slug);
  const t = await requireTask(db, p.id, key);
  const rows = await readerOf(db).find("deliberations", { taskId: t.id }, { orderBy: [{ column: "createdAt", desc: true }] });
  return { key: t.key, uses: rows.map(viewOf), uses_this_week: await usesThisWeek(db, new Date()), uses_per_week: USES_PER_WEEK };
}

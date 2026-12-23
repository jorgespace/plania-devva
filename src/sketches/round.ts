// PLA-I86-3 (fork PLA-I3-13, Tres borradores, docs/sketches.md): a sketch round. The owner starts one for one idea from the screen (a
// cookie route; an agent never starts one). The server first decides which lane the idea takes:
//   - an idea with a screen, of no risky kind: up to three runs of the builder seat (Taller on the ten roles, the worker
//     on the four functions: insertRun hands Taller's work to the worker), each a «Borrador» told to take a different
//     direction, each in its own copy and local branch (src/runner/sketch-run.ts), admitted on the sketch lane;
//   - work with no screen and every risky kind (the four fixed kinds, internal, behaviour, research): no sketch, a
//     «Qué va a pasar» record instead (what-happens.ts).
// The owner keeps one sketch and pins what is wrong with it; the others are discarded (their runs ended, their copies and
// branches removed). Keeping one queues the planner (the product owner on the ten roles) on the idea to propose its
// plan with propose, the kept sketch and the pins in its reason (PLA-I93-5: it proposed El mundo's behaviours before).
// The idea's stages are neither read nor moved: this lane does not use them.
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Project, Sketch, SketchRound, Task } from "../db/schema.js";
import { classify, type Classification } from "../asking/kinds.js";
import { ToolError } from "../mcp/errors.js";
import { releaseFootprint } from "../mcp/footprint.js";
import { findProject } from "../mcp/queries.js";
import { SYSTEM_ACTOR, writeTx, type Ctx } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import type { UnitOfWork } from "../store/types.js";
import { insertRun } from "../runner/queue.js";
import { serviceAgent } from "../runner/events.js";
import { removeBuildFolder, stopRun, waitForRun, liveRuns } from "../runner/runner.js";
import { defaultGit, repoPathOf, worktreePathFor, worktreeRoot, type GitFn } from "../runner/worktree.js";
import { SKETCH_ANGLES, dropSketchBranch, sketchBranchFor } from "../runner/sketch-run.js";
import { SKETCH_SLOTS } from "../runner/hold.js";
import { latestWhatHappens, makeWhatHappens, whatHappensView, type WhatHappensDeps } from "./what-happens.js";

export const MAX_SKETCHES = SKETCH_SLOTS;
export const PIN_MAX = 500;
export const PINS_MAX = 20;
const KEPT_OUTPUT_IN_REASON = 1_500;

export type SketchDeps = WhatHappensDeps & { git?: GitFn; root?: string };

export type Lane = { lane: "sketch" | "what_happens"; why: "screen" | "risky" | "no_screen"; classification: Classification };

/** Which lane an idea takes. screen false is the owner saying it has no screen; it can never make a risky kind a sketch. */
export function laneOf(task: Pick<Task, "workType" | "cambio" | "title" | "scope" | "ownerWords" | "areas">, screen?: boolean): Lane {
  const c = classify({
    workType: task.workType ?? "code",
    cambio: screen === false && (task.cambio ?? "se_ve") === "se_ve" ? "se_comporta" : task.cambio,
    title: task.title,
    scope: `${task.ownerWords ?? ""}\n${task.scope ?? ""}`,
    files: task.areas?.length ? task.areas : null,
  });
  if (c.fixed.length) return { lane: "what_happens", why: "risky", classification: c };
  if (c.kind !== "screen") return { lane: "what_happens", why: "no_screen", classification: c };
  return { lane: "sketch", why: "screen", classification: c };
}

type Refusal = { error: string; status: 400 | 404 | 409; hint?: string };
const refuse = (error: string, status: Refusal["status"], hint?: string): Refusal => ({ error, status, ...(hint ? { hint } : {}) });

async function ideaOf(db: Db, slug: string, key: string): Promise<{ project: Project; task: Task }> {
  const project = await findProject(db, slug);
  const task = await readerOf(db).get("tasks", { projectId: project.id, key });
  if (!task) throw new ToolError("TASK_NOT_FOUND", { key });
  return { project, task };
}

export const sketchView = (s: Sketch) => ({
  id: s.id,
  n: s.n,
  angle: s.angle,
  branch: s.branch,
  status: s.status,
  summary: s.summary,
  output: s.output,
  diff: s.diff,
  run_id: s.runId,
  worktree: s.worktreePath,
  ended_at: s.endedAt ? s.endedAt.toISOString() : null,
});
export const roundView = (r: SketchRound, sketches: Sketch[]) => ({
  id: r.id,
  key: r.taskKey,
  status: r.status,
  count: r.count,
  kept: r.keptSketchId,
  pins: r.pins,
  planner_run_id: r.plannerRunId,
  created_at: r.createdAt.toISOString(),
  closed_at: r.closedAt ? r.closedAt.toISOString() : null,
  sketches: sketches.sort((a, b) => a.n - b.n).map(sketchView),
});

export type StartOut =
  | { lane: "sketch"; round: ReturnType<typeof roundView> }
  | { lane: "what_happens"; why: Lane["why"]; kind: string; record: ReturnType<typeof whatHappensView> }
  | Refusal;

/** The owner's «Hacer borradores» for one idea: a round of up to three sketches, or «Qué va a pasar» instead. */
export async function startSketchRound(db: Db, slug: string, key: string, input: { count?: number; screen?: boolean }, ctx: Ctx, deps: SketchDeps = {}): Promise<StartOut> {
  const { project, task } = await ideaOf(db, slug, key);
  if (task.kind !== "idea") return refuse("NOT_AN_IDEA", 409, "sketches are for an idea");
  const count = input.count ?? MAX_SKETCHES;
  if (!Number.isInteger(count) || count < 1 || count > MAX_SKETCHES) return refuse("INVALID_BODY", 400, `count: 1 to ${MAX_SKETCHES}`);
  const lane = laneOf(task, input.screen);
  if (lane.lane === "what_happens") {
    const record = await makeWhatHappens(db, project, task, lane.classification, ctx, { worktreeOf: defaultWorktreeOf(deps), ...deps });
    return { lane: "what_happens", why: lane.why, kind: lane.classification.kind, record: whatHappensView(record) };
  }
  // A paused project's runs are skipped: say so instead of queuing sketches that never start.
  if (project.runsPaused) return refuse("PROJECT_PAUSED", 409, "the project is paused: resume it first");
  const builder = await serviceAgent(db, "taller", { id: project.id, slug: project.slug });
  if (!builder) return refuse("NO_BUILDER", 409, "the project has no builder seat");
  const out = await writeTx(db, project, { ...ctx, tool: "screen.sketches_start" }, async (tx, emit) => {
    const uow = uowOf(tx);
    if (await uow.get("sketchRounds", { projectId: project.id, taskKey: key, status: "open" })) return refuse("ROUND_OPEN", 409, "this idea already has sketches waiting for you");
    const round = await uow.insert("sketchRounds", { projectId: project.id, taskId: task.id, taskKey: key, status: "open", count });
    const rows: Sketch[] = [];
    for (let n = 1; n <= count; n++) {
      const sk = await uow.insert("sketches", { projectId: project.id, roundId: round.id, taskKey: key, n, angle: SKETCH_ANGLES[n - 1]!, branch: sketchBranchFor(key, n), status: "queued" });
      const queued = await insertRun(tx, {
        agent: builder,
        project: { id: project.id },
        role: "taller",
        taskKey: null,
        sketchId: sk.id,
        trigger: "owner",
        reason: `sketch ${n} of ${count} for idea ${key}`,
        summary: `queued: sketch ${n} of ${key}`,
      });
      const runId = queued.kind === "queued" ? queued.run.id : queued.existing.id;
      const [withRun] = await uow.update("sketches", { id: sk.id }, { runId });
      rows.push(withRun ?? sk);
    }
    await emit("sketch.round_started", { id: task.id, key }, { round: round.id, count, builder: builder.slug });
    return { lane: "sketch" as const, round: roundView(round, rows) };
  });
  return out;
}

const defaultWorktreeOf = (deps: SketchDeps) => (project: Project, key: string): string | null => {
  try {
    const p = worktreePathFor(deps.root ?? worktreeRoot(deps.env ?? process.env), project.slug, key);
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
};

/** «Qué va a pasar» on the owner's ask, for any idea or ticket (a fresh record each time: the dry run runs again). */
export async function whatHappensFor(db: Db, slug: string, key: string, ctx: Ctx, deps: SketchDeps = {}) {
  const { project, task } = await ideaOf(db, slug, key);
  const lane = laneOf(task, false);
  const record = await makeWhatHappens(db, project, task, lane.classification, ctx, { worktreeOf: defaultWorktreeOf(deps), ...deps });
  return whatHappensView(record);
}

export async function whatHappensRead(db: Db, slug: string, key: string) {
  const { project } = await ideaOf(db, slug, key);
  const row = await latestWhatHappens(db, project.id, key);
  return row ? whatHappensView(row) : null;
}

export async function roundsOf(db: Db, slug: string, key: string) {
  const { project } = await ideaOf(db, slug, key);
  const r = readerOf(db);
  const rounds = await r.find("sketchRounds", { projectId: project.id, taskKey: key }, { orderBy: [{ column: "createdAt", desc: true }] });
  const all = rounds.length ? await r.find("sketches", { roundId: rounds.map((x) => x.id) }) : [];
  return { key, rounds: rounds.map((round) => roundView(round, all.filter((s) => s.roundId === round.id))) };
}

const cleanPins = (pins: unknown): string[] | null => {
  const list = typeof pins === "string" ? pins.split(/\r?\n/) : Array.isArray(pins) ? pins : null;
  if (!list || !list.every((p) => typeof p === "string")) return null;
  const out = (list as string[]).map((p) => p.trim()).filter(Boolean);
  if (out.length > PINS_MAX || out.some((p) => p.length > PIN_MAX)) return null;
  return out;
};

const ANGLE_EN: Record<string, string> = { a: "the plainest version", b: "a different shape", c: "the boldest take" };

/** What the planner is told: the kept sketch, the owner's pins, and to propose the idea's plan. English: a prompt. */
export function keptReason(input: { key: string; sketch: Pick<Sketch, "n" | "angle" | "branch" | "worktreePath" | "output">; pins: string[] }): string {
  const s = input.sketch;
  const out = s.output?.trim() ? s.output.trim().slice(0, KEPT_OUTPUT_IN_REASON) : null;
  return [
    `The owner kept «Borrador» ${s.n} of idea ${input.key} (${ANGLE_EN[s.angle] ?? s.angle}), a throwaway sketch, and pinned what is wrong with it:`,
    ...(input.pins.length ? input.pins.map((p) => `- ${p}`) : ["- (no pins: he kept it as it is)"]),
    `Its files are in ${s.worktreePath ?? "its copy"} on the local branch ${s.branch}: read them for what he kept, never deliver or push them.`,
    ...(out ? ["What the sketch said it built:", out] : []),
    "Now propose this idea's plan with propose: steps whose Done when say, in the owner's words, what he kept and what he pinned must change. Build nothing.",
  ].join("\n");
}

type CloseOut = { round: ReturnType<typeof roundView>; released: string[] } | Refusal;

/** The owner keeps one sketch and pins what is wrong with it; the round's other sketches are discarded. */
export async function keepSketch(db: Db, slug: string, roundId: string, input: { sketch: string; pins: unknown }, ctx: Ctx, deps: SketchDeps = {}): Promise<CloseOut> {
  const project = await findProject(db, slug);
  const pins = cleanPins(input.pins ?? []);
  if (!pins) return refuse("INVALID_BODY", 400, `pins: up to ${PINS_MAX} lines of at most ${PIN_MAX} characters`);
  const round = await roundOf(db, project.id, roundId);
  if (!round) return refuse("NO_ROUND", 404);
  if (round.status !== "open") return refuse("ROUND_CLOSED", 409, "this round is already closed");
  const all = await sketchesOf(db, round.id);
  const kept = all.find((s) => s.id === input.sketch);
  if (!kept) return refuse("NO_SKETCH", 404);
  if (kept.status !== "done") return refuse("SKETCH_NOT_READY", 409, "only a finished sketch can be kept");
  const others = all.filter((s) => s.id !== kept.id);
  const planner = await serviceAgent(db, "product-owner", { id: project.id, slug: project.slug });
  const closed = await writeTx(db, project, { ...ctx, tool: "screen.sketches_keep" }, async (tx, emit) => {
    const uow = uowOf(tx);
    const now = uow.now;
    await endQueuedRuns(uow, others);
    await uow.update("sketches", { id: kept.id }, { status: "kept" });
    if (others.length) await uow.update("sketches", { id: others.map((s) => s.id) }, { status: "discarded", endedAt: now });
    let plannerRunId: string | null = null;
    if (planner) {
      const q = await insertRun(tx, {
        agent: planner,
        project: { id: project.id },
        role: "product-owner",
        taskKey: round.taskKey,
        trigger: "owner",
        reason: keptReason({ key: round.taskKey, sketch: kept, pins }),
        summary: `queued: plan for ${round.taskKey}`,
      });
      plannerRunId = q.kind === "queued" ? q.run.id : q.existing.id;
    }
    const [row] = await uow.update("sketchRounds", { id: round.id }, { status: "kept", keptSketchId: kept.id, pins, plannerRunId, closedAt: now });
    await emit("sketch.kept", { id: round.taskId, key: round.taskKey }, { round: round.id, sketch: kept.id, n: kept.n, pins: pins.length, discarded: others.length, planner: planner?.slug ?? null });
    return row ?? round;
  });
  const released = await releaseSketches(db, project, others, deps);
  return { round: roundView(closed, await sketchesOf(db, round.id)), released };
}

/** The owner wants none of them (an open round), or is done with the kept one (a kept round): every copy goes. */
export async function discardRound(db: Db, slug: string, roundId: string, ctx: Ctx, deps: SketchDeps = {}): Promise<CloseOut> {
  const project = await findProject(db, slug);
  const round = await roundOf(db, project.id, roundId);
  if (!round) return refuse("NO_ROUND", 404);
  if (round.status === "discarded") return refuse("ROUND_CLOSED", 409, "this round is already discarded");
  const all = await sketchesOf(db, round.id);
  const closed = await writeTx(db, project, { ...ctx, tool: "screen.sketches_discard" }, async (tx, emit) => {
    const uow = uowOf(tx);
    const now = uow.now;
    await endQueuedRuns(uow, all);
    if (all.length) await uow.update("sketches", { id: all.map((s) => s.id) }, { status: "discarded", endedAt: now });
    const [row] = await uow.update("sketchRounds", { id: round.id }, { status: "discarded", closedAt: round.closedAt ?? now });
    await emit("sketch.discarded", { id: round.taskId, key: round.taskKey }, { round: round.id, sketches: all.length });
    return row ?? round;
  });
  const released = await releaseSketches(db, project, all, deps);
  return { round: roundView(closed, await sketchesOf(db, round.id)), released };
}

// A sketch run still queued ends here, in the round's write; a live one is stopped after it (releaseSketches).
async function endQueuedRuns(uow: UnitOfWork, sketches: Sketch[]): Promise<void> {
  const ids = sketches.map((s) => s.runId).filter((x): x is string => !!x);
  if (!ids.length) return;
  await uow.update("agentRuns", { id: ids, status: "queued" }, { status: "skipped", summary: "skipped: sketch discarded", endedAt: uow.now, heldCode: null });
}

const roundOf = async (db: Db, projectId: string, id: string): Promise<SketchRound | undefined> =>
  /^[0-9a-f-]{36}$/.test(id) ? readerOf(db).get("sketchRounds", { id, projectId }) : undefined;
const sketchesOf = (db: Db, roundId: string): Promise<Sketch[]> => readerOf(db).find("sketches", { roundId });

// Through the existing teardown paths: a live run is stopped (stopRun) and waited for, its copy removed
// (removeBuildFolder), its local branch deleted, and its worktree footprint released as the session that holds it.
async function releaseSketches(db: Db, project: Project, sketches: Sketch[], deps: SketchDeps): Promise<string[]> {
  const env = deps.env ?? process.env;
  const git = deps.git ?? defaultGit;
  const repo = repoPathOf(project.slug, project.settings, env);
  const root = deps.root ?? worktreeRoot(env);
  const live = new Set(liveRuns().map((x) => x.runId));
  const released: string[] = [];
  for (const s of sketches) {
    if (s.runId && live.has(s.runId)) {
      stopRun(s.runId, "sketch discarded");
      await waitForRun(s.runId).catch(() => undefined);
    }
    if (s.worktreePath && existsSync(s.worktreePath)) await removeBuildFolder({ repo, path: s.worktreePath, root }, git).catch(() => false);
    if (existsSync(repo)) await dropSketchBranch(git, repo, s.branch);
    if (s.worktreePath && deps.footprints !== false) {
      const fp = await readerOf(db).get("footprints", { kind: "worktree", locator: s.worktreePath, releasedAt: null });
      if (fp) {
        await releaseFootprint(db, { project: project.slug, kind: "worktree", locator: s.worktreePath }, { actor: { ...SYSTEM_ACTOR, session_id: fp.holder?.session_id ?? "runner-cleanup", machine: hostname() }, system: true, tool: "runner.worktree" }).catch(() => undefined);
      }
    }
    released.push(s.id);
  }
  return released;
}

// PLA-I3-9 (Tu uso es la ley): the owner's walk through a change's preview, and the records and rules around it
// (docs/world.md "Walks").
//
//   walk      recorded while the owner uses the preview Plania serves (src/world/walk-proxy.ts). Each posted event is
//             cleaned into an intent step on arrival (cleanWalkEvent): role and visible name, never coordinates, and a
//             secret field (password, one-time code, card) keeps only that it was filled. The raw events are not kept.
//   «Así está bien»  the owner's act, from the screen's cookie only (never MCP, never an agent): the walk becomes the
//             scenario of its behaviour. The behaviour's other live scenarios (the verifier's) are superseded: kept as
//             history, never counted. Results are never deleted.
//   replay    a verifier run replays a saved walk on the change's old or new version (record_walk_replay). passed or
//             failed writes the scenario's result as record_scenario_result does; target_not_found on the new version
//             marks the walk needs_review («sin revisar»): not a failure, not passing, not proof, and the ticket cannot
//             reach In review on it. On the old version a missing target is the behaviour missing there: a failure.
//   repair    a verifier run replaces one step (repair_walk_step): the step before and after, who and when are kept and
//             shown on the owner's route. The behaviour's words never change. Only results recorded after the repair
//             count for the walk's proof.
//
// Hidden like every scenario: a walk's steps, replays' notes and repairs leave the server only to a verifier run (by
// its run token) and the owner's screen. Events carry ids, indexes and outcomes only.
import type { Db } from "../db/client.js";
import type { Project, ScenarioVersion, Task, WalkOutcome, WalkRow, WalkStepData } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { findProject, requireTask } from "../mcp/queries.js";
import { writeTx, type Ctx } from "../mcp/tx.js";
import { emitDomainEvent } from "../store/domain-events.js";
import { readerOf, uowOf } from "../store/port.js";
import { stepLine } from "../../ui/src/lib/walk.js";
import { proofOf, RESULT_NOTE_MAX, verifierFor, type Caller, type VersionsOf } from "./records.js";
import { worldOn } from "./settings.js";
import { countingResults, supersededIds, WALK_CHECK_PREFIX } from "./walk-rules.js";

export const WALK_STEPS_MAX = 60;
export const WALK_EVENTS_PER_POST = 100;
const NAME_MAX = 120;
const TEXT_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- Cleaning one event into one step (the server's half of keeping secrets out)

const ACTIONS = new Set(["open", "click", "type", "choose", "check", "uncheck", "see"]);
const ROLES = new Set(["button", "link", "textbox", "combobox", "checkbox", "radio", "tab", "menuitem", "option", "switch", "slider", "heading", "status", "alert", "dialog", "alertdialog"]);
/** autocomplete tokens that mark a credential, a one-time code or a card number. */
export const SECRET_AUTOCOMPLETE = /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/i;
/** A label or name that reads like one (the same rule the recorder applies). */
export const SECRET_NAME = /contrase|clave|password|passwd|\bpin\b|cvv|cvc|c[oó]digo|one.?time|otp|tarjeta|card/i;

const clean = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** One posted event as an intent step, or null when it is not one. stripped: a value was dropped (a secret's text) or
 * the event itself was refused. Only the whitelisted fields survive: no coordinate, selector or raw value. */
export function cleanWalkEvent(raw: unknown): { step: WalkStepData | null; stripped: boolean } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { step: null, stripped: true };
  const e = raw as Record<string, unknown>;
  const action = typeof e.action === "string" ? e.action : "";
  if (!ACTIONS.has(action)) return { step: null, stripped: true };
  const role = typeof e.role === "string" && ROLES.has(e.role.toLowerCase()) ? e.role.toLowerCase() : undefined;
  const name = clean(e.name, NAME_MAX);
  const base = (s: WalkStepData): WalkStepData => (role && !s.role ? { ...s, role } : s);
  switch (action) {
    case "open": {
      const p = clean(e.path, TEXT_MAX).split(/[?#]/)[0]!;
      return p.startsWith("/") ? { step: { action, path: p }, stripped: false } : { step: null, stripped: true };
    }
    case "click":
    case "check":
    case "uncheck":
      return name ? { step: base({ action, name }), stripped: false } : { step: null, stripped: true };
    case "type": {
      if (!name) return { step: null, stripped: true };
      const sent = e.text !== undefined && e.text !== null && e.text !== "";
      const isSecret =
        e.secret === true ||
        clean(e.field_type, 40).toLowerCase() === "password" ||
        SECRET_AUTOCOMPLETE.test(clean(e.autocomplete, 200)) ||
        SECRET_NAME.test(name);
      if (isSecret) return { step: { action, role: "textbox", name, secret: true }, stripped: sent };
      return { step: { action, role: "textbox", name, text: clean(e.text, TEXT_MAX) }, stripped: false };
    }
    case "choose":
      return name ? { step: base({ action, name, text: clean(e.text, TEXT_MAX) }), stripped: false } : { step: null, stripped: true };
    case "see": {
      const text = clean(e.text, TEXT_MAX);
      return text ? { step: base({ action, text }), stripped: false } : { step: null, stripped: true };
    }
  }
  return { step: null, stripped: true };
}

/** Steps plus new ones: an identical step in a row is dropped, a second "type" in the same field replaces the first. */
export function appendSteps(steps: WalkStepData[], add: WalkStepData[]): { steps: WalkStepData[]; overflow: number } {
  const out = [...steps];
  let overflow = 0;
  for (const s of add) {
    const last = out[out.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(s)) continue;
    if (last && last.action === "type" && s.action === "type" && last.name === s.name) {
      out[out.length - 1] = s;
      continue;
    }
    if (out.length >= WALK_STEPS_MAX) {
      overflow++;
      continue;
    }
    out.push(s);
  }
  return { steps: out, overflow };
}

// ---- The owner's side (screen cookie only)

const ownerOnly = (ctx: Ctx) => {
  if (!ctx.human) throw new ToolError("VERIFIER_ONLY", { hint: "a walk is the owner's own, recorded and saved from his screen" });
};
const requireWorld = (p: Project) => {
  if (!worldOn(p.settings)) throw new ToolError("WORLD_OFF", { project: p.slug });
};
async function walkOf(db: Db, t: Pick<Task, "id">, id: string): Promise<WalkRow> {
  const w = UUID.test(id) ? await readerOf(db).get("walks", { id, taskId: t.id }) : undefined;
  if (!w) throw new ToolError("WALK_NOT_FOUND", { id });
  return w;
}

/** The owner starts a walk for one approved behaviour of the ticket. */
export async function startWalk(db: Db, input: { project: string; key: string; behaviour_id: string }, ctx: Ctx) {
  ownerOnly(ctx);
  const p = await findProject(db, input.project);
  requireWorld(p);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const b = UUID.test(input.behaviour_id) ? await uowOf(tx).get("behaviours", { id: input.behaviour_id, taskId: t.id }) : undefined;
    if (!b) throw new ToolError("BEHAVIOUR_NOT_FOUND", { id: input.behaviour_id });
    if (b.state !== "approved") throw new ToolError("BEHAVIOUR_NOT_APPROVED", { id: b.id, state: b.state });
    const w = await uowOf(tx).insert("walks", { projectId: p.id, taskId: t.id, behaviourId: b.id, recordedBy: ctx.actor });
    await emit("walk.started", { id: t.id, key: t.key }, { walk_id: w.id, behaviour_id: b.id });
    return { key: t.key, walk: { id: w.id, behaviour_id: b.id, state: w.state } };
  });
}

/** Events the recorder posted, cleaned into steps. Only while the walk is recording. */
export async function appendWalkEvents(db: Db, input: { project: string; key: string; walk_id: string; events: unknown[] }, ctx: Ctx) {
  ownerOnly(ctx);
  const p = await findProject(db, input.project);
  requireWorld(p);
  const events = Array.isArray(input.events) ? input.events.slice(0, WALK_EVENTS_PER_POST) : [];
  const refused = Array.isArray(input.events) ? Math.max(0, input.events.length - WALK_EVENTS_PER_POST) : 0;
  const cleaned = events.map(cleanWalkEvent);
  const add = cleaned.map((c) => c.step).filter((s): s is WalkStepData => !!s);
  const stripped = cleaned.filter((c) => c.stripped).length + refused;
  return writeTx(db, p, ctx, async (tx) => {
    const t = await requireTask(tx, p.id, input.key);
    const w = await walkOf(tx, t, input.walk_id);
    if (w.state !== "recording") throw new ToolError("WALK_CLOSED", { id: w.id, state: w.state });
    const next = appendSteps(w.steps, add);
    // No event per batch: the log would fill with keystrokes' worth of lines. The steps are the record.
    await uowOf(tx).update("walks", { id: w.id }, { steps: next.steps, stripped: w.stripped + stripped + next.overflow });
    return { walk_id: w.id, steps: next.steps.length, stripped: stripped + next.overflow };
  });
}

/** «Así está bien»: the walk becomes its behaviour's scenario; the behaviour's other live scenarios are superseded. */
export async function approveWalk(db: Db, input: { project: string; key: string; walk_id: string }, ctx: Ctx) {
  ownerOnly(ctx);
  const p = await findProject(db, input.project);
  requireWorld(p);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const t = await requireTask(tx, p.id, input.key);
    const w = await walkOf(tx, t, input.walk_id);
    if (w.state !== "recording") throw new ToolError("WALK_CLOSED", { id: w.id, state: w.state });
    if (!w.steps.length) throw new ToolError("WALK_EMPTY", { id: w.id });
    const b = await uow.get("behaviours", { id: w.behaviourId });
    if (!b || b.state !== "approved") throw new ToolError("BEHAVIOUR_NOT_APPROVED", { id: w.behaviourId, state: b?.state ?? null });
    const saved = await uow.find("walks", { taskId: t.id, state: "saved" });
    const already = supersededIds(saved);
    const replaced = (await uow.find("scenarios", { behaviourId: b.id })).filter((s) => !already.has(s.id)).map((s) => s.id);
    const s = await uow.insert("scenarios", { projectId: p.id, taskId: t.id, behaviourId: b.id, steps: w.steps.map((x) => stepLine(x)), check: `${WALK_CHECK_PREFIX}${w.id}`, runId: null });
    await uow.update("walks", { id: w.id }, { state: "saved", scenarioId: s.id, supersedes: replaced, savedAt: uow.now, changedAt: uow.now, review: "ok", reviewStep: null });
    // The log names ids only: never a step.
    await emit("walk.saved", { id: t.id, key: t.key }, { walk_id: w.id, behaviour_id: b.id, scenario_id: s.id, superseded: replaced });
    return { key: t.key, walk: { id: w.id, state: "saved" as const }, scenario: { id: s.id, behaviour_id: b.id }, superseded: replaced, replaced: replaced.length > 0 };
  });
}

/** The owner drops a walk he does not want; nothing it recorded counts. */
export async function discardWalk(db: Db, input: { project: string; key: string; walk_id: string }, ctx: Ctx) {
  ownerOnly(ctx);
  const p = await findProject(db, input.project);
  requireWorld(p);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    const w = await walkOf(tx, t, input.walk_id);
    if (w.state !== "recording") throw new ToolError("WALK_CLOSED", { id: w.id, state: w.state });
    await uowOf(tx).update("walks", { id: w.id }, { state: "discarded" });
    await emit("walk.discarded", { id: t.id, key: t.key }, { walk_id: w.id });
    return { key: t.key, walk: { id: w.id, state: "discarded" as const } };
  });
}

/** The owner's list of a ticket's walks: every state, with steps as lines, replays and repairs. */
export async function listWalks(db: Db, input: { project: string; key: string }) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const t = await requireTask(db, p.id, input.key);
  const r = readerOf(db);
  const walks = await r.find("walks", { taskId: t.id }, { orderBy: [{ column: "createdAt" }] });
  const replays = await r.find("walkReplays", { taskId: t.id }, { orderBy: [{ column: "at" }] });
  const repairs = await r.find("walkRepairs", { taskId: t.id }, { orderBy: [{ column: "at" }] });
  return {
    key: t.key,
    walks: walks.map((w) => ({
      id: w.id,
      behaviour_id: w.behaviourId,
      state: w.state,
      steps: w.steps,
      lines: w.steps.map((x) => stepLine(x)),
      stripped: w.stripped,
      scenario_id: w.scenarioId,
      supersedes: w.supersedes,
      review: w.review,
      review_step: w.reviewStep,
      saved_at: w.savedAt?.toISOString() ?? null,
      replays: replays.filter((x) => x.walkId === w.id).map((x) => ({ version: x.version, commit: x.commit, outcome: x.outcome, step: x.step, note: x.note, run_id: x.runId, at: x.at.toISOString() })),
      repairs: repairs
        .filter((x) => x.walkId === w.id)
        .map((x) => ({ step: x.step, before: x.before, after: x.after, before_line: stepLine(x.before), after_line: stepLine(x.after), note: x.note, by: x.actor, run_id: x.runId, at: x.at.toISOString() })),
    })),
  };
}

// ---- The verifier's side (a live run of role qa, by its own run token)

async function walkScenario(db: Db, p: Project, scenarioId: string) {
  const s = UUID.test(scenarioId) ? await readerOf(db).get("scenarios", { id: scenarioId, projectId: p.id }) : undefined;
  if (!s) throw new ToolError("SCENARIO_NOT_FOUND", { id: scenarioId });
  const w = (await readerOf(db).find("walks", { scenarioId: s.id, state: "saved" }))[0];
  if (!w) throw new ToolError("WALK_NOT_FOUND", { scenario_id: s.id, hint: "this scenario was written by a verifier, not recorded by the owner: record its runs with record_scenario_result" });
  const t = await readerOf(db).get("tasks", { id: s.taskId });
  if (!t) throw new ToolError("SCENARIO_NOT_FOUND", { id: scenarioId });
  return { s, w, t };
}

const sameCommit = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

export type ReplayInput = { project: string; scenario_id: string; version: ScenarioVersion; commit: string; outcome: WalkOutcome; step?: number; note?: string };

/** A verifier records one replay of a saved walk against the change's old or new version. */
export async function recordWalkReplay(db: Db, input: ReplayInput, caller: Caller, ctx: Ctx, versionsOf: VersionsOf) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  if (!(["old", "new"] as const).includes(input.version)) throw new ToolError("INVALID_FILTER", { field: "version", allowed: ["old", "new"] });
  if (!(["passed", "failed", "target_not_found"] as const).includes(input.outcome)) throw new ToolError("INVALID_FILTER", { field: "outcome", allowed: ["passed", "failed", "target_not_found"] });
  const commit = String(input.commit ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new ToolError("INVALID_FILTER", { field: "commit", hint: "7 to 40 hex characters" });
  const note = input.note?.trim() ? input.note.trim().slice(0, RESULT_NOTE_MAX) : null;
  const { s, w: w0, t: t0 } = await walkScenario(db, p, input.scenario_id);
  verifierFor(caller, p, t0);
  let step: number | null = null;
  if (input.outcome === "target_not_found") {
    if (!Number.isInteger(input.step) || input.step! < 0 || input.step! >= w0.steps.length) throw new ToolError("WALK_STEP_INVALID", { step: input.step ?? null, steps: w0.steps.length, hint: "step: the index (from 0) of the step whose target was not found" });
    step = input.step!;
  }
  const versions = await versionsOf(p, t0);
  if (!versions) throw new ToolError("WORLD_UNAVAILABLE", { reason: "versions_unknown", hint: "the ticket's branch or the start branch could not be read on this machine" });
  const expected = input.version === "old" ? versions.old : versions.new;
  if (!sameCommit(commit, expected)) throw new ToolError("SCENARIO_WRONG_VERSION", { version: input.version, expected });
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const t = await requireTask(tx, p.id, t0.key);
    const v = verifierFor(caller, p, t);
    const w = (await uow.get("walks", { id: w0.id }))!;
    await uow.insert("walkReplays", { projectId: p.id, taskId: t.id, walkId: w.id, version: input.version, commit: expected, outcome: input.outcome, step, note, runId: v.runId });
    // A step not found on the new version: «sin revisar». Not a result: it neither fails nor passes the behaviour.
    if (input.outcome === "target_not_found" && input.version === "new") {
      await uow.update("walks", { id: w.id }, { review: "needs_review", reviewStep: step });
      await emit("walk.needs_review", { id: t.id, key: t.key }, { walk_id: w.id, scenario_id: s.id, step });
      return { key: t.key, scenario_id: s.id, outcome: input.outcome, review: "needs_review" as const, proof: "needs_review" as const, counted: false };
    }
    // Otherwise it is a run of the scenario's check: passed, or failed (a target missing on the old version is the
    // behaviour missing there). Every step was found on the new version: the walk no longer needs review.
    const passed = input.outcome === "passed";
    await uow.insert("scenarioResults", { projectId: p.id, taskId: t.id, scenarioId: s.id, version: input.version, commit: expected, passed, note, runId: v.runId });
    await emitDomainEvent(uow, { type: passed ? "scenario.passed" : "scenario.failed", projectId: p.id, taskKey: t.key, runId: v.runId, payload: { scenario_id: s.id, behaviour_id: s.behaviourId, version: input.version, commit: expected } });
    const review = input.version === "new" ? "ok" : w.review;
    if (review !== w.review) await uow.update("walks", { id: w.id }, { review, reviewStep: null });
    await emit("scenario.result", { id: t.id, key: t.key }, { behaviour_id: s.behaviourId, scenario_id: s.id, version: input.version, passed, walk_id: w.id });
    const all = await uow.find("scenarioResults", { scenarioId: s.id });
    const proof = review === "needs_review" ? "needs_review" : proofOf(countingResults(all, w));
    return { key: t.key, scenario_id: s.id, outcome: input.outcome, review, proof, counted: true, ...(proof === "passes_on_old" ? { rejected: "passes_on_old" } : {}) };
  });
}

export type RepairInput = { project: string; scenario_id: string; step: number; after: unknown; note?: string };

/** A verifier repairs one step of a saved walk: before and after, who and when, are kept and shown to the owner. */
export async function repairWalkStep(db: Db, input: RepairInput, caller: Caller, ctx: Ctx) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const { s, w: w0, t: t0 } = await walkScenario(db, p, input.scenario_id);
  verifierFor(caller, p, t0);
  const cleaned = cleanWalkEvent(input.after);
  if (!cleaned.step || cleaned.stripped) throw new ToolError("WALK_STEP_INVALID", { field: "after", hint: "after: one step {action, role, name, text?}; never a password, code or card value" });
  if (!Number.isInteger(input.step) || input.step < 0 || input.step >= w0.steps.length) throw new ToolError("WALK_STEP_INVALID", { step: input.step ?? null, steps: w0.steps.length });
  const note = input.note?.trim() ? input.note.trim().slice(0, RESULT_NOTE_MAX) : null;
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const t = await requireTask(tx, p.id, t0.key);
    const v = verifierFor(caller, p, t);
    const w = (await uow.get("walks", { id: w0.id }))!;
    const before = w.steps[input.step]!;
    // A step that was a secret field stays one: a repair never gives it a value.
    if (before.secret && cleaned.step!.action === "type" && !cleaned.step!.secret) throw new ToolError("WALK_STEP_INVALID", { field: "after", hint: "that step is a secret field: repair its name only, with secret kept (no text)" });
    const steps = w.steps.map((x, i) => (i === input.step ? cleaned.step! : x));
    await uow.insert("walkRepairs", { projectId: p.id, taskId: t.id, walkId: w.id, step: input.step, before, after: cleaned.step!, note, runId: v.runId, actor: ctx.actor });
    // The steps changed: only results recorded from now on count, and the walk is no longer «sin revisar».
    await uow.update("walks", { id: w.id }, { steps, review: "ok", reviewStep: null, changedAt: uow.now });
    await emit("walk.repaired", { id: t.id, key: t.key }, { walk_id: w.id, scenario_id: s.id, step: input.step });
    return { key: t.key, scenario_id: s.id, step: input.step, repaired: true, review: "ok" as const, hint: "replay the walk on both versions again: results from before the repair no longer count" };
  });
}

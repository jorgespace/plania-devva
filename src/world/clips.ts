// PLA-I3-10 (Video de prueba): the verifier's short clip per behaviour, and the owner's read of it (docs/world.md).
//
//   record     a verifier run (callerOf: a live run of role qa on this project and ticket, by its own run token) and
//              never the run working the ticket (its claim) records a clip for one approved behaviour of the ticket.
//              The clip cites the two results it shows: one of a scenario of that behaviour that failed on the old
//              version and one of the same scenario that passed on the new, each the latest of its version (the
//              proof rule of PLA-I3-8). Its frames are checked from their bytes and timings (checkClip): under 30
//              seconds, every frame with the old side and the new side, not the same picture on both sides throughout.
//   read       only the owner's screen (cookie). Per approved behaviour, its latest clip: the frames' image links, the
//              behaviour's own text as caption (never rewritten), whether the cited results are still its proof, and
//              «Nada más cambió: N de N» from the ticket's other proven scenarios on the new version.
//
// A worker learns nothing about a clip: no MCP read returns one, the event names ids and counts only. A clip never
// carries a scenario's steps or check: its frames are pictures of the preview, its caption the owner's words.
import type { Db } from "../db/client.js";
import type { Project, ScenarioClip, ScenarioResultRow, Task } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { findProject, requireTask } from "../mcp/queries.js";
import { writeTx, type Ctx } from "../mcp/tx.js";
import { checkClip, clipFolder, readFrameFile, storeClip, type ClipFrameIn } from "../captures/clip.js";
import { runSession } from "../runner/run-session.js";
import { readerOf, uowOf } from "../store/port.js";
import type { Q } from "../mcp/tx.js";
import { proofOf, verifierFor, type Caller } from "./records.js";
import { realDataOn, worldOn } from "./settings.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CLIP_RECORDED = "clip.recorded";

export type ClipInput = {
  project: string;
  key: string;
  behaviour_id: string;
  old_result_id: string;
  new_result_id: string;
  frames: { old: string; new: string; ms: number }[];
};

let envOverride: NodeJS.ProcessEnv | null = null;
/** Tests point the video folder elsewhere (PLANIA_WORKTREES_ROOT); null goes back to process.env. */
export const setClipEnv = (env: NodeJS.ProcessEnv | null): void => {
  envOverride = env;
};

const requireWorld = (p: Project) => {
  if (!worldOn(p.settings)) throw new ToolError("WORLD_OFF", { project: p.slug });
};

/** The verifier for this ticket, and never the run that holds the ticket (the one building it). */
function recorderFor(caller: Caller, p: Project, t: Task) {
  const v = verifierFor(caller, p, t);
  const holder = (t.owner as { session_id?: unknown } | null)?.session_id;
  if (holder && holder === runSession(v.runId)) {
    throw new ToolError("VERIFIER_ONLY", { key: t.key, reason: "built_by_this_run", hint: "the run that works the change never records its clip; the QA lane's own run does" });
  }
  return v;
}

/** The cited results, when they are the behaviour's proof now; CLIP_NOT_PROOF otherwise. */
async function proofCited(db: Q, t: Task, behaviourId: string, oldId: string, newId: string): Promise<{ scenarioId: string; old: ScenarioResultRow; new: ScenarioResultRow }> {
  const r = readerOf(db);
  const old = UUID.test(oldId) ? await r.get("scenarioResults", { id: oldId, taskId: t.id }) : undefined;
  const now = UUID.test(newId) ? await r.get("scenarioResults", { id: newId, taskId: t.id }) : undefined;
  if (!old || !now) throw new ToolError("CLIP_NOT_PROOF", { reason: "result_not_found" });
  if (old.scenarioId !== now.scenarioId) throw new ToolError("CLIP_NOT_PROOF", { reason: "different_scenarios" });
  const s = await r.get("scenarios", { id: old.scenarioId, taskId: t.id });
  if (!s || s.behaviourId !== behaviourId) throw new ToolError("CLIP_NOT_PROOF", { reason: "other_behaviour" });
  if (old.version !== "old" || old.passed) throw new ToolError("CLIP_NOT_PROOF", { reason: "old_not_failing" });
  if (now.version !== "new" || !now.passed) throw new ToolError("CLIP_NOT_PROOF", { reason: "new_not_passing" });
  const all = await r.find("scenarioResults", { scenarioId: s.id });
  if (!isLatestProof(all, old.id, now.id)) throw new ToolError("CLIP_NOT_PROOF", { reason: "not_latest" });
  return { scenarioId: s.id, old, new: now };
}

const latestOf = (rows: ScenarioResultRow[], version: "old" | "new") => rows.filter((x) => x.version === version).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
/** Both cited results are the latest of their version, and the scenario is proven by them. */
function isLatestProof(all: ScenarioResultRow[], oldId: string, newId: string): boolean {
  return latestOf(all, "old")?.id === oldId && latestOf(all, "new")?.id === newId && proofOf(all) === "proven";
}

/** record_clip: a verifier run records one behaviour's clip from the frames it left in the change's video folder. */
export async function recordClip(db: Db, input: ClipInput, caller: Caller, ctx: Ctx) {
  const p = await findProject(db, input.project);
  requireWorld(p);
  const t0 = await requireTask(db, p.id, input.key);
  recorderFor(caller, p, t0);
  // The clip goes on the owner's card: it shows invented people only, never the app's own data.
  if (realDataOn(p.settings)) throw new ToolError("CLIP_INVALID", { reason: "real_data", hint: "a clip is recorded on the data copy of invented people; this project's world copies the app's real data" });
  const folder = clipFolder(p.slug, t0.key, envOverride ?? process.env);
  const frames: ClipFrameIn[] = (input.frames ?? []).map((f) => ({
    old: typeof f?.old === "string" && f.old ? readFrameFile(folder, f.old) : null,
    new: typeof f?.new === "string" && f.new ? readFrameFile(folder, f.new) : null,
    ms: Number(f?.ms),
  }));
  const checked = checkClip(frames);
  if (!checked.ok) throw new ToolError("CLIP_INVALID", { reason: checked.reason, ...(checked.frame === undefined ? {} : { frame: checked.frame }), hint: checked.reason === "one_sided" && frames.some((f) => !f.old || !f.new) ? `${checked.hint}; frame files are read from ${folder}` : checked.hint });
  await proofCited(db, t0, input.behaviour_id, input.old_result_id, input.new_result_id);
  const manifest = storeClip(p.slug, frames);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, t0.key);
    const v = recorderFor(caller, p, t);
    const b = UUID.test(input.behaviour_id) ? await uowOf(tx).get("behaviours", { id: input.behaviour_id, taskId: t.id }) : undefined;
    if (!b) throw new ToolError("BEHAVIOUR_NOT_FOUND", { id: input.behaviour_id });
    if (b.state !== "approved") throw new ToolError("BEHAVIOUR_NOT_APPROVED", { id: b.id, state: b.state });
    const cited = await proofCited(tx, t, b.id, input.old_result_id, input.new_result_id);
    const row = await uowOf(tx).insert("scenarioClips", {
      projectId: p.id,
      taskId: t.id,
      behaviourId: b.id,
      scenarioId: cited.scenarioId,
      oldResultId: cited.old.id,
      newResultId: cited.new.id,
      runId: v.runId,
      durationMs: checked.durationMs,
      frames: manifest,
    });
    // The log names ids only: that a clip exists for the behaviour, never a step, a check, a frame or its timings.
    await emit(CLIP_RECORDED, { id: t.id, key: t.key }, { behaviour_id: b.id, clip_id: row.id });
    return { key: t.key, clip: { id: row.id, behaviour_id: b.id, frames: manifest.length, duration_ms: checked.durationMs } };
  });
}

// ---- The owner's read (GET /api/projects/:slug/world/:key/clips)

export type ClipFrameView = { ms: number; old: { url: string; width: number | null; height: number | null }; new: { url: string; width: number | null; height: number | null } };
export type ClipView = {
  id: string;
  behaviour_id: string;
  caption: string; // the behaviour's own text: the owner's words, as he wrote or approved them
  duration_ms: number;
  frames: ClipFrameView[];
  recorded_at: string;
  by_verifier: true; // every clip is a verifier run's; the run that built the change cannot record one
  current: boolean; // the cited results are still the behaviour's latest proof
  others: { ok: number; total: number } | null; // «Nada más cambió: N de N»; null when there is nothing to count
};
export type ClipsRead = { key: string; on: boolean; clips: ClipView[] };

export const clipFrameUrl = (slug: string, key: string, id: string, n: number, side: "old" | "new") =>
  `/api/projects/${encodeURIComponent(slug)}/world/${encodeURIComponent(key)}/clips/${id}/${n}/${side}.png`;

/** «Nada más cambió»: the ticket's other approved behaviours' scenarios that were proof-shaped (latest old result
 * failed and a new result recorded) count in total; those still proven (latest new passed) count as ok. */
export function othersHolding(behaviourId: string, approved: Set<string>, scenarios: { id: string; behaviourId: string }[], results: ScenarioResultRow[]): { ok: number; total: number } | null {
  let ok = 0;
  let total = 0;
  for (const s of scenarios) {
    if (s.behaviourId === behaviourId || !approved.has(s.behaviourId)) continue;
    const mine = results.filter((r) => r.scenarioId === s.id);
    const old = latestOf(mine, "old");
    const now = latestOf(mine, "new");
    if (!old || old.passed || !now) continue;
    total++;
    if (now.passed) ok++;
  }
  return total ? { ok, total } : null;
}

export async function clipsRead(db: Db, input: { project: string; key: string }): Promise<ClipsRead> {
  const p = await findProject(db, input.project);
  const t = await requireTask(db, p.id, input.key);
  if (!worldOn(p.settings)) return { key: t.key, on: false, clips: [] };
  const r = readerOf(db);
  const behaviours = (await r.find("behaviours", { taskId: t.id, state: "approved" })).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const clips = await r.find("scenarioClips", { taskId: t.id });
  if (!clips.length) return { key: t.key, on: true, clips: [] };
  const scenarios = await r.find("scenarios", { taskId: t.id });
  const results = await r.find("scenarioResults", { taskId: t.id });
  const approved = new Set(behaviours.map((b) => b.id));
  const out: ClipView[] = [];
  for (const b of behaviours) {
    const latest = clips.filter((c) => c.behaviourId === b.id).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
    if (!latest) continue;
    out.push(view(p.slug, t.key, latest, b.text, isLatestProof(results.filter((x) => x.scenarioId === latest.scenarioId), latest.oldResultId, latest.newResultId), othersHolding(b.id, approved, scenarios, results)));
  }
  return { key: t.key, on: true, clips: out };
}

function view(slug: string, key: string, c: ScenarioClip, caption: string, current: boolean, others: ClipView["others"]): ClipView {
  return {
    id: c.id,
    behaviour_id: c.behaviourId,
    caption,
    duration_ms: c.durationMs,
    frames: c.frames.map((f, n) => ({
      ms: f.ms,
      old: { url: clipFrameUrl(slug, key, c.id, n, "old"), width: f.old.width, height: f.old.height },
      new: { url: clipFrameUrl(slug, key, c.id, n, "new"), width: f.new.width, height: f.new.height },
    })),
    recorded_at: c.createdAt.toISOString(),
    by_verifier: true,
    current,
    others,
  };
}

/** One frame side's stored file name, for the image route; null when the clip, frame or side is not this ticket's. */
export async function clipFrameFile(db: Db, input: { project: string; key: string; id: string; n: number; side: string }): Promise<{ slug: string; file: string } | null> {
  if (!UUID.test(input.id) || !Number.isInteger(input.n) || input.n < 0 || (input.side !== "old" && input.side !== "new")) return null;
  const r = readerOf(db);
  const p = await r.get("projects", { slug: input.project });
  const t = p ? await r.get("tasks", { projectId: p.id, key: input.key }) : undefined;
  const c = t ? await r.get("scenarioClips", { id: input.id, taskId: t.id }) : undefined;
  const f = c?.frames[input.n];
  return f && p ? { slug: p.slug, file: f[input.side as "old" | "new"].file } : null;
}

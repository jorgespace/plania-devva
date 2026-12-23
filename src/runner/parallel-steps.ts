// PLA-I108-12 (ADR 0024, which amends ADR 0022): the steps of an initiative on one branch that do not depend on each
// other are built at the same time. ADR 0022 gave an initiative one folder and one branch, and admission's lock keys
// made its steps take turns; a plan whose three steps could go together ran them one after another.
//
// Where a step works is decided when it is admitted (in admission's write):
//   - in a folder of its own, <INITIATIVE KEY>--<STEP KEY>, on a branch of its own, <initiative branch>--<step key>,
//     cut from the initiative's branch as it stands (everything the step waits on is already joined there), when the
//     project's settings.velocidad.pasos_a_la_vez is on, more than one builder fits (lanes, the seat's cap, the
//     company's ceiling), the initiative already has its pull request (a delivered step: the skeleton), nobody has
//     work of their own pending in the initiative's folder, and a sibling that does not depend on it (nor it on the
//     sibling) is being built or could start now;
//   - else in the initiative's folder on its branch, as ADR 0022 had it. Such a step waits while a sibling has work
//     pending in a folder of its own: joining that work moves the initiative's branch, never under a live builder.
// A step keeps the place it started in until it delivers (its unfinished work is there). The decision's marker is one
// `step.place` event on the step; every later read (the run's folder, finish) asks for the newest.
//
// When such a step is delivered, finish joins its commits onto the initiative's branch (src/runner/integrate-step.ts).
import type { ProjectSettings } from "../db/schema.js";
import type { Q } from "../mcp/tx.js";
import { readerOf, uowOf } from "../store/port.js";
import { SETTLED, ST } from "../state/status.js";
import { STEP_COMMITS_EVENT, type OneBranch } from "./one-branch.js";
import { velocidadOf } from "./velocidad.js";

export const STEP_PLACE_EVENT = "step.place";
const ACTOR = { agent: "plania", session_id: "runner" };

export type Place = { folderKey: string; branch: string; from: string | null; own?: boolean };

/** The branch a step builds on in a folder of its own: the initiative's, two dashes, the step's key in lower case. */
export const stepBranchOf = (initiativeBranch: string, stepKey: string): string => `${initiativeBranch}--${stepKey.toLowerCase()}`;
/** The folder key of a step built on its own: <INITIATIVE KEY>--<STEP KEY>, beside the initiative's folder. */
export const stepFolderOf = (initiativeKey: string, stepKey: string): string => `${initiativeKey}--${stepKey}`;

/** A step's own place: its folder, its branch, cut from the initiative's branch. */
export const ownPlace = (one: Pick<OneBranch, "key" | "branch">, stepKey: string): Place => ({ folderKey: stepFolderOf(one.key, stepKey), branch: stepBranchOf(one.branch, stepKey), from: one.branch, own: true });

// ---- The decision, from facts

export type SiblingFacts = {
  id: string;
  status: string;
  /** the siblings this step waits on (task_blockers inside the initiative) */
  blockers: string[];
  /** its newest place marker: a folder of its own, the initiative's, or none yet */
  marker: "own" | "ini" | null;
  /** it has not delivered since that marker: what it built so far is in that place */
  pending: boolean;
};

export type PlaceFacts = {
  /** settings.velocidad.pasos_a_la_vez */
  setting: boolean;
  /** how many builders fit at once: the project's lanes, the seat's cap and the company's ceiling */
  room: number;
  /** the initiative has its pull request (a step delivered already) and this machine holds the repository */
  ready: boolean;
  self: string;
  steps: SibFacts[];
};
type SibFacts = SiblingFacts;

export type PlaceDecision = { own: boolean; hold: boolean; why: "kept" | "parallel" | "off" | "one_lane" | "no_pull_request" | "folder_busy" | "alone" };

const isOpen = (s: Pick<SiblingFacts, "status">): boolean => !(SETTLED as readonly string[]).includes(s.status) && s.status !== ST.wontDo;

/** Whether one step reaches the other through «waits on», in either direction. */
export function dependent(steps: readonly Pick<SiblingFacts, "id" | "blockers">[], a: string, b: string): boolean {
  const by = new Map(steps.map((s) => [s.id, s.blockers]));
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const x = stack.pop()!;
      if (x === to) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...(by.get(x) ?? []));
    }
    return false;
  };
  return a !== b && (reaches(a, b) || reaches(b, a));
}

/** Where a step of an initiative on one branch works, and whether it must wait. Pure. */
export function placeDecision(f: PlaceFacts): PlaceDecision {
  const self = f.steps.find((s) => s.id === f.self);
  const others = f.steps.filter((s) => s.id !== f.self);
  // Work pending in a folder of its own: joining it will move the initiative's branch.
  const ownOpen = others.some((s) => s.marker === "own" && s.pending && isOpen(s));
  // A step keeps the place it started in until it delivers.
  if (self?.marker && self.pending) return { own: self.marker === "own", hold: self.marker === "ini" && ownOpen, why: "kept" };
  const serial = (why: PlaceDecision["why"]): PlaceDecision => ({ own: false, hold: ownOpen, why });
  if (!f.setting) return serial("off");
  if (f.room < 2) return serial("one_lane");
  if (!f.ready) return serial("no_pull_request");
  // Somebody's unfinished work is in the initiative's folder (or a step from before this rule is being built there).
  const folderBusy = others.some((s) => isOpen(s) && ((s.marker === "ini" && s.pending) || (s.marker === null && s.status === ST.inProgress)));
  if (folderBusy) return serial("folder_busy");
  const delivered = new Set(f.steps.filter((s) => !isOpen(s)).map((s) => s.id));
  const known = new Set(f.steps.map((s) => s.id));
  const runnable = (s: SiblingFacts) => s.status === ST.inProgress || (s.status === ST.ready && s.blockers.every((b) => !known.has(b) || delivered.has(b)));
  const beside = others.some((s) => runnable(s) && !dependent(f.steps, f.self, s.id));
  return ownOpen || beside ? { own: true, hold: false, why: "parallel" } : serial("alone");
}

// ---- The store

/** A step's newest place marker, and whether it delivered since. */
async function markersOf(db: Q, stepIds: string[]): Promise<Map<string, { own: boolean; pending: boolean }>> {
  const out = new Map<string, { own: boolean; pending: boolean }>();
  if (!stepIds.length) return out;
  const rows = await readerOf(db).find("events", { taskId: stepIds, type: [STEP_PLACE_EVENT, STEP_COMMITS_EVENT] }, { orderBy: [{ column: "id" }] });
  for (const r of rows) {
    if (!r.taskId) continue;
    if (r.type === STEP_PLACE_EVENT) out.set(r.taskId, { own: (r.payload as { own?: boolean }).own === true, pending: true });
    else if (out.has(r.taskId)) out.get(r.taskId)!.pending = false;
  }
  return out;
}

/** The place a step works in now, when it is a folder of its own: its newest marker says so. null: the initiative's. */
export async function ownPlaceOf(db: Q, step: { id: string; key: string }, one: Pick<OneBranch, "key" | "branch"> | null): Promise<Place | null> {
  if (!one) return null;
  const [e] = await readerOf(db).find("events", { taskId: step.id, type: STEP_PLACE_EVENT }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  return (e?.payload as { own?: boolean } | undefined)?.own === true ? ownPlace(one, step.key) : null;
}

export type StepPlacing = { place: Place | null; hold: boolean; decision: PlaceDecision; mark: boolean };

/**
 * Admission: where this builder's step of an initiative on one branch works. Reads only; markStepPlace writes the
 * marker once the run is really admitted (a held run decides again at its next turn).
 * place null: the initiative's folder (placeOf). hold: it waits for siblings' work in their own folders to be joined.
 */
export async function decideStepPlace(
  tx: Q,
  step: { id: string; key: string },
  one: OneBranch,
  // room: how many builders fit at once (admission.ts builderRoom).
  o: { settings: Pick<ProjectSettings, "velocidad"> | null | undefined; room: number; repoHere: boolean },
): Promise<StepPlacing> {
  const r = readerOf(tx);
  const steps = await r.find("tasks", { parentId: one.initiativeId, kind: "ticket" });
  const ids = steps.map((s) => s.id);
  const links = await r.find("taskBlockers", { taskId: ids });
  const marks = await markersOf(tx, ids);
  const ini = await r.get("tasks", { id: one.initiativeId });
  const facts: PlaceFacts = {
    setting: velocidadOf(o.settings).pasos_a_la_vez,
    room: o.room,
    ready: !!ini?.prUrl?.trim() && o.repoHere,
    self: step.id,
    steps: steps.map((s) => ({
      id: s.id,
      status: s.status,
      blockers: links.filter((l) => l.taskId === s.id && ids.includes(l.blockerId)).map((l) => l.blockerId),
      marker: marks.has(s.id) ? (marks.get(s.id)!.own ? "own" : "ini") : null,
      pending: marks.get(s.id)?.pending ?? false,
    })),
  };
  const decision = placeDecision(facts);
  const had = marks.get(step.id);
  // A new marker when the place changed or the step delivered since the last one (its next delivery is counted from it).
  const mark = !had || had.own !== decision.own || !had.pending;
  return { place: decision.own ? ownPlace(one, step.key) : null, hold: decision.hold, decision, mark };
}

/** Admission, once the run is admitted: the step's place marker. */
export async function markStepPlace(tx: Q, projectId: string, step: { id: string; key: string }, one: OneBranch, placing: StepPlacing): Promise<void> {
  if (!placing.mark) return;
  const at = placing.place;
  await uowOf(tx).insert("events", {
    projectId,
    taskId: step.id,
    taskKey: step.key,
    type: STEP_PLACE_EVENT,
    actor: ACTOR,
    payload: { own: !!at, branch: at?.branch ?? one.branch, folder: at?.folderKey ?? one.key, initiative: one.key, why: placing.decision.why },
  });
}

/** The lock key a waiting step names: the siblings' own folders it waits on are keyed by their branches. */
export const ownFoldersKey = (projectId: string, one: Pick<OneBranch, "branch">): string => `branch:${projectId}:${one.branch}--*`;

/** Whether a run is live in a step's own folder of this initiative (its branch lock is held). */
export async function ownFolderLive(tx: Q, projectId: string, one: Pick<OneBranch, "branch">): Promise<boolean> {
  const prefix = `branch:${projectId}:${one.branch}--`;
  return (await readerOf(tx).find("runLocks")).some((l) => l.lockKey.startsWith(prefix));
}

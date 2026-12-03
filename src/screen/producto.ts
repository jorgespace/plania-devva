// PLA-I3-18: Producto, the map of the owner's product (GET /api/screen/producto, docs/screen.md "Producto"). The map is
// a read, never a record: no table, column, route or tool sets a part's colour, count or name. Each read derives them
// from what the world already stores, through the store port:
//   part       an initiative, or a ticket with no initiative, that holds approved behaviours of a project with the world
//              on. Its name is that initiative's (or ticket's) own title, as the owner wrote it, cleaned of keys,
//              branches and paths (mapLine).
//   goal       one of the project's goals (not dropped), over the behaviours of the initiatives linked to it.
//   marca      the project's brand record (an active logo). Nothing tests it yet, so it is always amber.
//   behaviour  green («funciona») only when a live scenario of it is proven (latest counting old result failed, latest
//              counting new one passed) on the code its ticket's branch is at now; red («se rompió») when a live
//              scenario's latest counting new result failed; amber («sin revisar») otherwise: no scenario, no result, not
//              proof yet, the branch moved on after the proof, or the owner's walk needs review.
//   colour     a part's worst behaviour's; amber with no behaviour. count: green of approved. date: its last clip's.
//   changes    what happened in the last seven days: behaviours approved, proven, broken or fixed.
// "Counting" is the walk rules' (src/world/walk-rules.ts): superseded scenarios are history, a walk-made scenario counts
// only results since its steps last changed, a walk «sin revisar» is never passing. Steps, checks and result notes are
// never read into the answer: what leaves is the owner's words, colours, counts and dates.
import type { Db } from "../db/client.js";
import type { BehaviourRow, Goal, ScenarioClip, ScenarioResultRow, ScenarioRow, Task, WalkRow } from "../db/schema.js";
import { branchHead } from "../mcp/branches.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { proofOf } from "../world/records.js";
import { worldOn } from "../world/settings.js";
import { projectPeople } from "../world/simulated.js";
import { countingResults, supersededIds, walkOfScenario } from "../world/walk-rules.js";
import { mapLine, worstColor, type MapBehaviourFacts, type MapChangeFacts, type MapColor, type MapRead, type MapReason, type PartFacts } from "../../ui/src/lib/producto.js";

export const WEEK_MS = 7 * 86_400_000;
const WONT_DO = ST.wontDo;

const sameCommit = (a: string, b: string) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
const latestOf = (rows: ScenarioResultRow[], version: "old" | "new") => rows.filter((r) => r.version === version).sort((a, b) => b.at.getTime() - a.at.getTime())[0];

export type BehaviourInput = {
  behaviour: Pick<BehaviourRow, "id" | "text" | "approvedAt">;
  scenarios: Pick<ScenarioRow, "id">[];
  results: ScenarioResultRow[];
  walks: WalkRow[]; // the ticket's saved walks
  head: string | null; // the ticket's branch head as the poller last saw it; null when unknown
};

/** One behaviour's place on the map, from its scenarios' counting results only. Pure. */
export function behaviourOnMap(i: BehaviourInput): { color: MapColor; reason: MapReason } {
  const superseded = supersededIds(i.walks);
  const live = i.scenarios.filter((s) => !superseded.has(s.id));
  if (!live.length) return { color: "ambar", reason: "no_scenario" };
  let review = false;
  let any = false;
  let proven = false;
  let current = false;
  for (const s of live) {
    const w = walkOfScenario(i.walks, s.id);
    const mine = countingResults(
      i.results.filter((r) => r.scenarioId === s.id),
      w,
    );
    if (mine.length) any = true;
    if (w?.review === "needs_review") {
      review = true;
      continue;
    }
    const now = latestOf(mine, "new");
    if (now && !now.passed) return { color: "rojo", reason: "broken" };
    if (now && proofOf(mine) === "proven") {
      proven = true;
      if (!i.head || sameCommit(now.commit, i.head)) current = true;
    }
  }
  if (current) return { color: "verde", reason: "works" };
  if (proven) return { color: "ambar", reason: "stale" };
  if (review) return { color: "ambar", reason: "needs_review" };
  return { color: "ambar", reason: any ? "unproven" : "no_result" };
}

/** What happened to one behaviour since `since`: approved, and each scenario's turns on the new version. Pure. */
export function behaviourChanges(i: BehaviourInput, since: Date): MapChangeFacts[] {
  const out: MapChangeFacts[] = [];
  const text = i.behaviour.text;
  if (i.behaviour.approvedAt && i.behaviour.approvedAt >= since) out.push({ behaviour_id: i.behaviour.id, text, kind: "approved", at: i.behaviour.approvedAt.toISOString() });
  const superseded = supersededIds(i.walks);
  let last: MapChangeFacts | null = null;
  for (const s of i.scenarios.filter((x) => !superseded.has(x.id))) {
    const mine = countingResults(
      i.results.filter((r) => r.scenarioId === s.id),
      walkOfScenario(i.walks, s.id),
    ).sort((a, b) => a.at.getTime() - b.at.getTime());
    let prev: ScenarioResultRow | undefined;
    for (const r of mine.filter((x) => x.version === "new")) {
      let kind: MapChangeFacts["kind"] | null = null;
      if (r.passed && prev && !prev.passed) kind = "fixed";
      else if (!r.passed && prev?.passed) kind = "broken";
      else if (r.passed && !prev && mine.some((o) => o.version === "old" && !o.passed && o.at <= r.at)) kind = "proven";
      if (kind && r.at >= since && (!last || r.at.toISOString() > last.at)) last = { behaviour_id: i.behaviour.id, text, kind, at: r.at.toISOString() };
      prev = r;
    }
  }
  if (last) out.push(last);
  return out;
}

type Placed = { facts: MapBehaviourFacts; changes: MapChangeFacts[]; behaviourId: string };

/** A part's tile from its behaviours: worst colour, green of all, the latest clip's date. Pure. */
export function partOf(id: string, kind: PartFacts["kind"], name: string, placed: Placed[], clips: Pick<ScenarioClip, "behaviourId" | "createdAt">[]): PartFacts {
  const ids = new Set(placed.map((p) => p.behaviourId));
  const last = clips.filter((c) => ids.has(c.behaviourId)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return {
    id,
    kind,
    name: mapLine(name),
    color: worstColor(placed.map((p) => p.facts.color)),
    green: placed.filter((p) => p.facts.color === "verde").length,
    total: placed.length,
    last_clip_at: last?.createdAt.toISOString() ?? null,
    behaviours: placed.map((p) => p.facts),
    changes: placed.flatMap((p) => p.changes),
  };
}

/** The map: for each project with the world on, its parts, goals and brand, derived on every read. */
export async function productMap(db: Db, now = new Date()): Promise<MapRead> {
  const r = readerOf(db);
  const since = new Date(now.getTime() - WEEK_MS);
  const projects = (await r.find("projects", {}, { orderBy: [{ column: "slug" }] })).filter((p) => worldOn(p.settings));
  const out: MapRead = { now: now.toISOString(), projects: [] };
  for (const p of projects) {
    const behaviours = await r.find("behaviours", { projectId: p.id, state: "approved" }, { orderBy: [{ column: "createdAt" }] });
    const taskIds = [...new Set(behaviours.map((b) => b.taskId))];
    const tasks = new Map<string, Task>();
    for (const t of taskIds.length ? await r.find("tasks", { id: taskIds }) : []) tasks.set(t.id, t);
    const parentIds = [...new Set([...tasks.values()].map((t) => t.parentId).filter((x): x is string => !!x && !tasks.has(x)))];
    for (const t of parentIds.length ? await r.find("tasks", { id: parentIds }) : []) tasks.set(t.id, t);
    const scenarios = await r.find("scenarios", { projectId: p.id });
    const results = await r.find("scenarioResults", { projectId: p.id });
    const walks = await r.find("walks", { projectId: p.id, state: "saved" });
    const clips = await r.find("scenarioClips", { projectId: p.id });
    const heads = new Map<string, string | null>();

    const byRoot = new Map<string, Placed[]>();
    const byGoal = new Map<string, Placed[]>();
    for (const b of behaviours) {
      const t = tasks.get(b.taskId);
      if (!t || t.status === WONT_DO) continue;
      const root = t.parentId ? (tasks.get(t.parentId) ?? t) : t;
      if (root.status === WONT_DO) continue;
      if (t.branch && !heads.has(t.branch)) heads.set(t.branch, await branchHead(db, p.id, t.branch));
      const input: BehaviourInput = {
        behaviour: b,
        scenarios: scenarios.filter((s) => s.behaviourId === b.id),
        results: results.filter((x) => x.taskId === b.taskId),
        walks: walks.filter((w) => w.taskId === b.taskId),
        head: t.branch ? (heads.get(t.branch) ?? null) : null,
      };
      const placed: Placed = { facts: { id: b.id, text: mapLine(b.text), ...behaviourOnMap(input) }, changes: behaviourChanges({ ...input, behaviour: { ...b, text: mapLine(b.text) } }, since), behaviourId: b.id };
      byRoot.set(root.id, [...(byRoot.get(root.id) ?? []), placed]);
      if (root.goalId) byGoal.set(root.goalId, [...(byGoal.get(root.goalId) ?? []), placed]);
    }

    // PLA-I3-19: the simulated users' number per part, beside the colour, never in it.
    const people = await projectPeople(db, p.id);
    const withPeople = (part: PartFacts): PartFacts => ({ ...part, people: people.get(part.id) ?? null });
    const parts: PartFacts[] = [...byRoot.entries()].map(([id, placed]) => withPeople(partOf(id, "part", tasks.get(id)!.title, placed, clips)));
    const goals: Goal[] = (await r.find("goals", { projectId: p.id }, { orderBy: [{ column: "position" }] })).filter((g) => g.status !== "dropped");
    for (const g of goals) parts.push(withPeople(partOf(g.id, "goal", g.title, byGoal.get(g.id) ?? [], clips)));
    const logo = await r.get("projectLogos", { projectId: p.id, active: true });
    if (logo) parts.push(partOf(`marca-${p.id}`, "marca", "", [], clips));
    if (parts.length) out.projects.push({ slug: p.slug, title: mapLine(p.title), parts });
  }
  return out;
}

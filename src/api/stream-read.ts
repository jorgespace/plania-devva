// PLA-74 (moved out of routes.ts for Plania Light, which builds its rail from the same read).
import type { Db } from "../db/client.js";
import { STAGE_DOCS, skippedOf, STAGES, type Stage } from "../mcp/ideas.js";
import { DONE_LIKE, isIn, ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";

// PLA-74: what the stream (/ceo) draws, without the per-project digest: open ideas and open tickets with their title
// and stage, and how many tickets are in review and done. The full read (GET /api/projects in routes.ts) weighed 1.3 MB and took up to 7 s.
// "Cancelled" is no status Plania writes today; old rows may still carry it.
const STREAM_CLOSED = [...DONE_LIKE, ST.wontDo, "Cancelled"];
const LANDED_MAX = 300;

// PLA-I120-1: how far back «Hecho hoy» looks. The server does not know the owner's day here, so it sends a little over
// a day and the screen keeps what landed on his (ui/src/lib/todos.ts).
export const LANDED_HOURS = 26;

/**
 * PLA-I120-1: the idea stages a thing did not go through, of those before `until`: the ones its route leaves out, and
 * the ones that left no doc (an idea ordered straight to the board has no research to show).
 */
export function stagesSkipped(route: readonly string[] | null, docTitles: ReadonlySet<string>, until: Stage): Stage[] {
  const out: readonly Stage[] = skippedOf(route);
  return STAGES.slice(1, STAGES.indexOf(until)).filter((s) => out.includes(s) || !docTitles.has(STAGE_DOCS[s as Exclude<Stage, "ready">].doc));
}

export async function streamRead(db: Db, now = new Date()) {
  const r = readerOf(db);
  const since = now.getTime() - LANDED_HOURS * 3_600_000;
  const [all, rows] = await Promise.all([
    r.find("projects", {}, { orderBy: [{ column: "slug" }] }),
    // Priority first with a missing one last (the store sorts nulls last), then the newest move.
    r.find("tasks", {}, { orderBy: [{ column: "priority" }, { column: "updatedAt", desc: true }] }),
  ]);
  const byProject = <T extends { projectId: string }>(list: readonly T[]): Map<string, T[]> => {
    const out = new Map<string, T[]>();
    for (const x of list) (out.get(x.projectId) ?? out.set(x.projectId, []).get(x.projectId)!).push(x);
    return out;
  };
  const openIdea = (t: Row<"tasks">) => t.kind === "idea" && t.status === ST.open && t.promotedTo === null;
  const working = (t: Row<"tasks">) => !STREAM_CLOSED.includes(t.status);
  const open = byProject(rows.filter((t) => openIdea(t) || (t.kind === "ticket" && working(t))));
  const counts = new Map<string, { done: number; revision: number }>();
  for (const t of rows) {
    if (t.kind !== "ticket") continue;
    const n = counts.get(t.projectId) ?? counts.set(t.projectId, { done: 0, revision: 0 }).get(t.projectId)!;
    if (isIn(DONE_LIKE, t.status)) n.done += 1;
    else if (t.status === ST.inReview) n.revision += 1;
  }
  // The open ideas, and the ideas behind open work, with the stage docs each one left.
  const workKeys = new Set(rows.filter(working).map((t) => `${t.projectId} ${t.key}`));
  const ideaRows = rows.filter((t) => t.kind === "idea" && (openIdea(t) || (t.promotedTo !== null && workKeys.has(`${t.projectId} ${t.promotedTo}`))));
  const ideas = byProject(ideaRows);
  const docsOf = new Map<string, Set<string>>();
  for (const d of ideaRows.length ? await r.find("docs", { taskId: ideaRows.map((t) => t.id) }) : []) (docsOf.get(d.taskId!) ?? docsOf.set(d.taskId!, new Set()).get(d.taskId!)!).add(d.title);
  const due = byProject(rows.filter((t) => t.kind !== "idea" && t.dueOn !== null && working(t)));
  const landedAt = (t: Row<"tasks">) => t.resolvedAt ?? t.statusChangedAt;
  const landed = byProject(
    rows
      .filter((t) => t.kind === "ticket" && isIn(DONE_LIKE, t.status) && (landedAt(t)?.getTime() ?? 0) >= since)
      .sort((a, b) => landedAt(b)!.getTime() - landedAt(a)!.getTime())
      .slice(0, LANDED_MAX),
  );
  return all.map((p) => {
    const n = counts.get(p.id);
    return {
      slug: p.slug,
      title: p.title,
      prefix: p.keyPrefix,
      done: n?.done ?? 0,
      revision: n?.revision ?? 0,
      tasks: (open.get(p.id) ?? []).map((t) => ({ key: t.key, kind: t.kind, title: t.title, status: t.status, stage: t.stage, promoted_to: t.promotedTo })),
      // PLA-I120-1: what Todos draws beside the work: the path each thing took, what is overdue, what landed lately.
      paths: (ideas.get(p.id) ?? []).map((i) => ({ key: i.promotedTo ?? i.key, idea: i.key, skip: stagesSkipped(i.route, docsOf.get(i.id) ?? new Set(), i.promotedTo ? "ready" : ((i.stage as Stage | null) ?? "idea")) })),
      due: (due.get(p.id) ?? []).map((t) => ({ key: t.key, due_on: t.dueOn! })),
      landed: (landed.get(p.id) ?? []).map((t) => ({ key: t.key, title: t.title, at: landedAt(t)!.toISOString() })),
    };
  });
}

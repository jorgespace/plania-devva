// PLA-I81-4: what a project's Panel needs beyond the company read. Who works now is already there (each teammate's
// `now`, and src/api/etapa.ts for the steps), so this read adds only what nothing else serves: how long each seat
// usually takes on one thing, from that seat's own finished runs in this project. PLA-203: per thing, not per run:
// a seat works a ticket over several runs (one build of minutes, many wake-ups of seconds), and the median of the
// runs read as under a minute. The Panel uses it to draw how far a
// run is and, later, to say when the next thing reaches the owner. Reads only: no write, no migration.
//   GET /api/company/projects/:slug/panel
import type { Db } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { roleOf } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";

/** How many things a seat's usual duration is taken from (the ones it worked last). */
export const USUAL_SAMPLE = 20;
/** Under this many things the Panel says nothing about duration: a guess from two would mislead. */
export const USUAL_MIN = 3;
/** How far back the read looks for the runs (the newest of the project, every seat together). */
const LOOK_BACK = 1200;

export type PanelUsual = {
  /** The seat's role exactly as the team's `role` in the company read (src/api/company-org.ts), so the screen
   *  matches a teammate to its usual time by that one name. */
  role: string;
  /** The median seconds the seat spent on one thing (all its finished runs on that ticket, added up), over the
   *  things it worked last; null with fewer than USUAL_MIN. */
  seconds: number | null;
  /** How many things it was taken from. */
  runs: number;
};
export type PanelRead = { usual: PanelUsual[] };

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export async function panelRead(db: Db, slug: string): Promise<PanelRead> {
  const rd = readerOf(db);
  const p = await rd.get("projects", { slug });
  if (!p) throw new ToolError("PROJECT_NOT_FOUND", { project: slug });
  // A run that ended well on a thing of the project: not an answer to «Preguntar» (its own lane, a minute long) nor
  // a run with no ticket (a wake-up with nothing to take), which would make every seat look fast.
  const runs = (await rd.find("agentRuns", { projectId: p.id, status: "ok", lane: "work", taskKey: notNull(), startedAt: notNull(), endedAt: notNull() }))
    .filter((r) => r.endedAt! > r.startedAt!)
    .sort((a, b) => b.endedAt!.getTime() - a.endedAt!.getTime())
    .slice(0, LOOK_BACK);
  const agents = new Map(runs.length ? (await rd.find("agents", { id: [...new Set(runs.map((r) => r.agentId))] })).map((a) => [a.id, a]) : []);
  // Newest run first, so a seat's things come in the order it last worked them (a Map keeps insertion order).
  const by = new Map<string, Map<string, number>>();
  for (const r of runs) {
    const agent = agents.get(r.agentId);
    if (!agent) continue;
    const role = roleOf(agent) ?? agent.role;
    const things = by.get(role) ?? new Map<string, number>();
    const key = r.taskKey!;
    things.set(key, (things.get(key) ?? 0) + (r.endedAt!.getTime() - r.startedAt!.getTime()) / 1000);
    by.set(role, things);
  }
  return {
    usual: [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([role, things]) => {
        const secs = [...things.values()].slice(0, USUAL_SAMPLE);
        return { role, seconds: secs.length >= USUAL_MIN ? Math.round(median(secs)) : null, runs: secs.length };
      }),
  };
}

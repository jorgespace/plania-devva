// PLA-I3-14 (El turno de noche): the night's tick, from the heartbeat (src/jobs/heartbeat.ts), every minute. It does
// nothing at all while no project gave night work a share (settings.night.share_pct, default 0).
//   1. Every active mission takes its next step (src/runner/night/missions.ts). The boundary between two runs stops it
//      when the project's night is over, its weekly share is used, or the window is at its limit.
//   2. At night, in a project with a share, every ticket a mission may take gets a waiting mission.
//   3. When no mission is active, the scheduler starts the one with the most value per plan used, in a project whose
//      night, share and window allow it. One mission at a time, company-wide.
// Nothing here publishes, lands, merges or asks GitHub anything: it queues runs through insertRun and writes its own
// records (test/night-shift.test.ts walks every path to show it).
import type { Db } from "../../db/client.js";
import type { NightMission, Project, Task } from "../../db/schema.js";
import { sessionsOf } from "../run-session.js";
import { readerOf } from "../../store/port.js";
import { ST } from "../../state/status.js";
import { ACTIVE_MISSION, RESUMABLE_STOPS, createMission, eligible, startMission, stepMission, type EndReason } from "./missions.js";
import { attemptEstimate, nightBudget, runsOfMission, scoreOf, valueOf } from "./plan.js";
import { isNight, nightOn } from "./settings.js";

export { MISSION_MARK, isMissionRun } from "./mark.js";

// At most this many missions are active at once, across the company.
export const NIGHT_PARALLEL = 1;

/** Why a project's night work may not start a run now, or null. */
export async function nightStop(db: Db, p: Project, now: Date): Promise<EndReason | null> {
  if (!isNight(p.settings, now)) return "day";
  const b = await nightBudget(db, p, now);
  if (b.stop === "off") return "share";
  return b.stop;
}

async function heldByNobodyLive(db: Db, m: NightMission, t: Task, now: Date): Promise<boolean> {
  if (!t.leaseUntil || t.leaseUntil.getTime() <= now.getTime()) return true;
  const holder = t.owner?.session_id;
  const mine = runsOfMission(m).filter((id) => holder && sessionsOf(id).includes(holder));
  if (!mine.length) return false;
  const run = await readerOf(db).get("agentRuns", { id: mine[0]! });
  return !!run && !["queued", "starting", "running"].includes(run.status);
}

export type Candidate = { mission: NightMission; project: Project; value: number; estimate: number; score: number };

/** Missions that may start tonight, best first: value per plan used, then the oldest. */
export async function candidates(db: Db, now: Date): Promise<Candidate[]> {
  const r = readerOf(db);
  const out: Candidate[] = [];
  const rows = await r.find("nightMissions", { state: ["waiting", "stopped"] });
  for (const m of rows) {
    if (m.state === "stopped" && !RESUMABLE_STOPS.includes(m.endReason as EndReason)) continue;
    const p = await r.get("projects", { id: m.projectId });
    const t = await r.get("tasks", { id: m.taskId });
    if (!p || !t || !nightOn(p.settings) || p.runsPaused) continue;
    // A stopped mission picks up again only on a ticket still free: Ready, or In progress held by nobody live (no lease,
    // a lapsed one, or the lease of one of this mission's own runs that ended).
    const free = t.status === ST.ready || (t.status === ST.inProgress && (await heldByNobodyLive(db, m, t, now)));
    if (!free) continue;
    const value = valueOf(t);
    const estimate = (await attemptEstimate(db, p.id, now)).tokens;
    out.push({ mission: m, project: p, value, estimate, score: scoreOf(value, estimate) });
  }
  return out.sort((a, b) => b.score - a.score || a.mission.createdAt.getTime() - b.mission.createdAt.getTime());
}

export type NightTick = { stepped: number; created: number; started: string | null };

let chain: Promise<unknown> = Promise.resolve();
/** One pass at a time in this process: two ticks never step the same mission at once. */
export function nightTick(db: Db, now = new Date()): Promise<NightTick> {
  const run = chain.then(() => tick(db, now));
  chain = run.catch(() => undefined);
  return run;
}

async function tick(db: Db, now: Date): Promise<NightTick> {
  const out: NightTick = { stepped: 0, created: 0, started: null };
  const r = readerOf(db);
  const projects = (await r.find("projects")).filter((p) => nightOn(p.settings));
  const active = await r.find("nightMissions", { state: ACTIVE_MISSION });
  // A project whose share went back to 0 still lets its active missions reach their boundary, where they stop.
  if (!projects.length && !active.length) return out;
  const boundary = (p: Project) => nightStop(db, p, now);
  for (const m of active) {
    await stepMission(db, m, boundary, now);
    out.stepped += 1;
  }
  for (const p of projects) {
    if (p.runsPaused || !isNight(p.settings, now)) continue;
    const taken = new Set((await r.find("nightMissions", { projectId: p.id })).filter((m) => m.state !== "passed").map((m) => m.taskId));
    for (const t of await r.find("tasks", { projectId: p.id, kind: "ticket", status: ST.ready })) {
      if (taken.has(t.id) || !(await eligible(db, p, t, now))) continue;
      await createMission(db, p, t, now);
      out.created += 1;
    }
  }
  if ((await r.count("nightMissions", { state: ACTIVE_MISSION })) >= NIGHT_PARALLEL) return out;
  for (const c of await candidates(db, now)) {
    if (await nightStop(db, c.project, now)) continue;
    const m = await startMission(db, c.mission, now);
    if (ACTIVE_MISSION.includes(m.state)) {
      out.started = m.id;
      break;
    }
  }
  return out;
}

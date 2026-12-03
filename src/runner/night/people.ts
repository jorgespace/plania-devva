// PLA-I3-19 (usuarios simulados, docs/maintenance.md): simulated users walk the product's test copy on nights with plan
// left over. From the heartbeat, every minute, after the night's own tick (src/runner/night/index.ts):
//   planLeftOver   the night scheduler's report for one project: plan is left over only at night, with the project's
//                  share not used up, the window neither at its limit nor unknown (nightStop: the same reading missions
//                  use), and no mission that could still use the plan: none active anywhere (one at a time, company-wide)
//                  and none waiting that could start now.
//   peopleTick     where plan is left over, one simulated user at a time company-wide walks: the active user of that
//                  project that walked least recently and not in the last WALK_EVERY_MS, as one run on the verifier's
//                  seat (the verifier function, or the QA seat on the ten roles) with work key simuser:<id>. The run is
//                  tool-limited: of Plania's tools it is offered record_simulated_result only (SIMULATED_TOOLS, the
//                  runner), it never resumes a session, and it never judges as the verifier (callerOf). It walks the test
//                  copy (Máquinas' «inicio» copy, the app from the branch where accepted work lands) at a loopback
//                  address, never production: no such copy answering, no walk.
// A project with no night share, or no simulated user, sees nothing new. The plan its walks use counts against the
// project's night share (nightBudget). Nothing here lands, merges or publishes.
import type { Db } from "../../db/client.js";
import type { Project, SimulatedUser } from "../../db/schema.js";
import { copiasRead } from "../../maquinas/copias.js";
import { readerOf } from "../../store/port.js";
import { verifierAgent } from "../../world/admission.js";
import { appUrl, type Copia } from "../../../ui/src/lib/cuarto.js";
import { ACTIVE_STATUSES, SIMULATED_PREFIX, insertRun, simulatedUserOfRun } from "../queue.js";
import { candidates, nightStop } from "./index.js";
import { ACTIVE_MISSION } from "./missions.js";
import { nightOn } from "./settings.js";

export { SIMULATED_TOOLS } from "./mark.js";
export const SIMULATED_MARK = "[simulated user]";
// One walk per user per night, at most.
export const WALK_EVERY_MS = 12 * 3_600_000;
// One walk at a time, across the company.
export const PEOPLE_PARALLEL = 1;

export type LeftOver = { left: true } | { left: false; why: "off" | "day" | "share" | "window" | "unknown" | "missions" };

/** Whether the night scheduler reports plan left over for this project now. See the top of the file. */
export async function planLeftOver(db: Db, p: Project, now: Date): Promise<LeftOver> {
  if (!nightOn(p.settings)) return { left: false, why: "off" };
  const stop = await nightStop(db, p, now);
  if (stop) return { left: false, why: stop === "day" ? "day" : stop === "share" ? "share" : stop === "window" ? "window" : "unknown" };
  if ((await readerOf(db).count("nightMissions", { state: ACTIVE_MISSION })) > 0) return { left: false, why: "missions" };
  for (const c of await candidates(db, now)) if (!(await nightStop(db, c.project, now))) return { left: false, why: "missions" };
  return { left: true };
}

/** The test copy's address, when it answers on this machine (a loopback host); null otherwise. */
export async function testCopyUrl(db: Db, p: Pick<Project, "slug">): Promise<string | null> {
  const read = await copiasRead(db, p.slug).catch(() => null);
  const c = read?.copias.find((x) => x.kind === "inicio");
  return c ? appUrl(c as unknown as Copia) : null;
}

export const isLoopback = (url: string): boolean => {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
  } catch {
    return false;
  }
};

/** What the walk is told: the goal, the steps it may take, the copy, and how to report. Never more. */
export function simulatedReason(u: Pick<SimulatedUser, "goal" | "steps">, url: string, slug: string): string {
  return [
    `${SIMULATED_MARK} You are a simulated user of the product, not a builder or a judge. Walk the product's test copy at ${url} as a person would, with a browser, and try to reach this goal: "${u.goal}".`,
    "You may only take these steps:",
    ...u.steps.map((s) => `- ${s}`),
    `Change no code, file or setting, and touch nothing but that address: never production, never another site. Type no real data: invent it (example.com addresses). When you reach the goal, or cannot go on, call record_simulated_result once (project ${slug}, reached true or false, a one-line note on where it stopped) and stop.`,
  ].join("\n");
}

export type PeopleDeps = { copyUrl?: (db: Db, p: Project) => Promise<string | null> };
export type PeopleTick = { started: string | null; why: Record<string, string> };

/** One pass: at most one simulated user starts, in a project with plan left over. See the top of the file. */
export async function peopleTick(db: Db, now = new Date(), deps: PeopleDeps = {}): Promise<PeopleTick> {
  const out: PeopleTick = { started: null, why: {} };
  const r = readerOf(db);
  const users = await r.find("simulatedUsers", { state: "active" });
  if (!users.length) return out;
  const live = (await r.find("agentRuns", { status: [...ACTIVE_STATUSES] })).filter((x) => x.workKey.startsWith(SIMULATED_PREFIX));
  if (live.length >= PEOPLE_PARALLEL) {
    out.why["*"] = "walking";
    return out;
  }
  const projectIds = [...new Set(users.map((u) => u.projectId))];
  for (const pid of projectIds) {
    const p = await r.get("projects", { id: pid });
    if (!p || p.runsPaused) continue;
    const left = await planLeftOver(db, p, now);
    if (!left.left) {
      out.why[p.slug] = left.why;
      continue;
    }
    // The user that walked least recently, and not within WALK_EVERY_MS.
    const runs = (await r.find("agentRuns", { projectId: p.id })).filter((x) => x.workKey.startsWith(SIMULATED_PREFIX));
    const lastWalk = (id: string) => Math.max(0, ...runs.filter((x) => simulatedUserOfRun(x) === id).map((x) => x.queuedAt.getTime()));
    const due = users
      .filter((u) => u.projectId === p.id && now.getTime() - lastWalk(u.id) >= WALK_EVERY_MS)
      .sort((a, b) => lastWalk(a.id) - lastWalk(b.id) || a.createdAt.getTime() - b.createdAt.getTime());
    if (!due.length) {
      out.why[p.slug] = "walked";
      continue;
    }
    const url = await (deps.copyUrl ?? testCopyUrl)(db, p).catch(() => null);
    if (!url || !isLoopback(url)) {
      out.why[p.slug] = "no_copy";
      continue;
    }
    const seat = await verifierAgent(db, p.id);
    if (!seat) {
      out.why[p.slug] = "no_seat";
      continue;
    }
    const u = due[0]!;
    const q = await insertRun(db, {
      agent: seat,
      project: { id: p.id },
      role: "qa",
      taskKey: null,
      simulatedUserId: u.id,
      trigger: "event",
      reason: simulatedReason(u, url, p.slug),
      summary: "Simulated user: a walk of the test copy",
      queuedAt: now,
    });
    out.started = q.kind === "queued" ? q.run.id : q.existing.id;
    out.why[p.slug] = "started";
    break;
  }
  return out;
}

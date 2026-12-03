// PLA-I3-17 «Parar todo» (docs/screen.md): the owner's one button that stops everything, from the new screen's header.
// One press:
//   1. pauses the company (runner_settings.company_paused, the same switch Compañía's kill switch writes), so the loop
//      queues nothing, no run starts, and the automatic accept and the asking levels' landing sweep do nothing
//      (both skip while the company is paused): nothing that was not accepted lands. A delivery already accepted
//      stays accepted; the owner's own Aceptar is still his.
//   2. stops every live run of every lane (work, consulta, sketch) through the runner's stop path (stopRun: a run this
//      process supervises gets its signal chain, one another process supervises is asked through stop_requested);
//   3. ends every queued run (status stopped, with the reason), so nothing starts when the company is resumed unless
//      the loop wants it again;
//   4. stops every night mission still waiting or working (stopMission, reason owner);
//   5. asks El motor to stop every run it still holds (its containers among them), through the engine port;
//   6. lists what it stopped as facts (who, on what, in which project: names and titles, never keys or branches); the
//      words are ui/src/lib/pantalla.ts stopLines, the same the screen shows.
// A «Pensarlo mejor» use already thinking cannot be interrupted: it is listed as finishing; whatever it ends with is
// only a question for the owner. Every outside call is injectable (tests never stop a real process or container).
import type { Db } from "../db/client.js";
import type { AgentRun, NightMission } from "../db/schema.js";
import { installLanguage } from "../language.js";
import { MotorClient, motorDirOf, type MotorRun } from "../runner/engine/index.js";
import { COMPANY, loadSettings } from "../runner/limits.js";
import { stopLive, stopRun } from "../runner/runner.js";
import { stopMission } from "../runner/night/missions.js";
import { readerOf, storeOf } from "../store/port.js";
import { stopLines, type StoppedItem } from "../../ui/src/lib/pantalla.js";

/** What «Parar todo» needs from the engine: the runs it holds and a way to stop one. MotorClient fits. */
export type EnginePort = { list(): Promise<MotorRun[]>; stop(runId: string, reason: string): Promise<unknown> };

export type StopAllDeps = {
  stopRun?: (runId: string, reason: string) => boolean;
  stopLive?: (filter: () => boolean, reason: string) => number;
  engine?: EnginePort | null;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
};

export const STOP_ALL_REASON = "Parar todo";
const LIVE = ["starting", "running"];

export type StopAllOut = { paused: true; already: boolean; stopped: StoppedItem[]; lines: string[]; engine: "asked" | "absent" | "unreachable" };

export async function stopEverything(db: Db, deps: StopAllDeps = {}): Promise<StopAllOut> {
  const now = deps.now?.() ?? new Date();
  const r = readerOf(db);
  const wasPaused = (await loadSettings(db)).companyPaused;

  // 1. The company switch first, so nothing new starts while the rest is stopped.
  await storeOf(db).write(COMPANY, {}, (uow) => uow.update("runnerSettings", { id: 1 }, wasPaused ? { companyPaused: true, updatedAt: uow.now } : { companyPaused: true, companyPausedAt: uow.now, updatedAt: uow.now }));

  const runs = (await r.find("agentRuns", { status: ["queued", ...LIVE] })) as AgentRun[];
  const names = await namesOf(db, runs);
  const stopped: StoppedItem[] = [];

  // 2. Live runs, every lane.
  const stop = deps.stopRun ?? stopRun;
  for (const run of runs.filter((x) => LIVE.includes(x.status))) {
    stop(run.id, STOP_ALL_REASON);
    stopped.push({ kind: "run", ...names(run) });
  }
  // Anything this process supervises that no row named (a run between its row and its start).
  (deps.stopLive ?? ((f, reason) => stopLive(f, reason)))(() => true, STOP_ALL_REASON);

  // 3. Queued runs end here.
  const queued = runs.filter((x) => x.status === "queued");
  if (queued.length) {
    await storeOf(db).write(COMPANY, {}, async (uow) => {
      for (const run of queued) await uow.update("agentRuns", { id: run.id, status: "queued" }, { status: "stopped", stopReason: STOP_ALL_REASON, endedAt: uow.now });
    });
    for (const run of queued) stopped.push({ kind: "queued", ...names(run) });
  }

  // 4. Night missions still waiting or working.
  const missions = (await r.find("nightMissions", { state: ["waiting", "working", "verifying"] })) as NightMission[];
  for (const m of missions) {
    await stopMission(db, m, now);
    const t = await r.get("tasks", { id: m.taskId });
    const p = await r.get("projects", { id: m.projectId });
    stopped.push({ kind: "mission", what: t?.title ?? "", project: p?.title ?? "" });
  }

  // 5. El motor: every run it still holds, containers among them.
  let engineState: StopAllOut["engine"] = "absent";
  const env = deps.env ?? process.env;
  const engine = deps.engine !== undefined ? deps.engine : motorDirOf(env) ? new MotorClient(motorDirOf(env)!) : null;
  if (engine) {
    try {
      const held = (await engine.list()).filter((x) => x.state !== "exited");
      engineState = "asked";
      for (const x of held) {
        await engine.stop(x.run_id, STOP_ALL_REASON).catch(() => undefined);
        if (x.container) stopped.push({ kind: "container", name: x.container });
      }
    } catch {
      engineState = "unreachable";
    }
  }

  // 6. «Pensarlo mejor» uses already thinking finish their step; nothing they end with lands.
  for (const d of await r.find("deliberations", { status: "running" })) {
    const t = await r.get("tasks", { id: d.taskId });
    const p = await r.get("projects", { id: d.projectId });
    stopped.push({ kind: "finishing", what: t?.title ?? "", project: p?.title ?? "" });
  }

  const already = wasPaused && !stopped.some((x) => x.kind !== "finishing");
  return { paused: true, already, stopped, lines: stopLines({ stopped }, installLanguage(env)), engine: engineState };
}

// Who (the agent's display name) and on what (the ticket's title), for each run; never its key or branch.
async function namesOf(db: Db, runs: AgentRun[]): Promise<(run: AgentRun) => { who: string | null; what: string | null; project: string }> {
  const r = readerOf(db);
  const agents = new Map((await r.find("agents", { id: [...new Set(runs.map((x) => x.agentId))] })).map((a) => [a.id, a.name]));
  const projects = new Map((await r.find("projects", { id: [...new Set(runs.map((x) => x.projectId))] })).map((p) => [p.id, p]));
  const titles = new Map<string, string>();
  for (const run of runs) {
    if (!run.taskKey) continue;
    const t = await r.get("tasks", { projectId: run.projectId, key: run.taskKey });
    if (t) titles.set(`${run.projectId}:${run.taskKey}`, t.title);
  }
  return (run) => ({
    who: agents.get(run.agentId) ?? null,
    what: run.taskKey ? (titles.get(`${run.projectId}:${run.taskKey}`) ?? null) : null,
    project: projects.get(run.projectId)?.title ?? "",
  });
}

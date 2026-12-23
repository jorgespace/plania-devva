// PLA-I86-11 (fork PLA-I3-17) «Parar todo» (docs/screen.md): the owner's one button that stops everything, from the new
// screen's header. One press:
//   1. pauses the company (runner_settings.company_paused, the same switch Compañía's kill switch writes), so the loop
//      queues nothing, no run starts, and the automatic accept and the asking levels' landing sweep do nothing
//      (both skip while the company is paused): nothing that was not accepted lands. An already paused company keeps
//      the time it was paused at. A delivery already accepted stays accepted; the owner's own Aceptar is still his.
//   2. stops every live run of every lane (work, consulta, sketch) through the runner's stop path (stopRun: a run this
//      process supervises gets its signal chain, one another process supervises is asked through stop_requested);
//   3. ends every queued run (status stopped, with the reason), so nothing starts when the company is resumed unless
//      the loop wants it again;
//   4. ends every «Pensarlo mejor» use still queued or running (src/runner/deliberate/use.ts stopUses) and stops its
//      thinking runs: the use fails with reason «stopped» and shows nothing. «Reanudar» restarts neither;
//   5. asks El motor, when one is set up, to stop every run it still holds (its containers among them), through the
//      engine port. They are not listed apart: each belongs to a run already named above;
//   6. lists what it stopped as facts (who, on what, in which project: names and titles, never keys or branches); the
//      words are ui/src/lib/pantalla.ts stopLines, the same the screen shows.
// The app copies Plania started for
// the world and sketches are not shut here: whether they should be is the owner's open question on the
// mockup (PLA-I86-6); the safe default is to leave them to their own teardowns. Every outside call is injectable
// (tests never stop a real process).
import type { Db } from "../db/client.js";
import type { AgentRun } from "../db/schema.js";
import { installLanguage } from "../language.js";
import { MotorClient, motorDirOf, type MotorRun } from "../runner/engine/index.js";
import { COMPANY, loadSettings, writeVia } from "../runner/limits.js";
import { stopLive, stopRun } from "../runner/runner.js";
import { stopUses } from "../runner/deliberate/use.js";
import { readerOf } from "../store/port.js";
import { stopLines, type StoppedItem } from "../../ui/src/lib/pantalla.js";

/** What «Parar todo» needs from the engine: the runs it holds and a way to stop one. MotorClient fits. */
export type EnginePort = { list(): Promise<MotorRun[]>; stop(runId: string, reason: string): Promise<unknown> };

export type StopAllDeps = {
  engine?: EnginePort | null;
  stopRun?: (runId: string, reason: string) => boolean;
  stopLive?: (filter: () => boolean, reason: string) => number;
  /** PLA-I86-5's «Pensarlo mejor»: end every use still queued or running and say which. Default stopUses. */
  thinking?: (db: Db) => Promise<{ what: string; project: string }[]>;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
};

export const STOP_ALL_REASON = "Parar todo";
const LIVE = ["starting", "running"];

export type StopAllOut = { paused: true; already: boolean; stopped: StoppedItem[]; lines: string[]; /** Only with El motor set up: whether it answered. */ engine?: "asked" | "unreachable" };

export async function stopEverything(db: Db, deps: StopAllDeps = {}): Promise<StopAllOut> {
  const now = deps.now?.() ?? new Date();
  const wasPaused = (await loadSettings(db)).companyPaused;

  // 1. The company switch first, so nothing new starts while the rest is stopped.
  await writeVia(db, (uow) => uow.update("runnerSettings", { id: 1 }, wasPaused ? { companyPaused: true, updatedAt: uow.now } : { companyPaused: true, companyPausedAt: now, updatedAt: uow.now }), COMPANY);

  const runs = await readerOf(db).find("agentRuns", { status: ["queued", ...LIVE] });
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

  // 3. Queued runs end here, in one write; a run that started meanwhile is left to step 2's stop.
  const queued = runs.filter((x) => x.status === "queued");
  if (queued.length) {
    const ended = await writeVia(db, (uow) => uow.update("agentRuns", { id: queued.map((x) => x.id), status: "queued" }, { status: "stopped", stopReason: STOP_ALL_REASON, endedAt: now }), COMPANY);
    const gone = new Set(ended.map((x) => x.id));
    for (const run of queued) if (gone.has(run.id)) stopped.push({ kind: "queued", ...names(run) });
  }

  // 4. «Pensarlo mejor» (PLA-I86-5): every open use ends stopped, its thinking runs too; nothing half-judged is shown.
  for (const t of await (deps.thinking ?? stopUses)(db)) stopped.push({ kind: "thinking", ...t });

  // 5. El motor: every run it still holds, containers among them.
  let engineState: StopAllOut["engine"];
  const env = deps.env ?? process.env;
  const engine = deps.engine !== undefined ? deps.engine : motorDirOf(env) ? new MotorClient(motorDirOf(env)!) : null;
  if (engine) {
    try {
      const held = (await engine.list()).filter((x) => x.state !== "exited");
      engineState = "asked";
      for (const x of held) await engine.stop(x.run_id, STOP_ALL_REASON).catch(() => undefined);
    } catch {
      engineState = "unreachable";
    }
  }

  const already = wasPaused && stopped.length === 0;
  return { paused: true, already, stopped, lines: stopLines({ stopped }, installLanguage(env)), ...(engineState ? { engine: engineState } : {}) };
}

// Who (the agent's display name) and on what (the ticket's title), for each run; never its key or branch.
async function namesOf(db: Db, runs: AgentRun[]): Promise<(run: AgentRun) => { who: string | null; what: string | null; project: string }> {
  const agentIds = [...new Set(runs.map((x) => x.agentId))];
  const projectIds = [...new Set(runs.map((x) => x.projectId))];
  const r = readerOf(db);
  const names = new Map(agentIds.length ? (await r.find("agents", { id: agentIds })).map((a) => [a.id, a.name]) : []);
  const titles = new Map(projectIds.length ? (await r.find("projects", { id: projectIds })).map((p) => [p.id, p.title]) : []);
  const keys = [...new Set(runs.map((x) => x.taskKey).filter((k): k is string => !!k))];
  const tickets = new Map(
    keys.length && projectIds.length
      ? (await r.find("tasks", { projectId: projectIds, key: keys })).map((t) => [`${t.projectId}:${t.key}`, t.title])
      : [],
  );
  return (run) => ({
    who: names.get(run.agentId) ?? null,
    what: run.taskKey ? (tickets.get(`${run.projectId}:${run.taskKey}`) ?? null) : null,
    project: titles.get(run.projectId) ?? "",
  });
}

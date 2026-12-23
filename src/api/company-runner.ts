// PLA-I60-5: what Motores shows about «a la vez» for one project, read-only.
//   limits   the project's «Agentes a la vez», «Preguntas a la vez», «Por agente» (projects.settings.runner)
//   live     runs live now in its work lane and its question lane
//   ceiling  the company's «Tope de la máquina», runs live on the whole Mac (other projects included), slots reserved
//            (the Morning brief) and this worker's capacity («memoria para ~N»)
//   plan     the last 5-hour reading, the guard, and the plan weight per run, so the screen can show what the
//            queued runs that fit would add (the same weights admission uses, src/runner/admission.ts)
//   queue    every queued run of the project with its seat, title and why it waits (held_code + detail)
//   seats    per seat: its own «a la vez» (null: del piso), what it runs now and how many of its runs wait
//   PLA-I3-13: a sketch run («Borrador») shows with kind "borrador" in the queue and in sketches (the live ones), and
//   live counts them apart: they take none of the project's «a la vez» nor a seat's
import type { Db } from "../db/client.js";
import type { AgentRun, Project } from "../db/schema.js";
import { effectiveLimits, livePidsOn, machineRoom, maxSwapPctOf, planWeight, readMachine, seatCapIn, workerCapacity, workerId, type MachineFacts, type MachineRoom } from "../runner/admission.js";
import { worktreeRoot } from "../runner/worktree.js";
import { lastReading, loadSettings, planView } from "../runner/limits.js";
import { resolveMotor } from "../runner/motor.js";
import { readerOf } from "../store/port.js";
import { gt } from "../store/types.js";

export type RunnerLive = { run_id: string; ticket: string | null; title: string | null; kind: "ticket" | "idea" | "pregunta" | "general" | "borrador"; since: string | null; model: string | null; effort: string | null };
export type RunnerQueued = {
  run_id: string;
  agent: string;
  lane: "work" | "consulta" | "sketch";
  ticket: string | null;
  title: string | null;
  kind: RunnerLive["kind"];
  waited_min: number;
  held_code: string | null;
  held_detail: Record<string, unknown> | null;
  weight: number;
};
export type RunnerSeat = { agent: string; max_parallel: number | null; cap: number; live: RunnerLive[]; queued: number };
export type RunnerView = {
  limits: { max_concurrent: number; consulta_slots: number; max_per_agent: number; serialize_areas: boolean };
  // PLA-I82-19: total is every live run of the project (team or company seat, adopted after a restart included).
  live: { work: number; consulta: number; total: number; sketch: number };
  ceiling: { max: number; live: number; live_other_projects: number; reserved: number; capacity: number };
  plan: { pct: number | null; read_at: string | null; guard: number; state: string; override: boolean; est_pct: number; live_weight: number };
  queue: RunnerQueued[];
  // PLA-I86-3: the project's live sketch runs («Borrador»); they take none of the project's «a la vez» nor a seat's.
  sketches: RunnerLive[];
  seats: RunnerSeat[];
  // PLA-I82-1: how many runs this machine holds now and its floors (null: not read, e.g. in tests).
  machine: MachineRoom | null;
};

const kindOf = (lane: string, taskKind: string | null, key: string | null): RunnerLive["kind"] => (lane === "sketch" ? "borrador" : lane === "consulta" ? "pregunta" : !key ? "general" : taskKind === "idea" ? "idea" : "ticket");

export async function runnerView(
  db: Db,
  p: Pick<Project, "id" | "settings">,
  now = new Date(),
  opts: { machine?: () => Promise<MachineFacts | null>; env?: NodeJS.ProcessEnv } = {},
): Promise<RunnerView> {
  const env = opts.env ?? process.env;
  const settings = await loadSettings(db);
  const limits = effectiveLimits(p.settings); // PLA-I89-4: what admission applies, lanes included
  const r = readerOf(db);
  // The project's active runs, oldest first, each with its seat (a run whose agent is gone is left out) and its
  // ticket's title and kind when it has one.
  const active = await r.find("agentRuns", { projectId: p.id, status: ["queued", "starting", "running"] }, { orderBy: [{ column: "queuedAt" }] });
  const agentById = new Map((active.length ? await r.find("agents", { id: [...new Set(active.map((x) => x.agentId))] }) : []).map((a) => [a.id, a]));
  const keys = [...new Set(active.map((x) => x.taskKey).filter((k): k is string => !!k))];
  const taskByKey = new Map((keys.length ? await r.find("tasks", { projectId: p.id, key: keys }) : []).map((t) => [t.key, t]));
  const rows = active.flatMap((run: AgentRun) => {
    const a = agentById.get(run.agentId);
    const t = run.taskKey ? taskByKey.get(run.taskKey) : undefined;
    return a ? [{ run, slug: a.slug, agentProject: a.projectId, maxParallel: a.maxParallel, title: t?.title ?? null, taskKind: t?.kind ?? null }] : [];
  });
  const live = await r.find("agentRuns", { status: ["starting", "running"] });
  const all = { n: live.length, here: live.filter((x) => x.projectId === p.id).length };
  const reserved = (await r.find("runnerReservations", { expiresAt: gt(new Date()) })).reduce((a, x) => a + x.slots, 0);
  const reading = await lastReading(db);
  const view = planView(reading, settings.planGuardPct, now, settings.guardOverride);
  const liveRows = rows.filter((x) => x.run.status !== "queued");
  const liveWeight = liveRows.filter((x) => !reading || (x.run.startedAt && x.run.startedAt >= reading.at)).reduce((a, x) => a + (x.run.planWeight ?? 0), 0);

  const team = await r.find("agents", { projectId: p.id });
  const weightOf = (agentId: string, lane: string) => {
    const a = team.find((x) => x.id === agentId);
    const m = resolveMotor({
      consulta: lane === "consulta",
      sketch: lane === "sketch",
      seat: { model: a?.motorModel ?? null, effort: a?.motorEffort ?? null, consultaModel: a?.consultaModel ?? null, consultaEffort: a?.consultaEffort ?? null },
      company: { model: settings.defaultModel, effort: settings.defaultEffort },
    });
    return planWeight(m.model, m.effort, settings.estPctPerRun);
  };
  const seats: RunnerSeat[] = team.map((a) => ({
    agent: a.slug,
    max_parallel: a.maxParallel,
    cap: seatCapIn(a, p.settings),
    live: liveRows
      .filter((x) => x.run.agentId === a.id && x.run.lane === "work")
      .map((x) => ({
        run_id: x.run.id,
        ticket: x.run.taskKey,
        title: x.title ?? null,
        kind: kindOf(x.run.lane, x.taskKind, x.run.taskKey),
        since: x.run.startedAt?.toISOString() ?? null,
        model: x.run.requestedModel,
        effort: x.run.requestedEffort,
      })),
    queued: rows.filter((x) => x.run.agentId === a.id && x.run.status === "queued" && x.run.lane === "work").length,
  }));
  // PLA-I82-1 follow-up: a run's share is measured from this worker's live runs, as admission does.
  const facts = await (opts.machine ?? (async () => readMachine(worktreeRoot(env), env, await livePidsOn(db, workerId(env)))))().catch(() => null);
  const capacity = workerCapacity(env);
  const minFreeMb = env.PLANIA_MIN_FREE_MB !== undefined ? Number(env.PLANIA_MIN_FREE_MB) : settings.minFreeMb;
  return {
    limits: { max_concurrent: limits.maxConcurrent, consulta_slots: limits.consultaSlots, max_per_agent: limits.maxPerAgent, serialize_areas: limits.serializeAreas },
    live: { work: liveRows.filter((r) => r.run.lane === "work" && r.agentProject).length, consulta: liveRows.filter((r) => r.run.lane === "consulta").length, total: liveRows.length, sketch: liveRows.filter((r) => r.run.lane === "sketch").length },
    ceiling: { max: settings.maxConcurrent, live: all.n, live_other_projects: all.n - all.here, reserved, capacity },
    plan: { pct: view.five_hour_pct, read_at: view.read_at, guard: view.guard_pct, state: view.state, override: view.override, est_pct: settings.estPctPerRun, live_weight: Math.round(liveWeight * 100) / 100 },
    queue: rows
      .filter((x) => x.run.status === "queued")
      .map((x) => ({
        run_id: x.run.id,
        agent: x.slug,
        lane: x.run.lane,
        ticket: x.run.taskKey,
        title: x.run.lane === "consulta" ? null : (x.title ?? null),
        kind: kindOf(x.run.lane, x.taskKind, x.run.taskKey),
        waited_min: Math.max(0, Math.round((now.getTime() - x.run.queuedAt.getTime()) / 60_000)),
        held_code: x.run.heldCode,
        held_detail: (x.run.heldDetail as Record<string, unknown> | null) ?? null,
        weight: weightOf(x.run.agentId, x.run.lane),
      })),
    seats,
    sketches: liveRows
      .filter((r) => r.run.lane === "sketch")
      .map((r) => ({ run_id: r.run.id, ticket: null, title: null, kind: "borrador" as const, since: r.run.startedAt?.toISOString() ?? null, model: r.run.requestedModel, effort: r.run.requestedEffort })),
    machine: facts ? machineRoom(facts, all.n, capacity, minFreeMb, settings.minFreeDiskGb, maxSwapPctOf(env)) : null,
  };
}

// The question text for queued question runs (the screen shows the question, not the run).
export async function projectOf(db: Db, slug: string): Promise<Project | null> {
  return (await readerOf(db).get("projects", { slug })) ?? null;
}

// get_project's runner field: the limits and what is live, without the queue or the seats.
export async function runnerOfProject(db: Db, p: Pick<Project, "id" | "settings">): Promise<{ limits: RunnerView["limits"]; live: RunnerView["live"] }> {
  const v = await runnerView(db, p);
  return { limits: v.limits, live: v.live };
}

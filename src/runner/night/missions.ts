// PLA-I3-14 (El turno de noche): a mission is one approved change worked against its hidden scenarios. Its cycle is
// orchestrated here, in code, never by a prompt, with the runs and seats that exist (insertRun queues every run and
// admission starts it as any other; nothing here starts a process):
//
//   attempt n:  a worker run (the Taller seat, or the worker function) builds the change from a clean context;
//               then a verifier run that never saw the build (the verifier function, or QA on the ten roles) runs
//               every hidden scenario on the old and the new version and records the results;
//   passed:     every approved behaviour has a proof (src/world/records.ts): one more fresh worker run opens the pull
//               request and finishes the ticket. Landing is the levels' path or the owner's Aceptar, never this code;
//   failing:    the next attempt is a NEW worker run (no resume of the earlier session, src/runner/runner.ts reads the
//               mark) told only the ticket, the behaviours and which of them the verifier left failing, in the owner's
//               words; never a scenario's steps, check or output;
//   failed:     the budget ended (attempts or plan) or it cannot go on: nothing lands, the branch and every record stay
//               as they are, and exactly one card reaches the owner.
//
// Between any two runs is a boundary: when the night ends, the week's share is used, the window is at its limit or
// the owner stops it, the mission stops there (stopped) and no run starts. A stopped mission is picked again on a later
// night unless the owner stopped it or its ticket moved on.
import type { Db } from "../../db/client.js";
import type { NightAttempt, NightMission, NightMissionState, Project, Task } from "../../db/schema.js";
import { bus } from "../../events.js";
import { ask } from "../../mcp/questions.js";
import { technicalTerms } from "../../mcp/ask-guard.js";
import type { Ctx } from "../../mcp/tx.js";
import { ST } from "../../state/status.js";
import { readerOf } from "../../store/port.js";
import { gte } from "../../store/types.js";
import { listBehaviours } from "../../world/records.js";
import { worldOn } from "../../world/settings.js";
import { verifierAgent } from "../../world/admission.js";
import { defineWords, say } from "../../words.js";
import { serviceAgent } from "../events.js";
import { roleOf, writeVia } from "../limits.js";
import { ACTIVE_STATUSES, insertRun } from "../queue.js";
import { MISSION_MARK } from "./mark.js";
import { nightOf } from "./settings.js";

// The actor of every write the night shift makes, and of the card it raises.
// The system actor (SYSTEM_ACTOR in src/mcp/tx.ts) with a session of its own; spelled out, not spread, because the
// heartbeat loads this module before tx.ts has finished loading.
export const NIGHT_ACTOR = { agent: "plania", session_id: "plania-night" };
const nightCtx: Ctx = { actor: NIGHT_ACTOR, system: true, tool: "night.mission" };

export const ACTIVE_MISSION: NightMissionState[] = ["working", "verifying"];
// Why a mission ended (passed, failed) or stopped.
export const END_REASONS = {
  passed: ["proven"],
  failed: ["attempts", "plan", "no_seat", "world_off", "no_behaviours"],
  stopped: ["day", "share", "window", "unknown", "held", "owner", "moved_on"],
} as const;
export type EndReason = (typeof END_REASONS)[keyof typeof END_REASONS][number];
// A stop the next night may pick up again; the owner's stop and a ticket that moved on are final.
export const RESUMABLE_STOPS: EndReason[] = ["day", "share", "window", "unknown", "held"];
const CODE_WORK = ["code", "bug", "debt"];

// ---- What the runs are told (English: the runs read it)

export function workerReason(m: Pick<NightMission, "id" | "budgetAttempts">, n: number, failing: string[]): string {
  const head = `${MISSION_MARK} ${m.id} attempt ${n} of ${m.budgetAttempts}: build this ticket from a clean session to the behaviours the owner approved (list_behaviours).`;
  const left = failing.length
    ? ` A verifier that never saw your build ran the hidden scenarios after the last attempt; these behaviours still fail, in the owner's words: ${failing.map((f) => `"${f}"`).join("; ")}. Make them true as he describes them.`
    : "";
  return `${head}${left} Commit and push your branch. Do not merge, release, deploy or publish anything; Plania decides what lands.`;
}

export const verifierReason = (m: Pick<NightMission, "id">, n: number): string =>
  `${MISSION_MARK} ${m.id} attempt ${n}, verification: you did not build this change. Run every hidden scenario of this ticket on the old and the new version (open_world) and record each result with record_scenario_result; judge it only by the scenarios.`;

export const deliveryReason = (m: Pick<NightMission, "id">): string =>
  `${MISSION_MARK} ${m.id} delivery: every behaviour the owner approved now has a passing proof. Open the pull request if there is none and finish the ticket (In review). Change no code. Do not merge, release, deploy or publish anything.`;

// ---- The owner's card (plain Spanish; no ticket key, branch or command)

export const NIGHT_WORDS = defineWords({
  es: {
    card: (title: string, tries: number, why: string, failing: string[]) =>
      [
        `El turno de noche trabajó «${title}» ${tries === 1 ? "una vez" : `${tries} veces`} y no lo logró: ${why}.`,
        failing.length ? `Sigue fallando: ${failing.map((f) => `«${f}»`).join("; ")}.` : "",
        "No entró nada y lo hecho quedó guardado tal como estaba.",
        "Puedes aclarar lo que pediste, probarlo tú en la copia de prueba, o dejarlo para el día.",
      ]
        .filter(Boolean)
        .join(" "),
    why: {
      attempts: "se acabaron los intentos que le diste",
      plan: "se acabó la parte del plan que le diste",
      no_seat: "no hay quien construya o compruebe en el proyecto",
      world_off: "la copia de prueba se apagó",
      no_behaviours: "ya no tiene comportamientos aprobados",
    } as Record<string, string>,
  },
  en: {
    card: (title: string, tries: number, why: string, failing: string[]) =>
      [
        `The night shift worked on “${title}” ${tries === 1 ? "once" : `${tries} times`} and did not get there: ${why}.`,
        failing.length ? `Still failing: ${failing.map((f) => `“${f}”`).join("; ")}.` : "",
        "Nothing went in and what was done is kept as it was.",
        "You can make what you asked clearer, try it yourself in the test copy, or leave it for the day.",
      ]
        .filter(Boolean)
        .join(" "),
    why: {
      attempts: "the attempts you gave it ran out",
      plan: "the share of the plan you gave it ran out",
      no_seat: "nobody in the project builds or checks",
      world_off: "the test copy was turned off",
      no_behaviours: "it has no approved behaviours any more",
    } as Record<string, string>,
  },
});

// ---- Reads

const used = (r: { inputTokens: number; outputTokens: number }): number => Number(r.inputTokens) + Number(r.outputTokens);
const ENDED = ["ok", "fail", "stopped", "skipped"];
const nowIso = (d: Date) => d.toISOString();

/** The approved behaviours and the ones not proven yet, in the owner's words (a worker's view: never a step). */
export async function behaviourStand(db: Db, slug: string, key: string): Promise<{ approved: number; failing: string[] }> {
  const read = await listBehaviours(db, { project: slug, key }, { kind: "worker" });
  const approved = read.behaviours.filter((b) => b.state === "approved");
  return { approved: approved.length, failing: approved.filter((b) => b.status !== "proven").map((b) => b.text) };
}

/** A ticket a mission may take: a code ticket, Ready and free, the world on, every approved behaviour with a hidden
 *  scenario and at least one not proven yet. */
export async function eligible(db: Db, p: Project, t: Task, now: Date): Promise<boolean> {
  if (t.kind !== "ticket" || t.status !== ST.ready || !CODE_WORK.includes(t.workType ?? "code") || !worldOn(p.settings)) return false;
  if (t.leaseUntil && t.leaseUntil.getTime() > now.getTime()) return false;
  const r = readerOf(db);
  if ((await r.find("taskBlockers", { taskId: t.id })).length) {
    const blockers = await r.find("tasks", { id: (await r.find("taskBlockers", { taskId: t.id })).map((b) => b.blockerId) });
    if (blockers.some((b) => ![ST.merged, ST.released, ST.done].includes(b.status as never))) return false;
  }
  const approved = await r.find("behaviours", { taskId: t.id, state: "approved" });
  if (!approved.length) return false;
  const written = new Set((await r.find("scenarios", { taskId: t.id })).map((s) => s.behaviourId));
  if (approved.some((b) => !written.has(b.id))) return false;
  return (await behaviourStand(db, p.slug, t.key)).failing.length > 0;
}

// ---- Writes

async function writeMission(db: Db, m: NightMission, patch: Partial<NightMission>, now: Date): Promise<NightMission> {
  const next = await writeVia(
    db,
    async (uow) => {
      const [row] = await uow.update("nightMissions", { id: m.id }, { ...patch, updatedAt: now } as never);
      if (patch.state && patch.state !== m.state) {
        await uow.insert("events", {
          projectId: m.projectId,
          taskId: m.taskId,
          taskKey: m.taskKey,
          type: "night.mission",
          actor: NIGHT_ACTOR,
          payload: { mission_id: m.id, from: m.state, to: patch.state, reason: patch.endReason ?? null, attempts: (patch.attempts ?? m.attempts).length },
        });
      }
      return row as NightMission;
    },
    m.projectId,
  );
  const p = await readerOf(db).get("projects", { id: m.projectId });
  if (p) bus.publish({ type: "task", project: p.slug, key: m.taskKey });
  return next;
}

/** Makes a waiting mission for a ticket, with the project's budget. */
export async function createMission(db: Db, p: Project, t: Task, now: Date): Promise<NightMission> {
  const n = nightOf(p.settings);
  return writeVia(
    db,
    async (uow) => {
      const m = await uow.insert("nightMissions", { projectId: p.id, taskId: t.id, taskKey: t.key, state: "waiting", budgetAttempts: n.attempts, budgetTokens: n.plan_tokens, createdAt: now, updatedAt: now });
      await uow.insert("events", { projectId: p.id, taskId: t.id, taskKey: t.key, type: "night.mission", actor: NIGHT_ACTOR, payload: { mission_id: m.id, from: null, to: "waiting", reason: null, attempts: 0 } });
      return m;
    },
    p.id,
  );
}

type Queued = { id: string } | "busy" | "no_seat";

async function queueRun(db: Db, p: Project, m: NightMission, who: "worker" | "verifier", reason: string, summary: string, now: Date): Promise<Queued> {
  const agent = who === "worker" ? await serviceAgent(db, "taller", { id: p.id, slug: p.slug }) : await verifierAgent(db, p.id);
  if (!agent) return "no_seat";
  const out = await insertRun(db, { agent, project: { id: p.id }, role: roleOf(agent) ?? (who === "worker" ? "taller" : "qa"), taskKey: m.taskKey, trigger: who === "worker" ? "event" : "qa", reason, summary, queuedAt: now });
  if (out.kind === "queued") return { id: out.run.id };
  // A queued run on the same work took the mission's reason (and its mark) when it coalesced: it starts clean, as the
  // mission's. A run already live is not the mission's: wait for its end.
  return out.existing.status === "queued" ? { id: out.existing.id } : "busy";
}

/** Ends a mission as failed and raises its one card. Safe to call again: a second call raises nothing. */
export async function failMission(db: Db, m: NightMission, reason: EndReason, failing: string[], now: Date): Promise<NightMission> {
  const cur = (await readerOf(db).get("nightMissions", { id: m.id })) ?? m;
  const ended = cur.state === "failed" ? cur : await writeMission(db, cur, { state: "failed", endReason: reason, endedAt: now }, now);
  await raiseCard(db, ended, failing);
  return (await readerOf(db).get("nightMissions", { id: m.id })) ?? ended;
}

// One card per failed mission: the mission row keeps the question's id; a card already asked by the night shift on the
// ticket since the mission ended (a crash between the ask and that write) is adopted instead of asked again.
async function raiseCard(db: Db, m: NightMission, failing: string[]): Promise<void> {
  if (m.state !== "failed" || m.cardQuestionId) return;
  const r = readerOf(db);
  const p = await r.get("projects", { id: m.projectId });
  const t = await r.get("tasks", { id: m.taskId });
  if (!p || !t) return;
  const since = m.endedAt ?? m.updatedAt;
  const earlier = (await r.find("questions", { taskId: t.id, askedAt: gte(since) })).find((q) => (q.askedBy as { session_id?: string })?.session_id === NIGHT_ACTOR.session_id);
  let id = earlier?.id ?? null;
  if (!id) {
    const w = say(NIGHT_WORDS);
    // The owner's words go on the card as he wrote them, unless one reads as technical (the guard would refuse it).
    const plain = failing.filter((f) => technicalTerms(f).length === 0).slice(0, 3);
    const question = w.card(t.title, m.attempts.length, w.why[m.endReason ?? ""] ?? w.why.attempts!, plain);
    const asked = (await ask(db, { project: p.slug, key: t.key, question, human_only: true, urgency: "soon" }, nightCtx).catch(() => null)) as { question_id?: string } | null;
    id = asked?.question_id ?? null;
    if (!id) id = (await r.find("questions", { taskId: t.id, askedAt: gte(since) })).find((q) => (q.askedBy as { session_id?: string })?.session_id === NIGHT_ACTOR.session_id)?.id ?? null;
  }
  if (id) await writeMission(db, m, { cardQuestionId: id }, new Date());
}

// ---- The cycle

export type Boundary = (p: Project) => Promise<EndReason | null>;

async function tokensOf(db: Db, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return (await readerOf(db).find("agentRuns", { id: ids })).reduce((n, r) => n + used(r), 0);
}

const allRuns = (attempts: NightAttempt[]) => attempts.flatMap((a) => [a.worker_run, a.verifier_run]).filter((x): x is string => !!x);

/** Starts the next attempt's worker run, or fails the mission when its budget has ended. */
async function nextAttempt(db: Db, p: Project, m: NightMission, failing: string[], now: Date): Promise<NightMission> {
  if (m.attempts.length >= m.budgetAttempts) return failMission(db, m, "attempts", failing, now);
  if (m.usedTokens >= m.budgetTokens) return failMission(db, m, "plan", failing, now);
  const n = m.attempts.length + 1;
  const q = await queueRun(db, p, m, "worker", workerReason(m, n, failing), `queued: night mission, attempt ${n}`, now);
  if (q === "no_seat") return failMission(db, m, "no_seat", failing, now);
  if (q === "busy") return m;
  const attempt: NightAttempt = { n, worker_run: q.id, verifier_run: null, outcome: null, failing: [], started_at: nowIso(now), ended_at: null };
  return writeMission(db, m, { state: "working", attempts: [...m.attempts, attempt], endReason: null, endedAt: null }, now);
}

async function queueVerifier(db: Db, p: Project, m: NightMission, now: Date): Promise<NightMission> {
  const last = m.attempts[m.attempts.length - 1]!;
  const q = await queueRun(db, p, m, "verifier", verifierReason(m, last.n), `queued: night mission, verification ${last.n}`, now);
  if (q === "no_seat") return failMission(db, m, "no_seat", [], now);
  if (q === "busy") return m;
  const attempts = m.attempts.map((a, i) => (i === m.attempts.length - 1 ? { ...a, verifier_run: q.id } : a));
  return writeMission(db, m, { state: "verifying", attempts }, now);
}

/** Starts (or picks up again) a waiting or stopped mission. The caller has checked the night's boundary. */
export async function startMission(db: Db, m: NightMission, now: Date): Promise<NightMission> {
  const r = readerOf(db);
  const p = await r.get("projects", { id: m.projectId });
  const t = await r.get("tasks", { id: m.taskId });
  if (!p || !t) return writeMission(db, m, { state: "stopped", endReason: "moved_on", endedAt: now }, now);
  if (!worldOn(p.settings)) return failMission(db, m, "world_off", [], now);
  const stand = await behaviourStand(db, p.slug, t.key);
  if (!stand.approved) return failMission(db, m, "no_behaviours", [], now);
  const last = m.attempts[m.attempts.length - 1];
  // Stopped between the build and its verification: the verification comes first.
  if (last && last.worker_run && !last.verifier_run && last.outcome == null) return queueVerifier(db, p, m, now);
  // The first attempt has no verdict yet: it is told the behaviours, not what fails.
  return nextAttempt(db, p, m, last?.failing ?? [], now);
}

/**
 * One step of an active mission (working or verifying). Does nothing while its run is queued or live. Once the run
 * ended it records the plan used and takes the next step, unless the boundary says stop.
 */
export async function stepMission(db: Db, m0: NightMission, boundary: Boundary, now: Date): Promise<NightMission> {
  const r = readerOf(db);
  let m = m0;
  const p = await r.get("projects", { id: m.projectId });
  const t = await r.get("tasks", { id: m.taskId });
  if (!p || !t || [ST.inReview, ST.merged, ST.released, ST.done, ST.wontDo].includes(t.status as never)) {
    return writeMission(db, m, { state: "stopped", endReason: "moved_on", endedAt: now }, now);
  }
  const last = m.attempts[m.attempts.length - 1];
  if (!last) return writeMission(db, m, { state: "waiting" }, now);
  const runId = m.state === "working" ? last.worker_run : last.verifier_run;
  const run = runId ? await r.get("agentRuns", { id: runId }) : null;
  if (run && (ACTIVE_STATUSES as readonly string[]).includes(run.status)) return m;
  if (run && !ENDED.includes(run.status)) return m;
  // The run ended: the plan it used counts. A ticket its worker run still holds is left as it is: an ended run's lease
  // is free to claim (PLA-198), the next worker run of the mission takes it, and while the mission works it the loop
  // and the failed-run sweep leave it alone (src/runner/loop/, src/runner/failed.ts).
  m = await writeMission(db, m, { usedTokens: await tokensOf(db, allRuns(m.attempts)) }, now);
  if (!run || run.status === "skipped") return writeMission(db, m, { state: "stopped", endReason: "held", endedAt: now }, now);
  if (!worldOn(p.settings)) return failMission(db, m, "world_off", last.failing, now);

  if (m.state === "working") {
    const stop = await boundary(p);
    if (stop) return writeMission(db, m, { state: "stopped", endReason: stop, endedAt: now }, now);
    return queueVerifier(db, p, m, now);
  }

  // Verifying: what the verifier left.
  const stand = await behaviourStand(db, p.slug, t.key);
  if (!stand.approved) return failMission(db, m, "no_behaviours", [], now);
  const passed = stand.failing.length === 0;
  const attempts = m.attempts.map((a, i) => (i === m.attempts.length - 1 ? { ...a, outcome: passed ? ("passed" as const) : ("failing" as const), failing: stand.failing, ended_at: nowIso(now) } : a));
  if (passed) {
    m = await writeMission(db, m, { state: "passed", attempts, endReason: "proven", endedAt: now }, now);
    // The delivery run, while the night allows it; otherwise the day's loop finds the Ready ticket and its worker.
    if (!(await boundary(p))) {
      const q = await queueRun(db, p, m, "worker", deliveryReason(m), "queued: night mission, delivery", now);
      if (typeof q === "object") m = await writeMission(db, m, { deliveryRunId: q.id }, now);
    }
    return m;
  }
  m = await writeMission(db, m, { attempts }, now);
  if (m.attempts.length >= m.budgetAttempts) return failMission(db, m, "attempts", stand.failing, now);
  if (m.usedTokens >= m.budgetTokens) return failMission(db, m, "plan", stand.failing, now);
  const stop = await boundary(p);
  if (stop) return writeMission(db, m, { state: "stopped", endReason: stop, endedAt: now }, now);
  return nextAttempt(db, p, m, stand.failing, now);
}

/** The owner stops a mission (the screen). It stops at its next boundary: a live run ends on its own. */
export async function stopMission(db: Db, m: NightMission, now: Date): Promise<NightMission> {
  if (!["waiting", "working", "verifying", "stopped"].includes(m.state)) return m;
  return writeMission(db, m, { state: "stopped", endReason: "owner", endedAt: now }, now);
}

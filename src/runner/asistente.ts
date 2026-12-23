// PLA-I31-2: Asistente, the chief of staff. PLA-I32-5: Asistente is a runner role now.
// - The brief (PLA-I41-6, decisions D1 and D4): the 07:00 step starts the Morning brief pipeline
//   (src/brief/schedule.ts): brief_settings.enabled and run_at, once per local date with catch-up, waiting for a
//   running build with no cutoff, and at fallback_at a facts-only brief from buildBrief(). No Asistente run writes
//   the brief any more; "Brief de hoy" is the pipeline's 0-token asistente.brief projection.
// - Every 2 hours: routine acceptance (a PO's ticket In review that the owner asked for, ops or research, with
//   every check done → Done, with a line in the project thread), the weekly proposal wake of an idle PO with
//   a goal (2-3 ideas, at most once a week), and the findings below; when they change an Asistente run is
//   queued to write them up, or the server posts them when it cannot run.
// - buildBrief() is the deterministic server summary (0 tokens) the facts-only Morning brief is made from.
// - The check, every 2 hours (one per local 2-hour slot): stuck or quiet projects (quiet = no event in
//   more than 48 h), and the same failure twice in a row on a ticket, which yields exactly one ask into Solo tú.
//   The other escalations (money, production, main, unclear direction) are judgement calls the role
//   prompt gives to Asistente's own runs, which ask through MCP; the server does not guess them.
// Every line is plain Spanish for the Compañía page. No money anywhere: tokens and percents only.
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Actor, Project } from "../db/schema.js";
import { ask } from "../mcp/questions.js";
import { writeTx, type Q } from "../mcp/tx.js";
import { storeOf, readerOf } from "../store/port.js";
import { gte } from "../store/types.js";
import { isFunctionSeat, lastReading, loadSettings, planView, roleOf, screenTz } from "./limits.js";
import { asistenteAgent, enqueueWake, eventWakesEnabled } from "./events.js";
import { projectGoal } from "./runner.js";
import { asistenteHome, companyThread, postMessage, projectThread } from "./threads.js";
import { setTask } from "../mcp/writes.js";
import { resetScheduleForTests, scheduledBrief } from "../brief/schedule.js";
import { resumeWaiting } from "../brief/plan.js";
import type { RunBriefDeps } from "../brief/pipeline.js";
import { ownerEs, ownerName } from "../owner.js";
import { screenLocale } from "../locale.js";
import { defineWords, say } from "../words.js";
import { CLOSED, ST } from "../state/status.js";
import { orderSteps } from "../mcp/order-steps.js";

// PLA-I2-10: Asistente's brief, findings, question and acceptance lines, in the install's language; the Spanish is
// unchanged.
export const ASISTENTE_WORDS = defineWords({
  es: {
    quiet: (name: string, days: number) => `${name} lleva ${days} días sin movimiento.`,
    neverMoved: (name: string) => `${name} no tiene movimiento todavía.`,
    stuck: (key: string, name: string, hours: number | null, more: number) =>
      `${key} (${name}) está atascada: ${hours != null ? `${hours} h` : "mucho"} en curso sin movimiento${more > 0 ? ` (y ${more} más)` : ""}.`,
    failedTwice: (agent: string, where: string, sig: string) => `${agent} falló dos veces igual en ${where}: ${sig}.`,
    companyPaused: "La compañía está en pausa: no arranca ninguna corrida.",
    allPaused: "Todos los proyectos están en pausa: no arranca ninguna corrida.",
    project: ["proyecto", "proyectos"] as [string, string],
    running: (count: string, names: string) => `Corren ${count}: ${names}.`,
    run: ["corrida", "corridas"] as [string, string],
    last24: (count: string, ok: number, fail: number, tokens: string) => `Últimas 24 h: ${count} (${ok} bien, ${fail} con fallo), ${tokens} tokens.`,
    routine: ["entregable de rutina", "entregables de rutina"] as [string, string],
    accepted: (count: string, keys: string) => `Acepté ${count}: ${keys}.`,
    question: ["pregunta te espera", "preguntas te esperan"] as [string, string],
    questions: (count: string) => `${count} en Solo tú.`,
    plan: (pct: number, guard: number) => `Plan: la ventana de 5 h va al ${pct} % (guardia en ${guard} %).`,
    howOn: (agent: string, key: string, summary: string) => `${agent} falló dos veces seguidas igual en ${key}: ${summary}. ¿Cómo sigo?`,
    acceptedNote: () => `Aceptado por Asistente: lo pidió ${ownerEs()} y sus checks están hechos.`,
    acceptedLine: (key: string, title: string) => `Acepté ${key}: ${title}. Lo pediste tú y sus checks están hechos.`,
    serverCheck: "Revisión del servidor:",
  },
  en: {
    quiet: (name: string, days: number) => `${name} has had no movement for ${days} days.`,
    neverMoved: (name: string) => `${name} has no movement yet.`,
    stuck: (key: string, name: string, hours: number | null, more: number) =>
      `${key} (${name}) is stuck: ${hours != null ? `${hours} h` : "a long time"} in progress with no movement${more > 0 ? ` (and ${more} more)` : ""}.`,
    failedTwice: (agent: string, where: string, sig: string) => `${agent} failed twice the same way on ${where}: ${sig}.`,
    companyPaused: "The company is paused: no run starts.",
    allPaused: "Every project is paused: no run starts.",
    project: ["project", "projects"] as [string, string],
    running: (count: string, names: string) => `${count} running: ${names}.`,
    run: ["run", "runs"] as [string, string],
    last24: (count: string, ok: number, fail: number, tokens: string) => `Last 24 h: ${count} (${ok} fine, ${fail} failed), ${tokens} tokens.`,
    routine: ["routine deliverable", "routine deliverables"] as [string, string],
    accepted: (count: string, keys: string) => `I accepted ${count}: ${keys}.`,
    question: ["question waits for you", "questions wait for you"] as [string, string],
    questions: (count: string) => `${count} in Only you.`,
    plan: (pct: number, guard: number) => `Plan: the 5 h window is at ${pct} % (guard at ${guard} %).`,
    howOn: (agent: string, key: string, summary: string) => `${agent} failed twice in a row the same way on ${key}: ${summary}. How do I go on?`,
    acceptedNote: () => `Accepted by Asistente: ${ownerName("en")} asked for it and its checks are done.`,
    acceptedLine: (key: string, title: string) => `I accepted ${key}: ${title}. You asked for it and its checks are done.`,
    serverCheck: "Server check:",
  },
});

export const CHECK_EVERY_HOURS = 2;
export const QUIET_HOURS = 48;
export const STUCK_HOURS = 24;
const HOUR = 3_600_000;

export const ASISTENTE_ACTOR: Actor = { agent: "asistente", session_id: "asistente-check" };
export const homeProjectSlug = (env: NodeJS.ProcessEnv = process.env): string => env.PLANIA_HOME_PROJECT || env.PLANIA_PROMPTS_PROJECT || "plania";

export type Brief = { lines: string[]; generated_at: string };

// ---- Clock

export function localParts(now: Date, tz = screenTz()): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

export const checkSlot = (now: Date, tz = screenTz()): string => {
  const { date, hour } = localParts(now, tz);
  return `${date}#${Math.floor(hour / CHECK_EVERY_HOURS)}`;
};

// ---- Findings

const n = (v: number) => v.toLocaleString(screenLocale());
const nameOf = (p: { slug: string; title: string }) => p.title || p.slug;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export type Findings = {
  quiet: string[];
  stuck: string[];
  repeated: Repeated[];
  // PLA-379: what each finding is about, without its day or hour count. The check compares these, so a project that
  // stays quiet, or a step that stays stuck, is reported once.
  ids: string[];
};
export type Repeated = { line: string; ask: RepeatedFailure | null; id: string; paused: boolean };

export type RepeatedFailure = { runId: string; project: string; taskKey: string; agent: string; summary: string };

// "fail: error_max_turns (40 turns, session 1a2b3c4d)" and the same with other numbers are the same failure.
export const failureSignature = (summary: string): string =>
  summary
    .replace(/,?\s*session [0-9a-z-]+/gi, "")
    .replace(/\d+ turns?/g, "N turns")
    .replace(/\s+/g, " ")
    .trim();

// The newest event of a type, anywhere.
async function latestEvent(db: Q, type: string) {
  const [row] = await readerOf(db).find("events", { type }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  return row;
}

// Quiet and stuck look only at projects the company runs (switch on): a paused project is quiet on purpose.
// PLA-379: Asistente's own events are not movement: its note about a quiet project made the project look awake, and two
// days later it was "quiet" again.
async function quietAndStuck(db: Db, now: Date): Promise<{ quiet: string[]; stuck: string[]; ids: string[] }> {
  const r = readerOf(db);
  const running = await r.find("projects", { runsPaused: false }, { orderBy: [{ column: "slug" }] });
  const quiet: string[] = [];
  const stuck: string[] = [];
  const ids: string[] = [];
  for (const p of running) {
    const last = (await r.find("events", { projectId: p.id }, { orderBy: [{ column: "id", desc: true }] })).find((e) => e.actor?.agent !== ASISTENTE_ACTOR.agent);
    const since = last ? now.getTime() - last.createdAt.getTime() : Infinity;
    if (since > QUIET_HOURS * HOUR) {
      ids.push(`quiet:${p.slug}`);
      quiet.push(last ? say(ASISTENTE_WORDS).quiet(nameOf(p), Math.floor(since / (24 * HOUR))) : say(ASISTENTE_WORDS).neverMoved(nameOf(p)));
    }
    // Each ticket In progress, by key, with its newest event.
    const tickets = await r.find("tasks", { projectId: p.id, kind: "ticket", status: ST.inProgress }, { orderBy: [{ column: "key" }] });
    const lastAt = new Map<string, Date>();
    for (const e of await r.find("events", { taskId: tickets.map((t) => t.id) })) {
      const seen = lastAt.get(e.taskId!);
      if (!seen || e.createdAt > seen) lastAt.set(e.taskId!, e.createdAt);
    }
    const rows = tickets.map((t) => ({ key: t.key, last_at: lastAt.get(t.id) ?? null }));
    const old = rows.filter((r) => !r.last_at || now.getTime() - new Date(r.last_at).getTime() > STUCK_HOURS * HOUR);
    if (old.length > 0) {
      const first = old[0]!;
      ids.push(...old.map((r) => `stuck:${p.slug}:${r.key}`));
      const hours = first.last_at ? Math.floor((now.getTime() - new Date(first.last_at).getTime()) / HOUR) : null;
      stuck.push(say(ASISTENTE_WORDS).stuck(first.key, nameOf(p), hours, old.length - 1));
    }
  }
  return { quiet, stuck, ids };
}

// The last two ended runs of one agent on one ticket both failed the same way.
async function repeatedFailures(db: Db, now: Date): Promise<Repeated[]> {
  // The week's ended runs, newest first, with their agent's slug and project (a run missing either is left out).
  const r = readerOf(db);
  const agentSlugs = new Map((await r.find("agents")).map((a) => [a.id, a.slug]));
  const projectsById = new Map((await r.find("projects")).map((p) => [p.id, p]));
  const rows = [];
  for (const run of await r.find("agentRuns", { status: ["ok", "fail", "stopped"], endedAt: gte(new Date(now.getTime() - 7 * 24 * HOUR)) }, { orderBy: [{ column: "endedAt", desc: true }] })) {
    const agent = agentSlugs.get(run.agentId);
    const p = projectsById.get(run.projectId);
    if (agent === undefined || !p) continue;
    rows.push({ id: run.id, agentId: run.agentId, agent, projectId: run.projectId, project: p.slug, projectTitle: p.title, paused: p.runsPaused, taskKey: run.taskKey, status: run.status, summary: run.summary, endedAt: run.endedAt });
  }
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.agentId}|${r.projectId}|${r.taskKey ?? ""}`;
    const list = groups.get(key) ?? [];
    if (list.length < 2) list.push(r);
    groups.set(key, list);
  }
  // PLA-340: only ended runs are read above, so a step that was retaken after its second failure still looked stuck:
  // the question moved it to Needs owner under the run that was working on it. A step has moved on when a run of that
  // agent on it is queued, starting or running, or when it was claimed after the failure ended.
  const live = await r.find("agentRuns", { status: ["queued", "starting", "running"] });
  const working = new Set(live.map((r) => `${r.agentId}|${r.projectId}|${r.taskKey ?? ""}`));
  const out: Repeated[] = [];
  for (const [key, [a, b]] of groups) {
    if (!a || !b || a.status !== "fail" || b.status !== "fail") continue;
    const sig = failureSignature(a.summary);
    if (sig !== failureSignature(b.summary)) continue;
    if (working.has(key)) continue;
    if (a.taskKey && a.endedAt) {
      const t = await r.get("tasks", { projectId: a.projectId, key: a.taskKey });
      if (t?.claimedAt && t.claimedAt.getTime() > a.endedAt.getTime()) continue;
    }
    const where = a.taskKey ? `${a.taskKey} (${a.projectTitle || a.project})` : a.projectTitle || a.project;
    out.push({
      id: `failed:${a.agent}:${a.project}:${a.taskKey ?? ""}:${sig}`,
      paused: a.paused,
      line: say(ASISTENTE_WORDS).failedTwice(a.agent, where, sig),
      ask: a.taskKey ? { runId: a.id, project: a.project, taskKey: a.taskKey, agent: a.agent, summary: sig } : null,
    });
  }
  return out;
}

export async function findings(db: Db, now: Date): Promise<Findings> {
  const { quiet, stuck, ids } = await quietAndStuck(db, now);
  const repeated = await repeatedFailures(db, now);
  return { quiet, stuck, repeated, ids: [...repeated.map((r) => r.id), ...ids] };
}

export const findingLines = (f: Findings): string[] => [...f.repeated.map((r) => r.line), ...f.stuck, ...f.quiet];

// ---- Brief

export async function buildBrief(db: Db, now: Date): Promise<string[]> {
  const settings = await loadSettings(db);
  const r = readerOf(db);
  const all = await r.find("projects", {}, { orderBy: [{ column: "slug" }] });
  const lines: string[] = [];
  const on = all.filter((p) => !p.runsPaused);
  const w = say(ASISTENTE_WORDS);
  if (settings.companyPaused) lines.push(w.companyPaused);
  else if (on.length === 0) lines.push(w.allPaused);
  else lines.push(w.running(plural(on.length, ...w.project), on.map(nameOf).join(", ")));

  // The last 24 hours of ended runs.
  const day = now.getTime() - 24 * HOUR;
  const ended = (await r.find("agentRuns", { status: ["ok", "fail", "stopped"] })).filter((run) => run.endedAt && run.endedAt.getTime() >= day);
  if (ended.length > 0) {
    const ok = ended.filter((run) => run.status === "ok").length;
    const fail = ended.filter((run) => run.status === "fail").length;
    const tokens = ended.reduce((sum, run) => sum + Number(run.tokensTotal), 0);
    lines.push(w.last24(plural(ended.length, ...w.run), ok, fail, n(tokens)));
  }

  // PLA-379: the brief speaks of active projects only.
  const found = await findings(db, now);
  lines.push(...findingLines({ ...found, repeated: found.repeated.filter((r) => !r.paused) }));

  const active = on.map((p) => p.id);
  const accepted = (await r.find("events", { projectId: active, type: "asistente.accepted", createdAt: gte(new Date(day)) }, { orderBy: [{ column: "id" }] })).map((e) => ({ key: e.taskKey }));
  if (accepted.length > 0) lines.push(w.accepted(plural(accepted.length, ...w.routine), accepted.map((a) => a.key).join(", ")));

  const open = await r.count("questions", { projectId: active, answeredAt: null });
  if (open > 0) lines.push(w.questions(plural(open, ...w.question)));

  const plan = planView(await lastReading(db), settings.planGuardPct, now, settings.guardOverride);
  if (plan.state !== "unknown" && plan.five_hour_pct != null) lines.push(w.plan(plan.five_hour_pct, plan.guard_pct));
  return lines;
}

export async function latestBrief(db: Db): Promise<Brief | null> {
  const row = await latestEvent(db, "asistente.brief");
  const p = row?.payload as { lines?: unknown; generated_at?: unknown } | undefined;
  if (!p || !Array.isArray(p.lines) || typeof p.generated_at !== "string") return null;
  return { lines: p.lines.filter((l): l is string => typeof l === "string"), generated_at: p.generated_at };
}

// ---- The job's tick

let lastCheck: string | null = null;
export function resetAsistenteForTests(): void {
  lastCheck = null;
  resetScheduleForTests();
}

export type AsistenteDeps = { tz?: string; env?: NodeJS.ProcessEnv; brief?: RunBriefDeps };

/** The ids of the last check's findings; a check stored before PLA-379 has none, so what it said is told once more. */
const prevIds = (payload: unknown): string[] => {
  const ids = (payload as { ids?: unknown } | undefined)?.ids;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
};

async function askOnce(db: Db, f: RepeatedFailure): Promise<boolean> {
  const r = readerOf(db);
  const project = await r.get("projects", { slug: f.project });
  if (!project) return false;
  const task = await r.get("tasks", { projectId: project.id, key: f.taskKey });
  if (!task) return false;
  // One open question from Asistente on the ticket is enough; it already sits in Solo tú.
  const open = (await r.find("questions", { taskId: task.id, answeredAt: null })).some((q) => q.askedBy?.agent === ASISTENTE_ACTOR.agent);
  if (open) return false;
  try {
    await ask(
      db,
      {
        project: f.project,
        key: f.taskKey,
        question: say(ASISTENTE_WORDS).howOn(f.agent, f.taskKey, f.summary),
        urgency: "soon",
      },
      { actor: { ...ASISTENTE_ACTOR, machine: hostname() }, requestId: `asistente:fail2:${f.runId}`, tool: "ask" },
    );
    return true;
  } catch {
    // A closed ticket cannot be asked about; the line stays in the brief.
    return false;
  }
}

export type AsistenteTick = {
  // A scheduled Morning brief started this tick; brief_fallback: it is facts only; brief_ceiling: a waiting one was
  // stopped at fallback_at.
  brief: number;
  brief_fallback: number;
  brief_ceiling: number;
  check: number;
  check_run: number;
  asks: number;
  accepted: number;
  proposals: number;
  no_home: number;
  // Send to Plania (PLA-I43-1, D7): "Plan these ideas" messages posted with their PO wake this tick (a paused
  // project's once its runs are back on, or a project's next batch), and targets that failed.
  plan_posted: number;
  plan_failed: number;
};

const WEEK_MS = 7 * 24 * HOUR;
// PLA-197: after the owner dismissed a proposal («Descartar»), the PO's idle-ideas wake waits four weeks.
export const DISMISS_QUIET_MS = 4 * WEEK_MS;

// One Asistente run, queued in its home project, or null when it cannot run now: wakes off, no runner
// agent, company paused, or a run already going. A queued run takes the new reason too.
export async function queueAsistente(db: Db, home: Project, reason: string, env: NodeJS.ProcessEnv, now: Date): Promise<string | null> {
  if (!eventWakesEnabled(env)) return null;
  const agent = await asistenteAgent(db);
  if (!agent) return null;
  return writeTx(db, home, { actor: { ...ASISTENTE_ACTOR, machine: hostname() }, tool: "jobs.asistente.queue" }, async (tx, emit) => {
    const out = await enqueueWake(tx, { agent, project: home, taskKey: null, reason, now, trigger: "event" });
    if (out.kind === "queued") {
      await emit("wake.queued", null, { agent: out.agent, role: out.role, reason, run_id: out.runId, from_event: "asistente.job" });
      return out.runId;
    }
    // PLA-I60-1: a coalesced wake already added its reason to the run it joined (insertRun).
    if (out.reason !== "coalesced") return null;
    return out.existingRunId ?? null;
  });
}

const actorCtx = (tool: string) => ({ actor: { ...ASISTENTE_ACTOR, machine: hostname() }, tool });

// A PO's ticket that the owner asked for (origin owner), ops or research, In review with every check done or
// waived: Asistente accepts it (Done), says so in the project thread and lists it in the next brief.
// PLA-156 (guided test 3): never one that carries a PR. A «Hacerlo ya» the PO coded ended In review with an open
// PR; Asistente closed it Done and the change never reached the app. Code goes through the owner's card and merge.
export async function routineAccept(db: Db, now: Date): Promise<number> {
  // Every candidate first, by key, then the moves (as the one SQL read did).
  const reader = readerOf(db);
  const rows: { id: string; key: string; title: string; version: number; project: string; project_id: string; owner: string }[] = [];
  for (const t of await reader.find("tasks", { kind: "ticket", status: ST.inReview, origin: "owner", workType: ["ops", "research"], prUrl: null }, { orderBy: [{ column: "key" }] })) {
    if (!t.ownerAgent) continue;
    const p = await reader.get("projects", { id: t.projectId });
    if (!p) continue;
    // Every check done or waived.
    if ((await reader.find("checks", { taskId: t.id })).some((c) => !c.done && c.waivedAt === null)) continue;
    rows.push({ id: t.id, key: t.key, title: t.title, version: t.version, project: p.slug, project_id: p.id, owner: t.ownerAgent });
  }
  let n = 0;
  for (const r of rows) {
    const owner = await reader.get("agents", { id: r.owner });
    if (!owner || roleOf(owner) !== "product-owner") continue;
    // PLA-I87-25: a request the PO split into steps waits on them, as the board (PLA-270) and the watchdog (PLA-I87-14)
    // read it. In a real run Asistente closed one while its code step had failed QA and sat on the owner's card: the
    // request read done before its change was accepted. closeOrderIfLanded closes it once every step landed.
    const full = await reader.get("tasks", { id: r.id });
    if (full && (await orderSteps(db, full)).some((s) => !(CLOSED as readonly string[]).includes(s.status))) continue;
    try {
      await setTask(db, { project: r.project, key: r.key, status: ST.done, version: r.version, note: say(ASISTENTE_WORDS).acceptedNote() } as never, actorCtx("jobs.asistente.accept"));
    } catch {
      continue;
    }
    const project = await reader.get("projects", { id: r.project_id });
    const thread = await projectThread(db, r.project_id);
    const at = now.toISOString();
    // The thread's messages that link this ticket and nobody acted on yet get Asistente's acceptance.
    await storeOf(db).write(r.project_id, {}, async (uow) => {
      for (const m of await uow.find("threadMessages", { threadId: thread.id, actionState: null })) {
        if (!m.links.some((l) => l.kind === "ticket" && l.ref === r.key)) continue;
        await uow.update("threadMessages", { id: m.id, actionState: null }, { actionState: { action: "aceptar", at, result: { ticket: r.key, status: ST.done, by: "asistente" } } });
      }
    });
    await postMessage(
      db,
      { thread, project: project! },
      { author: { agent: "asistente", role: "asistente" }, body: say(ASISTENTE_WORDS).acceptedLine(r.key, r.title), links: [{ kind: "ticket", ref: r.key, title: r.title.slice(0, 200) }] },
      actorCtx("jobs.asistente.accept"),
    );
    await writeTx(db, project!, actorCtx("jobs.asistente.accept"), async (_tx, emit) => {
      await emit("asistente.accepted", { id: r.id, key: r.key }, { owner: owner.slug });
    });
    n += 1;
  }
  return n;
}

const OPEN_FOR_PO = [ST.ready, ST.inProgress, ST.needsOwner];

// A PO with a goal and nothing to do (no Ready, In progress or Needs owner ticket of its own, no run going)
// is woken once a week at most to put 2-3 ideas in its project thread and ask the owner which one; not at all for
// four weeks after the owner dismissed one of its proposals (PLA-197).
export async function idleProposals(db: Db, env: NodeJS.ProcessEnv, now: Date): Promise<number> {
  if (!eventWakesEnabled(env)) return 0;
  const r = readerOf(db);
  let n = 0;
  for (const p of await r.find("projects", { runsPaused: false }, { orderBy: [{ column: "slug" }] })) {
    if (!(await projectGoal(db, p.id))) continue;
    const pos = (await r.find("agents", { adapter: "claude_code" })).filter((a) => a.status !== "retired" && roleOf(a) === "product-owner" && !isFunctionSeat(a)); // PLA-I86-1
    const po = pos.find((a) => a.projectId === p.id) ?? pos.find((a) => !a.projectId && (a.slug === `po-${p.slug}` || a.capabilities.includes(p.slug)));
    if (!po) continue;
    const work = await r.get("tasks", { projectId: p.id, ownerAgent: po.id, kind: "ticket", status: OPEN_FOR_PO });
    if (work) continue;
    const recent = (await r.find("events", { projectId: p.id, type: "po.propose_queued" })).some((e) => e.createdAt.getTime() >= now.getTime() - WEEK_MS);
    if (recent) continue;
    const dismissed = await r.get("events", { projectId: p.id, type: "proposal.dismissed", createdAt: gte(new Date(now.getTime() - DISMISS_QUIET_MS)) });
    if (dismissed) continue;
    const queued = await writeTx(db, p, actorCtx("jobs.asistente.propose"), async (tx, emit) => {
      const out = await enqueueWake(tx, { agent: po, project: p, taskKey: null, reason: "idle with a goal: propose 2-3 ideas in the project thread and ask the owner to pick one", now, trigger: "cadence" });
      if (out.kind !== "queued") return false;
      await emit("po.propose_queued", null, { agent: po.slug, run_id: out.runId });
      return true;
    });
    if (queued) n += 1;
  }
  return n;
}

export async function runAsistente(db: Db, now = new Date(), deps: AsistenteDeps = {}): Promise<AsistenteTick> {
  const tz = deps.tz ?? screenTz();
  const env = deps.env ?? process.env;
  const out: AsistenteTick = { brief: 0, brief_fallback: 0, brief_ceiling: 0, check: 0, check_run: 0, asks: 0, accepted: 0, proposals: 0, no_home: 0, plan_posted: 0, plan_failed: 0 };
  const home = await asistenteHome(db, env);
  if (!home) out.no_home = 1;

  // D1: the Morning brief pipeline, never an Asistente run. Without a home project it still runs (no projection).
  const b = await scheduledBrief(db, now, { env, tz, brief: deps.brief });
  out.brief = b.started;
  out.brief_fallback = b.fallback;
  out.brief_ceiling = b.ceiling;

  // D7: Send to Plania targets waiting on paused runs, finished PO runs and follow-up batches, every tick.
  const plan = await resumeWaiting(db, now);
  out.plan_posted = plan.posted;
  out.plan_failed = plan.failed;

  const slot = checkSlot(now, tz);
  if (slot !== lastCheck) {
    lastCheck = slot;
    out.check = 1;
    out.accepted = await routineAccept(db, now);
    out.proposals = await idleProposals(db, env, now);
    const f = await findings(db, now);
    for (const r of f.repeated) if (r.ask && (await askOnce(db, r.ask))) out.asks += 1;
    const lines = findingLines(f);
    if (home) {
      const prev = await latestEvent(db, "asistente.check");
      const before = new Set(prevIds(prev?.payload));
      const news = f.ids.filter((id) => !before.has(id));
      // What went away is recorded too (no run): the day it comes back it is news again.
      if (news.length > 0 || before.size > f.ids.length) {
        await writeTx(db, home, { ...actorCtx("jobs.asistente"), requestId: `asistente:check:${slot}` }, async (_tx, emit) => {
          await emit("asistente.check", null, { slot, lines, ids: f.ids, at: now.toISOString() });
        });
      }
      if (news.length > 0) {
        const runId = await queueAsistente(db, home, `2-hour check: ${lines.length} finding(s) (stuck, quiet, repeated failures); post them in the right threads`, env, now);
        if (runId) out.check_run = 1;
        else {
          const body = [say(ASISTENTE_WORDS).serverCheck, ...lines.map((l) => `- ${l}`)].join("\n").slice(0, 4000);
          await postMessage(db, { thread: await companyThread(db), project: null }, { author: { agent: "asistente", role: "asistente" }, body }, actorCtx("jobs.asistente.check"));
        }
      }
    }
  }
  return out;
}

// PLA-I43-1: Send to Plania (spec §6.4, §7.2, §7.3, §11, decisions D3 and D7).
// The owner picks idea codes on /brief. The server groups them by project (X ideas go to the home project,
// PLANIA_HOME_PROJECT), finds each project's product-owner bot the way idleProposals() does, and for each group
// posts the rendered po-plan-ideas.md in that project's thread and queues one event wake of its PO with
// enqueueWake(). No claude -p of its own: the PO runs in the runner's single slot with its own role prompt.
// - One brief_plan_requests row per brief: sending more codes from the same brief adds targets to it, so the
//   request id the PO writes with (brief-plan:<request>:<code>:<step>) stays the same on a resend.
// - At most BATCH ideas per run. A project with more gets follow-up targets; the next one is posted and woken
//   only once the earlier run of that project ended (enqueueWake coalesces a busy agent anyway).
// - The message and the wake are one transaction (insertMessage + enqueueWake in one writeTx): neither happens
//   without the other, and never twice.
// - D7: a paused project or a paused company is respected. The target is stored waiting_paused with no message
//   and no wake; resumeWaiting(), called on every asistente tick, posts and wakes it once runs are back on.
//   enqueueWake is unchanged.
// - No PO for the project: the target fails with "no product-owner bot for <slug>". The others go on.
// - PLA-I43-3: when a PO run ends, checkResults() reads what it made (its brief-plan request ids, the initiative's
//   tickets, its closing line, a posted proposal): per idea created / duplicate / proposed / failed. A ticket the
//   run left Ready goes back to Backlog (D3) and is reported. A failed target is re-queued alone by sending again.
//   Once every target ended, one summary goes to the company thread.
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Agent, AgentRun, BriefPlanRequest, BriefPlanStatus, BriefPlanTarget, PlanShape, Project } from "../db/schema.js";
import { writeTx, type Emit, type Q } from "../mcp/tx.js";
import { setTaskInTx } from "../mcp/writes.js";
import { enqueueWake } from "../runner/events.js";
import { sessionsOf } from "../runner/run-session.js";
import { isFunctionSeat, loadSettings, roleOf, writeVia } from "../runner/limits.js";
import { MAX_BODY, companyThread, homeSlug, insertMessage, postMessage, projectThread } from "../runner/threads.js";
import { readerOf, uowOf } from "../store/port.js";
import { gte, ne } from "../store/types.js";
import { poPlanIdeasPrompt, poReshapeIdeaPrompt, type PlanIdea, type ReshapeShape } from "./prompts.js";
import { Idea } from "./types.js";
import { defineWords, say } from "../words.js";

/** Ideas per PO run (spec §6.4). */
export const BATCH = 3;
/** One full planning run, in minutes (spec §15): the page's "about X–Y min". */
export const RUN_MINUTES = [10, 25] as const;
export const MAX_CODES = 30;
const CODE = /^[A-Z]\d{1,3}$/;
const RUNNER_ADAPTER = "claude_code";
const AUTHOR = { agent: "asistente", role: "asistente" } as const;
const PLAN_ACTOR = { agent: "asistente", session_id: "brief-plan" } as const;
const ENDED_OK = new Set(["ok"]);
const ENDED_BAD = new Set(["fail", "skipped", "stopped"]);
const FINAL = new Set<BriefPlanTarget["state"]>(["done", "failed"]);

export class PlanError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 404 | 409,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

const ctx = (tool: string) => ({ actor: { ...PLAN_ACTOR, machine: hostname() }, tool });
const stamp = (now: Date) => now.toISOString();

// ---- Grouping

export type PlanGroup = { slug: string; codes: string[]; ideas: Idea[] };

/** Normalizes the chosen codes: trimmed, upper case, deduplicated, in the order given. */
export function normalizeCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new PlanError("INVALID_CODES", 400, { hint: "codes is a list like [\"W1\", \"Z3\"]" });
  const out: string[] = [];
  for (const c of raw) {
    const code = typeof c === "string" ? c.trim().toUpperCase() : "";
    if (!CODE.test(code)) throw new PlanError("INVALID_CODES", 400, { code: String(c).slice(0, 20) });
    if (!out.includes(code)) out.push(code);
  }
  if (!out.length || out.length > MAX_CODES) throw new PlanError("INVALID_CODES", 400, { hint: `1 to ${MAX_CODES} codes` });
  return out;
}

/** The target project of an idea: its app, or the home project for a cross-app (X) idea. */
export const targetSlug = (idea: Pick<Idea, "app">, home: string): string => (idea.app === "cross" ? home : idea.app);

/**
 * Codes grouped by target project, in the order the owner chose them, each group cut into runs of at most BATCH
 * ideas. W1, Z3, W2, X1 with home plania → [agenda W1 W2], [tienda Z3], [plania X1].
 */
export function groupCodes(ideas: Idea[], codes: string[], home: string): PlanGroup[] {
  const byCode = new Map(ideas.map((i) => [i.code, i]));
  const unknown = codes.filter((c) => !byCode.has(c));
  if (unknown.length) throw new PlanError("UNKNOWN_CODES", 400, { codes: unknown });
  const bySlug = new Map<string, Idea[]>();
  for (const code of codes) {
    const idea = byCode.get(code)!;
    const slug = targetSlug(idea, home);
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), idea]);
  }
  const out: PlanGroup[] = [];
  for (const [slug, list] of bySlug) {
    for (let i = 0; i < list.length; i += BATCH) {
      const chunk = list.slice(i, i + BATCH);
      out.push({ slug, codes: chunk.map((x) => x.code), ideas: chunk });
    }
  }
  return out;
}

// ---- The product owner

/** A project's PO bot, like idleProposals(): its team's product owner, else a company-level po-<slug> or capability. */
export async function poFor(db: Q, project: Pick<Project, "id" | "slug">): Promise<Agent | null> {
  const rows = await readerOf(db).find("agents", { adapter: RUNNER_ADAPTER, status: ne("retired") }, { orderBy: [{ column: "slug" }] });
  const pos = rows.filter((a) => roleOf(a) === "product-owner" && !isFunctionSeat(a)); // PLA-I86-1
  return pos.find((a) => a.projectId === project.id) ?? pos.find((a) => !a.projectId && (a.slug === `po-${project.slug}` || a.capabilities.includes(project.slug))) ?? null;
}

// ---- The message and the wake reason

const planIdea = (i: Idea): PlanIdea => ({ code: i.code, title: i.title, why: i.why, flags: i.flags, source: i.source });

/** The "Plan these ideas" message (po-plan-ideas.md). Whys are shortened only when the message would not fit a thread message. */
export function planMessage(v: { briefDate: string; requestId: string; projectSlug: string; ideas: Idea[] }): string {
  const render = (ideas: PlanIdea[]) => poPlanIdeasPrompt({ briefDate: v.briefDate, requestId: v.requestId, projectSlug: v.projectSlug, ideas });
  let ideas = v.ideas.map(planIdea);
  let body = render(ideas);
  for (let cap = 300; body.length > MAX_BODY && cap >= 40; cap -= 60) {
    ideas = ideas.map((i) => ({ ...i, why: i.why.length > cap ? `${i.why.slice(0, cap - 1).trimEnd()}…` : i.why }));
    body = render(ideas);
  }
  return body;
}

/** PLA-I88-17: the wake reason of a reshape round. */
export function reshapeReason(requestId: string, t: Pick<BriefPlanTarget, "codes" | "round" | "hint">): string {
  return `brief plan ${requestId}: the owner changed the shape of ${t.codes.join(", ")} to ${t.hint?.shape.replace("_", " ") ?? "another shape"}${t.hint?.initiative ? ` in ${t.hint.initiative}` : ""}. Read your project thread (thread_read) for the message "Plan this idea again" and plan that shape only. Tickets in Backlog, never Ready.`.slice(0, 480);
}

/** The wake reason (spec §6.4): stored in agent_runs.summary, shown to the PO as "Why you woke: …". */
export function wakeReason(requestId: string, codes: string[]): string {
  return `brief plan ${requestId}: the owner chose ideas ${codes.join(", ")} in the Morning brief. Read your project thread (thread_read) for the message "Plan these ideas", choose a shape for each and plan it. Planned only: tickets in Backlog, never Ready.`.slice(0, 480);
}

// ---- Request ids (PLA-I43-2)

/**
 * The steps a PO names in its request ids (po-plan-ideas.md step 7). A retry of the same run, or a re-queued
 * failed target, writes with the same ids, so writeTx replays the first response and nothing is made twice.
 */
// PLA-I88-15: shape (the idea's stage move) and promoted (its promoted_to); ticket-<n> also under an existing
// initiative or standalone.
export const PLAN_STEPS = ["idea", "idea-doc", "shape", "initiative", "plan-doc", "ticket-<n>", "promoted", "constraints", "line"] as const;
const STEP = /^(idea|idea-doc|shape|initiative|plan-doc|ticket-[1-9]\d{0,2}|promoted|constraints|line)$/;

/** brief-plan:<request>:<code>:<step>, and brief-plan:<request>:<code>.<round>:<step> for a reshape (PLA-I88-17). */
export function planRequestId(requestId: string, code: string, step: string, round = 1): string {
  if (!STEP.test(step)) throw new Error(`planRequestId: unknown step ${step}`);
  return `brief-plan:${requestId}:${code}${round > 1 ? `.${round}` : ""}:${step}`;
}

/** The parts of a brief-plan request id, or null for any other id. round is 1 for an id with no .<round>. */
export function parsePlanRequestId(id: string): { requestId: string; code: string; step: string; round: number } | null {
  const m = /^brief-plan:([0-9a-f-]{36}):([A-Z]\d{1,3})(?:\.([2-9]|[1-9]\d))?:([a-z0-9-]+)$/.exec(id);
  return m && STEP.test(m[4]!) ? { requestId: m[1]!, code: m[2]!, step: m[4]!, round: m[3] ? Number(m[3]) : 1 } : null;
}

// ---- Request status

export function requestStatus(targets: BriefPlanTarget[]): BriefPlanStatus {
  if (!targets.length || targets.some((t) => !FINAL.has(t.state))) return "open";
  if (targets.every((t) => t.state === "done")) return "done";
  if (targets.every((t) => t.state === "failed")) return "failed";
  return "partial";
}

// ---- Sending

export type SendResult = {
  request_id: string;
  targets: { slug: string; po_agent: string; codes: string[]; state: BriefPlanTarget["state"]; note: string | null }[];
  /** PO runs this send queues or will queue (waiting ones included); 0 when everything was already sent. */
  runs: number;
  estimate_min: [number, number];
  already_sent: string[];
};

export const estimate = (runs: number): [number, number] => [runs * RUN_MINUTES[0], runs * RUN_MINUTES[1]];

/**
 * POST /api/brief/plan. Adds the chosen codes to the brief's request (made on first send), re-queues a failed target
 * whose codes are chosen again (alone: its siblings keep their state), then posts and wakes what can go now.
 * Codes already sent and not failed are left alone (already_sent).
 */
export async function sendToPlania(db: Db, input: { briefId: string; codes: unknown }, opts: { env?: NodeJS.ProcessEnv; now?: Date } = {}): Promise<SendResult> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? new Date();
  const codes = normalizeCodes(input.codes);
  if (!/^[0-9a-f-]{36}$/i.test(input.briefId)) throw new PlanError("BRIEF_NOT_FOUND", 404);
  const brief = await readerOf(db).get("morningBriefs", { id: input.briefId });
  if (!brief) throw new PlanError("BRIEF_NOT_FOUND", 404);
  const ideas = (Array.isArray(brief.data.ideas) ? (brief.data.ideas as unknown[]) : []).flatMap((r) => {
    const p = Idea.safeParse(r);
    return p.success ? [p.data] : [];
  });
  const home = homeSlug(env);
  groupCodes(ideas, codes, home); // throws UNKNOWN_CODES before anything is written

  const touched: number[] = [];
  const alreadySent: string[] = [];
  // One request per brief, even when two sends race: read and write are one serialized write.
  const requestId = await writeVia(db, async (uow) => {
    const [existing] = await uow.find("briefPlanRequests", { briefId: brief.id }, { orderBy: [{ column: "createdAt" }], limit: 1 });
    const targets: BriefPlanTarget[] = existing ? structuredClone(existing.targets) : [];
    const fresh: string[] = [];
    for (const code of codes) {
      const i = targets.findIndex((t) => t.codes.includes(code));
      if (i < 0) fresh.push(code);
      else if (targets[i]!.state === "failed") {
        if (!touched.includes(i)) {
          targets[i] = { ...targets[i]!, state: "queued", wake_run_id: null, message_id: null, note: null, results: [], updated_at: stamp(now) };
          touched.push(i);
        }
      } else alreadySent.push(code);
    }
    for (const g of groupCodes(ideas, fresh, home)) {
      touched.push(targets.length);
      targets.push({ slug: g.slug, po_agent: "", codes: g.codes, wake_run_id: null, message_id: null, state: "queued", note: null, results: [], updated_at: stamp(now) });
    }
    const allCodes = [...new Set([...(existing?.codes ?? []), ...codes])];
    const chosen = ideas.filter((i) => allCodes.includes(i.code)).map((i) => ({ ...i }));
    if (existing) {
      await uow.update("briefPlanRequests", { id: existing.id }, { codes: allCodes, ideas: chosen, targets, status: requestStatus(targets), updatedAt: now });
      return existing.id;
    }
    return (await uow.insert("briefPlanRequests", { briefId: brief.id, codes: allCodes, ideas: chosen, targets, status: "open", createdAt: now, updatedAt: now })).id;
  });

  const after = await advanceRequest(db, requestId, { now });
  const sent = touched.map((i) => after.targets[i]!);
  const runs = sent.filter((t) => t.state !== "failed").length;
  return {
    request_id: requestId,
    targets: sent.map((t) => ({ slug: t.slug, po_agent: t.po_agent, codes: t.codes, state: t.state, note: t.note ?? null })),
    runs,
    estimate_min: estimate(runs),
    already_sent: alreadySent,
  };
}

// ---- Moving targets along (on send and on every asistente tick)

type Advance = { posted: number; failed: number; finished: number; guarded: number; summaries: number };

/** Follows each target's run, and posts + wakes the ones that can go now. Returns the request as stored. */
export async function advanceRequest(db: Db, requestId: string, opts: { now?: Date; counts?: Advance } = {}): Promise<BriefPlanRequest> {
  const now = opts.now ?? new Date();
  const counts = opts.counts ?? { posted: 0, failed: 0, finished: 0, guarded: 0, summaries: 0 };
  const r = readerOf(db);
  const first = await r.get("briefPlanRequests", { id: requestId });
  if (!first) throw new PlanError("PLAN_NOT_FOUND", 404);
  const brief = await r.get("morningBriefs", { id: first.briefId });

  for (let i = 0; i < first.targets.length; i += 1) {
    const slug = first.targets[i]!.slug;
    const project = await r.get("projects", { slug });
    if (!project) {
      await patchTarget(db, requestId, i, now, (t) => (FINAL.has(t.state) ? null : { ...t, state: "failed", note: `no project ${slug}` }));
      continue;
    }
    // Each target is read and changed under the write lock, so a tick and a send never post or wake it twice.
    await writeTx(db, project, ctx("brief.plan"), async (tx, emit) => {
      const uow = uowOf(tx);
      const row = await uow.get("briefPlanRequests", { id: requestId });
      if (!row) return;
      const targets = structuredClone(row.targets);
      const t = targets[i]!;
      if (FINAL.has(t.state)) return;
      const save = async (next: BriefPlanTarget) => {
        targets[i] = { ...next, updated_at: stamp(now) };
        await uow.update("briefPlanRequests", { id: requestId }, { targets, status: requestStatus(targets), updatedAt: now });
      };

      // Already woken: follow its run. Once it ends, the result check reads what the PO made (PLA-I43-3).
      if (t.wake_run_id) {
        const run = await uow.get("agentRuns", { id: t.wake_run_id });
        const ended = !run || ENDED_OK.has(run.status) || ENDED_BAD.has(run.status);
        if (!ended) {
          const state: BriefPlanTarget["state"] = run.status === "running" ? "running" : "queued";
          if (state !== t.state) await save({ ...t, state });
          return;
        }
        const checked = await checkResults(tx, emit, project, requestId, t, run ?? null);
        counts.finished += 1;
        counts.guarded += checked.guarded.length;
        await save({ ...t, ...checked.target });
        return;
      }

      // An earlier run for this project goes first: one PO run at a time per project, follow-ups after it.
      const earlier = targets.slice(0, i).some((o) => o.slug === t.slug && !FINAL.has(o.state));
      if (earlier) {
        if (t.state !== "queued" || t.note !== "after the earlier run") await save({ ...t, state: "queued", note: "after the earlier run" });
        return;
      }

      const po = await poFor(tx, project);
      if (!po) {
        counts.failed += 1;
        await save({ ...t, state: "failed", note: `no product-owner bot for ${slug}` });
        return;
      }
      // D7: respect the pause. No message, no wake, until runs are back on.
      const settings = await loadSettings(tx);
      const p = await uow.get("projects", { id: project.id });
      const paused = settings.companyPaused ? "company runs are paused" : p?.runsPaused ? `${project.title} runs are paused` : null;
      if (paused) {
        if (t.state !== "waiting_paused" || t.note !== paused || t.po_agent !== po.slug) await save({ ...t, po_agent: po.slug, state: "waiting_paused", note: paused });
        return;
      }

      const out = await enqueueWake(tx, { agent: po, project, taskKey: null, reason: t.round && t.round > 1 ? reshapeReason(requestId, t) : wakeReason(requestId, t.codes), now, trigger: "brief", appendReason: false });
      if (out.kind !== "queued") {
        // Coalesced: the PO has a run queued or going; this one is posted and woken once it ends.
        const note = out.reason === "coalesced" ? `waiting for ${po.slug}'s current run` : /paused/.test(out.reason) ? out.reason.replace(/^project (\S+) paused$/, `${project.title} runs are paused`) : out.reason;
        const state: BriefPlanTarget["state"] = out.reason === "coalesced" ? "queued" : /paused/.test(out.reason) ? "waiting_paused" : "failed";
        if (state === "failed") counts.failed += 1;
        if (state !== t.state || note !== t.note || t.po_agent !== po.slug) await save({ ...t, po_agent: po.slug, state, note });
        return;
      }
      const ideaRows = (row.ideas as unknown[]).flatMap((r) => {
        const parsed = Idea.safeParse(r);
        return parsed.success && t.codes.includes(parsed.data.code) ? [parsed.data] : [];
      });
      const ideas = t.codes.map((c) => ideaRows.find((x) => x.code === c)).filter((x): x is Idea => !!x);
      const briefDate = brief?.localDate ?? stamp(now).slice(0, 10);
      const body =
        t.round && t.round > 1 && t.hint && ideas[0]
          ? poReshapeIdeaPrompt({ briefDate, requestId, idea: planIdea(ideas[0]), round: t.round, shape: t.hint.shape as ReshapeShape, initiative: t.hint.initiative, ideaKey: t.hint.idea_key ?? "none yet: make it (step idea)", closed: t.hint.closed ?? [] }).slice(0, MAX_BODY)
          : planMessage({ briefDate, requestId, projectSlug: project.slug, ideas });
      const thread = await projectThread(tx, project.id);
      const msg = await insertMessage(tx, emit, { thread, project }, { author: AUTHOR, body, links: [{ kind: "brief_plan", ref: requestId, title: `Plan ${t.codes.join(", ")}` }] });
      await emit("wake.queued", null, { agent: out.agent, role: out.role, reason: out.reason, run_id: out.runId, from_event: "brief.plan" });
      counts.posted += 1;
      await save({ ...t, po_agent: po.slug, state: "queued", wake_run_id: out.runId, message_id: msg.id, note: null });
    });
  }
  const after = await r.get("briefPlanRequests", { id: requestId });
  if (after && after.status !== "open" && (await postSummary(db, after, brief?.localDate ?? null, brief?.data.language === "en" ? "en" : "es"))) counts.summaries += 1;
  return after!;
}

async function patchTarget(db: Db, requestId: string, i: number, now: Date, fn: (t: BriefPlanTarget) => BriefPlanTarget | null): Promise<void> {
  await writeVia(db, async (uow) => {
    const row = await uow.get("briefPlanRequests", { id: requestId });
    if (!row) return;
    const targets = structuredClone(row.targets);
    const next = fn(targets[i]!);
    if (!next) return;
    targets[i] = { ...next, updated_at: stamp(now) };
    await uow.update("briefPlanRequests", { id: requestId }, { targets, status: requestStatus(targets), updatedAt: now });
  });
}

/**
 * D7, on every asistente tick: every open request is moved along. A waiting_paused target whose project (and the
 * company) runs again is posted and woken once; a finished run moves its target to done or failed and lets the
 * project's next batch go.
 */
export async function resumeWaiting(db: Db, now = new Date()): Promise<Advance> {
  const counts: Advance = { posted: 0, failed: 0, finished: 0, guarded: 0, summaries: 0 };
  const open = await readerOf(db).find("briefPlanRequests", { status: "open" }, { orderBy: [{ column: "createdAt" }] });
  for (const r of open) await advanceRequest(db, r.id, { now, counts });
  return counts;
}

// ---- Progress (GET /api/brief/plan/:id)

export type PlanProgress = {
  id: string;
  brief_id: string;
  status: BriefPlanStatus;
  codes: string[];
  created_at: string;
  updated_at: string;
  targets: (BriefPlanTarget & { project: string; run: { status: string; started_at: string | null; ended_at: string | null } | null })[];
  ideas: { code: string; slug: string; project: string; title: string; state: BriefPlanTarget["state"]; note: string | null; round: number; request_id: string; initiative_title: string | null; result: BriefPlanTarget["results"][number] | null }[];
};

export async function planProgress(db: Q, id: string): Promise<PlanProgress> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new PlanError("PLAN_NOT_FOUND", 404);
  const reader = readerOf(db);
  const row = await reader.get("briefPlanRequests", { id });
  if (!row) throw new PlanError("PLAN_NOT_FOUND", 404);
  const slugs = [...new Set(row.targets.map((t) => t.slug))];
  const titles = new Map((slugs.length ? await reader.find("projects", { slug: slugs }) : []).map((p) => [p.slug, p.title]));
  const runIds = row.targets.map((t) => t.wake_run_id).filter((x): x is string => !!x);
  const runs = new Map(
    (runIds.length ? await reader.find("agentRuns", { id: runIds }) : []).map((r) => [
      r.id,
      { status: r.status, started_at: r.startedAt?.toISOString() ?? null, ended_at: r.endedAt?.toISOString() ?? null },
    ]),
  );
  const ideaTitles = new Map((row.ideas as { code?: string; title?: string }[]).map((i) => [String(i.code), String(i.title ?? "")]));
  const targets = row.targets.map((t) => ({ ...t, project: titles.get(t.slug) ?? t.slug, run: t.wake_run_id ? (runs.get(t.wake_run_id) ?? null) : null }));
  // PLA-I88-17: one entry per idea, from the newest target that holds it (a reshape round replaces the one before).
  const latest = new Map<string, (typeof targets)[number]>();
  for (const t of targets) for (const code of t.codes) latest.set(code, t);
  // The card names an initiative by its title ("Added to Contracts").
  const iniKeys = [...new Set(row.targets.flatMap((t) => t.results.map((r) => r.initiative_key)).filter((k): k is string => !!k))];
  const iniTitles = new Map((iniKeys.length ? await reader.find("tasks", { key: iniKeys, kind: "initiative" }) : []).map((x) => [x.key, x.title]));
  const ideas = [...latest].map(([code, t]) => {
    const result = t.results.find((r) => r.code === code) ?? null;
    return { code, slug: t.slug, project: t.project, title: ideaTitles.get(code) ?? "", state: t.state, note: t.note ?? null, round: t.round ?? 1, request_id: row.id, initiative_title: result?.initiative_key ? (iniTitles.get(result.initiative_key) ?? null) : null, result };
  });
  ideas.sort((a, b) => row.codes.indexOf(a.code) - row.codes.indexOf(b.code));
  return { id: row.id, brief_id: row.briefId, status: row.status, codes: row.codes, created_at: row.createdAt.toISOString(), updated_at: row.updatedAt.toISOString(), targets, ideas };
}

/** The newest request of a brief, for the page after a reload. */
export async function planOfBrief(db: Q, briefId: string): Promise<string | null> {
  const [row] = await readerOf(db).find("briefPlanRequests", { briefId }, { orderBy: [{ column: "createdAt" }], limit: 1 });
  return row?.id ?? null;
}

// ---- The result check (PLA-I43-3, spec Initiative C step 5 and §11)

type Run = AgentRun;
type Result = BriefPlanTarget["results"][number];
type Found = { id: string; key: string; kind: string; status: string; version: number; parentId: string | null; promotedTo: string | null };
const KEY = /\b[A-Z][A-Z0-9]*-(?:IDEA|I)?\d+(?:-\d+)?\b/g;
// The server's own actor (not a poller move: ctx.system only allows the GitHub and deploy moves); Ready → Backlog is
// an ordinary move, and a Ready ticket holds no lease.
const GUARD_CTX = { actor: { agent: "plania", session_id: "brief-plan-guard" }, tool: "brief.plan_guard" } as const;

/**
 * One entry of the PO's closing line "Brief plan <request>: W1 -> ticket WRK-31; W2 -> extend WRK-I14 (WRK-I14-6);
 * W3 -> initiative WRK-I19 (4 tickets); W4 -> duplicate of WRK-IDEA7; W5 -> not now: <reason>."
 * PLA-I88-16: real PO runs wrote "Plan del brief 1a2b3c4d: W1 -> ticket …" and "Plan W4, W5 (brief 1a2b3c4d):
 * W4 -> sketch first, idea …", so the line is found by the request's first 8 characters too, and when no such
 * heading is there, from the first "<code> ->". A body that does not name the request reads as nothing.
 */
export function parsePlanLine(body: string, requestId: string): Map<string, string> {
  const out = new Map<string, string>();
  const short = requestId.slice(0, 8);
  if (!short || !body.includes(short)) return out;
  const exact = body.indexOf(`Brief plan ${requestId}:`);
  let from = exact >= 0 ? exact + `Brief plan ${requestId}:`.length : -1;
  if (from < 0) {
    const head = new RegExp(`${short}[0-9a-f-]*\\)?\\s*:`, "i").exec(body);
    if (head) from = head.index + head[0].length;
  }
  if (from < 0) {
    const code = /(?:^|[\s;:])([A-Z]\d{1,3})\s*(?:->|→)/.exec(body);
    if (!code) return out;
    from = code.index + code[0].indexOf(code[1]!);
  }
  const rest = body.slice(from).split("\n")[0]!;
  for (const part of rest.split(";")) {
    const m = /^\s*([A-Z]\d{1,3})\s*(?:->|→)\s*(.+)$/.exec(part);
    if (!m) continue;
    // The entry ends at its sentence: "… («…, $0»). Necesito: …" keeps only the entry.
    const text = m[2]!.split(/\.\s+(?=[\p{Lu}\u00bf\u00a1])/u)[0]!.replace(/\s*\.\s*$/, "").trim();
    if (text) out.set(m[1]!, text);
  }
  return out;
}

const ONE_KEY = /^[A-Z][A-Z0-9]*-(?:IDEA|I)?\d+(?:-\d+)?$/;
// PLA-I88-16: the PO writes in the owner's language, so each shape has its Spanish words too (accents removed).
const HEADS: [RegExp, PlanShape | "proposed"][] = [
  [/^(?:ticket|un (?:solo )?ticket|one ticket)\b/, "ticket"],
  [/^(?:extends?|extended|extiende|sumad[ao]s? a|agregad[ao]s? a|anadid[ao]s? a|added to)\b/, "extend"],
  [/^(?:initiative|new initiative|iniciativa(?: nueva)?|nueva iniciativa)\b/, "initiative"],
  [/^(?:research[ _]first|investigar primero|primero investigar|investigacion primero)\b/, "research_first"],
  [/^(?:sketch[ _]first|boceto primero|primero (?:un )?boceto)\b/, "sketch_first"],
  [/^(?:duplicate|duplicad[ao]|ya existe|already exists)\b/, "duplicate"],
  [/^(?:not[ _]now|no ahora|ahora no)\b/, "not_now"],
  [/^(?:propos|propues)/, "proposed"],
];
const plain = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * PLA-I88-15: what one closing-line entry says: the shape, its key, the keys it lists and an optional ": why".
 * The old entry "WRK-I18 (4 tickets, Backlog)" reads as an initiative. Unknown words give no shape.
 * PLA-I88-16: keys are read before the first ":" only (a key in the reason is not the plan); the listed keys are
 * the ones outside parentheses after the key ("extiende WRK-I14 con WRK-I14-6") or in the parentheses right after
 * it ("extend WRK-I14 (WRK-I14-6)"); a key in a later aside ("(…, espera WRK-I14-2)") is not one of them.
 */
export function parseEntry(text: string): { shape: PlanShape | "proposed" | null; key: string | null; keys: string[]; why: string | null } {
  const t = text.trim();
  // The why starts at the first ":" outside parentheses ("initiative WRK-I16 (4 phases: …)" has none).
  let depth = 0;
  let colon = -1;
  for (let i = 0; i < t.length && colon < 0; i += 1) {
    if (t[i] === "(") depth += 1;
    else if (t[i] === ")") depth = Math.max(0, depth - 1);
    else if (t[i] === ":" && depth === 0) colon = i;
  }
  const before = colon >= 0 ? t.slice(0, colon) : t;
  const why = colon >= 0 ? t.slice(colon + 1).trim() || null : null;
  const first = new RegExp(KEY.source).exec(before);
  const key = first && ONE_KEY.test(first[0]) ? first[0] : null;
  const keys: string[] = [];
  if (first) {
    const after = before.slice(first.index + first[0].length);
    const right = /^\s*\(([^)]*)\)/.exec(after);
    if (right) keys.push(...(right[1]!.match(KEY) ?? []));
    keys.push(...(after.replace(/\([^)]*\)/g, " ").match(KEY) ?? []));
  }
  const head = plain(first ? before.slice(0, first.index) : before).trim();
  const shape = HEADS.find(([re]) => re.test(head))?.[1] ?? (!head.replace(/[^a-z]/g, "") && key && /-I\d+$/.test(key) ? "initiative" : null);
  return { shape, key, keys: [...new Set(keys)].filter((k) => k !== key), why };
}

/**
 * Reads what a PO run did for its target, from Plania data (the PO runs have no JSON schema): the writes it made with
 * brief-plan:<request>:<code>:<step> request ids, the tickets under the initiative it made, its closing thread line
 * and any proposal it posted. Per idea: created / duplicate / proposed / not_now / failed, with the shape the PO
 * chose (PLA-I88-15). An idea the run made gets promoted_to what it became when the run did not set it. Any ticket the run left Ready
 * (made Ready, or moved there) goes back to Backlog, by the server as system, and is reported (D3: never Ready).
 */
export async function checkResults(
  tx: Q,
  emit: Emit,
  project: Project,
  requestId: string,
  t: BriefPlanTarget,
  run: Run | null,
): Promise<{ target: Pick<BriefPlanTarget, "state" | "note" | "results">; guarded: string[] }> {
  const since = run?.queuedAt ?? new Date(0);
  const session = run ? sessionsOf(run.id) : null;
  const reader = readerOf(tx);

  // The PO's writes with this request's ids, by code and step.
  const wr = (await reader.find("writeRequests", { projectId: project.id })).filter((w) => w.requestId.startsWith(`brief-plan:${requestId}:`));
  // PLA-I88-17: a reshape round reads only its own writes; the idea record is the one an earlier round made.
  const round = t.round ?? 1;
  const steps = new Map<string, Map<string, string>>();
  const ideaOf = new Map<string, string>();
  for (const w of wr) {
    const id = parsePlanRequestId(w.requestId);
    const key = (w.response as { key?: unknown } | null)?.key;
    if (!id || typeof key !== "string") continue;
    if (id.step === "idea" && !ideaOf.has(id.code)) ideaOf.set(id.code, key);
    if (id.round !== round) continue;
    steps.set(id.code, (steps.get(id.code) ?? new Map()).set(id.step, key));
  }

  // The closing line and any proposal the PO posted during the run.
  const thread = await projectThread(tx, project.id);
  const msgs = await reader.find("threadMessages", { threadId: thread.id, authorAgent: t.po_agent, at: gte(since) }, { orderBy: [{ column: "at" }] });
  const line = new Map<string, string>();
  for (const m of msgs) for (const [code, text] of parsePlanLine(m.body, requestId)) line.set(code, text);
  const proposed = msgs.some((m) => m.proposal);

  const byKey = async (keys: string[]): Promise<Found[]> => (keys.length ? await reader.find("tasks", { projectId: project.id, key: keys }) : []);

  const results: Result[] = [];
  const ticketsSeen = new Set<string>();
  const promote: { idea: Found; to: string }[] = [];
  for (const code of t.codes) {
    const s = steps.get(code) ?? new Map<string, string>();
    const said = line.get(code) ?? "";
    const entry = parseEntry(said);
    const why = entry.why ? { why: entry.why.slice(0, 300) } : {};
    const stepTicketKeys = [...s].filter(([st]) => st.startsWith("ticket-")).map(([, k]) => k);
    const earlierIdea = round > 1 ? (ideaOf.get(code) ?? t.hint?.idea_key) : undefined;
    const found = await byKey([...new Set([...s.values(), ...(said.match(KEY) ?? []), ...(earlierIdea ? [earlierIdea] : [])])]);
    const get = (key: string | null | undefined, kind: string) => (key ? found.find((x) => x.key === key && x.kind === kind) : undefined);
    const madeInitiative = get(s.get("initiative"), "initiative");
    const stepTickets = stepTicketKeys.map((k) => get(k, "ticket")).filter((x): x is Found => !!x);
    // The idea this run made (its idea step), or the one its line names for research or sketch first.
    const idea = get(s.get("idea"), "idea") ?? get(earlierIdea, "idea") ?? (entry.shape === "research_first" || entry.shape === "sketch_first" ? get(entry.key, "idea") : undefined);
    const sorted = (keys: string[]) => [...new Set(keys)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

    if (entry.shape === "duplicate" && entry.key) {
      results.push({ code, status: "duplicate", shape: "duplicate", note: `duplicate of ${entry.key}`, ...why, ...(entry.key.includes("IDEA") ? { idea_key: entry.key } : { initiative_key: entry.key }) });
      continue;
    }
    if (entry.shape === "not_now") {
      results.push({ code, status: "not_now", shape: "not_now", note: `not now${entry.why ? `: ${entry.why}` : ""}`.slice(0, 300), ...why, ...(idea ? { idea_key: idea.key } : {}) });
      continue;
    }
    // The shape the line says, else what the writes show: a new initiative, tickets under an existing one, or one alone.
    const inferred: PlanShape | null = madeInitiative ? "initiative" : stepTickets.length ? (stepTickets.some((x) => x.parentId) ? "extend" : "ticket") : null;
    const shape = entry.shape && entry.shape !== "proposed" ? entry.shape : inferred;
    let made: Result | null = null;
    if (shape === "initiative") {
      const ini = madeInitiative ?? get(entry.key, "initiative");
      if (ini) {
        const children = await reader.find("tasks", { parentId: ini.id, kind: "ticket" });
        made = { code, status: "created", shape, idea_key: idea?.key, initiative_key: ini.key, ticket_keys: sorted([...children.map((c) => c.key), ...stepTickets.map((x) => x.key)]) };
      }
    } else if (shape === "extend") {
      // Only the tickets this run made: its ticket steps and the keys its line lists, never the initiative's others.
      const listed = entry.keys.map((k) => get(k, "ticket")).filter((x): x is Found => !!x);
      const parentId = get(entry.key, "initiative")?.id ?? [...stepTickets, ...listed].find((x) => x.parentId)?.parentId;
      const mine = [...stepTickets, ...listed].filter((x) => x.parentId === parentId);
      const parent = parentId ? await reader.get("tasks", { id: parentId, kind: "initiative" }) : undefined;
      if (parent && mine.length) made = { code, status: "created", shape, idea_key: idea?.key, initiative_key: parent.key, ticket_keys: sorted(mine.map((x) => x.key)) };
    } else if (shape === "ticket") {
      const one = [...stepTickets, ...(get(entry.key, "ticket") ? [get(entry.key, "ticket")!] : [])];
      if (one.length) made = { code, status: "created", shape, idea_key: idea?.key, ticket_keys: sorted(one.map((x) => x.key)) };
    } else if (shape === "research_first" || shape === "sketch_first") {
      if (idea) made = { code, status: "created", shape, idea_key: idea.key, ticket_keys: [] };
    }

    if (made) {
      if (entry.why) made.why = entry.why.slice(0, 300);
      for (const k of made.ticket_keys ?? []) ticketsSeen.add(k);
      results.push(made);
      // What the idea became, when the run made the idea and left promoted_to empty: the initiative, or the ticket
      // when it stands alone (a phase is not a valid promoted_to).
      const standalone = shape === "ticket" ? found.find((x) => x.key === made!.ticket_keys?.[0] && !x.parentId)?.key : undefined;
      const to = made.initiative_key ?? standalone;
      if (idea && !idea.promotedTo && to && (s.get("idea") === idea.key || earlierIdea === idea.key)) promote.push({ idea, to });
    } else if (entry.shape === "proposed" || proposed) {
      results.push({ code, status: "proposed", note: "proposed in Te toca instead of planned" });
    } else {
      const reason = run && run.status !== "ok" ? `run ${run.status}: ${run.summary}` : !run ? "the run is gone" : shape ? `the PO said ${shape.replace("_", " ")} for ${code} but made nothing for it` : `the PO made no plan for ${code}`;
      results.push({ code, status: "failed", note: reason.slice(0, 300), ...(shape ? { shape } : {}), ...(idea ? { idea_key: idea.key } : {}) });
    }
  }

  // PLA-I88-15: set promoted_to the run left empty, as the server (the same actor as the Ready guard).
  for (const { idea, to } of promote) {
    try {
      await setTaskInTx(tx, (type, task, payload, actor) => emit(type, task, payload, actor ?? GUARD_CTX.actor), project, { project: project.slug, key: idea.key, promoted_to: to, version: idea.version } as never, GUARD_CTX);
    } catch {
      // Moved or closed meanwhile: the result still names what it became.
    }
  }

  // D3 guard: nothing this run made ends Ready.
  const touched = session
    ? (await reader.find("events", { projectId: project.id, type: ["task.created", "task.status"], createdAt: gte(since) })).filter((e) => session.includes((e.actor as { session_id?: unknown } | null)?.session_id as string))
    : [];
  for (const e of touched) if (e.taskKey) ticketsSeen.add(e.taskKey);
  const ready = (await byKey([...ticketsSeen])).filter((x) => x.kind === "ticket" && x.status === "Ready");
  const guarded: string[] = [];
  // The guard's events carry its own actor, not the writeTx's.
  const guardEmit: Emit = (type, task, payload, actor) => emit(type, task, payload, actor ?? GUARD_CTX.actor);
  for (const r of ready) {
    try {
      await setTaskInTx(tx, guardEmit, project, { project: project.slug, key: r.key, status: "Backlog", version: r.version, note: "Send to Plania plans only: a ticket a PO run made is never Ready. Put back to Backlog by the server." } as never, GUARD_CTX);
      guarded.push(r.key);
    } catch {
      // Claimed or moved meanwhile: reported below as still Ready.
    }
  }
  if (ready.length) {
    for (const res of results) {
      const mine = ready.filter((r) => res.ticket_keys?.includes(r.key) || (!results.some((o) => o.ticket_keys?.includes(r.key)) && res === results[0]));
      if (!mine.length) continue;
      const back = mine.filter((r) => guarded.includes(r.key)).map((r) => r.key);
      const stuck = mine.filter((r) => !guarded.includes(r.key)).map((r) => r.key);
      const parts = [back.length ? `${back.join(", ")} ${back.length === 1 ? "was" : "were"} Ready: put back to Backlog` : "", stuck.length ? `${stuck.join(", ")} still Ready` : ""].filter(Boolean);
      res.note = [res.note, ...parts].filter(Boolean).join("; ");
    }
  }

  const failed = results.filter((r) => r.status === "failed");
  const note = failed.length ? failed.map((r) => `${r.code}: ${r.note}`).join("; ").slice(0, 300) : null;
  return { target: { state: failed.length ? "failed" : "done", note, results }, guarded };
}

// ---- The company-thread summary

const outcome = (r: Result, project: string): string => {
  const guard = r.note && /Ready/.test(r.note) && r.status !== "failed" ? ` (${r.note.split("; ").filter((p) => /Ready/.test(p)).join("; ")})` : "";
  const n = r.ticket_keys?.length ?? 0;
  const tickets = `${n} ${n === 1 ? "ticket" : "tickets"}`;
  // PLA-I88-15: the shape in plain words.
  if (r.status === "created" && r.shape === "ticket") return `${r.code} planned as one ticket, ${r.ticket_keys?.[0]}, Backlog${guard}.`;
  if (r.status === "created" && r.shape === "extend") return `${r.code} added to ${r.initiative_key}: ${n} new ${n === 1 ? "ticket" : "tickets"} (${r.ticket_keys?.join(", ")}), Backlog${guard}.`;
  if (r.status === "created" && r.shape === "research_first") return `${r.code} goes to research first, as ${r.idea_key}.`;
  if (r.status === "created" && r.shape === "sketch_first") return `${r.code} gets a sketch first, as ${r.idea_key}.`;
  if (r.status === "created") return `${r.code} planned as ${r.initiative_key}, ${tickets}, Backlog${guard}.`;
  if (r.status === "duplicate") return `${r.code}: ${r.note} in ${project}.`;
  if (r.status === "not_now") return `${r.code}: not now${r.why ? `, ${r.why}` : ""}.`;
  if (r.status === "proposed") return `${r.code}: proposed in Te toca instead of planned.`;
  if (r.status === "undone") return `${r.code}: undone by the owner${r.note ? ` (${r.note})` : ""}.`;
  if (r.status === "replaced") return `${r.code}: planned again with another shape.`;
  return `${r.code} failed: ${r.note}.`;
};

// PLA-379: the owner reads this summary in the Brief's notices, so it follows the brief's language: in Spanish by the
// idea's title, with no key and no English note (the note stays on the idea, in the Brief).
const SUMMARY_WORDS = defineWords({
  es: {
    head: (_date: string | null) => "Lo que mandaste a Plania desde el Brief:",
    outcome: (r: Result, project: string, idea: string): string => {
      const n = r.ticket_keys?.length ?? 0;
      const pasos = `${n} ${n === 1 ? "paso" : "pasos"}`;
      const what = `«${idea}»`;
      if (r.status === "created" && r.shape === "ticket") return `${what} quedó como un solo paso en ${project}, sin empezar.`;
      if (r.status === "created" && r.shape === "extend") return `${what} se sumó a una iniciativa de ${project} con ${pasos}, sin empezar.`;
      if (r.status === "created" && r.shape === "research_first") return `${what} va primero a investigación en ${project}.`;
      if (r.status === "created" && r.shape === "sketch_first") return `${what} va primero a un boceto en ${project}.`;
      if (r.status === "created") return `${what} quedó planeada en ${project} con ${pasos}, sin empezar.`;
      if (r.status === "duplicate") return `${what} ya existía en ${project}.`;
      if (r.status === "not_now") return `${what}: ahora no${r.why ? `, ${r.why}` : ""}.`;
      if (r.status === "proposed") return `${what}: quedó como propuesta en Te toca.`;
      if (r.status === "undone") return `${what}: la deshiciste.`;
      if (r.status === "replaced") return `${what}: se volvió a planear de otra forma.`;
      return `${what} no se pudo planear en ${project}. El motivo está en la idea, en el Brief.`;
    },
  },
  en: { head: (date: string | null) => `Send to Plania${date ? ` (Morning brief ${date})` : ""}:`, outcome: (r: Result, project: string, _idea: string) => outcome(r, project) },
});

/** The lines of the summary: one per chosen idea, in the order chosen. */
export function summaryLines(req: Pick<BriefPlanRequest, "codes" | "targets"> & Partial<Pick<BriefPlanRequest, "ideas">>, titles: Map<string, string>, language: "es" | "en" = "en"): string[] {
  const w = say(SUMMARY_WORDS, language);
  const lines: string[] = [];
  for (const code of req.codes) {
    const t = req.targets.findLast((x) => x.codes.includes(code));
    if (!t) continue;
    const project = titles.get(t.slug) ?? t.slug;
    const r = t.results.find((x) => x.code === code) ?? { code, status: "failed" as const, note: t.note ?? "not planned" };
    const title = req.ideas?.find((i) => i.code === code)?.title;
    lines.push(w.outcome(r, project, typeof title === "string" ? title : code));
  }
  return lines;
}

/**
 * Once every target of a request is done or failed: one summary in the company thread. The request id is a hash
 * of the outcome, so it is posted once per outcome (a resend that changes it gets a new summary, a tick never).
 */
export async function postSummary(db: Db, req: BriefPlanRequest, briefDate: string | null, language: "es" | "en" = "en"): Promise<boolean> {
  const slugs = [...new Set(req.targets.map((t) => t.slug))];
  const titles = new Map((slugs.length ? await readerOf(db).find("projects", { slug: slugs }) : []).map((p) => [p.slug, p.title]));
  const lines = summaryLines(req, titles, language);
  if (!lines.length) return false;
  const hash = createHash("sha1").update(JSON.stringify(req.targets.map((t) => [t.codes, t.state, t.results]))).digest("hex").slice(0, 12);
  const body = [say(SUMMARY_WORDS, language).head(briefDate), ...lines.map((l) => `- ${l}`)].join("\n").slice(0, MAX_BODY);
  const before = await readerOf(db).count("threadMessages");
  await postMessage(
    db,
    { thread: await companyThread(db), project: null },
    { author: AUTHOR, body, links: [{ kind: "brief_plan", ref: req.id, title: "Send to Plania" }] },
    { ...ctx("brief.plan_summary"), requestId: `brief-plan:${req.id}:summary:${hash}` },
  );
  return (await readerOf(db).count("threadMessages")) > before;
}

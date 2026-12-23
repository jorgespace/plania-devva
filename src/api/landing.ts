// PLA-I99-12 (ADR 0022): the landing of an initiative built on one branch. Its steps are accepted without merging
// anything (PLA-I99-11); its one pull request lands once, here, when every step is accepted at its last commit and the
// initiative's close passed after the last delivery (closeCleared, PLA-I99-3).
//
// Who lands it (nothing lands above the project's level):
//   - one review per module (settings.velocidad.revision por_modulo, the default): the steps may have been accepted on
//     their photos, so the owner is asked once, on the module review card (src/api/module-review.ts: every step's
//     photos, the close's photo set and QA's findings). His «Se ve bien» lands the pull request. Any other answer wakes
//     the product owner, as it always did, and nothing lands; the next delivery brings a new review.
//   - a review per step (por_paso): every step was already accepted, by the owner or by the project's own
//     accept-by-itself switches under their rules (src/api/auto-accept.ts), so Plania lands the pull request itself.
//     Never while the project's or the company's runs are paused.
//
// A clash with the start branch is found once, on the initiative's branch: before the owner is asked, and again by the
// merge itself. It sends back the newest delivered step only (its range ends the branch), which merges the start branch
// in with one commit on top; no other step moves. The pollers move every step to Merged from the one merge
// (src/jobs/github.ts) and to Released as for any step; landInitiative also moves them at once, as Aceptar does.
//
// The sweep is level-triggered (the heartbeat calls it every minute): it reads what is true now and remembers nothing.
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { OPEN_INITIATIVE, ST } from "../state/status.js";
import { ToolError } from "../mcp/errors.js";
import { releaseGh } from "../mcp/release-ship.js";
import { SYSTEM_ACTOR, recordEvent, writeTx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { enqueueWake } from "../runner/events.js";
import { loadSettings } from "../runner/limits.js";
import { landStepsOf, newestDeliveredStep, ONE_BRANCH_EVENT, readyToLand, type LandStep } from "../runner/one-branch.js";
import { startBranchOf } from "../runner/start-branch.js";
import { velocidadOf } from "../runner/velocidad.js";
import { refreshAfterMerge } from "../captures/prueba.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";
import { defineWords, say } from "../words.js";
import { askModuleReview, closeCleared, MODULE_REVIEW, MODULE_REVIEW_WORDS, withdrawReview } from "./module-review.js";
import { CONFLICT_NOTE_KIND, mergedNow, mergePr } from "./thread-actions.js";
import { BY_PO, mismatchedOf, ownerLooks } from "../asking/at-end.js";

export const LANDING_EV = {
  // On the initiative: its pull request could not land now, and why (once per reason and delivery).
  held: "landing.held",
  // On the initiative: its branch clashes with the start branch; the step named went back.
  conflict: "landing.conflict",
} as const;

export const LANDING_WORDS = defineWords({
  es: {
    conflictNote: (title: string, base: string) => `«${title}» choca con lo último que entró a la copia de prueba (${base}): este paso vuelve a Taller para ponerla al día, una sola vez para toda la iniciativa.`,
    stale: "Retirada: el módulo cambió después de esta revisión; te llega otra cuando esté listo.",
    accepted: "Retirada: ya aceptaste cada paso; no hace falta revisarlo otra vez.",
  },
  en: {
    conflictNote: (title: string, base: string) => `«${title}» clashes with the latest work in the test copy (${base}): this step goes back to Taller to bring it up to date, once for the whole initiative.`,
    stale: "Withdrawn: the module changed after this review; a new one reaches you when it is ready.",
    accepted: "Withdrawn: you already accepted every step; it does not need a second look.",
  },
});

/** What the builder of the step sent back is told: on an initiative's branch the start branch is merged in this once. */
export const landingConflictWake = (base: string, initiative: string) =>
  `The one pull request of initiative ${initiative} conflicts with ${base} (work accepted after its branch was cut). This once, run git fetch origin ${base}, merge origin/${base} into the initiative's branch, resolve every clash keeping both sides, run the tests, push and call finish again with the same muestra. Touch nothing else: the other steps stay as they are.`;

const PR = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
const OK_ANSWERS: readonly string[] = [MODULE_REVIEW_WORDS.es.ok, MODULE_REVIEW_WORDS.en.ok];

// ---- The decision, pure

export type LandingFacts = {
  // The steps as landStepsOf reads them.
  steps: Pick<LandStep, "status" | "accepted">[];
  // closeCleared: the close passed after the last delivery, or the project has none.
  closeCleared: boolean;
  // The initiative's pull request is known.
  pr: boolean;
  // Its checks as the poller last read them.
  ci: string | null;
  revision: "por_paso" | "por_modulo";
  // The module review asked after the last delivery, if any: open, answered «Se ve bien», or answered otherwise.
  review: "none" | "open" | "ok" | "other";
  // The project's or the company's runs are paused.
  paused: boolean;
  // PLA-I111-5: no step has anything for the owner to look at (all no_se_ve, no route mismatch): no module review.
  nothingToSee?: boolean;
};
export type LandingDecision =
  | { do: "wait"; why: "steps" | "close" | "no_pr" | "ci" | "review_open" | "review_changes" | "paused" }
  | { do: "ask" }
  | { do: "land"; by: "screen" | "auto" };

/** What to do with an initiative on one branch now. by: screen, the owner's review (or his own accept of every step)
 *  lands it; auto, Plania lands it on accepts its own switches made, where the project reviews per step. */
export function landingDecision(f: LandingFacts): LandingDecision {
  if (!readyToLand(f.steps)) return { do: "wait", why: "steps" };
  if (!f.closeCleared) return { do: "wait", why: "close" };
  if (!f.pr) return { do: "wait", why: "no_pr" };
  // A red or running check is the newest step's to fix or to wait for (the poller sends it back): never landed over.
  if (f.ci === "failure" || f.ci === "pending") return { do: "wait", why: "ci" };
  const byOwner = f.steps.every((s) => s.status !== ST.inReview || s.accepted?.by === "screen");
  // PLA-I108-6: the owner approves once, never twice. He accepted every step himself: that was his look, so the
  // module review is not asked on top of it and the landing is his (measured: four accepts and then the review of the
  // same four steps). A review he already answered «Se ve bien» lands it too.
  if (byOwner && f.review !== "other") return { do: "land", by: "screen" };
  // Steps went in without him (on their photos under one review per module, or approved by the product owner under
  // «Al final»): he is asked once, on the whole initiative.
  if (f.revision === "por_modulo" || f.steps.some((s) => s.accepted?.by === BY_PO)) {
    // PLA-I111-5: only internal steps, landed on green checks: no review card, Plania lands it (never when paused).
    if (f.review === "none" && f.nothingToSee) return f.paused ? { do: "wait", why: "paused" } : { do: "land", by: "auto" };
    if (f.review === "none") return { do: "ask" };
    if (f.review === "open") return { do: "wait", why: "review_open" };
    if (f.review === "other") return { do: "wait", why: "review_changes" };
    return { do: "land", by: "screen" };
  }
  if (byOwner) return { do: "wait", why: "review_changes" };
  // A review per step and one accepted by a switch: Plania's landing, never when paused.
  if (f.paused) return { do: "wait", why: "paused" };
  return { do: "land", by: "auto" };
}

// ---- Reads

type Ini = Pick<Task, "id" | "key" | "title" | "prUrl" | "status">;

/** The module review asked after the newest delivery of these steps, and how it was answered. */
async function reviewOf(db: Db, ini: Ini, steps: LandStep[]): Promise<{ state: LandingFacts["review"]; questionId: string | null; stale: string[] }> {
  const last = Math.max(0, ...steps.map((s) => s.deliveredAt?.getTime() ?? 0));
  const r = readerOf(db);
  const asked = await r.find("events", { taskId: ini.id, type: MODULE_REVIEW }, { orderBy: [{ column: "id", desc: true }] });
  const ids = asked.map((a) => (a.payload as { question_id?: unknown }).question_id).filter((x): x is string => typeof x === "string");
  const qs = ids.length ? await r.find("questions", { id: ids }) : [];
  let current: Row<"questions"> | null = null;
  const stale: string[] = [];
  for (const a of asked) {
    const q = qs.find((x) => x.id === (a.payload as { question_id?: unknown }).question_id);
    if (!q) continue;
    if (a.createdAt.getTime() > last) current ??= q;
    else if (!q.answeredAt) stale.push(q.id);
  }
  if (!current) return { state: "none", questionId: null, stale };
  if (!current.answeredAt) return { state: "open", questionId: current.id, stale };
  return { state: OK_ANSWERS.includes(String(current.answer ?? "").trim()) ? "ok" : "other", questionId: current.id, stale };
}

/** PLA-I111-5: every step is internal and none carries a route mismatch. */
async function nothingToSeeOf(db: Db, steps: LandStep[]): Promise<boolean> {
  const mis = await mismatchedOf(db, steps.map((s) => s.id));
  return steps.length > 0 && !ownerLooks(steps.map((s) => ({ cambio: s.cambio, mismatch: mis.has(s.id) })));
}

const prUrlOf = (ini: Ini, steps: LandStep[]): string | null => [ini.prUrl, ...steps.map((s) => s.prUrl)].find((u): u is string => !!u && PR.test(u)) ?? null;

// ---- Writes

/** The branch clashes with the start branch: the newest delivered step goes back, once, and its builder is woken. */
async function conflictBack(db: Db, p: Project, ini: Ini, url: string): Promise<string | null> {
  const newest = await newestDeliveredStep(db, ini.id);
  if (!newest) return null;
  const t = await readerOf(db).get("tasks", { id: newest.id });
  // Only a step still waiting: one already back with its builder is fixing it.
  if (!t || t.status !== ST.inReview) return null;
  const base = startBranchOf(p.settings);
  const ctx = { actor: SYSTEM_ACTOR, system: true, tool: "plania.merge_conflict" };
  await setTask(db, { project: p.slug, key: t.key, status: ST.ready, version: t.version, note: say(LANDING_WORDS).conflictNote(ini.title, base), note_kind: CONFLICT_NOTE_KIND } as never, ctx);
  await recordEvent(db, p, ctx, LANDING_EV.conflict, { id: ini.id, key: ini.key }, { step: t.key, pr: url, base });
  if (t.ownerAgent) {
    const owner = await readerOf(db).get("agents", { id: t.ownerAgent });
    if (owner) await enqueueWake(db, { agent: owner, project: p, taskKey: t.key, reason: landingConflictWake(base, ini.key), appendReason: true }).catch(() => undefined);
  }
  return t.key;
}

/** Whether GitHub says the pull request clashes with its base now. Unknown or unreadable: false (the merge decides). */
async function clashes(url: string): Promise<boolean> {
  const [, repo, number] = PR.exec(url)!;
  const r = await releaseGh.run(["pr", "view", number!, "--repo", repo!, "--json", "mergeable,state"]).catch(() => null);
  if (!r?.ok) return false;
  try {
    const v = JSON.parse(r.stdout) as { mergeable?: string; state?: string };
    return v.state === "OPEN" && v.mergeable === "CONFLICTING";
  } catch {
    return false;
  }
}

export type Landed = { key: string; outcome: "landed" | "asked" | "conflict" | "held" | "waits"; detail?: string };

/** Lands the initiative's pull request into the start branch and moves its steps to Merged. by and review say whose
 *  landing it is. A clash sends the newest step back; any other refusal is recorded once and tried again next pass. */
export async function landInitiative(db: Db, p: Project, ini: Ini, steps: LandStep[], by: "screen" | "auto", reviewId: string | null): Promise<Landed> {
  const url = prUrlOf(ini, steps)!;
  const last = Math.max(0, ...steps.map((s) => s.deliveredAt?.getTime() ?? 0));
  const held = async (error: string, detail: Record<string, unknown>): Promise<Landed> => {
    await recordEvent(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "plania.landing", requestId: `landing-held:${ini.id}:${error}:${last}` }, LANDING_EV.held, { id: ini.id, key: ini.key }, { error, pr: url, ...detail }).catch(() => undefined);
    return { key: ini.key, outcome: "held", detail: error };
  };
  let m: Awaited<ReturnType<typeof mergePr>>;
  try {
    m = await mergePr(db, p, url);
  } catch (e) {
    if (e instanceof ToolError && e.code === "RELEASE_MERGE_FAILED") return held("MERGE_FAILED", { ...(e.detail as Record<string, unknown> | undefined) });
    throw e;
  }
  if (m.kind === "conflict") {
    const step = await conflictBack(db, p, ini, url);
    return { key: ini.key, outcome: "conflict", detail: step ?? undefined };
  }
  if (m.kind === "refused") return held(m.refusal.error, { hint: m.refusal.hint });
  if (!m.sha) return held("MERGE_FAILED", { step: "view" });
  const sha = m.sha;
  const waiting = steps.filter((s) => s.status === ST.inReview);
  // One pr.merged, on the initiative: its one pull request. Already merged outside (GitHub, or a pass that died after the
  // merge): the poller says pr.merged; the steps still move now.
  if (!m.already) {
    await writeTx(db, p, { actor: SYSTEM_ACTOR, system: true, tool: by === "auto" ? "auto.accept" : "plania.landing", requestId: `landing:${ini.id}:${sha}` }, async (_tx, emit) => {
      await emit("pr.merged", { id: ini.id, key: ini.key }, {
        number: m.number,
        url: m.url,
        base: m.base,
        merge_sha: sha,
        by,
        initiative: true,
        steps: waiting.map((s) => ({ key: s.key, commit: s.accepted?.commit ?? s.to, by: s.accepted?.by ?? null })),
        ...(reviewId ? { question_id: reviewId } : {}),
      });
    });
  }
  await mergedNow(db, p, null, { repo: m.repo, number: m.number, url: m.url, sha });
  // Steps whose pr_url the poller has not written yet move too: they are this initiative's, accepted at their commit.
  for (const s of waiting) {
    const now = await readerOf(db).get("tasks", { id: s.id });
    if (now?.status !== ST.inReview) continue;
    await setTask(
      db,
      { project: p.slug, key: s.key, status: ST.merged, note: `PR #${m.number} merged into ${m.base} (${sha.slice(0, 7)})` } as never,
      { actor: SYSTEM_ACTOR, system: true, requestId: `landing:${m.repo}#${m.number}:merged:${sha}:${s.key}`, tool: "plania.landing" },
    ).catch((e) => console.log(`[landing] ${s.key} stays for the poller: ${e instanceof Error ? e.message : String(e)}`));
  }
  void refreshAfterMerge(db, p.slug, m.base, sha);
  return { key: ini.key, outcome: "landed", detail: sha };
}

/** One pass over every open initiative on one branch. Never throws for one initiative. */
export async function sweepLandings(db: Db): Promise<Landed[]> {
  const out: Landed[] = [];
  const r = readerOf(db);
  const inits = await r.find("tasks", { kind: "initiative", status: [...OPEN_INITIATIVE].filter((s) => s !== ST.onHold) });
  const oneBranch = new Set((inits.length ? await r.find("events", { taskId: inits.map((i) => i.id), type: ONE_BRANCH_EVENT }) : []).map((e) => e.taskId));
  const rows = inits.filter((i) => oneBranch.has(i.id));
  if (!rows.length) return out;
  const companyPaused = (await loadSettings(db)).companyPaused;
  const byProject = new Map<string, Project | null>();
  for (const ini of rows) {
    try {
      if (!byProject.has(ini.projectId)) byProject.set(ini.projectId, (await r.get("projects", { id: ini.projectId })) ?? null);
      const p = byProject.get(ini.projectId);
      if (!p) continue;
      const steps = await landStepsOf(db, ini.id);
      const review = await reviewOf(db, ini, steps);
      // A review asked before a later delivery no longer describes the module: it is closed, and a new one follows.
      for (const qid of review.stale) await withdrawReview(db, p, ini, qid, say(LANDING_WORDS).stale).catch(() => false);
      if (!readyToLand(steps)) continue;
      const url = prUrlOf(ini, steps);
      const [pr] = url ? await r.find("pullRequests", { projectId: p.id, url }, { limit: 1 }) : [];
      const d = landingDecision({
        steps,
        closeCleared: await closeCleared(db, p, ini.id),
        pr: !!url,
        ci: pr?.ciState ?? null,
        revision: velocidadOf(p.settings).revision,
        review: review.state,
        paused: !!p.runsPaused || !!companyPaused,
        nothingToSee: await nothingToSeeOf(db, steps),
      });
      if (d.do === "wait") {
        out.push({ key: ini.key, outcome: "waits", detail: d.why });
        continue;
      }
      if (d.do === "ask") {
        // Found once, before the owner spends a look on it: a branch that clashes goes back first.
        if (await clashes(url!)) {
          out.push({ key: ini.key, outcome: "conflict", detail: (await conflictBack(db, p, ini, url!)) ?? undefined });
          continue;
        }
        const waiting = steps.filter((s) => s.status === ST.inReview);
        const blind = waiting.length ? (await r.find("tasks", { id: waiting.map((s) => s.id) })).filter((t) => t.probador?.sin_foto === true) : [];
        const last = Math.max(0, ...steps.map((s) => s.deliveredAt?.getTime() ?? 0));
        await askModuleReview(
          db,
          p,
          { id: ini.id, key: ini.key, title: ini.title, steps: steps.map((s) => ({ id: s.id, key: s.key, title: s.title, status: s.status, sinFoto: blind.some((b) => b.id === s.id) })) },
          { onPhotos: waiting.filter((s) => s.accepted?.by === "auto").length, byPo: waiting.filter((s) => s.accepted?.by === BY_PO).length, oneBranch: true, round: String(last) },
        );
        out.push({ key: ini.key, outcome: "asked" });
        continue;
      }
      const landed = await landInitiative(db, p, ini, steps, d.by, review.state === "ok" ? review.questionId : null);
      // PLA-I108-6: a review still open when the owner's own accepts landed it asks for a second look: it is closed.
      if (landed.outcome === "landed" && review.state === "open" && review.questionId) await withdrawReview(db, p, ini, review.questionId, say(LANDING_WORDS).accepted).catch(() => false);
      out.push(landed);
    } catch (e) {
      console.log(`[landing] ${ini.key}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  return out;
}

/** PLA-I108-6: the owner answered a module review on the screen. Its landing does not wait for the next heartbeat
 *  minute: the sweep runs now (level-triggered, so the minute's own pass finds nothing left to do). Never throws. */
export async function landAfterReview(db: Db, questionId: string): Promise<void> {
  try {
    // The review is asked on its initiative, so its event is among that task's.
    const q = await readerOf(db).get("questions", { id: questionId });
    const asked = q?.taskId ? await readerOf(db).find("events", { taskId: q.taskId, type: MODULE_REVIEW }) : [];
    if (asked.some((e) => (e.payload as { question_id?: unknown } | null)?.question_id === questionId)) await sweepLandings(db);
  } catch (e) {
    console.log(`[landing] after review ${questionId}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  }
}

// PLA-I32-4: what the owner does on a message, from the screen only (POST /api/threads/:id/actions, cookie only).
//   aceptar   a linked ticket In review: Done (a doc, a plan, ops or research work). On a code ticket with a PR
//             (the button says fusionar; both words are accepted) the PR is merged into sandbox with
//             `gh pr merge --merge` through releaseGh (src/mcp/release-ship.ts, the token in
//             ~/.config/plania/github-token), never into another base; pr.merged is recorded with the sha.
//             The GitHub poller then moves the ticket to Merged, as for any merge.
//   cambios   the text goes to the ticket as a note, the ticket goes back to Ready and its owner wakes.
//   responder answers the message's question (the screen's answer, as on Solo tú).
// Each writes action_state {action, at, result} on the message, so the buttons go away. A refusal is 409 with
// a reason and changes nothing; a message already acted on is 409 ALREADY_ACTED.
import { ST } from "../state/status.js";
import { stackHold } from "../runner/stack.js";
import { mergeRules, missingChecks, type Rollup } from "../camino/guard.js";
import type { Db } from "../db/client.js";
import type { ActionState, Project, Task, ThreadMessage } from "../db/schema.js";
import { ToolError } from "../mcp/errors.js";
import { answer } from "../mcp/questions.js";
import { releaseGh } from "../mcp/release-ship.js";
import { SYSTEM_ACTOR, webCtx, writeTx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { enqueueWake } from "../runner/events.js";
import { COMPANY } from "../runner/limits.js";
import { queueRetro } from "../runner/retro.js";
import { DEFAULT_START_BRANCH, startBranchOf } from "../runner/start-branch.js";
import type { ThreadRef } from "../runner/threads.js";
import { emitDomainEvent } from "../store/domain-events.js";
import { landingCheck } from "../asking/landing-check.js";
import { storeOf, readerOf, uowOf } from "../store/port.js";
import { ownerEs } from "../owner.js";
import { ownerName } from "../owner.js";
import { defineWords, say } from "../words.js";

// PLA-I2-10: what the owner reads from the thread's actions, in the install's language; the Spanish is unchanged.
// The request for changes is also stored as a field (owner_changes), so nothing reads these words back.
export const THREAD_ACTION_WORDS = defineWords({
  es: {
    changesNote: (text: string) => `Cambios que pide ${ownerEs()}: ${text}`,
    baseNotWork: "El PR no apunta a la rama de trabajo: desde aquí solo se fusiona ahí.",
    stackFirst: (title: string) => `Primero acepta «${title}»: este paso está construido encima de él.`,
    prNotOpen: (n: unknown) => `El PR #${n} está cerrado sin fusionar: pide cambios o abre otro.`,
    noMergeCommit: "GitHub no muestra el commit de fusión.",
    mergeFailed: "No se pudo fusionar el PR.",
    ruleBlocks: (checks: string) => `La regla de esta rama en Despliegue pide pruebas en verde que este PR no tiene: ${checks}.`,
    conflict: "Choca con lo último que aceptaste: volvió a Taller para ponerla al día y te llega otra vez.",
    conflictNote: (n: number) => `El PR #${n} choca con la rama de trabajo: vuelve a Taller para ponerlo al día con lo último aceptado.`,
    noTicket: "El mensaje no enlaza un ticket de este hilo.",
    notInReview: (k: string, s: string) => `${k} está en ${s}, no En revisión.`,
    notAPr: "Solo una entrega con PR se acepta sola.",
    closed: (k: string, s: string) => `${k} ya está cerrado (${s}).`,
    noQuestion: "El mensaje no trae una pregunta.",
    questionGone: "La pregunta ya no existe.",
    answered: "La pregunta ya tiene respuesta.",
    noMessage: "No hay ese mensaje en este hilo.",
    acted: "Ya actuaste sobre este mensaje.",
    writeChanges: "Escribe qué cambiar.",
    writeAnswer: "Escribe tu respuesta.",
  },
  en: {
    changesNote: (text: string) => `Changes ${ownerName("en")} asks for: ${text}`,
    baseNotWork: "The PR does not aim at the working branch: from here it only merges there.",
    stackFirst: (title: string) => `Accept «${title}» first: this step is built on top of it.`,
    prNotOpen: (n: unknown) => `PR #${n} was closed without merging: ask for changes or open another.`,
    noMergeCommit: "GitHub does not show the merge commit.",
    mergeFailed: "The PR could not be merged.",
    ruleBlocks: (checks: string) => `This branch's rule in Despliegue requires green checks this PR does not have: ${checks}.`,
    conflict: "It clashes with the last thing you accepted: it went back to Taller to catch up and will reach you again.",
    conflictNote: (n: number) => `PR #${n} clashes with the working branch: it goes back to Taller to catch up with the latest accepted work.`,
    noTicket: "The message does not link a ticket in this thread.",
    notInReview: (k: string, s: string) => `${k} is ${s}, not In review.`,
    notAPr: "Only a delivery with a PR is accepted by itself.",
    closed: (k: string, s: string) => `${k} is already closed (${s}).`,
    noQuestion: "The message carries no question.",
    questionGone: "The question no longer exists.",
    answered: "The question already has an answer.",
    noMessage: "That message is not in this thread.",
    acted: "You already acted on this message.",
    writeChanges: "Write what to change.",
    writeAnswer: "Write your answer.",
  },
});
const w = () => say(THREAD_ACTION_WORDS);

// PLA-I2-5: the default; a project's own is startBranchOf(project.settings), the only base Aceptar merges into.
export const MERGE_BASE = DEFAULT_START_BRANCH;
const PR = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
const CODE = new Set(["code", "bug", "debt"]);

export type ActionInput = { message_id: string; action: "aceptar" | "fusionar" | "cambios" | "responder"; text?: string };
export type ActionRefusal = { error: string; status: 404 | 409; hint: string; [k: string]: unknown };
export type ActionDone = { ok: true; action_state: ActionState };

const refuse = (error: string, hint: string, extra: Record<string, unknown> = {}, status: 404 | 409 = 409): ActionRefusal => ({ error, status, hint, ...extra });

async function linkedTicket(db: Db, msg: ThreadMessage, ref: ThreadRef): Promise<Task | null> {
  const link = msg.links.find((l) => l.kind === "ticket" || l.kind === "idea");
  // A link without a ref names no ticket (a missing filter value would match every key).
  if (!link || link.ref == null) return null;
  // On the company thread the key alone names it, and only when one project has it.
  const rows = await readerOf(db).find("tasks", ref.project ? { projectId: ref.project.id, key: link.ref } : { key: link.ref }, { limit: 2 });
  return rows.length === 1 ? rows[0]! : null;
}

async function projectOf(db: Db, t: Task) {
  return (await readerOf(db).get("projects", { id: t.projectId }))!;
}

// The action_state, written in a store write of its own under the thread's project.
async function record(db: Db, ref: ThreadRef, msg: ThreadMessage, state: ActionState): Promise<ActionDone> {
  await storeOf(db).write(ref.project?.id ?? COMPANY, {}, (uow) => uow.update("threadMessages", { id: msg.id }, { actionState: state }));
  return { ok: true, action_state: state };
}

const prOf = (msg: ThreadMessage, t: Task): string | null => msg.links.find((l) => l.kind === "pr" && PR.test(l.ref))?.ref ?? (t.prUrl && PR.test(t.prUrl) ? t.prUrl : null);

// PLA-I40-7: who accepts. "screen" is the owner's click; "auto" is the project's switch (src/api/auto-accept.ts).
// PLA-I3-15: "level" is Plania's server under «Solo si falla» (src/asking/land.ts): the same merge, system actor, after
// the level's check is checked again here (src/asking/landing-check.ts). No MCP tool or agent route reaches this function.
export type AcceptBy = "screen" | "auto" | "level";

async function merge(db: Db, ref: ThreadRef, msg: ThreadMessage, t: Task, url: string, by: AcceptBy = "screen"): Promise<ActionDone | ActionRefusal> {
  const [, repo, number] = PR.exec(url)!;
  const base = startBranchOf((await projectOf(db, t)).settings);
  const gh = async (step: string, args: string[]) => {
    const r = await releaseGh.run(args);
    if (!r.ok) throw new ToolError("RELEASE_MERGE_FAILED", { step, output: r.stderr.slice(0, 500) });
    return r.stdout.trim();
  };
  // PLA-I73-2: a stacked step carries the commits of the step under it; merging it first would land that step
  // without its own review. The step under it goes first.
  const under = await stackHold(db, t.id);
  if (under) return refuse("STACK_ORDER", w().stackFirst(under.title), { under: under.key });
  try {
    const view = JSON.parse(await gh("view", ["pr", "view", number!, "--repo", repo!, "--json", "baseRefName,state,headRefOid,url"])) as {
      baseRefName: string;
      state: string;
      headRefOid: string;
      url: string;
    };
    // Never main, never anything but sandbox: the runner's deny rules hold for the screen too.
    if (view.baseRefName !== base) return refuse("BASE_NOT_SANDBOX", w().baseNotWork, { base: view.baseRefName });
    // Already merged into sandbox (another card or GitHub, before the poller caught up): that is the accept the
    // owner asked for. This message records it; pr.merged is not written twice (the merge already has its event
    // or the poller writes it).
    if (view.state === "MERGED") {
      const done = JSON.parse(await gh("view", ["pr", "view", number!, "--repo", repo!, "--json", "mergeCommit,url"])) as { mergeCommit: { oid: string } | null };
      return record(db, ref, msg, { action: "aceptar", at: new Date().toISOString(), result: { merged: true, already: true, pr: url, base, sha: done.mergeCommit?.oid ?? null, ticket: t.key } });
    }
    if (view.state !== "OPEN") return refuse("PR_NOT_OPEN", w().prNotOpen(number), { state: view.state });
    // PLA-108 (guided test PLA-86): MIA-I10-5 conflicted with sandbox after MIA-40 was accepted, and Aceptar only said
    // «No se pudo fusionar: revisa el PR», a step the owner cannot take. A conflict goes back to Taller to bring the
    // branch up to date, and the owner is told so.
    const { mergeable } = JSON.parse(await gh("view", ["pr", "view", number!, "--repo", repo!, "--json", "mergeable"])) as { mergeable?: string };
    if (mergeable === "CONFLICTING") return conflictBack(db, ref, msg, t, Number(number), url);
    // PLA-I68-3: Camino's rule for this branch (required checks) and how ticket PRs merge (squash once chosen there).
    const rules = await mergeRules(db, await projectOf(db, t));
    const required = rules.required(base);
    const rollup = required.length ? (JSON.parse(await gh("view", ["pr", "view", number!, "--repo", repo!, "--json", "statusCheckRollup"])) as { statusCheckRollup?: Rollup }).statusCheckRollup : [];
    const missing = missingChecks(required, rollup);
    if (missing.length) return refuse("CAMINO_RULE_BLOCKS", w().ruleBlocks(missing.join(", ")), { base, checks: missing });
    try {
      await gh("merge", ["pr", "merge", number!, "--repo", repo!, rules.squash ? "--squash" : "--merge", "--match-head-commit", view.headRefOid]);
    } catch (e) {
      // PLA-108: right after another PR lands on sandbox GitHub answers mergeable UNKNOWN, and the merge itself is
      // what says «not mergeable: the merge commit cannot be cleanly created». That is the same conflict.
      if (e instanceof ToolError && e.code === "RELEASE_MERGE_FAILED" && NOT_MERGEABLE.test(String((e.detail as { output?: string } | undefined)?.output ?? ""))) {
        return conflictBack(db, ref, msg, t, Number(number), url);
      }
      throw e;
    }
    const after = JSON.parse(await gh("view", ["pr", "view", number!, "--repo", repo!, "--json", "mergeCommit,url"])) as { mergeCommit: { oid: string } | null; url: string };
    const sha = after.mergeCommit?.oid;
    if (!sha) return refuse("MERGE_FAILED", w().noMergeCommit, { step: "view" });
    const project = await projectOf(db, t);
    // An automatic accept is the server's write and names the evidence it stood on.
    const auto = by !== "screen";
    const [pass] = auto ? await readerOf(db).find("results", { taskId: t.id, verdict: "pass" }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 }) : [];
    const ctx = auto ? { actor: SYSTEM_ACTOR, system: true, tool: by === "level" ? "level.land" : "auto.accept" } : { ...webCtx, tool: "screen.thread_merge" };
    await writeTx(db, project, ctx, async (tx, emit) => {
      await emit("pr.merged", { id: t.id, key: t.key }, { number: Number(number), url: after.url || view.url, base, merge_sha: sha, by, message_id: msg.id, ...(auto ? { evidence_id: pass?.id ?? null } : {}) });
      // PLA-I3-3: the accept as a domain event, in the same commit as its pr.merged.
      await emitDomainEvent(uowOf(tx), { type: "change.accepted", projectId: project.id, taskKey: t.key, payload: { by, pr: Number(number), url: after.url || view.url, merge_sha: sha } });
    });
    await mergedNow(db, project, t, { repo: repo!, number: Number(number), url: after.url || view.url, sha });
    return record(db, ref, msg, { action: "aceptar", at: new Date().toISOString(), result: { merged: true, pr: url, base, sha, ticket: t.key, ...(auto ? { by } : {}) } });
  } catch (e) {
    if (e instanceof ToolError && e.code === "RELEASE_MERGE_FAILED") return refuse("MERGE_FAILED", w().mergeFailed, e.detail);
    throw e;
  }
}

// PLA-108: the delivery's PR conflicts with sandbox. The ticket goes back to Ready with a note saying why, and its owner
// (Taller) gets one wake whose reason is the instruction; a wake already queued for it takes the reason too.
const NOT_MERGEABLE = /not mergeable|cannot be cleanly created|merge conflict/i;
export const conflictWake = (base: string) =>
  `The PR conflicts with ${base} (work accepted after this branch was cut). Merge origin/${base} into the branch, resolve the conflict keeping both changes, run the tests, push and finish again with the same muestra.`;
// PLA-I82-27 (guided test 4): the move and its note are Plania's, not the owner's (the note read as if he had written
// it), and the delivery's card closes saying why it went back, as QA's and El Probador's returns do (action «cambios»,
// by «plania»): the card stays in place with that line instead of vanishing with no word.
async function conflictBack(db: Db, ref: ThreadRef, msg: ThreadMessage, t: Task, number: number, url: string): Promise<ActionRefusal> {
  const project = await projectOf(db, t);
  const base = startBranchOf(project.settings);
  const ctx = { actor: SYSTEM_ACTOR, system: true, tool: "plania.merge_conflict" };
  await setTask(db, { project: project.slug, key: t.key, status: "Ready", version: t.version, note: w().conflictNote(number) } as never, ctx);
  await record(db, ref, msg, { action: "cambios", at: new Date().toISOString(), result: { ticket: t.key, status: ST.ready, text: w().conflict, by: "plania", conflict: true, pr: url } });
  if (t.ownerAgent) {
    const owner = await readerOf(db).get("agents", { id: t.ownerAgent });
    if (owner) await enqueueWake(db, { agent: owner, project, taskKey: t.key, reason: conflictWake(base), appendReason: true }).catch(() => undefined);
  }
  return refuse("MERGE_CONFLICT", w().conflict, { key: t.key, pr: number });
}

// PLA-82 (F-31): the merge Plania just made is known now; the floor read «Publicar 4 cambios» with the step still
// «en revisión» for ~40 s until the GitHub poller saw it. The stored PR becomes merged (so the poller does not say
// pr.merged twice) and the In review tickets it carries move to Merged, as the poller would.
async function mergedNow(db: Db, project: Project, t: Task, pr: { repo: string; number: number; url: string; sha: string }): Promise<void> {
  await storeOf(db).write(project.id, {}, (uow) =>
    uow.update("pullRequests", { projectId: project.id, repo: pr.repo, number: pr.number }, { state: "merged", mergeSha: pr.sha, mergedAt: uow.now, baseBranch: startBranchOf(project.settings) }),
  );
  const sharing = await readerOf(db).find("tasks", { projectId: project.id, prUrl: pr.url, status: "In review" });
  const moving = [t, ...sharing.filter((x) => x.id !== t.id)];
  for (const m of moving) {
    await setTask(
      db,
      { project: project.slug, key: m.key, status: "Merged", note: `PR #${pr.number} merged into ${startBranchOf(project.settings)} (${pr.sha.slice(0, 7)})` } as never,
      { actor: SYSTEM_ACTOR, system: true, requestId: `accept:${pr.repo}#${pr.number}:merged:${pr.sha}:${m.key}`, tool: "screen.thread_merge" },
    ).catch((e) => console.log(`[accept] ${m.key} stays for the poller: ${e instanceof Error ? e.message : String(e)}`));
  }
}

async function accept(db: Db, msg: ThreadMessage, ref: ThreadRef, by: AcceptBy = "screen"): Promise<ActionDone | ActionRefusal> {
  const t = await linkedTicket(db, msg, ref);
  if (!t) return refuse("NO_TICKET", w().noTicket);
  if (t.status !== "In review") return refuse("NOT_IN_REVIEW", w().notInReview(t.key, t.status), { key: t.key, status: t.status });
  // PLA-I74-10: a delivery photographed on the wrong page is never accepted, from the card or by the auto switch.
  if (t.probador?.wrong) return refuse("PHOTO_WRONG_PAGE", t.probador.error ?? "");
  const pr = prOf(msg, t);
  // PLA-I3-15: at the moment of landing, the level's check again: a fixed kind, a stored level the check ignores or a
  // proof that stopped holding sends the delivery back to the owner's Aceptar.
  if (by === "level") {
    const check = await landingCheck(db, await projectOf(db, t), t);
    if (!check.ok) return refuse("LEVEL_HOLDS", check.hold, { key: t.key, hold: check.hold, ...(check.effective?.ignored ? { ignored: check.effective.ignored } : {}) });
  }
  if (pr && CODE.has(t.workType ?? "code")) return merge(db, ref, msg, t, pr, by);
  // Only a PR is accepted automatically: a doc or a plan is the owner's to read.
  if (by !== "screen") return refuse("NOT_A_PR", w().notAPr);
  const project = await projectOf(db, t);
  await setTask(db, { project: project.slug, key: t.key, status: "Done", version: t.version } as never, { ...webCtx, tool: "screen.thread_accept" });
  return record(db, ref, msg, { action: "aceptar", at: new Date().toISOString(), result: { ticket: t.key, status: "Done" } });
}

async function changes(db: Db, msg: ThreadMessage, ref: ThreadRef, text: string): Promise<ActionDone | ActionRefusal> {
  const t = await linkedTicket(db, msg, ref);
  if (!t) return refuse("NO_TICKET", w().noTicket);
  if (["Done", "Won't do", "Merged", "Released"].includes(t.status)) return refuse("TICKET_CLOSED", w().closed(t.key, t.status), { key: t.key, status: t.status });
  const project = await projectOf(db, t);
  await setTask(db, { project: project.slug, key: t.key, status: "Ready", version: t.version, note: w().changesNote(text), owner_changes: text } as never, { ...webCtx, tool: "screen.thread_changes" });
  // Moving to Ready wakes a PO-owned ticket's PO, or Taller for code (the event hook). Any other owner is
  // woken here, unless it already has a run queued or running.
  let wake: string = "event";
  if (t.ownerAgent) {
    const owner = await readerOf(db).get("agents", { id: t.ownerAgent });
    // PLA-I60-1: one run per work item; a run already on this ticket takes the request too.
    if (owner) {
      const out = await enqueueWake(db, { agent: owner, project, taskKey: t.key, reason: "changes requested" });
      wake = out.kind === "queued" || out.reason === "coalesced" ? "queued" : out.reason;
    }
  }
  // AUDIT-10: a delivery the owner sent back gets one retro (settings.qa.retro), once per delivery.
  await queueRetro(db, { project, task: t, cause: "owner_changes", why: text, delivery: msg.id }).catch(() => undefined);
  return record(db, ref, msg, { action: "cambios", at: new Date().toISOString(), result: { ticket: t.key, status: "Ready", text, wake } });
}

async function reply(db: Db, ref: ThreadRef, msg: ThreadMessage, text: string): Promise<ActionDone | ActionRefusal> {
  if (!msg.questionId) return refuse("NO_QUESTION", w().noQuestion);
  const r = readerOf(db);
  const q = await r.get("questions", { id: msg.questionId });
  if (!q) return refuse("NO_QUESTION", w().questionGone);
  if (q.answeredAt) return refuse("ALREADY_ANSWERED", w().answered, { answer: q.answer });
  const project = await r.get("projects", { id: q.projectId });
  await answer(db, { project: project!.slug, question_id: q.id, answer: text }, { ...webCtx, tool: "screen.thread_answer" });
  return record(db, ref, msg, { action: "responder", at: new Date().toISOString(), result: { question_id: q.id, answer: text } });
}

export async function threadAction(db: Db, ref: ThreadRef, input: ActionInput, by: AcceptBy = "screen"): Promise<ActionDone | ActionRefusal> {
  // A missing message id names no message (a missing filter value would match any).
  const msg = input.message_id == null ? undefined : await readerOf(db).get("threadMessages", { id: input.message_id, threadId: ref.thread.id });
  if (!msg) return refuse("MESSAGE_NOT_FOUND", w().noMessage, {}, 404);
  if (msg.actionState) return refuse("ALREADY_ACTED", w().acted, { action_state: msg.actionState });
  const text = input.text?.trim() ?? "";
  if (input.action === "aceptar" || input.action === "fusionar") return accept(db, msg, ref, by);
  if (!text) return refuse("TEXT_REQUIRED", input.action === "cambios" ? w().writeChanges : w().writeAnswer);
  if (input.action === "cambios") return changes(db, msg, ref, text);
  return reply(db, ref, msg, text);
}

import type { Db } from "../db/client.js";
import { LEGACY_ASK_FIELD } from "../db/legacy-names.js";
import type { decisions, delegatedAnswers, questions, Actor, Task } from "../db/schema.js";
import { readerOf, uowOf } from "../store/port.js";
import type { Reader, UnitOfWork } from "../store/types.js";
import { decisionShape } from "./decisions.js";
import { isUuidText } from "./docs.js";
import { ToolError } from "./errors.js";
import { TERMINAL, assertTransition } from "./lifecycle.js";
import { deadRunOwner, findProject, liveOwner, requireTask, writeReply } from "./queries.js";
import { WEB_ACTOR, isScreenActor, iso, writeTx, type Ctx, type Emit, type Q } from "./tx.js";
import { ST } from "../state/status.js";
import { TECHNICAL_HINT, answeredRepeat, operatorCard, technicalTerms } from "./ask-guard.js";

// Evidence answer_delegated already checked. The stored actor on the question stays the owner.
export type AnswerDelegation = { messageId: string; quote: string; actor: Actor };

export type DelegatedView = { message_id: string; quote: string; at: string; by: Actor };

// Questions for the owner live in Plania, not in one session's chat. ask puts a ticket in Needs owner
// (initiatives keep their status); answer records the reply, logs a decision on the task when the
// caller gives decision_text and, once no question is left open, puts the ticket back where it was.

type QuestionRow = typeof questions.$inferSelect;

export function questionShape(q: QuestionRow, taskKey: string, delegated?: DelegatedView | null) {
  return {
    id: q.id,
    task_key: taskKey,
    question: q.question,
    options: q.options,
    asked_by: q.askedBy,
    asked_at: iso(q.askedAt),
    answer: q.answer,
    answered_by: q.answeredBy,
    answered_at: iso(q.answeredAt),
    decision_id: q.decisionId,
    // 2.8: what else waits on this answer, and how soon the owner is needed.
    blocks: q.blocks,
    urgency: q.urgency,
    human_only: q.humanOnly,
    // Present only when plania-bot recorded the owner's instruction. The screen click has no row.
    ...(delegated ? { delegated } : {}),
  };
}

function delegatedView(row: typeof delegatedAnswers.$inferSelect): DelegatedView {
  return { message_id: row.messageId, quote: row.quote, at: iso(row.createdAt), by: row.actor };
}

export const URGENCIES = ["now", "soon", "whenever"] as const;
export type Urgency = (typeof URGENCIES)[number];

// One release: an older client may still send the removed field. It is not stored.
export const LEGACY_ASK_HINT =
  "ignored an obsolete field from an older client; ideas move stage by stage with only the stage doc checked";

export async function taskQuestions(db: Q, t: Pick<Task, "id" | "key">) {
  const r = readerOf(db);
  const rows = await r.find("questions", { taskId: t.id }, { orderBy: [{ column: "askedAt" }] });
  const ids = rows.map((q) => q.id);
  const stamps = ids.length ? await r.find("delegatedAnswers", { questionId: ids }) : [];
  const byQuestion = new Map(stamps.filter((s) => s.questionId).map((s) => [s.questionId, delegatedView(s)]));
  return rows.map((q) => questionShape(q, t.key, byQuestion.get(q.id)));
}

// The key of each task, by id.
async function taskKeys(r: Reader, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  return new Map((unique.length ? await r.find("tasks", { id: unique }) : []).map((t) => [t.id, t.key]));
}

export async function openQuestions(db: Q, projectId: string) {
  const r = readerOf(db);
  const rows = await r.find("questions", { projectId, answeredAt: null }, { orderBy: [{ column: "askedAt" }] });
  const keys = await taskKeys(r, rows.map((q) => q.taskId));
  // Only questions whose task is there, as the join with tasks had it.
  return rows.filter((q) => keys.has(q.taskId)).map((q) => questionShape(q, keys.get(q.taskId)!));
}

// A status move made by a question: the version goes up by one from the row as it is now, and the
// timestamps come from the write's clock. A task that is gone is left alone, as the UPDATE did.
async function moveStatus(uow: UnitOfWork, taskId: string, status: string): Promise<void> {
  const cur = await uow.get("tasks", { id: taskId });
  if (!cur) return;
  const [moved] = await uow.update(
    "tasks",
    { id: taskId, version: cur.version },
    { status, statusChangedAt: uow.now, version: cur.version + 1, updatedAt: uow.now },
  );
  // Writes are serialized, so the version cannot move between the read and here.
  if (!moved) throw new ToolError("STALE_VERSION", { current_version: cur.version });
}

export async function ask(
  db: Db,
  input: { project: string; key: string; question: string; options?: string[]; blocks?: string[]; urgency?: Urgency; human_only?: boolean } & Record<string, unknown>,
  ctx: Ctx,
) {
  if (!input.question.trim()) throw new ToolError("INVALID_QUESTION");
  if (input.urgency !== undefined && !(URGENCIES as readonly string[]).includes(input.urgency)) throw new ToolError("INVALID_QUESTION", { field: "urgency", accepts: URGENCIES });
  // PLA-I20-1: a 2.16 client may still send the removed field. Ignore it and say so.
  const legacy = input[LEGACY_ASK_FIELD];
  const ignoredLegacy = legacy !== undefined && legacy !== null;
  const p = await findProject(db, input.project);
  // PLA-I82-10: an agent's technical question never reaches the owner; it becomes the operator's card.
  if (!ctx.human) {
    const terms = technicalTerms([input.question, ...(input.options ?? [])].join("\n"));
    if (terms.length) {
      const t = await requireTask(db, p.id, input.key);
      const card = await operatorCard(db, p, t, input.question, terms).catch(() => null);
      throw new ToolError("OWNER_QUESTION_TECHNICAL", { terms, operator_card: card, hint: card ? TECHNICAL_HINT : `${TECHNICAL_HINT} No card could be filed: say it in your result.` });
    }
  }
  return writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const t = await requireTask(tx, p.id, input.key);
    // PLA-I82-11: the owner answered this already on this ticket.
    if (!ctx.human) {
      const done = await answeredRepeat(tx, t, input.question);
      if (done)
        throw new ToolError("QUESTION_ALREADY_ANSWERED", {
          question_id: done.id,
          question: done.question,
          answer: done.answer,
          answered_at: iso(done.answeredAt),
          hint: "apply the owner's answer; if something changed since, ask about the new fact itself",
        });
    }
    // blocks: other keys this answer holds up; each must exist (canonical keys are stored).
    const blocks: string[] = [];
    for (const k of input.blocks ?? []) {
      const b = await requireTask(tx, p.id, k);
      if (!blocks.includes(b.key)) blocks.push(b.key);
    }
    if ((TERMINAL as readonly string[]).includes(t.status)) {
      throw new ToolError("INVALID_TRANSITION", { from: t.status, to: "Needs owner", hint: "the task is closed" });
    }
    const options = input.options ?? [];
    const moves = t.kind === "ticket" && t.status !== "Needs owner";
    if (moves) assertTransition(t.kind, t.status, "Needs owner", { via: "ask" });
    const humanOnly = input.human_only ?? false;
    const q = await uow.insert("questions", {
      projectId: p.id,
      taskId: t.id,
      question: input.question,
      options,
      blocks,
      urgency: input.urgency ?? null,
      humanOnly,
      statusBefore: moves ? t.status : null,
      askedBy: ctx.actor,
    });
    if (moves) {
      // The lease stays: the asker keeps the ticket while the owner thinks (heartbeat to keep it).
      await moveStatus(uow, t.id, "Needs owner");
      await emit("task.status", t, { from: t.status, to: "Needs owner" });
    }
    await emit("question.asked", t, { question_id: q.id, question: q.question, options: q.options, blocks: q.blocks, urgency: q.urgency, human_only: q.humanOnly });
    const u = await requireTask(tx, p.id, t.key);
    // 2.13: the reply says where the wait now lives, so nobody also writes it into next_action or a note.
    const waits = u.status === "Needs owner" ? "the ticket waits in Needs owner until they answer" : "the question waits in the owner's inbox until they answer";
    return writeReply(tx, u, ctx, moves ? ["questions", "status"] : ["questions"], {
      question_id: q.id,
      waits,
      question: questionShape(q, t.key),
      ...(ignoredLegacy ? { hint: LEGACY_ASK_HINT } : {}),
    });
  });
}

// The screen path. A human_only question needs the session cookie.
// answer_delegated does not call this: it uses answerInTx inside its own transaction.
// PLA-197: the stored answer of a question the owner dismissed from the screen («Descartar»). It reads as no choice,
// wakes nobody (the event carries dismissed: true, src/runner/events.ts) and parks a ticket that would go back to Ready
// in Backlog. Only the screen sets it: answerInTx refuses this text without the dismissed flag, and no MCP tool
// passes that flag.
export const DISMISSED_ANSWER = "Dismissed by the owner: no option was chosen. Do not ask this again unless something has changed.";

export async function answer(
  db: Db,
  input: { project: string; question_id: string; answer: string; decision_text?: string; dismissed?: boolean },
  ctx: Ctx,
) {
  if (!input.answer.trim()) throw new ToolError("INVALID_QUESTION", { field: "answer" });
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, (tx, emit) => answerInTx(tx, emit, p, input, ctx));
}

export async function answerInTx(
  tx: Q,
  emit: Emit,
  p: { id: string },
  input: { question_id: string; answer: string; decision_text?: string; dismissed?: boolean },
  ctx: Ctx,
  delegation?: AnswerDelegation,
) {
  const dismissed = input.dismissed === true;
  if (dismissed !== (input.answer === DISMISSED_ANSWER)) throw new ToolError("INVALID_QUESTION", { field: "answer" });
  if (dismissed && (delegation || !ctx.human || !isScreenActor(ctx.actor))) throw new ToolError("HUMAN_ONLY", { hint: "only the owner's screen dismisses a question" });
  const uow = uowOf(tx);
  const q = isUuidText(input.question_id) ? await uow.get("questions", { projectId: p.id, id: input.question_id }) : undefined;
  const t = q ? await uow.get("tasks", { id: q.taskId }) : undefined;
  if (!q || !t) throw new ToolError("QUESTION_NOT_FOUND", { question_id: input.question_id });
  if (q.answeredAt) throw new ToolError("ALREADY_ANSWERED", { answer: q.answer, answered_by: q.answeredBy });
  // A human_only question is answered on the screen as free text.
  // human is set only by the screen session. The actor must be the screen actor too, so a caller
  // that spoofs the session id cannot store the answer. delegation is set only by answer_delegated,
  // after it has already required actor agent plania-bot and the owner's quote.
  if (q.humanOnly && !delegation) {
    if (!ctx.human || !isScreenActor(ctx.actor)) {
      throw new ToolError("HUMAN_ONLY", { hint: "a human-only question is answered on the owner's screen; bots are refused" });
    }
  }
  if (delegation) {
    // answer_delegated closes one human_only question that has named options.
    const named = q.options.length > 0 && q.humanOnly;
    if (!named) throw new ToolError("NOT_DELEGABLE", { question_id: q.id, hint: "a named human_only option, or the screen" });
    if (!q.options.includes(input.answer)) throw new ToolError("INVALID_QUESTION", { field: "option" });
    // One delegated answer per question. This lookup is what enforces it; the unique index backs it up.
    const prior = await uow.get("delegatedAnswers", { questionId: q.id });
    if (prior) throw new ToolError("DELEGATION_LIMIT", { reason: "question", question_id: q.id });
  }

  // 2.1: an answer is a decision only when the caller says what was decided (decision_text);
  // otherwise the answer stays on the question and the decision log keeps its signal.
  // A human_only answer is the owner's, whatever else the caller sent. A delegated
  // answer is his too: the bot is only the messenger, and the evidence row says so.
  const by = delegation || q.humanOnly ? WEB_ACTOR : ctx.actor;
  let stamp: DelegatedView | undefined;
  if (delegation) {
    const stored = await uow.insert("delegatedAnswers", {
      projectId: p.id,
      questionId: q.id,
      messageId: delegation.messageId,
      quote: delegation.quote,
      actor: delegation.actor,
    });
    stamp = delegatedView(stored);
  }
  let d: typeof decisions.$inferSelect | undefined;
  if (input.decision_text?.trim()) {
    if (/^\s*\d{4}-\d{2}-\d{2}\b/.test(input.decision_text)) throw new ToolError("TEXT_HAS_DATE");
    d = await uow.insert("decisions", { projectId: p.id, line: input.decision_text.trim().slice(0, 2_000), taskId: t.id, tags: ["answer"], actor: by });
  }
  const [answered] = await uow.update(
    "questions",
    { id: q.id },
    { answer: input.answer, answeredBy: by, answeredAt: uow.now, decisionId: d?.id ?? null },
  );
  const evidence = stamp ? { delegated: stamp } : {};
  await emit("question.answered", t, { question_id: q.id, answer: input.answer, decision_id: d?.id ?? null, ...evidence, ...(dismissed ? { dismissed: true } : {}) }, by);
  if (d) await emit("decision.added", t, { decision_id: d.id, text: d.line, tags: ["answer"] }, by);

  // Back to where it was once nothing is left open. In progress without a live lease is Ready.
  // The status to go back to is the one saved by the newest question that moved the ticket.
  const asked = await uow.find("questions", { taskId: t.id }, { orderBy: [{ column: "askedAt", desc: true }] });
  const first = asked.find((x) => x.statusBefore !== null);
  const stillOpen = asked.some((x) => x.answeredAt === null);
  const changed = ["questions"];
  if (t.status === "Needs owner" && !stillOpen) {
    let to = first?.statusBefore ?? "Ready";
    // PLA-160 (F-33): the run that asked has usually ended, but its lease runs on for ~25 minutes, and the run the
    // answer wakes writes under a new session: it could not claim the ticket and waited. A runner run that is no
    // longer live gives its claim back here, so the woken run claims at once. A live run, or a person, keeps it.
    let owner = liveOwner(t);
    if (owner && (await deadRunOwner(tx, owner))) {
      await uow.update("tasks", { id: t.id }, { owner: null, claimedAt: null, leaseUntil: null });
      await emit("claim.released", t, { owner: t.owner, reason: "answered" });
      owner = null;
      changed.push("claim");
    }
    if (to === "In progress" && !owner) to = "Ready";
    // PLA-197: a dismissed question leaves its ticket parked, not queued for a run that would ask again.
    if (dismissed && to === ST.ready) to = ST.backlog;
    assertTransition(t.kind, t.status, to, { via: "answer" });
    await moveStatus(uow, t.id, to);
    await emit("task.status", t, { from: t.status, to });
    changed.push("status");
  }
  const u = await requireTask(tx, p.id, t.key);
  return writeReply(tx, u, ctx, changed, {
    question: questionShape(answered!, t.key, stamp),
    decision: d ? decisionShape(d, t.key) : null,
  });
}

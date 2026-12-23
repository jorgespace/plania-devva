// PLA-I122: the owner's answers and comments from Plania Light. They come back in the sync answer, as ideas do, and
// are applied here with the screen's own functions (actOnDecision, ownerPosts): Light decides nothing by itself.
//   received   kept in machine_state (light.answers) in one serialized write, so the same one handed back twice is one.
//   applying   taken by one pass before anything is done: an answer is never applied twice. One found applying when
//              this process starts again was cut in the middle: if its card is answered now, that was it; else failed.
//   applied | refused (with why), which Light hears in the next send's answer_updates.
// Refused, never guessed: a card whose words changed since he saw it (changed), one already answered (late), one that
// is gone, an approve that has to wait (held), and anything a card does not offer (not_allowed).
import type { Db } from "../db/client.js";
import { actOnDecision, decisionsRead } from "../api/company-decisions.js";
import { ownerPosts } from "../api/threads.js";
import type { ANSWER_REFUSALS, PendingAnswer } from "../lib/light-contract.js";
import { resolveThread } from "../runner/threads.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { buildCards, cardActions, inputOf, uuidOf } from "./cards.js";
import type { AnswerUpdate } from "./snapshot.js";
import { FORGET_ANSWERS_MS, readAnswers, updateAnswers, type LightAnswer } from "./state.js";

export type AnswerRefusal = (typeof ANSWER_REFUSALS)[number];
type Outcome = { status: "applied" } | { status: "refused"; reason: AnswerRefusal };

const LIGHT_ANSWER_WORDS = defineWords({
  es: { about: (key: string, title: string, text: string) => `Sobre ${key} «${title}», desde Plania Light:\n${text}` },
  en: { about: (key: string, title: string, text: string) => `About ${key} «${title}», from Plania Light:\n${text}` },
});

const refused = (reason: AnswerRefusal): Outcome => ({ status: "refused", reason });

/** Keeps the answers Plania did not have yet. Returns how many were new. */
export async function receiveAnswers(db: Db, pending: PendingAnswer[], now: Date): Promise<number> {
  if (!pending.length) return 0;
  let fresh = 0;
  await updateAnswers(db, (all) => {
    const next = { ...all };
    fresh = 0;
    for (const a of pending) {
      if (next[a.id]) continue;
      next[a.id] = { id: a.id, answer: a, received_at: now.toISOString(), status: "received", reason: null, decided_at: null, reported: null };
      fresh += 1;
    }
    return next;
  });
  return fresh;
}

async function applyOne(db: Db, a: PendingAnswer, known: string[], again: boolean): Promise<Outcome> {
  if (a.action === "comment") {
    // Cut in the middle: it may have reached the PO already, so it is not sent twice.
    if (again) return refused("failed");
    const r = readerOf(db);
    const p = await r.get("projects", { slug: a.project_slug });
    const t = p ? await r.get("tasks", { projectId: p.id, key: a.key }) : undefined;
    if (!t) return refused("gone");
    await ownerPosts(db, await resolveThread(db, a.project_slug), say(LIGHT_ANSWER_WORDS).about(a.key, t.title, a.text));
    return { status: "applied" };
  }
  const d = (await decisionsRead(db)).find((x) => x.project === a.project_slug && uuidOf("card", x.id) === a.card);
  if (!d) return refused("gone");
  if (d.state) return again ? { status: "applied" } : refused("late");
  if (!cardActions(d).includes(a.action)) return refused("not_allowed");
  const built = (await buildCards(db, [d], known)).get(d.id);
  if (!built) return refused("gone");
  if (built.card.rev !== a.rev) return refused("changed");
  if (!built.card.actions.includes(a.action)) return refused("held");
  const out = await actOnDecision(db, d.id, inputOf(d, a));
  if (!("error" in out)) return { status: "applied" };
  return refused(out.error === "ALREADY_ACTED" ? "late" : out.error === "DECISION_NOT_FOUND" ? "gone" : "failed");
}

/** Whether this process already looked for answers an earlier one left in the middle. */
const inThisProcess = new Set<string>();

/** Applies what was received, oldest first, one at a time. Returns the projects something was applied in, and how many
 *  answers ended (applied or refused), which Light still has to hear. */
export async function applyAnswers(db: Db, known: string[], now: () => Date = () => new Date()): Promise<{ done: number; projects: string[] }> {
  const slugs = new Set<string>();
  let done = 0;
  const waiting = Object.values(await readAnswers(db))
    .filter((x) => x.status === "received" || (x.status === "applying" && !inThisProcess.has(x.id)))
    .sort((x, y) => x.answer.created_at.localeCompare(y.answer.created_at));
  for (const w of waiting) {
    let mine = false;
    let again = false;
    await updateAnswers(db, (all) => {
      const cur = all[w.id];
      mine = !!cur && cur.status === w.status && !inThisProcess.has(w.id);
      again = cur?.status === "applying";
      return mine ? { ...all, [w.id]: { ...cur!, status: "applying" } } : all;
    });
    if (!mine) continue;
    inThisProcess.add(w.id);
    let out: Outcome;
    try {
      out = await applyOne(db, w.answer, known, again);
    } catch (e) {
      console.log(`[light] answer not applied: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      out = refused("failed");
    }
    await updateAnswers(db, (all) => (all[w.id] ? { ...all, [w.id]: { ...all[w.id]!, status: out.status, reason: out.status === "refused" ? out.reason : null, decided_at: now().toISOString() } } : all));
    done += 1;
    if (out.status === "applied") slugs.add(w.answer.project_slug);
  }
  return { done, projects: [...slugs] };
}

/** What Light has not been told yet about its answers. */
export function answerUpdatesOf(all: Record<string, LightAnswer>): AnswerUpdate[] {
  const out: AnswerUpdate[] = [];
  for (const a of Object.values(all)) {
    if (a.status === "applied" && a.reported !== "applied") out.push({ id: a.id, status: "applied" });
    else if (a.status === "refused" && a.reported !== "refused") out.push({ id: a.id, status: "refused", reason: a.reason ?? "failed" });
    else if ((a.status === "received" || a.status === "applying") && a.reported === null) out.push({ id: a.id, status: "received" });
  }
  return out;
}

/** After Light took a send: what it was told is `reported`, and ended answers it knows about are forgotten in time. */
export async function markAnswersReported(db: Db, sent: AnswerUpdate[], now: Date): Promise<void> {
  if (!sent.length) return;
  await updateAnswers(db, (all) => {
    const next: Record<string, LightAnswer> = {};
    for (const [id, a] of Object.entries(all)) {
      const told = sent.find((u) => u.id === id);
      const cur: LightAnswer = told ? { ...a, reported: told.status } : a;
      if (cur.reported === cur.status && cur.decided_at && now.getTime() - Date.parse(cur.decided_at) > FORGET_ANSWERS_MS) continue;
      next[id] = cur;
    }
    return next;
  });
}

// PLA-I102-2 (PLA-IDEA46): «No cuadra» and «Supuestos» as data: where the stages answer one of the idea's assumptions
// differently, and the map of assumptions by importance and evidence. Pure.
// The real failure: the Idea doc assumed a 10 s timer on by default, Research and Design chose «off by default», and
// the Plan went back to 10 s on by default. Each stop's latest answer is compared; once they all say the same (the PO
// fixed the docs), the assumption is not listed and the badge clears.
import type { IdeaAssumption, IdeaDetail, PedidoStop } from "./api.js";
import { FICHA_CUADRA_WORDS } from "./ficha-cuadra-words.js";
import { words } from "./i18n.js";

/** An answer as compared: case, accents, spaces and punctuation do not count (the server's normQuestion). */
export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export type StopAnswer = { stop: PedidoStop; by: string; answer: string };
export type Disagreement = {
  id: string;
  n: number | null;
  question: string;
  /** Each stop's latest answer, in the stops' order. */
  answers: StopAnswer[];
  /** The distinct answers, as first written: one «Quedarme con esta» each. */
  choices: string[];
  /** His pick, when he made one (the PO is fixing the docs). */
  owner: { answer: string; at: string } | null;
};

/** Each stop's latest answer, in the order the stops first answered. */
export function latestPerStop(a: Pick<IdeaAssumption, "answers">): StopAnswer[] {
  const out: StopAnswer[] = [];
  for (const x of a.answers) {
    const i = out.findIndex((y) => y.stop === x.stop);
    const row = { stop: x.stop, by: x.by, answer: x.answer };
    if (i >= 0) out[i] = row;
    else out.push(row);
  }
  return out;
}

/** The assumptions the stages answer differently. His pick is carried, not a fix: only agreeing docs clear it. */
export function disagreements(d: Pick<IdeaDetail, "assumptions">): Disagreement[] {
  const out: Disagreement[] = [];
  for (const a of d.assumptions ?? []) {
    const answers = latestPerStop(a);
    const choices: string[] = [];
    for (const x of answers) if (!choices.some((c) => norm(c) === norm(x.answer))) choices.push(x.answer);
    if (choices.length > 1) out.push({ id: a.id, n: a.n, question: a.question, answers, choices, owner: a.owner });
  }
  return out;
}

/** How many assumptions the map draws (null: no count on the tab). */
export function supuestosCount(d: Pick<IdeaDetail, "assumptions">): number | null {
  return d.assumptions?.length || null;
}

/** One sentence for the Lista «Te toca» bar when something does not add up; null when everything does. */
export function cuadraLine(d: Pick<IdeaDetail, "assumptions">): string | null {
  const off = disagreements(d);
  if (!off.length) return null;
  return words(FICHA_CUADRA_WORDS).line(off.length, off[0]!.question);
}

/** The answer the idea goes with today: his pick, else the latest stop's. */
export function currentAnswer(a: Pick<IdeaAssumption, "answers" | "owner">): string | null {
  return a.owner?.answer ?? a.answers[a.answers.length - 1]?.answer ?? null;
}

/** PLA-I106-4: the options «Cambiar» offers on a decision: its number (1-based, as the server counts and as `chosen`
 *  says) and whether it is the one in force today (that one cannot be picked again, and the screen says why). */
export function changeChoices(decision: { options: string[]; chosen: number }): { n: number; label: string; current: boolean }[] {
  return decision.options.map((label, i) => ({ n: i + 1, label, current: i + 1 === decision.chosen }));
}

// PLA-I102-4 (PLA-IDEA46): «Investigar» as data: his questions to Research and the unknowns offered as one tap. Pure,
// tested without a browser (test/i102-4-investigar.test.ts).
import type { IdeaConsulta, IdeaDetail, IdeaFinding } from "./api.js";

export const QUESTION_MAX = 500;
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => norm(a).toLowerCase() === norm(b).toLowerCase();

/** The count on the tab (null: none). */
export function investigarCount(d: Pick<IdeaDetail, "consultas">): number | null {
  return d.consultas?.length || null;
}

/** Whether he may still ask: an open idea not promoted to an initiative (the server also refuses one ordered built). */
export const canInvestigar = (d: Pick<IdeaDetail, "status" | "promoted_to">): boolean => d.status === "Open" && !d.promoted_to;

/** Research's unknowns as one-tap questions: trimmed, cut to what the route takes, no repeats, none already asked. */
export function unknownChips(d: Pick<IdeaDetail, "research" | "consultas">): string[] {
  const asked = (d.consultas ?? []).map((c) => c.question);
  const out: string[] = [];
  for (const u of d.research?.unknown ?? []) {
    const q = norm(String(u ?? "")).slice(0, QUESTION_MAX);
    if (q.length < 3 || out.some((x) => same(x, q)) || asked.some((a) => same(a, q))) continue;
    out.push(q);
  }
  return out.slice(0, 6);
}

/** What the box sends: trimmed; null when too short or too long to send. */
export function questionOf(text: string): string | null {
  const q = norm(text);
  return q.length >= 3 && q.length <= QUESTION_MAX ? q : null;
}

/** The answer's first sentence (or line), for a finding row. */
export function firstSentence(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const m = /^(.+?[.!?…])(?:\s|$)/u.exec(line);
  const s = (m?.[1] ?? line).trim();
  return s.length > 220 ? `${s.slice(0, 219).trimEnd()}…` : s;
}

/** Answered questions as findings of the Investigación stop (the lead merges them into the sheet's findings). */
export function consultaFindings(d: Pick<IdeaDetail, "consultas">): IdeaFinding[] {
  return (d.consultas ?? [])
    .filter((c): c is IdeaConsulta & { answer: string } => c.state === "answered" && !!c.answer?.trim())
    .map((c) => ({
      stop: "investigacion" as const,
      line: firstSentence(c.answer),
      source: c.sources[0]?.line ?? null,
      url: c.sources[0]?.url ?? null,
      by: "research",
      at: c.answered_at ?? c.at,
    }));
}

/** Only http(s) addresses become links on the screen. */
export const safeUrl = (u: string | null | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

// PLA-I117-5: what the idea takes for granted, as one deck of cards under the turn on its Resumen. It joins what used
// to live in two places: the PO's decisions on Entendido («Así está bien», «Cambiar a…») and the Supuestos tab (who
// assumed it, how much it matters, whether there is proof, «Pídele pruebas»). «No cuadra» cards come first; then the
// rest in the old map's order: what matters a lot and has no proof first. Pure, tested without a browser.
import type { IdeaAssumption, IdeaDecision, IdeaDetail } from "./api.js";
import { disagreements, type Disagreement } from "./ficha-cuadra.js";

export type DeckCard =
  | { kind: "cuadra"; id: string; dis: Disagreement; a: IdeaAssumption | null; hot: false }
  | { kind: "decision"; id: string; decision: IdeaDecision; a: IdeaAssumption | null; hot: boolean }
  | { kind: "supuesto"; id: string; a: IdeaAssumption; hot: boolean };

const RANK = { high: 0, none: 1, low: 2 } as const;
/** The map's order: importance (high first), then evidence (none or low first). Lower sorts first. */
function score(a: Pick<IdeaAssumption, "importance" | "evidence"> | null): number {
  if (!a) return 50;
  const imp = RANK[a.importance ?? "none"];
  const ev = a.evidence === "low" ? 0 : a.evidence === null ? 1 : 2;
  return imp * 10 + ev;
}
export const isHot = (a: Pick<IdeaAssumption, "importance" | "evidence"> | null): boolean => !!a && a.importance === "high" && a.evidence === "low";

export function deckOf(d: Pick<IdeaDetail, "assumptions" | "decisions">): DeckCard[] {
  const all = d.assumptions ?? [];
  const byN = (n: number) => all.find((a) => a.n === n) ?? null;
  const off = disagreements(d);
  const offIds = new Set(off.map((x) => x.id));
  const cuadra: DeckCard[] = off.map((dis) => ({ kind: "cuadra", id: `c-${dis.id}`, dis, a: all.find((a) => a.id === dis.id) ?? null, hot: false }));
  const rest: (DeckCard & { s: number; i: number })[] = [];
  (d.decisions ?? []).forEach((q, i) => {
    const a = byN(q.n);
    // The same question that does not add up shows once, as its «No cuadra» card: his pick there settles it.
    if (a && offIds.has(a.id)) return;
    rest.push({ kind: "decision", id: `d-${q.n}`, decision: q, a, hot: isHot(a), s: score(a), i });
  });
  all.forEach((a, i) => {
    if (offIds.has(a.id)) return;
    if (a.n !== null && (d.decisions ?? []).some((q) => q.n === a.n)) return;
    rest.push({ kind: "supuesto", id: `s-${a.id}`, a, hot: isHot(a), s: score(a), i: 100 + i });
  });
  rest.sort((x, y) => x.s - y.s || x.i - y.i);
  return [...cuadra, ...rest.map(({ s: _s, i: _i, ...c }) => c as DeckCard)];
}

/** The decisions he left as the PO marked them, and the ones he already confirmed or changed. */
export function deckCounts(d: Pick<IdeaDetail, "decisions">): { total: number; decided: number } {
  const q = d.decisions ?? [];
  return { total: q.length, decided: q.filter((x) => x.state === "decided").length };
}

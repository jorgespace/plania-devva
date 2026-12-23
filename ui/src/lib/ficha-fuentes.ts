// PLA-I102-3 (PLA-IDEA46): «De dónde sale» as data: the idea's sources numbered by kind, and which numbers each part of
// the sheet cites. Pure. The server numbers them (src/api/idea-fuentes.ts): his request, the ones he added, then
// research's and design's, grouped pedido, app, web, diseno.
import type { IdeaDetail, IdeaSource, IdeaSourceKind } from "./api.js";
import type { PartKey } from "./ficha-mesa.js";

export const KIND_ORDER: IdeaSourceKind[] = ["pedido", "app", "web", "diseno"];

export function sourcesOf(d: Pick<IdeaDetail, "sources">): IdeaSource[] {
  return d.sources ?? [];
}
/** The source numbers a part of the sheet cites. */
export function citesOf(d: Pick<IdeaDetail, "sources">, part: PartKey): number[] {
  return sourcesOf(d).filter((s) => s.parts.includes(part)).map((s) => s.n);
}
/** The column's groups, in the kinds' order; a kind with no source has no group. */
export function groupsOf(d: Pick<IdeaDetail, "sources">): { kind: IdeaSourceKind; items: IdeaSource[] }[] {
  const all = sourcesOf(d);
  return KIND_ORDER.map((kind) => ({ kind, items: all.filter((s) => s.kind === kind) })).filter((g) => g.items.length);
}
/** A link the screen may open: http or https only. */
export const safeUrl = (u: string | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);
/** He can add a source while the idea is open and not built. */
export const canAddSource = (d: Pick<IdeaDetail, "status" | "promoted_to">) => d.status === "Open" && !d.promoted_to;

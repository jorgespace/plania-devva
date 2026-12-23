// PLA-I106-4: an idea's stop pages. An idea's stop shows the same page as the initiative's (ficha-paradas-idea.tsx)
// plus, below it, what only an idea has: the parts he can still act on (a decision to change, notes pinned on a frame)
// and what the PO wrote that the shared page does not carry. Pure, tested without a browser.
import type { IdeaDetail, PedidoFicha, PedidoStop } from "./api.js";
import { entendidoCells, plain } from "./ficha-paradas.js";

type Shares = Pick<IdeaDetail, "stops" | "stop" | "state" | "built">;
/** Whether an idea's stop draws the initiative's page. Buzón always does. A stop that has not delivered says so in one
 *  line instead (with «Despertar» when it is quiet), and Lista draws the page only once he said «Constrúyelo»: before
 *  that the page's «Le diste el sí» would not be true. */
export function sharesPage(d: Shares, stop: PedidoStop): boolean {
  if (stop === "buzon") return true;
  if (stop === "lista") return !!d.built || (d.stop === "lista" && d.state === "valvula");
  return !!d.stops.find((s) => s.stop === stop)?.delivered;
}

// Compared as the page writes them: without the markdown marks, one space between words.
const flat = (x: string | null | undefined) => plain(x ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const UNDERSTOOD = /^\s*entend[ií]\s*[:：-]\s*/i;

export type PoKey = keyof Pick<PedidoFicha, "problema" | "solucion" | "fuera" | "tamano" | "riesgos">;
export type PoExtras = { understood: string | null; cells: { key: PoKey; text: string }[] };
/** What the PO wrote on Entendido that the shared page does not show: his «Entendí» sentence (the page only shows it
 *  when it has no cells) and the fields of his own ficha (PLA-112) the page has no cell for. A text the page already
 *  shows is not said twice; a field he did not write is left out (PLA-82: no «Pendiente»). */
export function poExtras(d: Pick<IdeaDetail, "stops" | "ficha" | "ficha_po" | "understood" | "understood_text">): PoExtras {
  const shown = entendidoCells(d);
  const said = new Set(shown.map((c) => flat(c.text)));
  const po = d.ficha_po ?? d.ficha;
  const keys: PoKey[] = ["problema", "solucion", "fuera", "tamano", "riesgos"];
  const cells = keys.map((key) => ({ key, text: (po?.[key] ?? "").trim() })).filter((c) => c.text && !said.has(flat(c.text)));
  const text = (d.understood_text ?? d.understood ?? "").replace(UNDERSTOOD, "").trim();
  return { understood: shown.length > 0 && text && !said.has(flat(text)) ? text : null, cells };
}

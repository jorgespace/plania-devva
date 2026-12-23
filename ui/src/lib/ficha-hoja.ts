// PLA-I117-4 (canvas «La idea en una hoja: una cosa a la vez», Main board): «Cómo llegó aquí», the idea's stops as a
// quiet timeline in the page's left column. Each stop says in one line what it left: the PO's reading, why research was
// not needed, the design chosen, the plan's size; the stop that waits says so. The rail's data (ficha-riel.ts) decides
// each stop's state, so both always agree. Pure, tested without a browser.
import type { IdeaDetail, PedidoStop } from "./api.js";
import type { Riel, RielIcon } from "./ficha-riel.js";
import { ideaHeadOf } from "./ficha-riel.js";
import { sizeLine } from "./construir.js";
import { approachOf } from "./ficha-paradas.js";
import { words } from "./i18n.js";
import { FICHA_HOJA_WORDS } from "./ficha-hoja-words.js";

export type PathRow = { id: PedidoStop; name: string; icon: RielIcon; line: string; time: string | null };

/** The first sentence of a stop's text: the row's summary; the stop's page has the whole of it. */
export function firstSentence(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/[#*_>`]/g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return (m ? m[1]! : t).trim();
}

/** What a delivered stop left, in one line. */
function delivered(d: IdeaDetail, stop: PedidoStop): string | null {
  if (stop === "entendido") return firstSentence(d.understood);
  if (stop === "investigacion") {
    const o = d.research.options.find((x) => x.n === d.research.recommended);
    return o ? o.title : firstSentence(d.research.recommendation);
  }
  if (stop === "diseno") {
    const n = d.frames?.length ?? 0;
    const lead = firstSentence(approachOf(d));
    return [lead, n ? words(FICHA_HOJA_WORDS).frames(n) : null].filter(Boolean).join(" · ") || null;
  }
  if (stop === "plan") return d.plan ? sizeLine(d.plan.steps.length, d.plan.size) : null;
  return null;
}

/** The timeline: every stop the rail shows except «Lo pediste» (his request heads the column already). */
export function pathOf(d: IdeaDetail, riel: Riel): PathRow[] {
  const t = words(FICHA_HOJA_WORDS);
  const head = ideaHeadOf(d);
  return riel.camino
    .filter((c) => c.id !== "buzon")
    .map((c) => {
      const id = c.id as PedidoStop;
      const stop = d.stops.find((s) => s.stop === id);
      if (c.icon === "skip") return { id, name: t.skipped(c.name), icon: c.icon, line: stop?.skipped?.why ?? "", time: null };
      if (c.icon === "you" || c.icon === "live") return { id, name: c.name, icon: c.icon, line: d.stop === id ? head.text : c.tip, time: c.time };
      if (c.icon === "redo") return { id, name: c.name, icon: c.icon, line: t.redo, time: null };
      if (c.icon === "todo") return { id, name: c.name, icon: c.icon, line: t.notYet, time: null };
      return { id, name: c.name, icon: c.icon, line: delivered(d, id) ?? c.tip, time: c.time };
    });
}

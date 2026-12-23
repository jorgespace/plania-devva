// What a visual check is and who may waive one. A leaf: src/mcp/checks.ts and src/mcp/visual-proof.ts both read it.
import { roleOf } from "../runner/limits.js";
import { runPrefixOf } from "../runner/run-session.js";
import { readerOf } from "../store/port.js";
import type { Row } from "../store/types.js";
import type { Ctx, Q } from "./tx.js";

// PLA-I74-11: a check about what the screen shows (how it looks, a still, a viewport) is waived only by the QA lane, a
// QA seat or the owner. The builder waived its own visual checks; nobody had looked.
const VISUAL = /\b(visual(?:es|mente)?|visually|pantallas?|screens?|capturas?|stills?|screenshots?|fotos?|se ve[n]?|verse|looks?|layout|dise[ñn]o|design|viewports?|m[óo]vil|mobile|tel[ée]fono|phone|desktop|escritorio|responsive|\d{3,4}\s?px|\d{3,4}x\d{3,4}|a11y|accesib\w*|contraste|contrast|aparece[n]?|appears?|visible[s]?|render\w*)\b/i;
export const isVisualCheck = (text: string): boolean => VISUAL.test(text);

/** Who may waive a visual check: the owner's screen (human), a server move (system), the QA lane, or a QA seat's run. */
export async function mayWaiveVisual(tx: Q, ctx: Ctx): Promise<boolean> {
  if (ctx.human || ctx.system) return true;
  if (ctx.actor?.session_id === "qa-lane") return true;
  const prefix = runPrefixOf(ctx.actor?.session_id) ?? runPrefixOf(ctx.runSession);
  let seat: Row<"agents"> | undefined;
  if (prefix) {
    const r = readerOf(tx);
    const run = (await r.find("agentRuns", {}, { orderBy: [{ column: "queuedAt", desc: true }] })).find((x) => x.id.replace(/-/g, "").startsWith(prefix));
    if (run) seat = await r.get("agents", { id: run.agentId });
  }
  // Only a run proves a seat: an actor that merely calls itself qa is not one.
  return !!seat && roleOf(seat) === "qa";
}

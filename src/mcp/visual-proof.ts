// PLA-I105-3: visual Done-when items close with photos and never stop the step.
//
// Before: any passing result ticked a visual item (a type check counted), the builder could not waive one
// (WAIVE_VISUAL_FORBIDDEN) and finish refused open items (CHECKS_OPEN), so a builder that could not look asked the
// owner to accept what nobody had seen. Now, for a builder's run on a project Plania photographs (settings.capture):
//   - a visual item is ticked only by a visual or live result that carries a stored still of this ticket
//     (photoProof); any other result leaves it open, with warning VISUAL_NEEDS_PHOTO naming the look tool;
//   - finish on a delivery that carries a muestra (so the photo pass will run) marks the visual items still open as
//     waiting for photos (checks.waiting_photos_at) instead of refusing; waiting items do not hold In review. The
//     builder must have looked, or tried and failed (a look.taken or look.failed event): a run that never called look
//     is told to (VISUAL_NEEDS_PHOTO), which costs it one call and never reaches the owner;
//   - the photo pass settles them: a clean pass ticks them with a visual result of its stills; a pass that sends the
//     step back leaves them open again (settleWaitingPhotos).
// The owner, the QA lane, a QA seat and the server itself keep their own rules (mayWaiveVisual).
import type { Project, Task } from "../db/schema.js";
import { isRunSession } from "../runner/run-session.js";
import { readerOf } from "../store/port.js";
import type { Ctx, Q } from "./tx.js";
import { isVisualCheck, mayWaiveVisual } from "./visual-check.js";

const STILL_LINK = /\/captures\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.png(?:[?#].*)?$/i;
export const stillIdsOf = (attachments: readonly string[] | undefined): string[] => [...new Set((attachments ?? []).map((a) => STILL_LINK.exec(a.trim())?.[1]?.toLowerCase()).filter((x): x is string => !!x))];
const sameCommit = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return true; // unknown on one side: the still's ticket is the tie
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x.length <= y.length ? y.startsWith(x) : x.startsWith(y);
};

export const VISUAL_NEEDS_PHOTO_HINT =
  "a visual item is proven by photos: call look {views}, open the stills, then add_result kind visual with attachments (the stills' image_url) and check_ns. If you cannot look, call finish anyway: on a delivery with a muestra these items wait for the photo pass. Never ask the owner to accept them unseen";

/** The photo rule is for a builder's run on a project Plania can photograph. */
export async function photoRuleApplies(tx: Q, p: Pick<Project, "settings">, ctx: Ctx): Promise<boolean> {
  if (!p.settings?.capture) return false;
  if (ctx.human || ctx.system) return false;
  if (!isRunSession(ctx.actor?.session_id) && !isRunSession(ctx.runSession)) return false;
  return !(await mayWaiveVisual(tx, ctx));
}

/** A visual or live result that carries at least one stored still of this ticket, of the result's commit, taken on a
 * clean worktree when it is a builder's look. */
export async function photoProof(tx: Q, t: Pick<Task, "id">, r: { kind: string; attachments?: readonly string[]; commit?: string | null }): Promise<boolean> {
  if (r.kind !== "visual" && r.kind !== "live") return false;
  const ids = stillIdsOf(r.attachments);
  if (!ids.length) return false;
  const rows = await readerOf(tx).find("captureStills", { taskId: t.id, id: ids, status: "ok" });
  return rows.some((s) => !s.dirty && sameCommit(s.commit, r.commit));
}

const openVisual = async (tx: Q, taskId: string) =>
  (await readerOf(tx).find("checks", { taskId, done: false, waivedAt: null }, { orderBy: [{ column: "n" }] })).filter((c) => isVisualCheck(c.text));

// A builder asking the owner to accept a visual item nobody looked at. The words that give it away, in the two
// languages runs write in: it could not look, or it offers something "as proof" / "to be taken as good".
const UNSEEN =
  /\b(sin (medir|ver|mirar|abrir|probar|comprobar)|no (pude|puedo|pudimos|se pudo|logr[ée]) (medir|ver|mirar|abrir|levantar|arrancar|probar|comprobar|crear|tomar)\w*|no me dej\w+|como prueba|dar(las|los|la|lo)? por (buen|v[áa]lid)\w+|por buenas?|could ?n[o']t (measure|see|look|open|start|verify|take)|unable to (measure|see|look|open|start|verify)|without (measuring|seeing|looking|opening|verifying)|as proof|accept (it|them) (unseen|without))\b/i;
/** ask: a builder's run asks the owner to stand in for photos of an open visual item. */
export async function asksToAcceptUnseen(tx: Q, p: Pick<Project, "settings">, t: Pick<Task, "id">, text: string, ctx: Ctx): Promise<number[] | null> {
  if (!UNSEEN.test(text) || !isVisualCheck(text)) return null;
  if (!(await photoRuleApplies(tx, p, ctx))) return null;
  const open = await openVisual(tx, t.id);
  return open.length ? open.map((c) => c.n) : null;
}

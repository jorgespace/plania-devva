// PLA-I102-5 (PLA-IDEA46): «Llegando» as data: what a running stage found so far and what it looks at now, and the
// findings each stop keeps after its delivery. Pure, tested without a browser (test/i102-5-llegando.test.ts).
// Real failure: while Research worked an idea the screen showed a big empty «Investigación en curso» panel for minutes.
import type { IdeaDetail, IdeaFinding, PedidoStop } from "./api.js";
import { seatName } from "./corriente.js";
import { stopSeat } from "./ficha-riel.js";
import { FICHA_LLEGANDO_WORDS } from "./ficha-llegando-words.js";
import { words } from "./i18n.js";
import { consultaFindings } from "./ficha-investigar.js";
import { arranqueOf } from "./arranque.js";

const w = () => words(FICHA_LLEGANDO_WORDS);
/** At most this many findings show in the live block; the rest are counted. */
export const SHOWN = 3;

/** The stop a running stage fills: the idea stage (Buzón until the PO's «Entendí») writes Entendido. */
export const workStop = (stop: PedidoStop): PedidoStop => (stop === "buzon" ? "entendido" : stop);

/** A seat as the block names it: «El PO», «Research», «Artist». */
export const workerName = (role: string) => (role === "product-owner" || role === "po" ? w().thePo : seatName(role));

/** The findings of the stop being worked now (none when nothing runs), oldest first. */
export function arrivingOf(d: Pick<IdeaDetail, "findings" | "stop" | "state">): IdeaFinding[] {
  return d.state === "trabajando" ? findingsOf(d, workStop(d.stop)) : [];
}

/** One stop's findings, oldest first; they stay with that stop's delivery. */
export function findingsOf(d: Pick<IdeaDetail, "findings"> & Partial<Pick<IdeaDetail, "consultas">>, stop: PedidoStop): IdeaFinding[] {
  // PLA-I102-4: his questions' answers are Research's findings too, with their sources.
  const own = (d.findings ?? []).filter((f) => f.stop === stop);
  const asked = stop === "investigacion" ? consultaFindings(d) : [];
  return [...own, ...asked].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** «unos 6 min», «menos de un minuto», «unas 2 h». */
export function durationWords(ms: number): string {
  const t = w();
  if (ms < 60_000) return t.lessThanMin;
  const min = Math.round(ms / 60_000);
  if (min < 90) return t.minutes(min);
  return t.hours(Math.round(min / 60));
}

/** How long the stop it sits on usually takes, for the idea's bottom bar: «Research suele tardar unos 6 min». Null when
 *  the project has too few deliveries of that stage, or the idea is not open. */
export function usualLine(d: Pick<IdeaDetail, "usual_ms" | "stop" | "status" | "promoted_to" | "kind">): string | null {
  if (d.status !== "Open" || d.promoted_to || d.kind === "initiative") return null;
  const stop = workStop(d.stop);
  const ms = d.usual_ms?.[stop];
  if (ms == null || stop === "lista") return null;
  return w().usualLine(workerName(stopSeat(stop)), durationWords(ms));
}

export type LlegandoView = {
  /** Who works it: «Research», «El PO». */
  who: string;
  /** When the run started (ISO), when known. */
  since: string | null;
  /** «suele tardar unos 6 min», when the project knows. */
  usual: string | null;
  /** What it looks at now. */
  searching: string | null;
  /** The newest findings of this stop, newest first (at most SHOWN). */
  shown: IdeaFinding[];
  /** How many more there are. */
  more: number;
  total: number;
};

/** The live block, only while a stage runs on the idea; never empty then (who and since are always there). */
export function llegandoView(d: Pick<IdeaDetail, "findings" | "stop" | "state" | "who" | "usual_ms" | "searching" | "working_since">): LlegandoView | null {
  if (d.state !== "trabajando") return null;
  const stop = workStop(d.stop);
  const all = arrivingOf(d);
  const ms = d.usual_ms?.[stop];
  const searching = d.searching && d.searching.stop === stop ? d.searching.line : null;
  return {
    who: workerName(d.who || stopSeat(stop)),
    since: d.working_since ?? null,
    usual: ms == null ? null : w().usual(durationWords(ms)),
    searching,
    shown: [...all].reverse().slice(0, SHOWN),
    more: Math.max(0, all.length - SHOWN),
    total: all.length,
  };
}

/** PLA-350: the line an open idea shows when its first step could not be built ahead and nothing is trying any more:
 *  what happened, in the start failures' own words (lib/arranque.ts), and that nothing is lost. Null otherwise. */
export function aheadFailedLine(d: Pick<IdeaDetail, "skeleton_failed" | "status" | "promoted_to">): string | null {
  const f = d.skeleton_failed;
  if (!f || d.status !== "Open" || d.promoted_to) return null;
  const por = arranqueOf(f.summary)?.por;
  return w().aheadFailed(por ? `${por.charAt(0).toLowerCase()}${por.slice(1)}` : w().aheadFailedWhy, f.tries);
}

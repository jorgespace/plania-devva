// PLA-209: a step opens in the same ficha as a pedido, an idea and an initiative (components/corriente/paso-ficha.tsx).
// This file is its pure part, tested without a browser: where the step stands on the stations (Por hacer · Taller ·
// QA · Revisión · Te toca · Hecho), the colour of where it is, the «Ahora» sentence, and which part opens first.
import type { Etapa, EtapaId } from "./api";
import { columnOf, holderWord, statusEtapa, stationsOf, wordOf, type StationId } from "./etapas";
import { getLanguage, words, type Language } from "./i18n";
import { PASO_FICHA_WORDS } from "./paso-ficha-words";
import { ago } from "./time";

/** you: waits on the owner (amber); live: someone works it (violet); bad: stuck; calm: nobody does; done: finished. */
export type PasoTone = "you" | "live" | "bad" | "calm" | "done";
export type StationCell = { id: StationId; name: string; who: string; state: "done" | "here" | "todo" };
export type PasoTab = "hecho" | "evidencia" | "pr" | "historia" | "pide";
export const PASO_TABS: PasoTab[] = ["pide", "hecho", "evidencia", "pr", "historia"];

const LIVE: ReadonlySet<EtapaId> = new Set(["construyendo", "en_qa", "en_revision", "devuelto"]);

/** The step's stage: the board's (with its lease, run and QA facts) when the step is on it, else the status's. */
export function etapaOf(onBoard: Etapa | null | undefined, status: string | undefined): Etapa | null {
  if (onBoard) return onBoard;
  const e = status ? statusEtapa(status) : null;
  return e ? { etapa: e, qa: null, holder: null, live: false, since: null, ci: null, reason: null } : null;
}

export function toneOf(e: Etapa | null, status?: string): PasoTone {
  if (status === "Won't do") return "done";
  if (!e) return "calm";
  if (e.etapa === "te_toca") return "you";
  if (e.etapa === "bloqueado" || e.etapa === "sin_dueno") return "bad";
  if (columnOf(e) === "hecho") return "done";
  if (e.etapa === "en_qa") return e.qa === "running" ? "live" : "calm";
  if (e.live && LIVE.has(e.etapa)) return "live";
  return "calm";
}

/** The six stations, each done, here or still ahead. A finished step stands at Hecho, done. */
export function stationsView(e: Etapa | null, now: number, language: Language = getLanguage()): { at: number; cells: StationCell[] } {
  const all = stationsOf(language);
  const col = e ? columnOf(e) : "por";
  const at = all.findIndex((s) => s.id === col);
  const finished = col === "hecho";
  const cells = all.map((s, i): StationCell => {
    const state = i < at || (finished && i === at) ? "done" : i === at ? "here" : "todo";
    let who = s.who || s.verb;
    if (state === "here" && e) {
      const holder = e.live ? holderWord(e.holder, language) : null;
      const word = wordOf(e, language);
      // «Te toca» under «Te toca» says nothing: the station's own who («Tú») instead.
      who = holder && e.since ? `${holder} · ${ago(e.since, now, language)}` : word === s.name ? s.who || word : word;
    } else if (finished && i === at && e) {
      const word = wordOf(e, language);
      who = word === s.name ? "" : word;
    }
    return { id: s.id, name: s.name, who, state };
  });
  return { at, cells };
}

/** «Ahora»: one label and one sentence on where the step stands and whose turn it is. */
export function ahoraOf(e: Etapa | null, opts: { status?: string; delivery: boolean; now: number }, language: Language = getLanguage()): { tone: PasoTone; label: string; text: string; detail: string } {
  const w = words(PASO_FICHA_WORDS, language);
  const tone = toneOf(e, opts.status);
  const label = w.label[tone];
  if (opts.status === "Won't do") return { tone, label, text: w.dropped, detail: "" };
  if (!e) return { tone, label, text: w.nobody, detail: "" };
  const stage = wordOf(e, language);
  const reason = e.reason ?? "";
  switch (tone) {
    case "you":
      return { tone, label, text: opts.delivery ? w.youDelivery : w.youDecide, detail: reason };
    case "bad":
      return { tone, label, text: e.etapa === "sin_dueno" ? w.noOwner : w.blocked, detail: reason };
    case "done":
      return { tone, label, text: e.etapa === "integrado" ? w.merged : e.etapa === "publicado" ? w.published : w.done, detail: "" };
    case "live": {
      const who = holderWord(e.holder, language) ?? stage;
      return { tone, label, text: e.since ? w.worksSince(who, ago(e.since, opts.now, language)) : w.works(who), detail: stage };
    }
    default:
      return { tone, label, text: `${stage}.`, detail: e.etapa === "en_qa" ? w.queued : reason || w.nobody };
  }
}

/** The part that opens first: the evidence when a delivery waits to be looked at, else what it must do. */
export function firstTab(e: Etapa | null, t: { checks: unknown[]; results: unknown[] }): PasoTab {
  if (e && (e.etapa === "te_toca" || e.etapa === "en_revision") && t.results.length > 0) return "evidencia";
  if (t.checks.length > 0) return "hecho";
  return "pide";
}

/** «Paso 2 de 3 de MIC-I15»: the step's place in its initiative, from the board. */
export function placeOf(key: string, parent: { tickets: { key: string }[] } | null): { n: number; total: number } | null {
  if (!parent) return null;
  const i = parent.tickets.findIndex((t) => t.key === key);
  return i < 0 ? null : { n: i + 1, total: parent.tickets.length };
}

// PLA-I53-3: a ticket's stage (Design doc of PLA-I53). The server gives every ticket one stage (src/api/etapa.ts);
// this file only places it: which station (column) it stands at, the word on its card and its colour. Pure.
//   Stations  Por hacer (PO) · Taller · QA · Revisión · Te toca (the owner) · Hecho
import type { Decision, Etapa, EtapaHolder, EtapaId, OrgMember, ProjectTicket } from "./api";
import { acceptWords } from "./evidencia";
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export type StationId = "por" | "taller" | "qa" | "rev" | "toca" | "hecho";
export type StageTone = "pending" | "ready" | "blocked" | "now" | "review" | "owner" | "done";
export type Station = { id: StationId; name: string; who: string; verb: string; on: string; role: string | null };

// PLA-I2-10: the board's words in both languages. The Spanish constants (STATIONS, ETAPA_WORD, ACT_LABEL) stay for
// callers that read them; the functions take the language last.
type StationWords = { name: string; who?: string; verb: string; on?: string };
export const ETAPAS_WORDS = defineWords({
  es: {
    stations: {
      por: { name: "Por hacer", who: "PO", verb: "coordina", on: "ordena" },
      taller: { name: "Taller", who: "Taller", verb: "construye", on: "trabajando" },
      qa: { name: "QA", who: "QA", verb: "prueba", on: "probando" },
      rev: { name: "Revisión", who: "Revisor", verb: "PR y pruebas", on: "revisando" },
      toca: { name: "Te toca", who: "Tú", verb: "apruebas o devuelves", on: "te espera" },
      hecho: { name: "Hecho", verb: "integrado y publicado" },
    } as Record<StationId, StationWords>,
    qaRunning: "En QA · probando",
    qaQueued: "En QA · en cola",
    backWaiting: "Devuelto · espera arreglo",
    wontDo: "Descartado",
    roles: { "product-owner": "PO", taller: "Taller", qa: "QA", research: "Research", artist: "Artist", ceo: "Tú", copy: "Copy", asistente: "Asistente" } as Record<string, string>,
    acts: { primero: "Hacer primero", detener: "Detener", aceptar: "Aprobar", quitar: "Quitar", empezar: "Empezar la iniciativa" } as Record<CardAct["kind"], string>,
  },
  en: {
    stations: {
      por: { name: "To do", who: "PO", verb: "coordinates", on: "ordering" },
      taller: { name: "Taller", who: "Taller", verb: "builds", on: "working" },
      qa: { name: "QA", who: "QA", verb: "tests", on: "testing" },
      rev: { name: "Review", who: "Reviewer", verb: "PR and tests", on: "reviewing" },
      toca: { name: "Your turn", who: "You", verb: "approve or send back", on: "waiting for you" },
      hecho: { name: "Done", verb: "merged and published" },
    },
    qaRunning: "In QA · testing",
    qaQueued: "In QA · queued",
    backWaiting: "Sent back · waiting for a fix",
    wontDo: "Dropped",
    roles: { "product-owner": "PO", taller: "Taller", qa: "QA", research: "Research", artist: "Artist", ceo: "You", copy: "Copy", asistente: "Asistente" },
    acts: { primero: "Do first", detener: "Stop", aceptar: "Approve", quitar: "Remove", empezar: "Start the initiative" },
  },
});

const STATION_ROLE: Record<StationId, string | null> = { por: "product-owner", taller: "taller", qa: "qa", rev: null, toca: null, hecho: null };
const STATION_IDS: readonly StationId[] = ["por", "taller", "qa", "rev", "toca", "hecho"];
/** The stations in the given language. */
export function stationsOf(language: Language = getLanguage()): Station[] {
  const w = words(ETAPAS_WORDS, language).stations;
  return STATION_IDS.map((id) => ({ id, name: w[id].name, who: w[id].who ?? "", verb: w[id].verb, on: w[id].on ?? "", role: STATION_ROLE[id] }));
}
export const STATIONS: readonly Station[] = stationsOf("es");
export const OPEN_STATIONS = STATIONS.filter((s) => s.id !== "hecho");

const COLUMN: Record<EtapaId, StationId> = {
  despues: "por",
  lista: "por",
  en_espera: "por",
  pospuesto: "por",
  bloqueado: "por",
  construyendo: "taller",
  devuelto: "taller",
  sin_dueno: "taller",
  en_qa: "qa",
  en_revision: "rev",
  te_toca: "toca",
  integrado: "hecho",
  publicado: "hecho",
  hecho: "hecho",
};
// PLA-I53-5: the app's one map of stage to word and tone. Every other status word (the Lista view, Líneas de trabajo,
// the seats' last ticket, the floor's band) reads it through statusEtapa / statusWord below.
const ETAPA_TONE: Record<EtapaId, StageTone> = {
  despues: "pending",
  lista: "ready",
  en_espera: "pending",
  pospuesto: "pending",
  bloqueado: "blocked",
  construyendo: "now",
  devuelto: "review",
  sin_dueno: "blocked",
  en_qa: "now",
  en_revision: "review",
  te_toca: "owner",
  integrado: "done",
  publicado: "done",
  hecho: "done",
};
export const ETAPA_WORDS = defineWords({
  es: {
    despues: "Después",
    lista: "Lista para empezar",
    en_espera: "En espera",
    pospuesto: "Pospuesto a propósito",
    bloqueado: "Bloqueado",
    construyendo: "Construyendo",
    devuelto: "Devuelto · arreglando",
    sin_dueno: "Sin dueño",
    en_qa: "En QA · probando",
    en_revision: "En revisión",
    te_toca: "Te toca",
    integrado: "Integrado",
    publicado: "Publicado",
    hecho: "Hecho",
  } as Record<EtapaId, string>,
  en: {
    despues: "Later",
    lista: "Ready to start",
    en_espera: "Waiting",
    pospuesto: "Postponed on purpose",
    bloqueado: "Blocked",
    construyendo: "Building",
    devuelto: "Sent back · fixing",
    sin_dueno: "No owner",
    en_qa: "In QA · testing",
    en_revision: "In review",
    te_toca: "Your turn",
    integrado: "Merged",
    publicado: "Published",
    hecho: "Done",
  },
});
/** The Spanish stage words, for callers that read the constant; etapaWord() follows the screen's language. */
export const ETAPA_WORD = ETAPA_WORDS.es;
export const etapaWord = (e: EtapaId, language: Language = getLanguage()): string => words(ETAPA_WORDS, language)[e];

export const columnOf = (e: Pick<Etapa, "etapa">): StationId => COLUMN[e.etapa] ?? "por";
export function toneOf(e: Etapa): StageTone {
  if (e.etapa === "en_qa" && e.qa !== "running") return "pending";
  return ETAPA_TONE[e.etapa] ?? "pending";
}
// The word on the card. Devuelto says «arreglando» only while someone is on it; QA says whether it runs or waits.
export function wordOf(e: Etapa, language: Language = getLanguage()): string {
  const w = words(ETAPAS_WORDS, language);
  if (e.etapa === "en_qa") return e.qa === "running" ? w.qaRunning : w.qaQueued;
  if (e.etapa === "devuelto" && !e.live) return w.backWaiting;
  return words(ETAPA_WORDS, language)[e.etapa] ?? e.etapa;
}

// A stored status read as a stage, where only the status is known (no lease, run, QA or PR facts): the coarse stage
// of a ticket in that status. Won't do has none.
const STATUS_ETAPA: Record<string, EtapaId> = {
  Backlog: "despues",
  Ready: "lista",
  "In progress": "construyendo",
  "In review": "en_revision",
  Merged: "integrado",
  Released: "publicado",
  Blocked: "bloqueado",
  "Needs owner": "te_toca",
  Done: "hecho",
};
export const statusEtapa = (status: string): EtapaId | null => STATUS_ETAPA[status] ?? null;
// A ticket status in words, from the stage map: «En revisión», «Integrado», «Te toca»… Won't do is «Descartado».
export function statusWord(status: string, language: Language = getLanguage()): string {
  const e = statusEtapa(status);
  return e ? words(ETAPA_WORDS, language)[e] : status === "Won't do" ? words(ETAPAS_WORDS, language).wontDo : status;
}

export const holderWord = (h: EtapaHolder | null, language: Language = getLanguage()): string | null => (h ? (words(ETAPAS_WORDS, language).roles[h.role] ?? h.agent) : null);

// ---- what the owner can do from a card (the calls La fila had)

// The delivery decision that carries this ticket, if one waits on the owner.
export function deliveryFor(key: string, decisions: Decision[]): Decision | null {
  return decisions.find((d) => d.state === null && d.actions.some((a) => a === "fusionar" || a === "aceptar") && (d.ref === key || (d.links ?? []).some((l) => l.kind === "ticket" && l.ref === key))) ?? null;
}
// The run working on this ticket now, from the seats (the only read that carries a run id).
export const runOn = (key: string, team: OrgMember[]): string | null => team.find((m) => m.state === "running" && m.now?.ticket === key)?.now?.run_id ?? null;

// empezar (PLA-301): key is the initiative's, which waits for the owner's go before any of its steps runs.
export type CardAct = { kind: "primero"; key: string } | { kind: "detener"; runId: string } | { kind: "aceptar"; decision: Decision; action: "fusionar" | "aceptar" } | { kind: "quitar"; key: string } | { kind: "empezar"; key: string };
export const ACT_LABEL: Record<CardAct["kind"], string> = ETAPAS_WORDS.es.acts;
// PLA-42: a delivery's Aprobar names its effect and the delivery (lib/evidencia.ts acceptWords).
export const actLabel = (a: CardAct, language: Language = getLanguage()) => (a.kind === "aceptar" ? acceptWords(a.decision, {}, language).label : words(ETAPAS_WORDS, language).acts[a.kind]);
export const actAria = (a: CardAct, title: string, language: Language = getLanguage()) =>
  a.kind === "aceptar" ? acceptWords({ ...a.decision, title: a.decision.title || title }, {}, language).aria : `${words(ETAPAS_WORDS, language).acts[a.kind]}: ${title}`;
export const actBusyKey = (a: CardAct) => (a.kind === "primero" ? `next-${a.key}` : a.kind === "quitar" ? `cancel-${a.key}` : a.kind === "empezar" ? `empezar-${a.key}` : a.kind === "detener" ? a.runId : `accept-${a.decision.id}`);

// Detener on a ticket a run works on; Aceptar on a delivery that waits; Hacer primero on a ticket ready to start
// (it moves to the front of the runner's order); Quitar on the owner's own open order.
export function cardActs(t: ProjectTicket, ctx: { team: OrgMember[]; decisions: Decision[]; orders?: { key?: string | null; state: string; stage?: string | null }[]; nextFirst?: string | null }): CardAct[] {
  const acts: CardAct[] = [];
  const run = runOn(t.key, ctx.team);
  if (run) acts.push({ kind: "detener", runId: run });
  if (t.etapa.etapa === "te_toca") {
    const d = deliveryFor(t.key, ctx.decisions);
    const action = d?.actions.find((a): a is "fusionar" | "aceptar" => a === "fusionar" || a === "aceptar");
    if (d && action) acts.push({ kind: "aceptar", decision: d, action });
  }
  // PLA-301: a step of an initiative that waits for the owner's go: «Hacer primero» moves nothing; «Empezar» does.
  const waitsGo = planWaits(t);
  if (waitsGo) acts.push({ kind: "empezar", key: waitsGo });
  else if (t.etapa.etapa === "lista" && ctx.nextFirst !== t.key) acts.push({ kind: "primero", key: t.key });
  const order = ctx.orders?.find((o) => o.key === t.key);
  if (order && OPEN_ORDER.has(order.state) && order.stage !== "cancelada") acts.push({ kind: "quitar", key: t.key });
  return acts;
}
export const OPEN_ORDER = new Set(["enviada", "entendida", "sin_tomar"]);

/** PLA-301: the initiative a step waits on for the owner's go (its turn is plan_not_started), else null. */
export const planWaits = (t: Pick<ProjectTicket, "turn" | "parent_key">): string | null =>
  t.turn?.turn === "owner" && t.turn.card === "plan_not_started" && t.parent_key ? t.parent_key : null;

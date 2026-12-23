// PLA-I53-2: one stage per ticket (la etapa), computed in one place so the floor (GET /api/company) and the project
// page (GET /api/projects/:slug) say the same thing about where a ticket is and who has it. No migration: every
// fact below already exists.
//   etapaOf       pure: one ticket's facts → {etapa, qa, holder, live, since, ci, reason}
//   projectEtapas reads the facts of every ticket of one project in a fixed number of reads (none per ticket)
//   ahoraOf       the tickets someone works on now: construyendo, en_qa while QA runs, devuelto
//
// The rules, first match wins (Design doc of PLA-I53; the initiative's table where the doc says nothing):
//   Done → hecho · Released → publicado · Merged → integrado · Won't do → null (no stage)
//   Needs owner → te_toca
//   Blocked → en_espera when only unfinished tickets hold it, else bloqueado (reason: blocked_note, else the blocker)
//   In review →
//     a QA run is running, or the latest QA lane is checking/reviewing → en_qa running
//     QA applies (the project has QA and the ticket is code/bug/debt) and there is no lane, the lane is queued, or
//       the lane saw an older commit than the PR head → en_qa queued (qaGate's "pending")
//     latest lane fail: returned, or a first attempt (QA sends it back itself) → devuelto; a later attempt → te_toca
//       ("revísala tú", qaGate's hold) · latest lane error → te_toca
//     PR merged → integrado (the poller has not moved the ticket yet)
//     PLA-I99-11: a step of an initiative built on one branch the owner accepted (its PR is the initiative's, still
//       open) → en_revision, «llega con su iniciativa»: nobody's turn until the initiative's PR merges
//     PR open with CI pending or failure → en_revision (ci says which)
//     the latest delivery message for the ticket waits on the owner (no action yet) → te_toca; while El Probador
//       still takes its pictures (PLA-52: the card is not raised yet) → en_revision
//     else → en_revision (PR green or no PR, nothing posted to the owner yet)
//   Any other open status with a sent-back delivery (the latest delivery message was answered «cambios», by the owner's
//     Pedir cambios or QA's return, or the latest QA lane is fail + returned) → devuelto while it is Ready or someone
//     holds it; In progress with nobody holding it stays sin_dueno
//   In progress, or Ready/Backlog with a running run on it → construyendo when a run runs or the lease is live
//   In progress with nobody → sin_dueno
//   Ready → bloqueado (an open typed blocker) · en_espera (an unfinished ticket blocker) · lista
//   Backlog → pospuesto when the ticket is in the leg in course (routeOf's «here», the same rule La fila uses for
//     «Pospuesto a propósito») or its initiative is On hold; else despues. Ready under an On hold initiative → pospuesto.
import { isDeepStrictEqual } from "node:util";
import type { Db } from "../db/client.js";
import type { Actor, Agent, Project, QaLane } from "../db/schema.js";
import { SETTLED_STATUSES } from "../mcp/blockers.js";
import { isGating } from "../mcp/owner-lines.js";
import { roleOf } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import { ne, notNull, type Reader, type Row } from "../store/types.js";
import { qaAgentOf, qaTicket, redeliveredSince, sameCommit } from "../runner/qa.js";
import { OWNER_AUTHOR } from "../runner/threads.js";
import { byKey } from "./company-plan.js";
import { zonasOf, type Zona } from "./zonas.js";
import { failReason, startFailureOf } from "../runner/start-failures.js";
import { SIGNED_OUT } from "../runner/signed-out.js";
import { defineWords, say } from "../words.js";
import { ST } from "../state/status.js";
import { isRunSession, sessionsOf } from "../runner/run-session.js";
import { projectTurns } from "../state/turn-facts.js";
import type { TurnOrNobody } from "../state/turn.js";
import { entregasRotas, type EntregaRota } from "./entrega-rota.js";
import { waitsOnSteps } from "../mcp/order-steps.js";
import { runActivity, type RunActivity } from "../runner/activity.js";
import { runTokensOf } from "../lib/run-tokens.js";
import { verificationGate } from "../runner/verification-hold.js";

export const ETAPAS = ["despues", "lista", "en_espera", "pospuesto", "bloqueado", "construyendo", "devuelto", "sin_dueno", "en_qa", "en_revision", "te_toca", "integrado", "publicado", "hecho"] as const;
export type EtapaId = (typeof ETAPAS)[number];
export type Ci = "pending" | "success" | "failure" | "none";
export type Holder = { agent: string; role: string };
export type Etapa = {
  etapa: EtapaId;
  // Only on en_qa: whether QA is running on it now or it waits in QA's queue.
  qa: "queued" | "running" | null;
  // Who has it: the run or the live lease (construyendo, devuelto, en_qa running), the owner (te_toca), whoever fixes
  // it (devuelto with nobody on it yet), QA (en_qa queued); null where nobody has it (lista, sin_dueno, hecho…).
  holder: Holder | null;
  // True only while a run runs on it or its lease is live: someone works on it this minute.
  live: boolean;
  // ISO time the ticket entered this stage (run start, lease claim, lane start, status change), null when unknown.
  since: string | null;
  // The ticket's PR checks, null when it has no PR.
  ci: Ci | null;
  // One sentence in Spanish when the stage needs a why (bloqueado, en_espera, devuelto, sin_dueno, te_toca…).
  reason: string | null;
  // PLA-I99-11: on an accepted step of an initiative built on one branch, that initiative's title (src/state/turn.ts).
  lands_with?: string | null;
  // PLA-I88-8: while a builder's run works it (construyendo, devuelto), what the run is doing now, read from its stream;
  // absent when unknown. A sub-state: the stage stays the same.
  doing?: RunActivity;
};

const OPEN_INITIATIVE = ["Planning", "Active", "Shipping", "On hold"];
const QA_RUNNING = ["checking", "reviewing"];

export type EtapaFacts = {
  status: string;
  statusChangedAt: Date | null;
  // Whose the ticket is when nobody holds it: its owner agent, else code → taller, else product-owner (routeOf's rule).
  owner: Holder;
  lease: { holder: Holder; since: Date | null; until: Date | null } | null;
  // A running agent_run on this ticket.
  run: { holder: Holder; since: Date | null; doing?: RunActivity | null } | null;
  qa: {
    applies: boolean;
    // redelivered (PLA-I87-20): the builder delivered again after this lane opened; its verdict is not this delivery's.
    // hold (PLA-I92-2): why a lane in error stopped, shown on the card in place of a bare «no pudo terminar».
    lane: { status: string; returned: boolean; attempt: number; commit: string | null; createdAt: Date; startedAt: Date | null; endedAt: Date | null; redelivered?: boolean; hold?: string | null } | null;
  };
  // PLA-187: mergedAt, when the PR merged (optional: older callers and tests leave it out).
  pr: { state: string; ci: string | null; head: string | null; mergedAt?: Date | null } | null;
  // Titles of the unfinished tickets it waits on (blocker not In review or later).
  waitsOn: string[];
  // The text of an open typed blocker (human action, env, flag, time, metric), null when none holds it.
  held: string | null;
  blockedNote: string | null;
  postponed: boolean;
  // The latest delivery message that links this ticket: answered «cambios» (sent back), or still waiting (open).
  // PLA-I99-11: landsWith, the initiative's title when the owner accepted this step of an initiative built on one branch
  // (nothing merged; it lands with the initiative's one PR).
  delivery: { returned: boolean; open: boolean; at: Date; landsWith?: string | null } | null;
  // PLA-52: El Probador has not finished the delivery's pictures (probadorGate, the rule the delivery card reads).
  photos?: boolean;
  // PLA-158 (F-27): what that pass waits on (probador.waiting), so the board line says it instead of only «toma las fotos».
  photosWaiting?: string | null;
  // The delivery's own checks still run on its commit (verificationGate, the rule that keeps its card hidden meanwhile).
  checks?: boolean;
  // PLA-I82-7: how many loose steps wait on this one in Backlog, never moved (they follow once it lands).
  leadsChain?: number;
};

// PLA-I2-10: each stage's reason in the install's language; the Spanish is unchanged.
export const ETAPA_WORDS = defineWords({
  es: {
    quote: (s: string) => `«${s}»`,
    needsDecision: "Necesita tu decisión.",
    waitsFor: (q: string) => `Espera a ${q}`,
    qaQueued: "En la cola de QA.",
    qaReturned: "QA encontró fallas y la devolvió.",
    qaAgain: "QA encontró fallas otra vez: revísala tú.",
    qaError: (why: string | null) => (why ? `QA no pudo terminar (${why}): revísala tú.` : "QA no pudo terminar: revísala tú."),
    ciFail: "Las pruebas del PR fallan.",
    ciRun: "Las pruebas del PR corren.",
    photos: "Plania toma las fotos de la entrega.",
    checks: "Plania corre las pruebas de la entrega.",
    delivered: "Entregada: espera que la aceptes.",
    // PLA-303: a delivery the next sweep accepts by itself (src/api/auto-accept.ts markAlone).
    entraSola: "Entra sola a la copia de prueba: no te necesita.",
    // PLA-I108-6: «Al final», a question of the team that the product owner answers.
    poAnswers: "PO responde la pregunta del equipo: no te necesita.",
    prClosed: "El PR se cerró sin fusionar.",
    // PLA-I99-11: an accepted step of an initiative built on one branch.
    landsWith: "Aceptado: llega con su iniciativa.",
    returnedLapsed: "La devolvieron y nadie la está arreglando: la reserva venció.",
    nobody: "Nadie la tiene: la reserva venció y no corre ningún paso.",
    returned: "La devolvieron: espera que la arreglen.",
    postponed: "Pospuesto a propósito.",
    backlog: "Está en Backlog: nadie la pasó a Lista.",
    // PLA-I82-7: a loose step others wait on: starting it starts the chain.
    backlogChain: (n: number) => `Está en Backlog: pásala a Lista y ${n === 1 ? "el paso que espera a esta sigue solo" : `los ${n} pasos que esperan a esta siguen solos`}.`,
    humanAction: "Espera una acción tuya.",
    until: (at: string) => `Espera hasta ${at}`,
    env: (env: string, cond: string, value: string) => `Espera a ${env}: ${cond} ${value}`,
    envFlag: (flag: string, env: string) => `Espera la bandera ${flag} en ${env}`,
    metric: (name: string, value: string) => `Espera que ${name} llegue a ${value}`,
    blocked: "Bloqueado.",
  },
  en: {
    quote: (s: string) => `“${s}”`,
    needsDecision: "Needs your decision.",
    waitsFor: (q: string) => `Waits for ${q}`,
    qaQueued: "In the QA queue.",
    qaReturned: "QA found failures and sent it back.",
    qaAgain: "QA found failures again: review it yourself.",
    qaError: (why: string | null) => (why ? `QA could not finish (${why}): review it yourself.` : "QA could not finish: review it yourself."),
    ciFail: "The PR's tests fail.",
    ciRun: "The PR's tests are running.",
    photos: "Plania is taking the delivery's pictures.",
    checks: "Plania is running the delivery's checks.",
    delivered: "Delivered: waits for you to accept it.",
    entraSola: "It goes into the test copy by itself: it does not need you.",
    poAnswers: "The product owner answers the team's question: it does not need you.",
    prClosed: "The PR was closed without merging.",
    landsWith: "Accepted: it lands with its initiative.",
    returnedLapsed: "It was sent back and nobody is fixing it: the hold expired.",
    nobody: "Nobody has it: the hold expired and no step is running.",
    returned: "It was sent back: waits to be fixed.",
    postponed: "Postponed on purpose.",
    backlog: "It is in Backlog: nobody moved it to Ready.",
    backlogChain: (n: number) => `It is in Backlog: move it to Ready and ${n === 1 ? "the step waiting on it follows by itself" : `the ${n} steps waiting on it follow by themselves`}.`,
    humanAction: "Waits for an action of yours.",
    until: (at: string) => `Waits until ${at}`,
    env: (env: string, cond: string, value: string) => `Waits for ${env}: ${cond} ${value}`,
    envFlag: (flag: string, env: string) => `Waits for the flag ${flag} in ${env}`,
    metric: (name: string, value: string) => `Waits for ${name} to reach ${value}`,
    blocked: "Blocked.",
  },
});
const ew = () => say(ETAPA_WORDS);

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const quoted = (s: string, n = 60) => ew().quote(s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const ciOf = (pr: EtapaFacts["pr"]): Ci | null => {
  if (!pr) return null;
  const c = pr.ci;
  return c === "pending" || c === "success" || c === "failure" || c === "none" ? c : "none";
};

const doingOf = (f: EtapaFacts): Pick<Etapa, "doing"> => (f.run?.doing ? { doing: f.run.doing } : {});

/** PLA-187: the step's PR merged after the step's last status change. */
export const mergedSinceMove = (f: Pick<EtapaFacts, "pr" | "statusChangedAt">): boolean =>
  f.pr?.state === "merged" && !!f.pr.mergedAt && (!f.statusChangedAt || f.pr.mergedAt.getTime() > f.statusChangedAt.getTime());

// Pure: the stage of one ticket. Won't do has none (null).
export function etapaOf(f: EtapaFacts, now: Date): Etapa | null {
  const ci = ciOf(f.pr);
  const at = iso(f.statusChangedAt);
  const make = (etapa: EtapaId, rest: Partial<Etapa> = {}): Etapa => ({ etapa, qa: null, holder: null, live: false, since: at, ci, reason: null, ...rest });
  const leaseLive = !!f.lease && !!f.lease.until && f.lease.until.getTime() > now.getTime();
  // Who works on it this minute: a running run first, then the live lease.
  const worker = f.run ? { holder: f.run.holder, since: iso(f.run.since) ?? at } : leaseLive ? { holder: f.lease!.holder, since: iso(f.lease!.since) ?? at } : null;
  const lane = f.qa.lane;

  switch (f.status) {
    case "Done":
      return make("hecho");
    case "Released":
      return make("publicado");
    case "Merged":
      return make("integrado");
    case "Won't do":
      return null;
    case "Needs owner":
      return make("te_toca", { holder: { ...OWNER_AUTHOR }, reason: ew().needsDecision });
    case "Blocked":
      if (!f.held && f.waitsOn.length > 0) return make("en_espera", { reason: ew().waitsFor(quoted(f.waitsOn[0]!)) });
      return make("bloqueado", { reason: f.blockedNote || f.held || (f.waitsOn[0] ? ew().waitsFor(quoted(f.waitsOn[0])) : null) });
    case "In review": {
      if ((f.run && f.run.holder.role === "qa") || (lane && QA_RUNNING.includes(lane.status))) {
        return make("en_qa", { qa: "running", holder: f.run?.holder ?? { agent: "qa", role: "qa" }, live: true, since: iso(f.run?.since ?? lane?.startedAt ?? lane?.createdAt) ?? at });
      }
      const stale = (!!lane && !!f.pr?.head && !!lane.commit && !sameCommit(f.pr.head, lane.commit)) || !!lane?.redelivered;
      if (f.qa.applies && (!lane || lane.status === "queued" || stale)) {
        return make("en_qa", { qa: "queued", holder: { agent: "qa", role: "qa" }, since: iso(lane && !stale ? lane.createdAt : null) ?? at, reason: ew().qaQueued });
      }
      if (lane?.status === "fail") {
        if (lane.returned || lane.attempt === 1) return make("devuelto", { holder: worker?.holder ?? f.owner, live: !!worker, since: iso(lane.endedAt) ?? at, reason: ew().qaReturned });
        return make("te_toca", { holder: { ...OWNER_AUTHOR }, since: iso(lane.endedAt) ?? at, reason: ew().qaAgain });
      }
      if (lane?.status === "error") return make("te_toca", { holder: { ...OWNER_AUTHOR }, since: iso(lane.endedAt) ?? at, reason: ew().qaError(lane.hold ? (lane.hold.length > 120 ? `${lane.hold.slice(0, 119).trimEnd()}…` : lane.hold) : null) });
      if (f.pr?.state === "merged") return make("integrado");
      if (f.delivery?.landsWith) return make("en_revision", { since: iso(f.delivery.at) ?? at, reason: ew().landsWith, lands_with: f.delivery.landsWith });
      if (f.pr?.state === "open" && (ci === "pending" || ci === "failure")) {
        return make("en_revision", { reason: ci === "failure" ? ew().ciFail : ew().ciRun });
      }
      // PLA-52: no card is raised before the pictures exist, so it is not the owner's turn yet either.
      if (f.delivery?.open && f.photos) return make("en_revision", { since: iso(f.delivery.at) ?? at, reason: f.photosWaiting ? `${ew().photos} ${f.photosWaiting}` : ew().photos });
      // Its card stays hidden while the delivery's own checks run (company-decisions.ts, PLA-I108-8): not the owner's turn yet.
      if (f.delivery?.open && f.checks) return make("en_revision", { since: iso(f.delivery.at) ?? at, reason: ew().checks });
      if (f.delivery?.open) return make("te_toca", { holder: { ...OWNER_AUTHOR }, since: iso(f.delivery.at) ?? at, reason: ew().delivered });
      return make("en_revision", { reason: f.pr?.state === "closed" ? ew().prClosed : null });
    }
  }

  // Backlog, Ready, In progress.
  const sentBack = !!f.delivery?.returned || (!!lane && lane.status === "fail" && lane.returned);
  const sentAt = iso(f.delivery?.returned ? f.delivery.at : lane?.endedAt) ?? at;
  if (f.status === "In progress" && !worker) {
    return make("sin_dueno", { since: iso(f.lease?.until) ?? at, reason: sentBack ? ew().returnedLapsed : ew().nobody });
  }
  if (sentBack && (f.status === "Ready" || worker)) {
    return make("devuelto", { holder: worker?.holder ?? f.owner, live: !!worker, since: worker?.since ?? sentAt, reason: worker ? null : ew().returned, ...doingOf(f) });
  }
  if (worker) return make("construyendo", { holder: worker.holder, live: true, since: worker.since, ...doingOf(f) });
  // PLA-187: a Ready or Backlog step whose PR merged after its last move is shipped work the poller is about to move
  // (jobs/github.ts mergeLateReviews, the same rule): it reads as merged, not as queued. A merge from before that move
  // is old work the step was reopened from, so the step still counts.
  if ((f.status === ST.ready || f.status === ST.backlog) && mergedSinceMove(f)) return make("integrado", { since: iso(f.pr!.mergedAt) ?? at });
  if (f.status === "Ready") {
    if (f.postponed) return make("pospuesto", { reason: ew().postponed });
    if (f.held) return make("bloqueado", { reason: f.held });
    if (f.waitsOn.length > 0) return make("en_espera", { reason: ew().waitsFor(quoted(f.waitsOn[0]!)) });
    return make("lista");
  }
  // PLA-47: a ticket left for later says why it waits, so the floor can name what is next.
  if (f.status === "Backlog") {
    // A postponed step that waits on another says so: that is what is next, not the postponing.
    if (f.postponed) return make("pospuesto", { reason: f.waitsOn.length > 0 ? ew().waitsFor(quoted(f.waitsOn[0]!)) : ew().postponed });
    return make("despues", { reason: f.waitsOn.length > 0 ? ew().waitsFor(quoted(f.waitsOn[0]!)) : f.leadsChain ? ew().backlogChain(f.leadsChain) : ew().backlog });
  }
  // An unknown status reads as not started.
  return make("despues");
}

// What «Ahora» lists: someone is working on it, or it was sent back and is the team's to fix.
export const isAhora = (e: Etapa | null) => !!e && (e.etapa === "construyendo" || e.etapa === "devuelto" || (e.etapa === "en_qa" && e.qa === "running"));

export type AhoraItem = { key: string; title: string; initiative: string | null } & Pick<Etapa, "etapa" | "qa" | "holder" | "live" | "since" | "reason">;

// zonas (PLA-I53-6): what part of the app the ticket touches, from its areas (src/api/zonas.ts); [] with no areas.
// NEWPROJ-5: arranque, when the step's newest run failed before its process started (src/runner/start-failures.ts):
// the run's summary and when it ended. Null otherwise, and once a newer run is queued, runs or ends.
export type Arranque = { summary: string; at: string | null };
// PLA-I3-1: what the runner measured on a ticket or an initiative (agent_runs, never the self-reported token_usage).
// used is every kind of token (input, output, cache read and cache write: src/lib/run-tokens.ts, PLA-I96-1), the figure
// the screen shows; cache_read and cache_write say how much of it was the prompt cache. runs counts the runs summed, of
// any status.
export type Tokens = { used: number; cache_read: number; cache_write: number; runs: number };
export const NO_TOKENS: Tokens = Object.freeze({ used: 0, cache_read: 0, cache_write: 0, runs: 0 }) as Tokens;
export const addTokens = (a: Tokens, b: Tokens): Tokens => ({ used: a.used + b.used, cache_read: a.cache_read + b.cache_read, cache_write: a.cache_write + b.cache_write, runs: a.runs + b.runs });
// PLA-I74-5: turn, whose turn the step is (src/state/turn.ts); the board's working/queued/waiting text reads it.
// PLA-201: entrega_rota when the step's PR is open and green but its delivery was refused (src/api/entrega-rota.ts).
// PLA-343: accepted, the owner accepted this step's newest delivery on an initiative built on one branch. Kept apart
// from the stage: while QA runs the step's tests the stage is en_qa, and the step is still accepted.
export type ProjectTicket = { key: string; title: string; status: string; phase: number | null; parent_key: string | null; etapa: Etapa; accepted?: boolean; zonas: Zona[]; arranque: Arranque | null; tokens: Tokens; turn?: TurnOrNobody; entrega_rota?: EntregaRota };
// A completed initiative (Done), for the board's folded line: no tickets.
export type DoneInitiative = { key: string; title: string; done_at: string | null };
// PLA-I56-1: done counts landed tickets (Merged, Released, Done); closed only Done. can_close: every ticket is Done,
// so the owner's Cerrar is accepted (the server refuses an initiative with an open ticket). version for that write.
// PLA-I3-1: tokens rolls up every ticket under it (Won't do too: those tokens were spent), the runs on the initiative's
// own key, and the runs on the ideas promoted to it (tokensOfInitiative).
export type OpenInitiative = { key: string; title: string; status: string; done: number; total: number; closed: number; can_close: boolean; version: number; tokens: Tokens; tickets: ProjectTicket[] };
export type ProjectEtapas = {
  // Every ticket of the project but Won't do, by key.
  byTicket: Map<string, ProjectTicket>;
  // The open initiatives (Planning, Active, Shipping, On hold) in the plan's order, each with its tickets.
  initiatives: OpenInitiative[];
  // Open tickets under no initiative (and under a closed one); the landed ones are only counted (loose_done).
  loose: ProjectTicket[];
  loose_done: number;
  // PLA-I53-6: the newest landed loose ticket's title (the Sueltos Hecho stack shows it), and the completed
  // initiatives, newest first.
  loose_done_title: string | null;
  done_initiatives: DoneInitiative[];
  ahora: AhoraItem[];
};

// A screen row's etapa: the ticket's stage, null on ideas, initiatives and Won't do.
export const etapaRow = (e: ProjectEtapas, t: { kind: string; key: string }): Etapa | null => (t.kind === "ticket" ? (e.byTicket.get(t.key)?.etapa ?? null) : null);
// A screen row's zonas: the ticket's zone tags, [] on ideas, initiatives and Won't do.
export const zonasRow = (e: ProjectEtapas, t: { kind: string; key: string }): Zona[] => (t.kind === "ticket" ? (e.byTicket.get(t.key)?.zonas ?? []) : []);

// The board as both reads serve it: the open initiatives with their tickets, the loose ones, and how many loose
// tickets already landed. PLA-I53-6 adds the newest landed loose ticket's title and the completed initiatives.
export type Tablero = { initiatives: OpenInitiative[]; loose: ProjectTicket[]; loose_done: number; loose_done_title: string | null; done_initiatives: DoneInitiative[] };
export const tableroOf = (e: ProjectEtapas): Tablero => ({ initiatives: e.initiatives, loose: e.loose, loose_done: e.loose_done, loose_done_title: e.loose_done_title, done_initiatives: e.done_initiatives });

// ahora's order: building first, then QA, then sent back; the oldest since first in each.
const AHORA_ORDER: Record<string, number> = { construyendo: 0, en_qa: 1, devuelto: 2 };
export function ahoraOf(rows: (Pick<ProjectTicket, "key" | "title" | "parent_key" | "etapa">)[]): AhoraItem[] {
  return rows
    .filter((r) => isAhora(r.etapa))
    .map((r) => ({ key: r.key, title: r.title, initiative: r.parent_key, etapa: r.etapa.etapa, qa: r.etapa.qa, holder: r.etapa.holder, live: r.etapa.live, since: r.etapa.since, reason: r.etapa.reason }))
    .sort((a, b) => AHORA_ORDER[a.etapa]! - AHORA_ORDER[b.etapa]! || (a.since ?? "").localeCompare(b.since ?? "") || a.key.localeCompare(b.key));
}

const DONE = ["Done", "Merged", "Released"];
const textOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const nullsLast = (a: number | null, b: number | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b);

// Whether a typed blocker of the project holds at `now`, read against its environments, commits and metrics.
// The same rules blockers.ts applies to a claim (a condition that cannot be evaluated does not hold).
async function typedHoldsIn(r: Reader, projectId: string, now: Date): Promise<(b: Row<"blockers">) => Promise<boolean>> {
  const envs = new Map((await r.find("envStates", { projectId })).map((e) => [e.env, e]));
  const metrics = new Map((await r.find("projectMetrics", { projectId })).map((m) => [m.name, m.value]));
  const commits = new Map<string, Promise<string[]>>();
  const commitsOf = (env: string) => {
    let hit = commits.get(env);
    if (!hit) commits.set(env, (hit = r.find("envCommits", { projectId, env }).then((rows) => rows.map((c) => c.sha))));
    return hit;
  };
  return async (b) => {
    const spec = b.spec;
    const es = spec.env == null ? undefined : envs.get(String(spec.env));
    switch (b.type) {
      case "env":
        if (spec.condition === "migration_gte") return es?.migrationsApplied != null && es.migrationsApplied >= Number(spec.value);
        if (spec.condition === "deployed_after") return !!es?.deployedAt && spec.value != null && es.deployedAt > new Date(String(spec.value));
        if (spec.condition === "contains_commit") return spec.env != null && spec.value != null && (await commitsOf(String(spec.env))).some((sha) => sha.startsWith(String(spec.value)));
        return false;
      case "human_action":
        return b.satisfiedAt !== null;
      case "env_flag": {
        const flags = es?.flags;
        if (!flags || spec.flag == null || !Object.hasOwn(flags, String(spec.flag)) || spec.equals === undefined) return false;
        return isDeepStrictEqual(flags[String(spec.flag)], spec.equals);
      }
      case "time_after":
        return spec.at != null && now >= new Date(String(spec.at));
      case "metric_gte": {
        const value = spec.name == null ? undefined : metrics.get(String(spec.name));
        return value !== undefined && value >= Number(spec.value);
      }
      default:
        return false;
    }
  };
}

// PLA-I3-1: the measured tokens of every task of one project (tickets, initiatives, ideas), by task id, in one query.
// A run counts toward the task its task_key names, through the task's key or a former key (task_aliases). Only runs
// whose work key is task:<KEY> count: a run keyed general (Asistente, the PO's cadence) or consulta:<id> (a question
// the owner asked, even one about a ticket) belongs to no ticket and is left out of every sum.
export async function projectTokens(db: Db, projectId: string): Promise<Map<string, Tokens>> {
  const r = readerOf(db);
  const runs = (await r.find("agentRuns", { projectId, taskKey: notNull() })).filter((x) => x.workKey.startsWith("task:"));
  const out = new Map<string, Tokens>();
  if (runs.length === 0) return out;
  const keys = [...new Set(runs.map((x) => x.taskKey!))];
  // The task's key first, else a former key's task (coalesce(t.id, al.task_id)).
  const idByKey = new Map((await r.find("tasks", { projectId, key: keys })).map((t) => [t.key, t.id]));
  const aliasByKey = new Map((await r.find("taskAliases", { projectId, alias: keys })).map((a) => [a.alias, a.taskId]));
  for (const x of runs) {
    const id = idByKey.get(x.taskKey!) ?? aliasByKey.get(x.taskKey!);
    if (id == null) continue; // a key no task has (a deleted ticket): nothing to show it on
    out.set(id, addTokens(out.get(id) ?? NO_TOKENS, { used: runTokensOf(x), cache_read: x.cacheReadTokens, cache_write: x.cacheCreateTokens, runs: 1 }));
  }
  return out;
}

// PLA-I3-1: an initiative's tokens: its own key's runs, every ticket under it, and every idea promoted to it.
export function tokensOfInitiative(byId: Map<string, Tokens>, initiativeId: string, ticketIds: string[], ideaIds: string[]): Tokens {
  return [initiativeId, ...ticketIds, ...ideaIds].reduce((acc, id) => addTokens(acc, byId.get(id) ?? NO_TOKENS), NO_TOKENS);
}

// Every ticket's stage in one project, from a fixed number of reads whatever the number of tickets.
export async function projectEtapas(db: Db, p: Project, now = new Date()): Promise<ProjectEtapas> {
  const r = readerOf(db);
  const all = await r.find("tasks", { projectId: p.id, kind: ["ticket", "initiative"] });
  const initiatives = all.filter((t) => t.kind === "initiative");
  const tickets = all.filter((t) => t.kind === "ticket" && t.status !== "Won't do");
  // PLA-I3-1: tokens by task id, and which ideas were promoted to which initiative (by the initiative's key).
  const tokensBy = await projectTokens(db, p.id);
  const promotedIdeas = (await r.find("tasks", { projectId: p.id, kind: "idea", promotedTo: notNull() })).map((t) => ({ id: t.id, to: t.promotedTo }));
  const initiativeTokens = (i: (typeof all)[number]) =>
    tokensOfInitiative(
      tokensBy,
      i.id,
      all.filter((t) => t.kind === "ticket" && t.parentId === i.id).map((t) => t.id),
      promotedIdeas.filter((d) => d.to === i.key).map((d) => d.id),
    );
  const parentOf = new Map(initiatives.map((i) => [i.id, i]));
  const open = initiatives.filter((t) => OPEN_INITIATIVE.includes(t.status)).sort(byKey);
  const here = open.filter((t) => t.status === "Active").at(-1) ?? null;
  const ids = tickets.map((t) => t.id);
  // When a task landed: resolved_at, else the last status change.
  const landedAt = (t: (typeof all)[number]) => (t.resolvedAt ?? t.statusChangedAt ?? t.updatedAt)?.getTime() ?? 0;
  const done_initiatives: DoneInitiative[] = initiatives
    .filter((i) => i.status === "Done")
    .sort((a, b) => landedAt(b) - landedAt(a) || a.key.localeCompare(b.key))
    .map((i) => ({ key: i.key, title: i.title, done_at: iso(i.resolvedAt ?? i.statusChangedAt) }));
  const empty: ProjectEtapas = { byTicket: new Map(), initiatives: open.map((i) => ({ key: i.key, title: i.title, status: i.status, done: 0, total: 0, closed: 0, can_close: false, version: i.version, tokens: initiativeTokens(i), tickets: [] })), loose: [], loose_done: 0, loose_done_title: null, done_initiatives, ahora: [] };
  if (ids.length === 0) return empty;

  // The running run on each ticket: the latest started (never started last), with its agent's slug.
  const running = await r.find("agentRuns", { projectId: p.id, status: "running", taskKey: notNull() });
  const runSlug = new Map((running.length ? await r.find("agents", { id: [...new Set(running.map((x) => x.agentId))] }) : []).map((a) => [a.id, a.slug]));
  const runBy = new Map<string, { id: string; slug: string; role: string; startedAt: Date | null }>();
  for (const x of running.sort((a, b) => (a.startedAt ? 0 : 1) - (b.startedAt ? 0 : 1) || (b.startedAt?.getTime() ?? 0) - (a.startedAt?.getTime() ?? 0))) {
    const slug = runSlug.get(x.agentId);
    if (slug !== undefined && !runBy.has(x.taskKey!)) runBy.set(x.taskKey!, { id: x.id, slug, role: x.role, startedAt: x.startedAt });
  }
  // PLA-I74-5 (PLA-167): a lease a runner run holds is live only while that run is; one an ended run left is nobody's.
  const liveSessions = new Set((await r.find("agentRuns", { status: ["starting", "running"] })).flatMap((x) => sessionsOf(x.id)));
  // NEWPROJ-5: each step's newest run of any state, to tell a step whose run could not start (the latest ended, else
  // started, else queued; then the latest queued).
  const lastAt = (x: Row<"agentRuns">) => (x.endedAt ?? x.startedAt ?? x.queuedAt).getTime();
  const newestBy = new Map<string, Row<"agentRuns">>();
  for (const x of await r.find("agentRuns", { projectId: p.id, taskKey: notNull() })) {
    const had = newestBy.get(x.taskKey!);
    if (!had || lastAt(x) > lastAt(had) || (lastAt(x) === lastAt(had) && x.queuedAt > had.queuedAt)) newestBy.set(x.taskKey!, x);
  }
  // The latest QA lane of each ticket (two made in the same millisecond: the one written last).
  const laneBy = new Map<string, QaLane>();
  for (const l of await r.find("qaLanes", { projectId: p.id })) {
    const had = laneBy.get(l.taskId);
    if (!had || l.createdAt >= had.createdAt) laneBy.set(l.taskId, l);
  }
  // Each ticket's PR: an open one first, then the latest updated.
  const prBy = new Map<string, Row<"pullRequests">>();
  for (const pr of (await r.find("pullRequests", { projectId: p.id, taskId: notNull() })).sort(
    (a, b) => Number(b.state === "open") - Number(a.state === "open") || b.updatedAt.getTime() - a.updatedAt.getTime(),
  )) {
    if (!prBy.has(pr.taskId!)) prBy.set(pr.taskId!, pr);
  }
  // The unfinished tickets each one waits on, by phase (none last), then key.
  const statusById = new Map(tickets.map((t) => [t.id, t.status]));
  const links = await r.find("taskBlockers", { taskId: ids });
  const blockerTask = new Map((links.length ? await r.find("tasks", { id: [...new Set(links.map((l) => l.blockerId))] }) : []).map((b) => [b.id, b]));
  const waits = links
    .flatMap((l) => {
      const b = blockerTask.get(l.blockerId);
      // PLA-54: a Backlog step moves to Lista once the step before lands, so an In review blocker still holds it.
      const holds = b && (!(SETTLED_STATUSES as readonly string[]).includes(b.status) || (b.status === "In review" && statusById.get(l.taskId) === "Backlog"));
      return b && holds ? [{ taskId: l.taskId, b }] : [];
    })
    .sort((x, y) => nullsLast(x.b.phase, y.b.phase) || textOrder(x.b.key, y.b.key));
  // PLA-I82-7: loose steps waiting in Backlog (never moved) on each ticket: they follow it by themselves.
  const chainBy = new Map<string, number>();
  const chainLinks = await r.find("taskBlockers", { blockerId: ids });
  if (chainLinks.length) {
    const waiting = new Map((await r.find("tasks", { id: [...new Set(chainLinks.map((l) => l.taskId))] })).map((w) => [w.id, w]));
    for (const l of chainLinks) {
      const w = waiting.get(l.taskId);
      if (w && w.parentId === null && w.kind === "ticket" && w.status === ST.backlog && w.statusChangedAt === null) chainBy.set(l.blockerId, (chainBy.get(l.blockerId) ?? 0) + 1);
    }
  }
  // The open typed blockers, oldest first: gating, and their condition does not hold.
  const holds = await typedHoldsIn(r, p.id, now);
  const typed: Row<"blockers">[] = [];
  for (const b of await r.find("blockers", { taskId: ids }, { orderBy: [{ column: "createdAt" }] })) if (isGating(b.spec) && !(await holds(b))) typed.push(b);
  // The latest message to the owner that links each ticket (deliveries; questions and proposals are not).
  const threadIds = (await r.find("threads", { projectId: p.id })).map((th) => th.id);
  const messages = threadIds.length ? await r.find("threadMessages", { threadId: threadIds, authorAgent: ne(OWNER_AUTHOR.agent), questionId: null, proposal: null }) : [];
  const deliveryBy = new Map<string, { actionState: Row<"threadMessages">["actionState"]; at: Date }>();
  for (const m of messages) {
    for (const l of m.links ?? []) {
      if (l.kind !== "ticket") continue;
      const had = deliveryBy.get(l.ref);
      if (!had || m.at >= had.at) deliveryBy.set(l.ref, { actionState: m.actionState, at: m.at });
    }
  }
  const ownerIds = [...new Set(tickets.map((t) => t.ownerAgent).filter((x): x is string => !!x))];
  const leaseSlugs = [...new Set(tickets.map((t) => (t.owner as Actor | null)?.agent?.trim().toLowerCase()).filter((x): x is string => !!x))];
  const roster: Agent[] = [...(ownerIds.length ? await r.find("agents", { id: ownerIds }) : []), ...(leaseSlugs.length ? await r.find("agents", { slug: leaseSlugs }) : [])];
  const qaOn = !!(await qaAgentOf(db, p));

  const byIdAgent = new Map(roster.map((a) => [a.id, a]));
  const bySlug = new Map(roster.map((a) => [a.slug, a]));
  const arranqueBy = new Map<string, Arranque>();
  // PLA-I2-16: Claude signed out on this machine also waits on the owner (the run started but did nothing), so it shows
  // the same way, with its own words (ui/src/lib/arranque.ts).
  for (const x of newestBy.values()) if (x.status === "fail" && (startFailureOf(x.summary) || failReason(x.summary) === SIGNED_OUT)) arranqueBy.set(x.taskKey!, { summary: x.summary, at: iso(x.endedAt) });
  const waitBy = new Map<string, string[]>();
  for (const w of waits) waitBy.set(w.taskId, [...(waitBy.get(w.taskId) ?? []), w.b.title]);
  const heldBy = new Map<string, string>();
  for (const b of typed) if (!heldBy.has(b.taskId)) heldBy.set(b.taskId, heldText(b.type, b.spec ?? {}));
  // PLA-270 (review of the guided-test fixes): a request waiting on its own open steps is not «delivered»: the step's
  // card is the one to accept, so the Panel does not list the request as a second delivery.
  for (const t of tickets) if (t.status === ST.inReview && t.origin === "owner" && deliveryBy.has(t.key) && (await waitsOnSteps(db, t))) deliveryBy.delete(t.key);
  const rotas = await entregasRotas(db, p.id, tickets);

  const byTicket = new Map<string, ProjectTicket>();
  for (const t of tickets) {
    const ownerAgent = t.ownerAgent ? byIdAgent.get(t.ownerAgent) : undefined;
    const owner: Holder = ownerAgent ? { agent: ownerAgent.slug, role: roleOf(ownerAgent) ?? ownerAgent.role } : (t.workType ?? "code") === "code" ? { agent: "taller", role: "taller" } : { agent: "product-owner", role: "product-owner" };
    const actor = t.owner as Actor | null;
    const leaseAgent = actor?.agent ? bySlug.get(actor.agent.trim().toLowerCase()) : undefined;
    const run = runBy.get(t.key);
    const lane = laneBy.get(t.id);
    const pr = prBy.get(t.id);
    const d = deliveryBy.get(t.key);
    const actionState = d?.actionState as { action?: string; result?: { lands_with?: string } } | null | undefined;
    const action = actionState?.action ?? null;
    const parent = t.parentId ? parentOf.get(t.parentId) : undefined;
    const facts: EtapaFacts = {
      status: t.status,
      statusChangedAt: t.statusChangedAt ?? t.createdAt,
      owner,
      lease: actor && t.leaseUntil && !(isRunSession(actor.session_id) && !liveSessions.has(actor.session_id)) ? { holder: leaseAgent ? { agent: leaseAgent.slug, role: roleOf(leaseAgent) ?? leaseAgent.role } : { agent: actor.agent, role: owner.role }, since: t.claimedAt ?? null, until: t.leaseUntil } : null,
      run: run ? { holder: { agent: run.slug, role: run.role }, since: run.startedAt, doing: runActivity(run.id) } : null,
      qa: {
        applies: qaOn && qaTicket(t),
        lane: lane
          ? {
              status: lane.status,
              returned: lane.returned,
              attempt: lane.attempt,
              commit: lane.commit ?? null,
              createdAt: lane.createdAt,
              startedAt: lane.startedAt,
              endedAt: lane.endedAt,
              hold: lane.hold ?? null,
              redelivered: t.status === ST.inReview && !!lane.endedAt && lane.createdAt.getTime() < (t.statusChangedAt ?? t.createdAt).getTime() && (await redeliveredSince(db, t.id, lane.createdAt)),
            }
          : null,
      },
      pr: pr ? { state: pr.state, ci: pr.ciState ?? null, head: pr.headSha ?? null, mergedAt: pr.mergedAt ?? null } : null,
      waitsOn: waitBy.get(t.id) ?? [],
      held: heldBy.get(t.id) ?? null,
      blockedNote: t.blockedNote ?? null,
      // PLA-54: a step filed in Backlog that never moved is waiting its turn in the chain, not postponed; only one
      // someone put back in Backlog (its status moved), or under an On hold initiative, is postponed on purpose.
      postponed:
        !!parent &&
        ((parent.id === here?.id && t.status === "Backlog" && t.statusChangedAt !== null) || (parent.status === "On hold" && (t.status === "Backlog" || t.status === "Ready"))),
      delivery: d ? { returned: action === "cambios", open: !action, at: d.at, landsWith: action === "aceptar" ? (actionState?.result?.lands_with ?? null) : null } : null,
      // PLA-I109-2: no photo pass runs after a delivery, so nothing on the board waits for one.
      photos: false,
      photosWaiting: t.probador?.state === "tomando" ? (t.probador.waiting ?? null) : null,
      checks: t.status === ST.inReview && !!d && !action ? (await verificationGate(db, p, t, pr?.headSha ?? null).catch(() => null))?.pending === true : false,
      leadsChain: t.parentId ? 0 : (chainBy.get(t.id) ?? 0),
    };
    const etapa = etapaOf(facts, now);
    const rota = rotas.get(t.id);
    if (etapa) byTicket.set(t.key, { key: t.key, title: t.title, status: t.status, phase: t.phase ?? null, parent_key: parent?.key ?? null, etapa, zonas: zonasOf(t.areas), arranque: arranqueBy.get(t.key) ?? null, tokens: tokensBy.get(t.id) ?? NO_TOKENS, ...(rota ? { entrega_rota: rota } : {}), ...(t.status === ST.inReview && facts.delivery?.landsWith ? { accepted: true } : {}) });
  }

  // PLA-I74-5: whose turn each step is.
  for (const it of await projectTurns(db, p, byTicket, now)) {
    const row = byTicket.get(it.key);
    if (row) row.turn = it.turn;
  }

  const keyNo = (k: string) => Number(/(\d+)$/.exec(k)?.[1] ?? Number.MAX_SAFE_INTEGER);
  const sorted = [...byTicket.values()].sort((a, b) => (a.phase ?? 999) - (b.phase ?? 999) || keyNo(a.key) - keyNo(b.key) || a.key.localeCompare(b.key));
  const openIds = new Set(open.map((i) => i.id));
  const ticketParent = new Map(tickets.map((t) => [t.key, t.parentId]));
  const looseLanded = tickets.filter((t) => !openIds.has(t.parentId ?? "") && DONE.includes(t.status)).sort((a, b) => landedAt(b) - landedAt(a) || a.key.localeCompare(b.key));
  return {
    byTicket,
    initiatives: open.map((i) => {
      const mine = sorted.filter((t) => ticketParent.get(t.key) === i.id);
      const closed = mine.filter((t) => t.status === "Done").length;
      return { key: i.key, title: i.title, status: i.status, done: mine.filter((t) => DONE.includes(t.status)).length, total: mine.length, closed, can_close: mine.length > 0 && closed === mine.length, version: i.version, tokens: initiativeTokens(i), tickets: mine };
    }),
    loose: sorted.filter((t) => !openIds.has(ticketParent.get(t.key) ?? "") && !DONE.includes(t.status)),
    loose_done: looseLanded.length,
    loose_done_title: looseLanded[0]?.title ?? null,
    done_initiatives,
    ahora: ahoraOf(sorted),
  };
}

// One line for an open typed blocker.
function heldText(type: string, spec: Record<string, unknown>): string {
  if (type === "human_action") return String(spec.text ?? ew().humanAction);
  if (type === "time_after") return ew().until(String(spec.at ?? "")).trim();
  if (type === "env") return ew().env(String(spec.env ?? ""), String(spec.condition ?? ""), String(spec.value ?? "")).trim();
  if (type === "env_flag") return ew().envFlag(String(spec.flag ?? ""), String(spec.env ?? ""));
  if (type === "metric_gte") return ew().metric(String(spec.name ?? ""), String(spec.value ?? ""));
  return ew().blocked;
}

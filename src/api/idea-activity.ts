// PLA-I94-5 (PLA-IDEA44): what happened on an initiative and its steps, for the initiative ficha's Historial and its
// Resumen («Lo último»). One plain line per event the owner can read («Empezó el paso 2», «Entregó el paso 2 · PR
// #306», «Le regresó el paso 1 a Taller»), who did it, the step's key (the screen turns it into «Paso 2», never shows
// the key) and its PR. machine marks a notice from Plania's own machinery (claims and leases, polls, restarts,
// sweeps, wakes, photo and check passes that went fine): the screen folds those unless asked for «Todo, con
// máquinas». Steps are named by their place («el paso 2»), never by key. lineOf is pure (test/i94-activity.test.ts).
import type { Db } from "../db/client.js";
import type { Actor, Task } from "../db/schema.js";
import { isOwnerAgent } from "../owner.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { whoOf } from "./company-pedido.js";

export type Activity = { at: string; who: string; kind: string; text: string; step: string | null; pr: number | null; machine: boolean };

export const ACTIVITY_WORDS = defineWords({
  es: {
    created: (n: number) => `Creó la iniciativa con ${n} ${n === 1 ? "paso" : "pasos"}`,
    stepAdded: (s: string) => `Agregó ${s}`,
    started: (s: string) => `Empezó ${s}`,
    delivered: (s: string, pr: string) => `Entregó ${s}${pr}`,
    sentBack: (s: string) => `Le regresó ${s} a Taller`,
    sentBackWhy: (s: string, why: string) => `Le regresó ${s} a Taller: ${why}`,
    youAccepted: (s: string) => `Aceptaste ${s}`,
    accepted: (s: string) => `Se aceptó ${s}`,
    acceptedAlone: (s: string) => `${cap(s)} se aceptó solo, con las pruebas en verde`,
    acceptedByPo: (s: string) => `PO aprobó ${s}, con las comprobaciones en verde`,
    youChanges: (s: string) => `Pediste cambios en ${s}`,
    waitsYou: (s: string) => `${cap(s)} te espera`,
    blocked: (s: string) => `${cap(s)} se detuvo`,
    dropped: (s: string) => `Se quitó ${s}`,
    published: (s: string) => `Se publicó ${s}`,
    ready: (s: string) => `${cap(s)} quedó listo para empezar`,
    moved: (s: string) => `${cap(s)} cambió de lugar`,
    prOpened: (s: string, n: number) => `Abrió el PR #${n} de ${s}`,
    prClosed: (s: string, n: number) => `Se cerró el PR #${n} de ${s} sin fusionarse`,
    ciFailed: (s: string) => `Las pruebas automáticas de ${s} fallaron`,
    verified: (s: string) => `Verificó ${s}: pruebas en verde`,
    verifyFailed: (s: string) => `Verificó ${s}: algo falló`,
    verifying: (s: string) => `Empezó a verificar ${s}`,
    photos: (s: string) => `Tomó las fotos de ${s}`,
    photosFailed: (s: string) => `No pudo tomar las fotos de ${s}`,
    photosStarted: (s: string) => `Empezó a tomar las fotos de ${s}`,
    qaPassed: (s: string) => `QA aprobó ${s}`,
    qaFailed: (s: string) => `QA encontró un problema en ${s}`,
    evidence: (s: string) => `Agregó evidencia a ${s}`,
    note: (s: string) => `Dejó una nota en ${s}`,
    youNote: (s: string) => `Dejaste una nota en ${s}`,
    prTail: (n: number) => ` · PR #${n}`,
    question: (s: string) => `Preguntó algo sobre ${s}`,
    answered: (s: string) => `Respondiste una pregunta de ${s}`,
    took: (s: string) => `Tomó ${s}`,
    released: (s: string) => `Soltó ${s}`,
    leaseOut: (s: string) => `Se venció el turno sobre ${s}`,
    handoff: (s: string) => `Pasó ${s} a otra sesión`,
    woke: (s: string) => `Despertó a alguien para ${s}`,
    run: (s: string) => `Una corrida trabajó en ${s}`,
    drift: (s: string) => `Corrigió el estado de ${s} con lo que dice GitHub`,
    checkSet: (s: string) => `Marcó un punto de «Listo cuando» de ${s}`,
    checkWaived: (s: string) => `Dio por no aplicable un punto de ${s}`,
    healed: (s: string) => `Reparó un tropiezo en ${s}`,
    touched: (s: string) => `Anotó qué archivos toca ${s}`,
    sample: (s: string) => `Eligió qué pantallas fotografiar en ${s}`,
    other: (s: string) => `Movimiento de Plania en ${s}`,
    step: (n: number) => `el paso ${n}`,
    theInitiative: "la iniciativa",
  },
  en: {
    created: (n: number) => `Created the initiative with ${n} ${n === 1 ? "step" : "steps"}`,
    stepAdded: (s: string) => `Added ${s}`,
    started: (s: string) => `Started ${s}`,
    delivered: (s: string, pr: string) => `Delivered ${s}${pr}`,
    sentBack: (s: string) => `Sent ${s} back to Taller`,
    sentBackWhy: (s: string, why: string) => `Sent ${s} back to Taller: ${why}`,
    youAccepted: (s: string) => `You accepted ${s}`,
    accepted: (s: string) => `${cap(s)} was accepted`,
    acceptedAlone: (s: string) => `${cap(s)} was accepted by itself, tests green`,
    acceptedByPo: (s: string) => `The product owner approved ${s}, checks green`,
    youChanges: (s: string) => `You asked for changes in ${s}`,
    waitsYou: (s: string) => `${cap(s)} waits for you`,
    blocked: (s: string) => `${cap(s)} stopped`,
    dropped: (s: string) => `${cap(s)} was dropped`,
    published: (s: string) => `${cap(s)} was published`,
    ready: (s: string) => `${cap(s)} is ready to start`,
    moved: (s: string) => `${cap(s)} moved`,
    prOpened: (s: string, n: number) => `Opened PR #${n} for ${s}`,
    prClosed: (s: string, n: number) => `PR #${n} for ${s} was closed without merging`,
    ciFailed: (s: string) => `The automatic tests of ${s} failed`,
    verified: (s: string) => `Checked ${s}: tests green`,
    verifyFailed: (s: string) => `Checked ${s}: something failed`,
    verifying: (s: string) => `Started checking ${s}`,
    photos: (s: string) => `Took the photos of ${s}`,
    photosFailed: (s: string) => `Could not take the photos of ${s}`,
    photosStarted: (s: string) => `Started taking the photos of ${s}`,
    qaPassed: (s: string) => `QA passed ${s}`,
    qaFailed: (s: string) => `QA found a problem in ${s}`,
    evidence: (s: string) => `Added evidence to ${s}`,
    note: (s: string) => `Left a note on ${s}`,
    youNote: (s: string) => `You left a note on ${s}`,
    prTail: (n: number) => ` · PR #${n}`,
    question: (s: string) => `Asked something about ${s}`,
    answered: (s: string) => `You answered a question about ${s}`,
    took: (s: string) => `Took ${s}`,
    released: (s: string) => `Let go of ${s}`,
    leaseOut: (s: string) => `The hold on ${s} ran out`,
    handoff: (s: string) => `Handed ${s} to another session`,
    woke: (s: string) => `Woke someone up for ${s}`,
    run: (s: string) => `A run worked on ${s}`,
    drift: (s: string) => `Fixed the state of ${s} from what GitHub says`,
    checkSet: (s: string) => `Ticked a «Done when» item of ${s}`,
    checkWaived: (s: string) => `Waived an item of ${s}`,
    healed: (s: string) => `Fixed a stumble in ${s}`,
    touched: (s: string) => `Noted which files ${s} touches`,
    sample: (s: string) => `Chose which screens to photograph in ${s}`,
    other: (s: string) => `Plania bookkeeping on ${s}`,
    step: (n: number) => `step ${n}`,
    theInitiative: "the initiative",
  },
});
function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Types that are Plania's own bookkeeping whatever they say: leases, polls, wakes, runs, sweeps, restarts. */
const MACHINE_TYPES = /^(claim\.|resource\.|wake\.|run\.|turn\.|restart|footprint\.|quota\.|usage\.|sequence\.|loop\.|retro|task\.areas_touched|task\.muestra|pr\.status_drift|verify\.started|verify\.reused|verify\.local|probador\.started|probador\.answer_moved_head|task\.assigned|task\.updated|task\.rekeyed|check\.|result\.added|claim)/;

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
const short = (s: string, n = 90) => {
  const x = s.replace(/\s+/g, " ").trim();
  return x.length > n ? `${x.slice(0, n - 1).trimEnd()}…` : x;
};
/** A reason in the owner's words only: one with a ticket key or a branch in it is left out. */
const plainWhy = (s: string) => (!s || /\b[A-Z]{2,}-(?:I|IDEA)?\d+\b|\b[\w-]+\/[\w-]+\b/.test(s) ? "" : short(s, 80));

/** steps: how many steps the initiative had when this event was written (task.created reads it). */
export type LineIn = { type: string; payload: Record<string, unknown>; owner: boolean; system: boolean; isInit: boolean; n: number | null; steps: number; pr: number | null };
export type LineOut = { text: string; machine: boolean; pr: number | null } | null;

/** One event as the owner reads it, or null when it says nothing worth a row (an unknown type from a person). */
export function lineOf(e: LineIn): LineOut {
  const w = say(ACTIVITY_WORDS);
  const p = e.payload;
  const s = e.isInit ? w.theInitiative : e.n !== null ? w.step(e.n) : w.theInitiative;
  const pr = num(p.number) ?? num(p.pr) ?? e.pr;
  const prTail = pr ? w.prTail(pr) : "";
  const out = (text: string, machine = false, withPr: number | null = null): LineOut => ({ text, machine, pr: withPr });
  switch (e.type) {
    case "task.created":
      return e.isInit ? out(w.created(num(p.steps) ?? e.steps)) : out(w.stepAdded(s), true);
    case "task.status": {
      const from = str(p.from);
      const to = str(p.to);
      if (e.isInit) return to === ST.done ? out(w.published(s)) : null;
      if (to === ST.inProgress) return out(w.started(s));
      if (to === ST.inReview) return out(w.delivered(s, prTail), false, pr);
      if (from === ST.inReview && (to === ST.ready || to === ST.backlog)) {
        if (e.owner) return out(w.youChanges(s));
        const why = plainWhy(str(p.note ?? p.reason));
        return out(why ? w.sentBackWhy(s, why) : w.sentBack(s));
      }
      if (to === ST.merged || to === ST.done) return e.owner ? out(w.youAccepted(s)) : out(w.accepted(s), true);
      if (to === ST.released) return out(w.published(s));
      if (to === ST.needsOwner) return out(w.waitsYou(s));
      if (to === ST.blocked) return out(w.blocked(s));
      if (to === ST.wontDo) return out(w.dropped(s));
      if (to === ST.ready) return out(w.ready(s), true);
      return out(w.moved(s), true);
    }
    case "pr.opened":
      return pr ? out(w.prOpened(s, pr), true, pr) : null;
    case "pr.merged": {
      const by = str(p.by);
      if (by === "screen" || e.owner) return out(w.youAccepted(s), false, pr);
      if (by === "po") return out(w.acceptedByPo(s), false, pr); // PLA-I108-6
      if (by === "auto" || by === "level") return out(w.acceptedAlone(s), false, pr);
      return out(w.accepted(s), true, pr);
    }
    case "pr.closed":
      return pr ? out(w.prClosed(s, pr), false, pr) : null;
    case "pr.ci_failed":
      return out(w.ciFailed(s), false, pr);
    case "verify.done":
      return p.pass === false ? out(w.verifyFailed(s)) : out(w.verified(s), true);
    case "verify.failed":
      return out(w.verifyFailed(s));
    case "probador.pass":
      return p.ok === false ? out(w.photosFailed(s)) : out(w.photos(s), true);
    case "probador.returned": {
      const why = plainWhy(str(p.error));
      return out(why ? w.sentBackWhy(s, why) : w.sentBack(s));
    }
    case "qa.passed":
      return out(w.qaPassed(s), true);
    case "qa.failed":
      return out(w.qaFailed(s));
    case "qa.returned":
      return out(w.sentBack(s));
    case "question.asked":
      return out(w.question(s));
    case "question.answered":
      return e.owner ? out(w.answered(s)) : null;
    case "note":
    case "task.commented":
      // Only a change request (Pedir cambios writes owner_changes) reads as one; any other note of his is a note.
      if (e.owner) return out(str(p.owner_changes).trim() || p.kind === "cambios" ? w.youChanges(s) : w.youNote(s));
      return out(w.note(s), true);
  }
  if (!MACHINE_TYPES.test(e.type) && !e.system) return null;
  if (e.type === "claim.acquired" || e.type === "claim.taken_over") return out(w.took(s), true);
  if (e.type === "claim.released") return out(w.released(s), true);
  if (e.type === "claim.expired" || e.type === "claim.stale" || e.type === "claim.expiring") return out(w.leaseOut(s), true);
  if (e.type === "claim.handoff") return out(w.handoff(s), true);
  if (e.type.startsWith("wake.") || e.type === "run.wanted") return out(w.woke(s), true);
  if (e.type.startsWith("run.")) return out(w.run(s), true);
  if (e.type === "pr.status_drift") return out(w.drift(s), true);
  if (e.type === "verify.started" || e.type === "verify.reused" || e.type === "verify.local") return out(w.verifying(s), true);
  if (e.type === "probador.started") return out(w.photosStarted(s), true);
  if (e.type === "check.set") return out(w.checkSet(s), true);
  if (e.type === "check.waived") return out(w.checkWaived(s), true);
  if (e.type === "result.added") return out(w.evidence(s), true);
  if (e.type.startsWith("turn.")) return out(w.healed(s), true);
  if (e.type === "task.areas_touched") return out(w.touched(s), true);
  if (e.type === "task.muestra") return out(w.sample(s), true);
  // task.updated, task.assigned, task.rekeyed, leases, sweeps, restarts: bookkeeping, one line for all of them.
  return out(w.other(s), true);
}

/** Who did it, as the screen names people: «owner», a role (taller, qa, product-owner…), or «plania». */
const machineActor = (a: Actor | null | undefined) => !a || a.agent === "plania" || a.agent === "system" || (a.session_id ?? "").startsWith("plania-") || a.session_id === "system";

/** Types the owner reads on «Lo que importa» (and task.created, never pushed out by bookkeeping). */
export const OWNER_TYPES = ["task.created", "task.status", "pr.opened", "pr.merged", "pr.closed", "pr.ci_failed", "verify.done", "verify.failed", "probador.pass", "probador.returned", "qa.passed", "qa.failed", "qa.returned", "question.asked", "question.answered", "note", "task.commented"];

/** The initiative's and its steps' events, oldest first. One read, two cuts: the owner-facing types
 *  (up to `limit`) and Plania's bookkeeping (only the newest `machineLimit`), so a busy step's leases and polls never
 *  push its creation out. Steps are named by their place. */
export async function activityOf(db: Db, init: Pick<Task, "id" | "createdAt">, steps: Pick<Task, "id" | "key" | "createdAt">[], prOf: (id: string) => number | null, limit = 400, machineLimit = 60): Promise<Activity[]> {
  const ids = [init.id, ...steps.map((s) => s.id)];
  const all = await readerOf(db).find("events", { taskId: ids }, { orderBy: [{ column: "id", desc: true }] });
  const facing = new Set(OWNER_TYPES);
  const main = all.filter((e) => facing.has(e.type)).slice(0, limit);
  const side = all.filter((e) => !facing.has(e.type)).slice(0, machineLimit);
  const rows = [...main, ...side].sort((a, b) => b.id - a.id);
  // The step count at creation: steps created within a minute of the initiative (the PO creates them together).
  const born = init.createdAt ? init.createdAt.getTime() : null;
  const together = born === null ? 0 : steps.filter((s) => s.createdAt && s.createdAt.getTime() - born <= 60_000).length;
  // None created with it (steps added later, one by one): today's count is the best there is.
  const atBirth = together || steps.length;
  const place = new Map(steps.map((s, i) => [s.id, { n: i + 1, key: s.key }]));
  const cache = new Map<string, string>();
  const out: Activity[] = [];
  for (const r of rows) {
    const actor = r.actor as Actor | null;
    const st = r.taskId ? (place.get(r.taskId) ?? null) : null;
    const isInit = r.taskId === init.id;
    const owner = !!actor && isOwnerAgent(actor.agent);
    const system = machineActor(actor);
    const line = lineOf({ type: r.type, payload: (r.payload ?? {}) as Record<string, unknown>, owner, system, isInit, n: st?.n ?? null, steps: atBirth, pr: st && r.taskId ? prOf(r.taskId) : null });
    if (!line) continue;
    const who = system ? "plania" : await whoOf(db, actor, cache);
    // A machine's write about a person's move (a status set by the sweep) still reads as Plania's.
    out.push({ at: r.createdAt.toISOString(), who, kind: r.type, text: line.text, step: st?.key ?? null, pr: line.pr, machine: line.machine || (system && !["task.status", "pr.merged", "probador.returned", "qa.returned", "verify.done", "verify.failed", "probador.pass", "pr.ci_failed", "pr.closed"].includes(r.type)) });
  }
  // The same line twice in a row within a minute (a status and the PR merge it came from) shows once. Oldest first.
  return out
    .filter((a, i) => {
      const prev = out[i - 1];
      return !prev || prev.text !== a.text || prev.step !== a.step || Math.abs(Date.parse(prev.at) - Date.parse(a.at)) > 60_000;
    })
    .reverse();
}

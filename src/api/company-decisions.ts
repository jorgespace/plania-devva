// PLA-I35-1: Te toca. The rows of GET /api/company decisions[] and POST /api/company/decisions/:id (screen only).
// A decision lives in one place; the card and Asistente only point to it. Rows, newest first:
//   proposal     the PO's latest message in its project thread when it carries numbered options ("1." "2." …)
//                and the owner has not written after it. Options parsed with the recommended one ("recomiendo …").
//                elegir {option: n | [n, m]} posts "Elijo n: <label>" in the project thread as the owner, through the
//                same path as his own message (ownerPosts): the PO's Ready ticket is made and the PO wakes.
//                responder {text} posts the text the same way. Either writes action_state on the PO's message.
//   pr | deliverable  a thread message with Fusionar / Aceptar · Pedir cambios: the thread action, reused.
//   action       a Ready ticket owned by ceo: hecho moves it to Done, aplazar to Backlog.
//   question     an open question (with its options when it has them): elegir {option} or responder {text}
//                answers it. Questions of paused projects show only when human_only.
// PLA-I36-2: Te toca holds everything Bandeja calls a paso, and a row carries its evidence.
//   step         a human_action a ticket is blocked on: hecho {note?} resolves it (as Bandeja does). A step that
//                asks for lines in a file (file_step, src/api/file-step.ts) also takes aplicar {path, lines}: Plania
//                commits them to the ticket's PR and resolves it.
//   release      a project's release step (from → into): commits ahead, the tickets it ships, open checks.
//                Publishing stays behind the owner's code (PLA-I36-11): the row opens it in Bandeja.
//   Every row carries links (doc, PR, ticket of its message or ticket), body (the full message, for a
//   proposal or a delivery) and checks ({open, ci}: a ticket's open checks and its PR's CI).
// Acted rows stay 24 hours with their state so the screen can show the result in place. Acting twice is 409
// ALREADY_ACTED: a message's action_state is claimed before anything is posted, a ticket must still be Ready,
// a question still open.
import { oneBranchOf, stepRangeOf } from "../runner/one-branch.js";
import type { Db } from "../db/client.js";
import type { ActionState, Actor, Agent, PlanQuestion, Project, ProposalData, Task, ThreadLink, ThreadMessage } from "../db/schema.js";
import { POSTPONED, checkChecklist, checkShape, costText, isLegPlan, makeSteps } from "../mcp/proposals.js";
import { inboxFor, type InboxItem } from "../mcp/inbox.js";
import { resolveHumanAction } from "../mcp/blockers.js";
import { writeTx } from "../mcp/tx.js";
import { ToolError } from "../mcp/errors.js";
import { ST, isIn } from "../state/status.js";
import type { ReleasePlan } from "../mcp/release-plan.js";
import { migrateMode, migrationEntries } from "../mcp/release-ship.js";
import { setCheck } from "../mcp/checks.js";
import { headFor, resultShape } from "../mcp/evidence.js";
import { DISMISSED_ANSWER, answer } from "../mcp/questions.js";
import { webCtx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { COMPANY, loadSettings, roleOf } from "../runner/limits.js";
import { agentOfActor, enqueueWake, eventWakesEnabled, serviceAgent } from "../runner/events.js";
import { OWNER_AUTHOR, actionsFor, postMessage, resolveThread, type MessageAction, type ThreadRef } from "../runner/threads.js";
import { storeOf, readerOf, uowOf } from "../store/port.js";
import { ceoAgentId } from "./company-plan.js";
import { threadAction } from "./thread-actions.js";
import { ownerPosts } from "./threads.js";
import { applyFileStep, fileStepOf, stepOf, type FileStep } from "./file-step.js";
import { requestVerify, verifyingOf, whoWord, type Verifying } from "./verify.js";
import { qaGate } from "../runner/qa.js";
import { verificationGate } from "../runner/verification-hold.js";
import { verificationOf } from "../runner/verification.js";
import { stackHold } from "../runner/stack.js";
import { releaseReel, type ReelItem } from "../captures/probador.js";
import { releaseSteps, type ReleaseStep } from "../captures/release-steps.js";
import { photoHoldOf } from "../runner/review-run.js";
import { finalFotos, finalCards, type CloseCard, type FinalCard } from "./module-review.js";
import type { FotosDelCambio } from "../captures/fotos-cambio.js";
import { questionsWithPo } from "../asking/at-end.js";
import { cleanMarcas, marcasText } from "../captures/preguntas.js";
import { ownerEs } from "../owner.js";
import { ownerName } from "../owner.js";
import { defineWords, say } from "../words.js";
import { actOnLesson, lessonRows } from "./company-decisions-lessons.js";
import { lightIdeaRows } from "../light/ideas.js";

// PLA-I2-10: Te toca's words in the install's language; the Spanish is unchanged. The owner's thread lines here
// («Elijo …», «Sí, empiecen.») are not read back; LEGACY_ORDER_LINE below reads old Spanish scopes and stays.
export const DECISION_WORDS = defineWords({
  es: {
    poProposes: (n: number) => `El PO propone ${n} opciones`,
    holdVerify: (who: string, running: boolean) => `${who} ${running ? "está corriendo" : "va a correr"} las pruebas en el último commit.`,
    holdFailing: "Las pruebas fallan.",
    holdChecks: (n: number) => `${n === 1 ? "Falta 1 check" : `Faltan ${n} checks`}.`,
    holdLastFailed: "La última prueba falló.",
    holdRunning: "Las pruebas siguen corriendo.",
    holdNoCi: "Este repo no tiene CI y falta una prueba que pase en el último commit.",
    // PLA-326: a stacked step carries the commits of the step under it; Aceptar waits for that one.
    holdStack: (title: string, yours: boolean) =>
      yours ? `Primero acepta «${title}»: este paso está construido encima de él.` : `Espera a que «${title}» esté lista: este paso está construido encima de él.`,
    onlyYou: "solo tú",
    waitsOn: (t: string) => `Lo espera: ${t}`,
    releaseTitle: (n: number) => `${n} ${n === 1 ? "cambio listo" : "cambios listos"} para publicar`,
    noGithub: "Sin datos de GitHub todavía",
    pickOne: "Elige una opción.",
    optionsAre: (ns: string) => `Opciones: ${ns}.`,
    decisionGone: "Esa decisión ya no está.",
    alreadyActed: "Ya actuaste sobre esto.",
    notCombinable: "Esas opciones no van juntas.",
    iChoose: (ns: string, labels: string) => `Elijo ${ns}: ${labels}`,
    writeAnswer: "Escribe tu respuesta.",
    actionNotHere: "Esa acción no aplica aquí.",
    somethingElse: "Otra cosa",
    planActions: "Aquí: Sí, empiecen · Cambiar algo · Cancelar.",
    approvedPlan: (keys: string) => `${ownerEs(undefined, { capital: true })} aprobó el plan: ${keys}.`,
    goAhead: "Sí, empiecen.",
    changesOrder: () => `${ownerEs(undefined, { capital: true })} cambia el pedido: vuelve a la caja.`,
    cancelledOrder: () => `${ownerEs(undefined, { capital: true })} canceló el pedido.`,
    changeOrderPost: "Cambio el pedido; te lo vuelvo a escribir.",
    cancelOrderPost: "Cancelo este pedido.",
    refused: "Plania no dejó hacerlo.",
    legPlanActions: "Aquí: Aprobar el plan · Cambiar algo · Después.",
    legGone: "Ese entregable ya no está.",
    legPostponed: "Ese entregable está pospuesto a propósito.",
    answerNotOption: "Esa respuesta no está entre las opciones.",
    checklist: "La check list lleva 3 cosas a verificar.",
    writeChange: "Escribe qué cambiar.",
    planAcceptedNote: (keys: string) => `Plan aceptado: ${keys}.`,
    answeredWithPlan: (keys: string) => `Respondido con el plan aceptado: ${keys}.`,
    planAcceptedPost: "Plan aceptado.",
    changesPlan: () => `${ownerEs(undefined, { capital: true })} cambia el plan: va otro pedido al PO.`,
    replan: (title: string, text: string) => `Planea «${title}» otra vez. Cambia esto: ${text}`,
    ticketHere: "Aquí: Hecho o Aplazar.",
    ticketAlready: (key: string, status: string) => `${key} ya está en ${status}.`,
    postponed: () => `${ownerEs(undefined, { capital: true })} lo aplazó desde Te toca.`,
    notMoved: "Plania no dejó moverlo.",
    answered: "La pregunta ya tiene respuesta.",
    oneOption: "Una sola opción.",
    questionHere: "Aquí: Elegir, Responder o Descartar.",
    answerRefused: "Plania no aceptó la respuesta.",
    stepHere: "Aquí: Hecho.",
    stepGone: "Ese paso ya no está.",
    stepDone: "Ese paso ya está hecho.",
    notMarked: "Plania no dejó marcarlo.",
    noTicket: "El mensaje no enlaza un ticket.",
    fileEmpty: "Falta el archivo o las líneas.",
    linesAdded: (n: number, path: string, branch: string, commit: string) => `Plania agregó ${n} ${n === 1 ? "línea" : "líneas"} a ${path} en ${branch}${commit ? ` (${commit})` : ""}.`,
    linesThere: (path: string, branch: string) => `${path} en ${branch} ya tenía esas líneas.`,
    addedNotMarked: "Se agregó al PR, pero Plania no dejó marcar el paso; márcalo con Hecho.",
    publishInBandeja: "Publicar se hace en Bandeja, con tu código.",
    noDecision: "Esa decisión no existe.",
  },
  en: {
    poProposes: (n: number) => `The PO proposes ${n} options`,
    holdVerify: (who: string, running: boolean) => `${who} ${running ? "is running" : "will run"} the tests on the latest commit.`,
    holdFailing: "The tests fail.",
    holdChecks: (n: number) => (n === 1 ? "1 check is missing." : `${n} checks are missing.`),
    holdLastFailed: "The last test failed.",
    holdRunning: "The tests are still running.",
    holdNoCi: "This repo has no CI and needs a passing test on the latest commit.",
    holdStack: (title: string, yours: boolean) =>
      yours ? `Accept «${title}» first: this step is built on top of it.` : `Waits for «${title}» to be ready: this step is built on top of it.`,
    onlyYou: "only you",
    waitsOn: (t: string) => `Waiting on it: ${t}`,
    releaseTitle: (n: number) => `${n} ${n === 1 ? "change" : "changes"} ready to publish`,
    noGithub: "No GitHub data yet",
    pickOne: "Pick an option.",
    optionsAre: (ns: string) => `Options: ${ns}.`,
    decisionGone: "That decision is no longer here.",
    alreadyActed: "You already acted on this.",
    notCombinable: "Those options do not go together.",
    iChoose: (ns: string, labels: string) => `I choose ${ns}: ${labels}`,
    writeAnswer: "Write your answer.",
    actionNotHere: "That action does not apply here.",
    somethingElse: "Something else",
    planActions: "Here: Yes, go ahead · Change something · Cancel.",
    approvedPlan: (keys: string) => `${ownerName("en", { capital: true })} approved the plan: ${keys}.`,
    goAhead: "Yes, go ahead.",
    changesOrder: () => `${ownerName("en", { capital: true })} is changing the request: it goes back to the box.`,
    cancelledOrder: () => `${ownerName("en", { capital: true })} cancelled the request.`,
    changeOrderPost: "I am changing the request; I will write it to you again.",
    cancelOrderPost: "I am cancelling this request.",
    refused: "Plania did not allow it.",
    legPlanActions: "Here: Approve the plan · Change something · Later.",
    legGone: "That deliverable is no longer here.",
    legPostponed: "That deliverable is postponed on purpose.",
    answerNotOption: "That answer is not one of the options.",
    checklist: "The check list takes 3 things to verify.",
    writeChange: "Write what to change.",
    planAcceptedNote: (keys: string) => `Plan accepted: ${keys}.`,
    answeredWithPlan: (keys: string) => `Answered with the accepted plan: ${keys}.`,
    planAcceptedPost: "Plan accepted.",
    changesPlan: () => `${ownerName("en", { capital: true })} is changing the plan: another request goes to the PO.`,
    replan: (title: string, text: string) => `Plan «${title}» again. Change this: ${text}`,
    ticketHere: "Here: Done or Postpone.",
    ticketAlready: (key: string, status: string) => `${key} is already ${status}.`,
    postponed: () => `${ownerName("en", { capital: true })} postponed it from Te toca.`,
    notMoved: "Plania did not allow moving it.",
    answered: "The question already has an answer.",
    oneOption: "Only one option.",
    questionHere: "Here: Pick, Answer or Dismiss.",
    answerRefused: "Plania did not accept the answer.",
    stepHere: "Here: Done.",
    stepGone: "That step is no longer here.",
    stepDone: "That step is already done.",
    notMarked: "Plania did not allow marking it.",
    noTicket: "The message does not link a ticket.",
    fileEmpty: "The file or the lines are missing.",
    linesAdded: (n: number, path: string, branch: string, commit: string) => `Plania added ${n} ${n === 1 ? "line" : "lines"} to ${path} on ${branch}${commit ? ` (${commit})` : ""}.`,
    linesThere: (path: string, branch: string) => `${path} on ${branch} already had those lines.`,
    addedNotMarked: "It was added to the PR, but Plania did not allow marking the step; mark it with Done.",
    publishInBandeja: "Publishing happens in Bandeja, with your code.",
    noDecision: "That decision does not exist.",
  },
});

const HOUR = 3_600_000;
const KEEP_ACTED = 24 * HOUR;
// PLA-I67-3: leccion, a lesson the reflector proposed from the owner's correction.
const RANK: Record<DecisionKind, number> = { plan: 0, proposal: 1, question: 2, pr: 3, deliverable: 4, leccion: 5, step: 6, action: 7, release: 8 };

export type DecisionKind = "proposal" | "plan" | "action" | "question" | "deliverable" | "pr" | "step" | "release" | "leccion";
export type DecisionAction = "elegir" | "responder" | "hecho" | "aplazar" | "aceptar" | "fusionar" | "cambios" | "empezar" | "cambiar" | "cancelar" | "despues" | "aplicar" | "verificar" | "aprobar" | "once" | "rechazar" | "descartar" | "forma";
// PLA-I36-7: a structured option also says what it changes and what it costs (cost as words).
export type DecisionOption = { n: number; label: string; recommended: boolean; effect?: string; cost?: string };
// PLA-I36-8: a PO's plan for an order.
// PLA-I46-11: a plan for a leg also names the leg, its closed questions (suggested marked), the PO's check list,
// and later_at once the owner said Después (it waits, nothing starts, and it is no longer his move).
export type DecisionPlan = {
  order: string;
  understood: string;
  steps: { title: string; done_when: string }[];
  cost: string;
  needs_approval: boolean;
  created: string[];
  leg?: { key: string; title: string } | null;
  questions?: PlanQuestion[];
  checklist?: string[];
  later_at?: string | null;
  // PLA-I88-18: an order's plan (not a leg's): the shape the PO chose, the initiative it joins, and the open
  // initiatives the owner can pick instead before Empezar. Absent on a leg's plan.
  shape?: { now: "ticket" | "extend" | "initiative" | null; parent: { key: string; title: string } | null; open: { key: string; title: string }[]; initiative: string | null };
};
// PLA-I36-10: the latest result of the work, how many files changed, and whether accepting is held.
export type DecisionEvidence = { verdict: string; kind: string; cite: string; pass: number | null; fail: number | null; at: string };
export type DecisionState = { action: string; at: string; result: Record<string, unknown> };
// PLA-96 (guided test PLA-86, F-19): a delivery's title is its link's, as the agent wrote it; when that is empty or
// only the key («MIA-I10-2»), the card read the key twice and no title, so the ticket's own title is shown instead.
// Keys are not words for the owner's screen (CLAUDE.md rule 9).
export function deliveryTitle(link: { ref: string; title?: string | null } | undefined, ticket: { title: string } | null, body: string): string {
  const own = link?.title?.trim();
  if (own && own !== link!.ref.trim()) return own;
  return ticket?.title?.trim() || own || firstLine(body);
}

export type DecisionLink = { kind: "doc" | "pr" | "ticket" | "idea"; ref: string; title: string };
// PLA-14: ci none is a repo with no CI at all (no check run, no status on the head); it never reads as running.
export type DecisionChecks = { open: number; ci: "pending" | "success" | "failure" | "none" | null };
// PLA-I39-1: who asked, so the screen hangs the decision under that teammate's window. Null: nobody on a team.
export type DecisionAsker = { agent: string; role: string };
// PLA-82 (F-32): present only when the release carries migrations, so a plain release keeps its shape.
// PLA-I68-1: and who migrates production (null: nobody said, so the release waits).
function releaseMigrations(p: Project, plan: ReleasePlan): Pick<DecisionRelease, "migrations" | "migrate" | "prod_migrations" | "prod_fix"> {
  const tags = plan.migrations ?? [];
  const files = plan.migration_files ?? [];
  // PLA-331: one entry per migration, never its tag and its file side by side («4 cambios» for 2).
  const migrations = migrationEntries(tags, files);
  if (!migrations.length) return {};
  const prod_migrations = plan.prod_migrations ?? null;
  // PLA-158 (F-25): where «Decir quién migra» lands: Camino's production environment, and the field it lacks.
  const prod_fix = !prod_migrations && plan.prod_env ? { env: plan.prod_env.id, name: plan.prod_env.name, missing: plan.prod_env.db_missing ?? null } : null;
  return { migrations, migrate: migrateMode(p, { migrations: tags, migration_files: files }), prod_migrations, ...(prod_fix ? { prod_fix } : {}) };
}

export type DecisionRelease = {
  from: string;
  into: string;
  env: string;
  ahead: number | null;
  tickets: { key: string; title: string }[];
  open_checks: number;
  before: number;
  reel?: ReelItem[];
  // Publicar (big sheet): each step's sentence, screens, whether it shows, and its tests (src/captures/release-steps.ts).
  steps?: ReleaseStep[];
  // PLA-82 (F-32): the migrations it carries and who runs them on the app's database.
  migrations?: string[];
  migrate?: "auto" | "manual" | null;
  // PLA-I68-1: who migrates production; null with migrations means Publicar waits for the owner to say.
  prod_migrations?: "deploy" | "owner" | "none" | null;
  // PLA-158 (F-25): while nobody said, the production environment to open and the field it lacks (null: only when).
  prod_fix?: { env: string; name: string; missing: "provider" | null };
  // PLA-I78-6: open critical/high security alerts: Publicar warns and asks, it does not block.
  alerts?: { critical: number; high: number; url: string };
  // PLA-I82-29: the project releases by branch: Released means `into` has the merge. With no deploy_host nothing deploys
  // it either; with one (PLA-330) the host still deploys production.
  by_branch?: boolean;
  // PLA-I92-8: the host that deploys production (null or absent: none, or a plan read before it was sent).
  deploy_host?: { provider: string; project: string | null; url: string | null } | null;
  // PLA-I92-8 (review): a host on Despliegue that Plania cannot read; the project releases by branch meanwhile.
  deploy_host_unread?: { provider: string; project: string | null; url: string | null } | null;
  // PLA-272: changes that also ship but no ticket above says (a PR merged outside Plania, a commit pushed straight to
  // the branch). reviewed false: no Plania task owns it, nobody reviewed it here. The count is tickets + these.
  extra?: { title: string; reviewed: boolean }[];
};

/** PLA-272: what Publicar counts: the tickets plus every change ahead they do not already say. */
// Review fix (rule 9): the title is a PR title or a commit subject, written for programmers. The owner reads it
// without the ticket keys in front («ABC-12, ABC-13: …») and without the PR number at the end («… (#42)»).
export const ownerTitle = (title: string): string =>
  title.replace(/^(?:\[?[A-Z][A-Z0-9]*-[A-Z0-9][A-Z0-9-]*\]?[,:\s]+)+/, "").replace(/\s*\(#\d+\)\s*$/, "").trim() || title;
export const releaseExtra = (plan: Pick<ReleasePlan, "changes">): { title: string; reviewed: boolean }[] =>
  (plan.changes ?? []).filter((c) => !c.listed).map((c) => ({ title: ownerTitle(c.title), reviewed: c.ticket !== null }));
export type Decision = {
  id: string;
  project: string | null;
  title: string;
  kind: DecisionKind;
  options: DecisionOption[] | null;
  actions: DecisionAction[];
  state: DecisionState | null;
  at: string;
  ref: string | null;
  detail: string | null;
  links: DecisionLink[];
  body: string | null;
  checks: DecisionChecks | null;
  release: DecisionRelease | null;
  // PLA-I36-7: the option sets the PO marked as combinable ("1 + 2" shows only for these).
  combinable: number[][];
  recommended_reason: string | null;
  plan: DecisionPlan | null;
  // PLA-I36-10.
  evidence: DecisionEvidence | null;
  files: number | null;
  preview_url: string | null;
  hold: string | null;
  // PLA-328: why the delivery's pictures are missing, and whether they are still being taken. Never part of hold: the
  // owner may accept without pictures; only the automatic accept waits for them (auto-accept.ts).
  photos_note?: string | null;
  photos_pending?: boolean;
  // PLA-I99-11: a step of an initiative built on one branch: that initiative's title. Its Aceptar merges nothing: the
  // step lands with the initiative's one PR (the card says so under the button, ui/src/lib/evidencia.ts).
  lands_with?: string | null;
  asker: DecisionAsker | null;
  // A step that asks for lines in a file: what, where, and that Plania can do it.
  file_step: FileStep | null;
  // The owner's run on this ticket while it is queued or running (e.g. re-running its checks): the card says so.
  verify: Verifying | null;
  // PLA-I52-7: the kind of change a delivery is (from its diff at finish), so the card shapes its proof.
  cambio?: "se_ve" | "se_comporta" | "no_se_ve" | null;
  // PLA-I99-4: and its initiative's close: the whole photo set and QA's findings.
  cierre?: CloseCard;
  // PLA-I108-6: a module review is the owner's one card for the initiative: what was assumed for him («Lo que asumí»)
  // and how many of its steps the product owner approved. Publicar is offered on the same card.
  final?: FinalCard;
  // PLA-I108 (join): the review of an initiative on one branch carries its single before-and-after pass (PLA-I108-3).
  fotos?: FotosDelCambio; // PLA-I109-2: the initiative's photos of the change
  // PLA-303: a delivery under the project's accept-by-itself rules, set by the screen's reads only (markAlone in
  // src/api/auto-accept.ts). entra: it goes into the test copy by itself on the next sweep, so it is not the owner's
  // decision and carries no actions; motivo is what it still waits on (the tests running), or null. Otherwise it waits
  // for the owner and motivo says why.
  // PLA-359: a hold of one of the four fixed kinds carries the question the owner reads (src/asking/owner-question.ts):
  // the builder's words or the kind's sentence, the worst case, and motivo's technical line behind «Ver el código».
  sola?: { entra: boolean; motivo: string | null; pregunta?: import("../asking/owner-question.js").OwnerAsk };
};

/** PLA-303: whether a delivery's hold only waits on something already on its way (CI running, the owner's run of the
 *  checks on the latest commit queued or running), so the hold lifts by itself. */
export function holdOnlyWaits(d: Pick<Decision, "hold" | "verify">): boolean {
  if (!d.hold) return false;
  const w = say(DECISION_WORDS);
  if (d.hold === w.holdRunning) return true;
  return !!d.verify && d.hold === w.holdVerify(whoWord(d.verify.role), d.verify.state === "running");
}

// ---- parsing a PO's proposal

export type Proposal = { title: string; options: DecisionOption[]; note: string | null };

const OPTION = /^\s*(?:[-*]\s*)?(?:\*\*)?(\d{1,2})[.)](?:\*\*)?\s+(.+?)\s*$/;
// PLA-I2-10: the PO writes its proposal in the owner's language; its recommendation is read in Spanish or English.
const ORDINAL: Record<string, number> = { primer: 1, primero: 1, primera: 1, segundo: 2, segunda: 2, tercero: 3, tercera: 3, tercer: 3, cuarto: 4, cuarta: 4, quinto: 5, quinta: 5, first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
const RECOMMEND_IN_LINE = /\s*[·(—–-]*\s*\(?\s*(?:recomendad[oa]|recomiendo(?: est[ae])?|recommended|i recommend(?: this)?)\s*\)?\s*\.?$/i;
const RECOMMEND_OUTSIDE = /(?:recomiendo|i recommend)\s+(?:la\s+|el\s+|the\s+)?(?:opci[oó]n\s+|option\s+)?(\d{1,2}|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|first|second|third|fourth|fifth)\b/i;
const clean = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function parseProposal(body: string): Proposal | null {
  const lines = body.split("\n");
  const found: { n: number; text: string; line: number }[] = [];
  lines.forEach((l, i) => {
    const m = OPTION.exec(l);
    if (m) found.push({ n: Number(m[1]), text: m[2]!, line: i });
  });
  // One list 1, 2, 3 … from the first "1.".
  const start = found.findIndex((f) => f.n === 1);
  if (start < 0) return null;
  const list: typeof found = [];
  for (const f of found.slice(start)) {
    if (f.n !== list.length + 1) break;
    list.push(f);
  }
  if (list.length < 2) return null;

  let recommended: number | null = null;
  const options = list.map((f) => {
    const text = clean(f.text);
    const marked = RECOMMEND_IN_LINE.test(text) || /\brecomm?end/i.test(text);
    if (marked && recommended == null) recommended = f.n;
    return { n: f.n, label: cut(text.replace(RECOMMEND_IN_LINE, "").replace(/\s*[·—–-]\s*$/, "").trim(), 200), recommended: false };
  });
  const outside = [...lines.slice(0, list[0]!.line), ...lines.slice(list.at(-1)!.line + 1)].join(" ");
  if (recommended == null) {
    const m = RECOMMEND_OUTSIDE.exec(outside) ?? /(\d{1,2}|primer[oa]?|segund[oa]|tercer[oa]?)[^.\n]{0,20}\brecomend/i.exec(outside);
    if (m) {
      const word = m[1]!.toLowerCase();
      const n = /^\d+$/.test(word) ? Number(word) : ORDINAL[word];
      if (n && n <= options.length) recommended = n;
    }
  }
  for (const o of options) o.recommended = o.n === recommended;

  const intro = clean(lines.slice(0, list[0]!.line).join(" ")).replace(/:$/, "");
  const sentences = intro.split(/(?<=[.!?])\s+/).filter(Boolean);
  const lastIntro = sentences.at(-1)?.replace(/[.:]$/, "") ?? "";
  const title = lastIntro && lastIntro.length <= 120 ? lastIntro : say(DECISION_WORDS).poProposes(options.length);
  const after = lines
    .slice(list.at(-1)!.line + 1)
    .map(clean)
    .filter(Boolean)
    .filter((l) => !/^(?:recomiendo|i recommend)\b/i.test(l));
  return { title, options, note: after[0] ? cut(after[0], 160) : null };
}

// ---- reading

const firstLine = (s: string, n = 140) => cut(clean(s.trim().split("\n").find((l) => l.trim()) ?? ""), n);
const stateOf = (s: ActionState | null | undefined): DecisionState | null => (s ? { action: s.action, at: s.at, result: s.result ?? {} } : null);
const NO_EVIDENCE = {
  file_step: null as FileStep | null,
  verify: null as Verifying | null,
  links: [] as DecisionLink[],
  body: null,
  checks: null,
  release: null,
  combinable: [] as number[][],
  recommended_reason: null,
  plan: null,
  evidence: null,
  files: null,
  preview_url: null,
  hold: null,
  asker: null as DecisionAsker | null,
};
const linksOf = (links: ThreadLink[]): DecisionLink[] =>
  links.filter((l): l is ThreadLink & { kind: DecisionLink["kind"] } => l.kind !== "question").map((l) => ({ kind: l.kind, ref: l.ref, title: l.title }));
const CI = new Set(["pending", "success", "failure", "none"]);

// The newest PR: by url, else the newest one on the ticket.
async function newestPr(db: Db, t: Task | null, url: string | null) {
  const [pr] = await readerOf(db).find("pullRequests", url ? { url } : { taskId: t!.id }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 });
  return pr;
}

// A ticket's open checks and its PR's CI (the PR by url, else the newest PR on the ticket).
async function evidenceOf(db: Db, t: Task | null, prUrl: string | null): Promise<DecisionChecks | null> {
  if (!t && !prUrl) return null;
  let open = 0;
  if (t) open = await readerOf(db).count("checks", { taskId: t.id, done: false, waivedAt: null, waitingPhotosAt: null });
  const url = prUrl ?? t?.prUrl ?? null;
  const pr = await newestPr(db, t, url);
  const ci = pr?.ciState && CI.has(pr.ciState) ? (pr.ciState as DecisionChecks["ci"]) : null;
  return { open, ci };
}

// PLA-14: with no CI on the repo, Aceptar needs the ticket's own pass on the PR's current head (not stale_for_head).
export async function passOnHead(db: Db, t: Task | null, head: string | null, branch: string | null): Promise<boolean> {
  if (!t) return false;
  const passes = await readerOf(db).find("results", { taskId: t.id, verdict: "pass" }, { orderBy: [{ column: "createdAt", desc: true }] });
  for (const r of passes) {
    const at = head ?? (await headFor(db, t, r.branch ?? branch ?? t.branch ?? null));
    if (resultShape(r, at).stale_for_head !== true) return true;
  }
  return false;
}

/** PLA-I82-14 (guided test 4): the result a delivery card shows, from the ticket's results newest first. The newest
 * decides, except that a pass which counted nothing (0 pass, 0 fail: a check with no test run) does not hide the
 * newest pass that did count: the card read «Pruebas: 0 pasan · 0 fallan» although Taller had recorded a passing run.
 * A newest result that failed, or is not a pass, is always the one shown. */
export function evidenceRow<R extends { verdict: string; counts: { pass?: number; fail?: number } | null }>(rows: R[]): R | null {
  const latest = rows[0];
  if (!latest) return null;
  const counted = (r: R) => (r.counts?.pass ?? 0) + (r.counts?.fail ?? 0) > 0;
  if (latest.verdict !== "pass" || counted(latest)) return latest;
  return rows.find((r) => r.verdict === "pass" && counted(r)) ?? latest;
}

/** PLA-266 (guided test): whether the shown result's failures hold Aceptar. A failed verdict always holds. A pass that
 * still counted failures (the builder's full run, red in files the change does not touch) holds only until the
 * project's own checker passes the same commit: QA's newer «verify» pass. Before, that pass counted no tests, so the
 * builder's 4 unrelated timeouts held the card for good («La última prueba falló») while QA and the before/after had
 * all passed. The counts stay on the card either way. Rows are newest first. */
export function failuresHold<R extends { verdict: string; kind: string; commit: string | null; counts: { pass?: number; fail?: number } | null }>(rows: R[], shown: R | null): boolean {
  if (!shown) return false;
  if (shown.verdict === "fail") return true;
  if ((shown.counts?.fail ?? 0) === 0) return false;
  const at = rows.indexOf(shown);
  const newer = at < 0 ? [] : rows.slice(0, at);
  return !newer.some((r) => r.kind === "verify" && r.verdict === "pass" && (!r.commit || !shown.commit || r.commit === shown.commit));
}

// PLA-I36-10: what a finished piece of work shows before Aceptar: its checks and CI, the latest result (pass and
// fail counts), how many files the PR changes, the project's preview, and why accepting is held (null: it is not).
async function workEvidence(db: Db, p: Project | null, t: Task | null, prUrl: string | null) {
  const checks = await evidenceOf(db, t, prUrl);
  let evidence: DecisionEvidence | null = null;
  let failing = false;
  if (t) {
    const rows = await readerOf(db).find("results", { taskId: t.id }, { orderBy: [{ column: "createdAt", desc: true }], limit: 20 });
    const r = evidenceRow(rows);
    failing = failuresHold(rows, r);
    if (r) evidence = { verdict: r.verdict, kind: r.kind, cite: cut(clean(r.cite), 200), pass: r.counts?.pass ?? null, fail: r.counts?.fail ?? null, at: r.createdAt.toISOString() };
  }
  const url = prUrl ?? t?.prUrl ?? null;
  const newest = url || t ? await newestPr(db, t, url) : undefined;
  const pr = newest ? { files: newest.changedFiles, head: newest.headSha, branch: newest.headBranch } : undefined;
  const verify = await verifyingOf(db, t);
  // PLA-I99-11 (ADR 0022): a step of an initiative on one branch is judged at its own last commit; later steps' commits
  // on the shared pull request never make it stale.
  const range = t?.parentId ? await stepRangeOf(db, t.id) : null;
  const head = range?.to ?? pr?.head ?? null;
  // No CI and the pass on record is on an older commit: the owner can be asked to run the checks again (verificar).
  // PLA-I108 (join): the verification lane's pass on that commit (PLA-I108-8) is a pass on the last commit, whatever
  // commit the builder's own result names.
  const stale = checks?.ci === "none" && !!t && !(await passOnHead(db, t, head, pr?.branch ?? null)) && (await verificationOf(db, t.projectId, head)).state !== "pass";
  // PLA-348: the pull request of an initiative on one branch is checked at the branch's newest commit, which every
  // sibling's delivery moves. A step whose own last commit passed its checks (the verification lane's result) is not
  // held while those run again for another step: its accept merges nothing, and the landing waits for them.
  const ownPass = checks?.ci === "pending" && !!t && !!range && (await verificationOf(db, t.projectId, range.to)).state === "pass";
  const who = whoWord(verify?.role);
  const w = say(DECISION_WORDS);
  const hold =
    stale && verify
      ? w.holdVerify(who, verify.state === "running")
      : checks?.ci === "failure"
      ? w.holdFailing
      : checks && checks.open > 0
        ? w.holdChecks(checks.open)
        : failing
          ? w.holdLastFailed
          : checks?.ci === "pending" && !ownPass
            ? w.holdRunning
            : stale
              ? w.holdNoCi
              : null;
  return { checks, release: null, combinable: [] as number[][], recommended_reason: null, plan: null, evidence, files: pr?.files ?? null, preview_url: p?.settings.preview_url ?? null, hold, verify, stale, head, headBranch: pr?.branch ?? null };
}

async function ticketByKey(db: Db, projectId: string | null | undefined, key: string | null | undefined): Promise<Task | null> {
  if (!projectId || !key) return null;
  return (await readerOf(db).get("tasks", { projectId, key })) ?? null;
}

const asAsker = (a: Agent | null): DecisionAsker | null => (a ? { agent: a.slug, role: roleOf(a) ?? a.role } : null);
// PLA-I39-1. An agent counts as the asker only when it sits on that project's team.
const onTeam = (a: Agent | null | undefined, p: Project | null | undefined): DecisionAsker | null =>
  a && p && a.projectId === p.id && a.status !== "retired" ? { agent: a.slug, role: roleOf(a) ?? a.role } : null;
async function agentBySlug(db: Db, slug: string | null | undefined): Promise<Agent | null> {
  if (!slug) return null;
  return (await readerOf(db).get("agents", { slug })) ?? null;
}
async function agentById(db: Db, id: string | null | undefined): Promise<Agent | null> {
  if (!id) return null;
  return (await readerOf(db).get("agents", { id })) ?? null;
}
// A proposal's asker is the author of its message: the roster's role when the slug is known, else the message's.
async function authorOf(db: Db, m: { authorAgent: string; authorRole: string }): Promise<DecisionAsker> {
  const a = await agentBySlug(db, m.authorAgent);
  return { agent: m.authorAgent, role: (a && roleOf(a)) ?? m.authorRole };
}
// An action, deliverable, PR or step: the ticket's owner when it is on the team. A delivery whose ticket has no
// owner on the team falls back to the teammate who posted it.
async function ownerAsker(db: Db, p: Project | null | undefined, t: Task | null, author?: string | null): Promise<DecisionAsker | null> {
  return onTeam(await agentById(db, t?.ownerAgent), p) ?? (author ? onTeam(await agentBySlug(db, author), p) : null);
}

const legRef = async (db: Db, projectId: string, key: string) => {
  const t = await readerOf(db).get("tasks", { projectId, key });
  return t ? { key: t.key, title: t.title } : { key, title: key };
};

const optionsOf = (p: ProposalData): DecisionOption[] =>
  p.options.map((o) => ({ n: o.n, label: o.label, recommended: o.recommended, effect: o.effect || undefined, cost: costText(o.cost) || undefined }));

// PLA-I36-7: a structured proposal stays until answered, whatever the PO writes after it. A prose one is the PO's
// latest message with numbered options and nothing from the owner after it (PLA-I35).
async function proposalRows(db: Db, since: Date, slugById: Map<string, Project>): Promise<Decision[]> {
  const out: Decision[] = [];
  const r = readerOf(db);
  const rows = (await r.find("threads", { kind: "project" })).filter((th) => th.projectId !== null);
  for (const th of rows) {
    const p = slugById.get(th.projectId!);
    if (!p) continue;
    const msgs = await r.find("threadMessages", { threadId: th.id }, { orderBy: [{ column: "at", desc: true }, { column: "id", desc: true }], limit: 40 });
    for (const m of msgs) {
      const data = m.proposal;
      if (!data || m.authorRole === "owner") continue;
      if (m.actionState && Date.parse(m.actionState.at) < since.getTime()) continue;
      if (data.kind === "plan" && !data.needs_approval) continue;
      const plan = data.kind === "plan";
      out.push({
        ...NO_EVIDENCE,
        id: `m-${m.id}`,
        project: p.slug,
        title: data.title,
        kind: plan ? "plan" : "proposal",
        options: plan ? null : optionsOf(data),
        actions: m.actionState ? [] : plan ? (isLegPlan(data) ? ["empezar", "cambiar", "despues"] : ["empezar", "cambiar", "cancelar"]) : ["elegir", "responder", "descartar"],
        state: stateOf(m.actionState),
        at: m.at.toISOString(),
        ref: null,
        detail: null,
        links: linksOf(m.links),
        body: m.body,
        combinable: data.combinable,
        recommended_reason: data.recommended_reason,
        plan: plan
          ? {
              order: data.order!,
              understood: data.understood ?? "",
              steps: data.steps.map((x) => ({ title: x.title, done_when: x.done_when })),
              cost: costText(data.cost),
              needs_approval: data.needs_approval,
              created: data.created,
              ...(isLegPlan(data) ? { leg: await legRef(db, p.id, data.leg!), questions: data.questions ?? [], checklist: data.checklist ?? [], later_at: data.later_at ?? null } : {}),
              ...(isLegPlan(data) ? {} : { shape: await planShape(db, p.id, data, !m.actionState && data.needs_approval) }),
            }
          : null,
        asker: await authorOf(db, m),
      });
    }
    // The PO's latest message in prose; nothing from the owner after it unless it is his choice on it.
    const idx = msgs.findIndex((m) => m.authorRole === "product-owner");
    if (idx < 0) continue;
    const m = msgs[idx]!;
    if (m.proposal) continue;
    const parsed = parseProposal(m.body);
    if (!parsed) continue;
    if (!m.actionState && msgs.slice(0, idx).some((x) => x.authorAgent === OWNER_AUTHOR.agent)) continue;
    if (m.actionState && Date.parse(m.actionState.at) < since.getTime()) continue;
    if (!m.actionState && (await actionsFor(db, m, p.id)).length > 0) continue; // a message with buttons is its own row
    out.push({
      ...NO_EVIDENCE,
      id: `m-${m.id}`,
      project: p.slug,
      title: parsed.title,
      kind: "proposal",
      options: parsed.options,
      actions: m.actionState ? [] : ["elegir", "responder", "descartar"],
      state: stateOf(m.actionState),
      at: m.at.toISOString(),
      ref: null,
      detail: parsed.note,
      links: linksOf(m.links),
      body: m.body,
      asker: await authorOf(db, m),
    });
  }
  return out;
}

async function messageRows(db: Db, since: Date, slugById: Map<string, Project>, skip: Set<string>): Promise<Decision[]> {
  const out: Decision[] = [];
  // Messages in any thread, not the owner's and without a question, that link a ticket or an idea, newest first.
  const r = readerOf(db);
  const threadProject = new Map((await r.find("threads")).map((th) => [th.id, th.projectId]));
  const linked = (await r.find("threadMessages", { questionId: null }, { orderBy: [{ column: "at", desc: true }] })).filter(
    (m) => m.authorAgent !== OWNER_AUTHOR.agent && threadProject.has(m.threadId) && m.links.some((l) => l.kind === "ticket" || l.kind === "idea"),
  );
  // PLA-53: an open message can only be acted on while its ticket is In review, and those are read whole: a delivery
  // nobody answered is never pushed out of the window by newer messages. What he already acted on stays windowed.
  // PLA-74: start from the few tickets In review; a message links one of them, in its own project or from a thread
  // with none.
  const inReview = await r.find("tasks", { status: "In review" });
  const reviewed = (ref: string, projectId: string | null) => inReview.some((t) => t.key === ref && (projectId === null || t.projectId === projectId));
  const withProject = (m: ThreadMessage) => ({ m, projectId: threadProject.get(m.threadId)! });
  const open = inReview.length
    ? linked
        .filter((m) => !m.actionState && m.links.some((l) => (l.kind === "ticket" || l.kind === "idea") && reviewed(l.ref, threadProject.get(m.threadId)!)))
        .slice(0, 1000)
        .map(withProject)
    : [];
  const acted = linked
    .filter((m) => !!m.actionState && Date.parse(m.actionState.at) >= since.getTime())
    .slice(0, 200)
    .map(withProject);
  const rows = [...open, ...acted].sort((a, b) => b.m.at.getTime() - a.m.at.getTime());
  // One card per ticket: rows come newest first, so an open message whose ticket already has a card (a newer
  // delivery, or one already accepted or sent back) is the same delivery said again and is left out.
  const carded = new Set<string>();
  for (const { m, projectId: threadProject } of rows) {
    if (skip.has(m.id)) continue;
    const link = m.links.find((l) => l.kind === "ticket" || l.kind === "idea");
    // PLA-266 (guided test): a message in the company thread (no project), such as the Asistente's «apliqué tus
    // respuestas» on a step In review, belongs to its ticket's project. Read with no project, it slipped past the one
    // card per ticket rule and found no ticket, so it became a second delivery card with no evidence and no hold:
    // an Aceptar that skipped the held one.
    const projectId = threadProject ?? (link ? (inReview.find((t) => t.key === link.ref)?.projectId ?? null) : null);
    const p = projectId ? slugById.get(projectId) : undefined;
    const card = link ? `${projectId ?? ""}/${link.ref}` : null;
    if (!m.actionState && card && carded.has(card)) continue;
    let actions: MessageAction[] = [];
    if (!m.actionState) {
      actions = await actionsFor(db, m, projectId ?? null);
      if (actions.length === 0) continue;
    } else if (!["aceptar", "cambios"].includes(m.actionState.action)) continue;
    if (card) carded.add(card);
    const ticket = link?.kind === "ticket" ? await ticketByKey(db, projectId, link.ref) : null;
    // PLA-I99-11: a step of an initiative on one branch.
    const oneB = ticket?.parentId ? await oneBranchOf(db, ticket.id) : null;
    // PLA-I99-12: its approve is «aceptar» (nothing merges), but it is still a code delivery with a pull request (the
    // initiative's): QA, the photos and the automatic accept read it as one. Read as a plain deliverable, its photo
    // note was lost and the automatic accept never looked at it.
    const oneCode = !!oneB && actions.includes("aceptar") && (m.links.some((l) => l.kind === "pr") || !!ticket?.prUrl);
    const pr = m.actionState ? m.links.some((l) => l.kind === "pr") || !!m.actionState.result?.merged : actions.includes("fusionar") || oneCode;
    const { stale, head, headBranch: _branch, ...ev } = await workEvidence(db, p ?? null, ticket, m.links.find((l) => l.kind === "pr")?.ref ?? null);
    // PLA-I46-9: a code delivery on a project with QA waits for its QA pass before it is the owner's turn.
    const qa = !m.actionState && pr ? await qaGate(db, p ?? null, ticket, head) : null;
    if (qa?.pending) continue;
    // PLA-I108-8: nor while the delivery's own checks still run outside the builder's turn (or failed and it is on its
    // way back): the owner is never offered a commit that has not passed them.
    const checksGate = !m.actionState && pr ? await verificationGate(db, p ?? null, ticket, head) : null;
    if (checksGate?.pending) continue;
    // PLA-I52-3 / PLA-328: its pictures (El Probador) are shown when they exist, but never hide the card nor hold
    // Aceptar: the owner may accept without them. The automatic accept still waits for them.
    // PLA-I108 (join): a step of an initiative on one branch has no pictures of its own to wait for or to miss: its
    // before and after come once, with the initiative (PLA-I108-3), on the owner's final card. So it carries no photo
    // note and no photo wait, whether or not its marker (tasks.probador.initiative) is written yet, and the automatic
    // accept records no photo hold on it.
    // PLA-I104-4: an active photo check holds only the automatic accept, through the same note (never Aceptar).
    const photoCheck = !m.actionState && pr && projectId && !oneB ? await photoHoldOf(db, projectId).catch(() => null) : null;
    // PLA-326: Aceptar refuses a step whose blocker has not landed (STACK_ORDER, thread-actions.ts); the card holds
    // with the same reason, so the button is never offered only to be refused.
    // PLA-I99-11: a step of an initiative on one branch is never held for the step under it (there is nothing to merge in order).
    const under = !m.actionState && pr && ticket && !oneB ? await stackHold(db, ticket.id) : null;
    const landsWith = oneB ? ((await readerOf(db).get("tasks", { id: oneB.initiativeId }))?.title ?? oneB.key) : null;
    const stackLine = under ? say(DECISION_WORDS).holdStack(under.title, under.status === ST.inReview) : null;
    out.push({
      file_step: null,
      id: `m-${m.id}`,
      project: p?.slug ?? null,
      title: deliveryTitle(link, ticket, m.body),
      kind: pr ? "pr" : "deliverable",
      options: null,
      // Held only because the pass is on an older commit: offer asking the owner to run the checks again.
      actions: [...(actions as DecisionAction[]), ...(!m.actionState && stale && !ev.verify && ticket?.ownerAgent ? (["verificar"] as DecisionAction[]) : [])],
      state: stateOf(m.actionState),
      at: m.at.toISOString(),
      ref: link?.ref ?? null,
      detail: firstLine(m.body, 200),
      ...ev,
      hold: ev.hold ?? qa?.hold ?? checksGate?.hold ?? stackLine,
      // PLA-I109-2: a delivery's photos are its builder's, taken before finish: nothing waits for a pass after it.
      photos_note: photoCheck,
      photos_pending: false,
      ...(landsWith ? { lands_with: landsWith } : {}),
      cambio: (ticket?.cambio as Decision["cambio"]) ?? null,
      links: linksOf(m.links),
      body: m.body,
      asker: await ownerAsker(db, p, ticket, m.authorAgent),
    });
  }
  return out;
}

async function ticketRows(db: Db, since: Date, slugById: Map<string, Project>): Promise<Decision[]> {
  const ceo = await ceoAgentId(db);
  if (!ceo) return [];
  // Ready, or moved to Done or Backlog within the window.
  const rows = (await readerOf(db).find("tasks", { ownerAgent: ceo, kind: "ticket" })).filter(
    (t) => t.status === "Ready" || (["Done", "Backlog"].includes(t.status) && t.statusChangedAt !== null && t.statusChangedAt.getTime() > since.getTime()),
  );
  const out: Decision[] = [];
  for (const t of rows) {
    const p = slugById.get(t.projectId);
    if (!p) continue;
    const acted = t.status !== "Ready";
    out.push({
      id: `t-${t.id}`,
      project: p.slug,
      title: t.title,
      kind: "action",
      options: null,
      actions: acted ? [] : ["hecho", "aplazar"],
      state: acted ? { action: t.status === "Done" ? "hecho" : "aplazar", at: (t.statusChangedAt ?? t.updatedAt).toISOString(), result: { ticket: t.key, status: t.status } } : null,
      at: t.createdAt.toISOString(),
      ref: t.key,
      detail: t.summary ? firstLine(t.summary, 200) : t.scope ? firstLine(t.scope, 200) : null,
      ...NO_EVIDENCE,
      links: t.prUrl ? [{ kind: "pr", ref: t.prUrl, title: "PR" }] : [],
      asker: await ownerAsker(db, p, t),
    });
  }
  return out;
}

async function questionRows(db: Db, since: Date, slugById: Map<string, Project>, companyPaused: boolean): Promise<Decision[]> {
  // Open questions, and those answered within the window, with their ticket's key (a question without one is left out).
  const r = readerOf(db);
  const open = (await r.find("questions")).filter((q) => q.answeredAt === null || q.answeredAt.getTime() > since.getTime());
  const keyOf = new Map((await r.find("tasks", { id: [...new Set(open.map((q) => q.taskId))] })).map((t) => [t.id, t.key]));
  const rows = open.filter((q) => keyOf.has(q.taskId)).map((q) => ({ q, key: keyOf.get(q.taskId)! }));
  const out: Decision[] = [];
  // PLA-I108-6: the module review's photos of the change and its close (PLA-I109-3), what was assumed for the owner's
  // one card, and the team's questions that went to the product owner (they are not his).
  const reviewIds = rows.filter((r) => r.q.humanOnly && !r.q.answeredAt).map((r) => r.q.id);
  const { closes, fotos } = await finalFotos(db, reviewIds);
  const finals = await finalCards(db, reviewIds).catch(() => new Map<string, FinalCard>());
  const withPo = await questionsWithPo(db).catch(() => new Set<string>());
  for (const { q, key } of rows) {
    const p = slugById.get(q.projectId);
    if (!p) continue;
    if (!q.answeredAt && (companyPaused || p.runsPaused) && !q.humanOnly) continue;
    if (!q.answeredAt && withPo.has(q.id)) continue;
    const cierre = closes.get(q.id);
    const final = finals.get(q.id);
    out.push({
      id: `q-${q.id}`,
      project: p.slug,
      title: firstLine(q.question, 200),
      kind: "question",
      options: q.options.length ? q.options.map((label, i) => ({ n: i + 1, label, recommended: false })) : null,
      actions: q.answeredAt ? [] : q.options.length ? ["elegir", "responder", "descartar"] : ["responder", "descartar"],
      // PLA-197: a dismissed question reads as dismissed, never as an answer.
      state: !q.answeredAt ? null : q.answer === DISMISSED_ANSWER ? { action: "descartar", at: q.answeredAt.toISOString(), result: {} } : { action: "responder", at: q.answeredAt.toISOString(), result: { answer: q.answer } },
      at: q.askedAt.toISOString(),
      ref: key,
      detail: q.humanOnly ? say(DECISION_WORDS).onlyYou : null,
      ...NO_EVIDENCE,
      // PLA-297: the whole question (title is its first 200 characters), so a card can show it all.
      body: q.question,
      asker: asAsker(await agentOfActor(db, q.askedBy as Actor)),
      ...(cierre ? { cierre } : {}),
      ...(final ? { final } : {}),
      ...(fotos.has(q.id) ? { fotos: fotos.get(q.id) } : {}),
    });
  }
  return out;
}

// PLA-I36-2: Bandeja's pasos. A human_action of a ceo-owned Ready ticket is already that ticket's row.
async function pasoRows(db: Db, all: Project[], inbox: Map<string, InboxItem[]>, ceoTickets: Set<string>): Promise<Decision[]> {
  const out: Decision[] = [];
  for (const p of all) {
    for (const it of inbox.get(p.slug) ?? []) {
      if (it.kind === "human_action") {
        if (it.key && ceoTickets.has(`${p.slug}/${it.key}`)) continue;
        const t = await ticketByKey(db, p.id, it.key);
        const step = await stepOf(db, it.id);
        const file = step ? fileStepOf(step.spec, String(step.spec.text ?? it.why), it.pr_url ?? null) : null;
        out.push({
          ...NO_EVIDENCE,
          file_step: file,
          id: `b-${it.id}`,
          project: p.slug,
          title: firstLine(it.why, 200),
          kind: "step",
          options: null,
          actions: file ? ["aplicar", "hecho"] : ["hecho"],
          state: null,
          at: it.waiting_since,
          ref: it.key,
          detail: it.title ? say(DECISION_WORDS).waitsOn(it.title) : null,
          links: it.pr_url ? [{ kind: "pr", ref: it.pr_url, title: "PR" }] : [],
          body: null,
          checks: await evidenceOf(db, t, it.pr_url),
          release: null,
          asker: await ownerAsker(db, p, t),
        });
      } else if (it.kind === "release") {
        const plan = it.target as unknown as ReleasePlan;
        const extra = releaseExtra(plan);
        const n = plan.tickets.length + extra.length;
        out.push({
          ...NO_EVIDENCE,
          id: `r-${p.slug}`,
          project: p.slug,
          title: say(DECISION_WORDS).releaseTitle(n),
          kind: "release",
          options: null,
          actions: [],
          state: null,
          at: it.waiting_since,
          ref: null,
          detail: plan.ahead === null ? say(DECISION_WORDS).noGithub : null,
          links: plan.tickets.filter((t) => t.pr_url).map((t) => ({ kind: "pr" as const, ref: t.pr_url!, title: t.title })),
          body: null,
          checks: { open: plan.open_checks, ci: null },
          release: {
            from: plan.from.branch,
            into: plan.into.branch,
            env: plan.env,
            ahead: plan.ahead,
            tickets: plan.tickets.map((t) => ({ key: t.key, title: t.title })),
            open_checks: plan.open_checks,
            ...releaseMigrations(p, plan),
            ...(plan.by_branch ? { by_branch: true } : {}),
            // PLA-330: Despliegue's host goes out whatever counts as published. release_on «branch» says when a step is
            // Released; it never means nothing deploys (the sheet said «no se despliega» on a project Vercel deploys).
            ...(plan.deploy_host ? { deploy_host: plan.deploy_host } : {}),
            ...(plan.by_branch && plan.deploy_host_unread ? { deploy_host_unread: plan.deploy_host_unread } : {}),
            ...(extra.length ? { extra } : {}),
            before: plan.before.length,
            ...(plan.alerts ? { alerts: plan.alerts } : {}),
            ...(await releaseReel(db, p.id, p.slug, plan.tickets).then((reel) => (reel.length ? { reel } : {}))),
            ...(await releaseSteps(db, p.id, plan.tickets).then((steps) => (steps.length ? { steps } : {}))),
          },
        });
      }
    }
  }
  return out;
}

export async function inboxByProject(db: Db, all: Project[]): Promise<Map<string, InboxItem[]>> {
  const out = new Map<string, InboxItem[]>();
  for (const p of all) out.set(p.slug, await inboxFor(db, p));
  return out;
}

export async function decisionsRead(db: Db, now = new Date(), inboxed?: Map<string, InboxItem[]>): Promise<Decision[]> {
  const since = new Date(now.getTime() - KEEP_ACTED);
  const [all, settings] = await Promise.all([readerOf(db).find("projects"), loadSettings(db)]);
  const byId = new Map(all.map((p) => [p.id, p]));
  // PLA-74: the independent reads go together; messages wait for the proposals (skip) and pasos for the tickets.
  const [inbox, proposals, tickets, questionsOut] = await Promise.all([
    inboxed ?? inboxByProject(db, all),
    proposalRows(db, since, byId),
    ticketRows(db, since, byId),
    questionRows(db, since, byId, settings.companyPaused),
  ]);
  const skip = new Set(proposals.map((d) => d.id.slice(2)));
  const ceoTickets = new Set(tickets.filter((d) => !d.state).map((d) => `${d.project}/${d.ref}`));
  const [messages, pasos] = await Promise.all([messageRows(db, since, byId, skip), pasoRows(db, all, inbox, ceoTickets)]);
  // PLA-I67-3: lesson proposals (src/api/company-decisions-lessons.ts).
  const lecciones = await lessonRows(db, since, byId).catch(() => []);
  // Plania Light: the ideas the owner left on Light, until he taps (src/light/ideas.ts).
  const light = await lightIdeaRows(db, since);
  const rows = [...proposals, ...messages, ...tickets, ...questionsOut, ...pasos, ...lecciones, ...light];
  // What unblocks the team first (a proposal, a question, a delivery), then the owner's own tickets; newest first.
  return rows.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

// ---- acting

export type DecisionInput = { action: DecisionAction; option?: number | number[]; text?: string; path?: string; lines?: string; answers?: number[]; checklist?: string[]; marcas?: unknown; shape?: string; parent?: string };
export type DecisionRefusal = { error: string; status: 400 | 404 | 409; hint: string; [k: string]: unknown };
export type DecisionDone = { ok: true; state: DecisionState; decision: Decision | null; created?: { kind: string; key: string } | null; wake?: string };

const refuse = (error: string, hint: string, status: 400 | 404 | 409 = 409, extra: Record<string, unknown> = {}): DecisionRefusal => ({ ...extra, error, status, hint });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function chosen(options: DecisionOption[], option: number | number[] | undefined): DecisionOption[] | DecisionRefusal {
  const ns = option == null ? [] : Array.isArray(option) ? option : [option];
  if (ns.length === 0) return refuse("OPTION_REQUIRED", say(DECISION_WORDS).pickOne, 400);
  const picked = [...new Set(ns)].sort((a, b) => a - b).map((n) => options.find((o) => o.n === n));
  if (picked.some((o) => !o)) return refuse("INVALID_OPTION", say(DECISION_WORDS).optionsAre(options.map((o) => o.n).join(", ")), 400);
  return picked as DecisionOption[];
}

async function after(db: Db, id: string, state: DecisionState, extra: Partial<DecisionDone> = {}): Promise<DecisionDone> {
  const decision = (await decisionsRead(db)).find((d) => d.id === id) ?? null;
  return { ok: true, state, decision, ...extra };
}

// A message's action_state, written in a serialized store write of its own (under the thread's project).
// With claim, only while nobody acted on it yet: false means another click got there first.
async function setActionState(db: Db, ref: ThreadRef, msgId: string, patch: Partial<Pick<ThreadMessage, "actionState" | "proposal">>, claim = false): Promise<boolean> {
  const where = claim ? { id: msgId, actionState: null } : { id: msgId };
  const changed = await storeOf(db).write(ref.project?.id ?? COMPANY, {}, (uow) => uow.update("threadMessages", where, patch));
  return changed.length > 0;
}

async function actOnMessage(db: Db, id: string, msgId: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  const m = await readerOf(db).get("threadMessages", { id: msgId });
  if (!m) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).decisionGone, 404);
  if (m.actionState) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed, 409, { state: stateOf(m.actionState) });
  const ref = await resolveThread(db, m.threadId);
  if (input.action === "verificar") return verifyMessage(db, id, m, ref.project?.id ?? null);
  // PLA-27: only a plan that waits for "Sí, empiecen" is acted on as a plan. One that needed no approval is
  // information: its message shows as a delivery of the order's ticket, and is accepted or sent back like one.
  if (m.proposal?.kind === "plan" && isLegPlan(m.proposal)) return actOnLegPlan(db, id, m, input);
  if (m.proposal?.kind === "plan" && (m.proposal.needs_approval || ["empezar", "cambiar", "cancelar"].includes(input.action))) return actOnPlan(db, id, m, input);
  const proposal = m.proposal?.kind === "choice" ? { title: m.proposal.title, options: optionsOf(m.proposal), note: null } : m.authorRole === "product-owner" ? parseProposal(m.body) : null;

  // PLA-197: Descartar closes the proposal quietly. Nothing is posted as the owner, no ticket is made and no run
  // wakes; the PO reads action_state descartar in the thread, and the next idle-ideas wake waits (DISMISS_QUIET_MS).
  if (proposal && input.action === "descartar") {
    if (!ref.project) return refuse("INVALID_ACTION", say(DECISION_WORDS).actionNotHere, 400);
    const state = { action: "descartar", at: new Date().toISOString(), result: {} };
    const done = await writeTx(db, ref.project, { ...webCtx, tool: "screen.decision_dismiss" }, async (tx, emit) => {
      const claimed = await uowOf(tx).update("threadMessages", { id: m.id, actionState: null }, { actionState: state as unknown as ActionState });
      if (claimed.length === 0) return false;
      await emit("proposal.dismissed", null, { message_id: m.id, title: proposal.title, author: m.authorAgent });
      return true;
    });
    if (!done) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed);
    return after(db, id, state);
  }

  if (proposal && (input.action === "elegir" || input.action === "responder")) {
    let body: string;
    let result: Record<string, unknown>;
    if (input.action === "elegir") {
      const picked = chosen(proposal.options, input.option);
      if (!Array.isArray(picked)) return picked;
      // PLA-I36-7: two options at once only when the PO marked them combinable.
      if (picked.length > 1 && m.proposal && !m.proposal.combinable.some((set) => set.length === picked.length && set.every((n, i) => n === picked[i]!.n)))
        return refuse("NOT_COMBINABLE", say(DECISION_WORDS).notCombinable, 400);
      const ns = picked.map((o) => o.n).join(" + ");
      body = say(DECISION_WORDS).iChoose(ns, picked.map((o) => o.label).join(" + "));
      result = { option: picked.length === 1 ? picked[0]!.n : picked.map((o) => o.n), label: picked.map((o) => o.label).join(" + ") };
    } else {
      const text = input.text?.trim() ?? "";
      if (!text) return refuse("TEXT_REQUIRED", say(DECISION_WORDS).writeAnswer, 409);
      body = text;
      result = { text };
    }
    // Claim the message first: a second click finds action_state set and is refused.
    const at = new Date().toISOString();
    const claimed = await setActionState(db, ref, m.id, { actionState: { action: input.action, at, result } as unknown as ActionState }, true);
    if (!claimed) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed);
    try {
      const posted = await ownerPosts(db, ref, body);
      const full = { ...result, message_id: posted.message.id, ticket: posted.created?.key ?? null, wake: posted.wake };
      const state = { action: input.action, at, result: full };
      await setActionState(db, ref, m.id, { actionState: state as unknown as ActionState });
      return after(db, id, state, { created: posted.created, wake: posted.wake });
    } catch (e) {
      await setActionState(db, ref, m.id, { actionState: null });
      throw e;
    }
  }

  if (!["aceptar", "fusionar", "cambios", "responder"].includes(input.action)) return refuse("INVALID_ACTION", say(DECISION_WORDS).actionNotHere, 400);
  // PLA-I52-6: a return from El Probador carries the owner's pins, each with a crop of the picture.
  let text = input.text;
  const marcas = input.action === "cambios" ? cleanMarcas(input.marcas) : [];
  const ticketRef = m.links.find((l) => l.kind === "ticket")?.ref;
  if (marcas.length && ref.project && ticketRef) {
    const extra = await marcasText(db, ref.project.slug, ticketRef, marcas);
    text = [text?.trim() || say(DECISION_WORDS).somethingElse, extra.text].filter(Boolean).join("\n\n");
  }
  const out = await threadAction(db, ref, { message_id: m.id, action: input.action as "aceptar" | "fusionar" | "cambios" | "responder", text });
  if ("error" in out) return { ...out, status: out.status } as DecisionRefusal;
  return after(db, id, stateOf(out.action_state)!);
}

// PLA-I2-16: the steps are created Ready with no owner, and a ticket created that way wakes nobody (src/runner/events.ts);
// with no cadence on a new install the first step sat Ready forever after «Sí, empiecen». The first step's seat gets
// one wake: Taller for code, bug, debt and ops, Research for research. Nothing when wakes are off.
async function wakeFirstStep(db: Db, p: { id: string; slug: string }, data: { steps: { work_type?: string }[] }, created: string[]): Promise<void> {
  const key = created[0];
  if (!key || !eventWakesEnabled()) return;
  const work = data.steps[0]?.work_type ?? "code";
  const role = work === "research" ? "research" : ["code", "bug", "debt", "ops"].includes(work) ? "taller" : null;
  if (!role) return;
  const agent = await serviceAgent(db, role, p);
  await enqueueWake(db, { agent, project: p, taskKey: key, reason: "plan approved" }).catch(() => undefined);
}

// PLA-I88-18: an order's plan's shape for the screen; the open initiatives only while it can still be changed.
async function planShape(db: Db, projectId: string, data: ProposalData, open: boolean): Promise<NonNullable<DecisionPlan["shape"]>> {
  const inis = open || data.parent
    ? await readerOf(db).find("tasks", { projectId, kind: "initiative" }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 50 })
    : [];
  const parent = data.parent ? inis.find((i) => i.key === data.parent) : undefined;
  return {
    now: data.shape ?? null,
    parent: data.parent ? { key: data.parent, title: parent?.title ?? data.parent } : null,
    open: open ? inis.filter((i) => isIn([ST.planning, ST.active, ST.shipping], i.status)).slice(0, 6).map((i) => ({ key: i.key, title: i.title })) : [],
    initiative: data.initiative ?? null,
  };
}

// PLA-I36-8: Sí, empiecen makes one Ready ticket per step; Cambiar algo closes the order and hands its text back to
// the box; Cancelar closes the order. Each claims the message's action_state first, like Elegir.
async function actOnPlan(db: Db, id: string, m: ThreadMessage, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  if (!["empezar", "cambiar", "cancelar"].includes(input.action)) return refuse("INVALID_ACTION", say(DECISION_WORDS).planActions, 400);
  const data = m.proposal!;
  const ref = await resolveThread(db, m.threadId);
  const p = ref.project!;
  const order = await readerOf(db).get("tasks", { projectId: p.id, key: data.order! });
  const at = new Date().toISOString();
  const claimed = await setActionState(db, ref, m.id, { actionState: { action: input.action, at, result: {} } as unknown as ActionState }, true);
  if (!claimed) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed);
  const ctx = { ...webCtx, tool: `screen.plan_${input.action}` };
  let result: Record<string, unknown>;
  try {
    if (input.action === "empezar") {
      // PLA-I88-18: the owner may change the plan's shape before accepting it (one ticket, steps in an open
      // initiative, or a new initiative); what they chose is kept on the plan.
      const shaped = input.shape ? checkShape({ shape: input.shape, parent: input.parent ?? data.parent ?? null }, data.steps.length, (field: string, hint: string) => new ToolError("INVALID_FILTER", { field, hint })) : null;
      const kept: ProposalData = shaped ? { ...data, shape: shaped.shape, parent: shaped.parent } : { ...data };
      const created = await makeSteps(db, p.slug, kept, ctx);
      await setActionState(db, ref, m.id, { proposal: { ...kept, created } });
      await wakeFirstStep(db, p, data, created);
      if (order) await setTask(db, { project: p.slug, key: order.key, note: say(DECISION_WORDS).approvedPlan(created.join(", ")) } as never, ctx);
      await postMessage(db, ref, { author: OWNER_AUTHOR, body: say(DECISION_WORDS).goAhead }, ctx);
      result = { created, order: data.order, ...(kept.initiative ? { initiative: kept.initiative } : {}) };
    } else {
      const text = order ? orderText(order) : data.title;
      if (order && !["Done", "Won't do"].includes(order.status)) {
        await setTask(db, { project: p.slug, key: order.key, status: "Won't do", version: order.version, reason: input.action === "cambiar" ? say(DECISION_WORDS).changesOrder() : say(DECISION_WORDS).cancelledOrder() } as never, ctx);
      }
      await postMessage(db, ref, { author: OWNER_AUTHOR, body: input.action === "cambiar" ? say(DECISION_WORDS).changeOrderPost : say(DECISION_WORDS).cancelOrderPost }, ctx);
      result = { order: data.order, text };
    }
  } catch (e) {
    await setActionState(db, ref, m.id, { actionState: null });
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).refused, 409, e.detail);
    throw e;
  }
  const state = { action: input.action, at, result };
  await setActionState(db, ref, m.id, { actionState: state as unknown as ActionState });
  return after(db, id, state);
}

// PLA-I46-11: a plan for a leg. Three exits, the screen's Aceptar plan / Cambiar algo / Después.
//   empezar  with answers (0-based, one per question; the suggestion when left out) and the check list as the owner
//            edited it (3 lines). Makes the steps under the leg (phase 1..n, Ready, po_checklist on each), sets a
//            Planning leg Active so the route stands on it, and closes the order (the PO parked it in
//            Backlog when it proposed; its reason names the steps). Existing tickets are not touched:
//            what was put off (Backlog, an On hold leg) stays put off.
//   cambiar  text: what to change. Closes this order and sends a new one to the PO with the leg's title and the
//            change, so the PO plans again; the plan is acted on.
//   despues  stores later_at. The plan stays open (it can be accepted later) but is no longer the owner's move.
async function actOnLegPlan(db: Db, id: string, m: ThreadMessage, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  if (!["empezar", "cambiar", "despues"].includes(input.action)) return refuse("INVALID_ACTION", say(DECISION_WORDS).legPlanActions, 400);
  const data = m.proposal!;
  const ref = await resolveThread(db, m.threadId);
  const p = ref.project!;
  const ctx = { ...webCtx, tool: `screen.plan_${input.action}` };
  if (input.action === "despues") {
    const later = new Date().toISOString();
    // Only while nobody acted on the plan yet.
    const done = await setActionState(db, ref, m.id, { proposal: { ...data, later_at: later } }, true);
    if (!done) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed);
    return after(db, id, { action: "despues", at: later, result: { later_at: later, leg: data.leg } });
  }

  const leg = await readerOf(db).get("tasks", { projectId: p.id, key: data.leg! });
  if (!leg) return refuse("TASK_NOT_FOUND", say(DECISION_WORDS).legGone, 404);
  let answers: number[] = [];
  let list: string[] = [];
  let text = "";
  if (input.action === "empezar") {
    if (POSTPONED.includes(leg.status)) return refuse("LEG_POSTPONED", say(DECISION_WORDS).legPostponed, 409, { key: leg.key, status: leg.status });
    const qs = data.questions ?? [];
    answers = qs.map((q, i) => input.answers?.[i] ?? q.suggested);
    if (answers.some((a, i) => !Number.isInteger(a) || a < 0 || a >= qs[i]!.options.length)) return refuse("INVALID_OPTION", say(DECISION_WORDS).answerNotOption, 400);
    try {
      list = checkChecklist(input.checklist ?? data.checklist);
    } catch {
      return refuse("CHECKLIST_REQUIRED", say(DECISION_WORDS).checklist, 400);
    }
  } else {
    text = input.text?.trim() ?? "";
    if (!text) return refuse("TEXT_REQUIRED", say(DECISION_WORDS).writeChange, 409);
  }
  const at = new Date().toISOString();
  const claimed = await setActionState(db, ref, m.id, { actionState: { action: input.action, at, result: {} } as unknown as ActionState }, true);
  if (!claimed) return refuse("ALREADY_ACTED", say(DECISION_WORDS).alreadyActed);
  const order = await readerOf(db).get("tasks", { projectId: p.id, key: data.order! });
  let result: Record<string, unknown>;
  let extra: Partial<DecisionDone> = {};
  try {
    if (input.action === "empezar") {
      const kept: ProposalData = { ...data, answers, checklist: list, later_at: null };
      const created = await makeSteps(db, p.slug, kept, ctx);
      await setActionState(db, ref, m.id, { proposal: { ...kept, created } });
      // The route stands on this leg now, unless another Active leg still has open steps (then it waits its turn).
      const r = readerOf(db);
      const otherLegs = (await r.find("tasks", { projectId: p.id, kind: "initiative", status: "Active" })).filter((i) => i.id !== leg.id);
      const busy = otherLegs.length
        ? (await r.find("tasks", { parentId: otherLegs.map((i) => i.id), kind: "ticket" })).filter((t) => !["Done", "Merged", "Released", "Won't do", "Backlog"].includes(t.status)).length
        : 0;
      if (leg.status === "Planning" && busy === 0) await setTask(db, { project: p.slug, key: leg.key, status: "Active", version: leg.version, note: say(DECISION_WORDS).planAcceptedNote(created.join(", ")) } as never, ctx);
      // The order was parked when the PO proposed; the accepted plan is its answer, so it closes here.
      if (order && !["Done", "Won't do"].includes(order.status)) {
        await setTask(db, { project: p.slug, key: order.key, status: "Won't do", version: order.version, reason: say(DECISION_WORDS).answeredWithPlan(created.join(", ")) } as never, ctx);
      }
      await postMessage(db, ref, { author: OWNER_AUTHOR, body: say(DECISION_WORDS).planAcceptedPost }, ctx);
      result = { created, leg: leg.key, answers, checklist: list };
    } else {
      if (order && !["Done", "Won't do"].includes(order.status)) {
        await setTask(db, { project: p.slug, key: order.key, status: "Won't do", version: order.version, reason: say(DECISION_WORDS).changesPlan() } as never, ctx);
      }
      const posted = await ownerPosts(db, ref, say(DECISION_WORDS).replan(leg.title, text));
      result = { leg: leg.key, change: text, order: posted.created?.key ?? null };
      extra = { created: posted.created, wake: posted.wake };
    }
  } catch (e) {
    await setActionState(db, ref, m.id, { actionState: null });
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).refused, 409, e.detail);
    throw e;
  }
  const state = { action: input.action, at, result };
  await setActionState(db, ref, m.id, { actionState: state as unknown as ActionState });
  return after(db, id, state, extra);
}

// The words the owner typed for an order. PLA-I2-10: the field (tasks.owner_words) first; LEGACY_ORDER_LINE reads the
// Spanish scope line of orders made before it (`Pedido del dueño desde …: "texto"`), the one documented fallback
// (test/i2-10-server.test.ts); else the title.
export const LEGACY_ORDER_LINE = /^Pedido de[^:]*: "([\s\S]*?)"\s*$/m;
export const orderText = (t: Pick<Task, "scope" | "title"> & { ownerWords?: string | null }) => t.ownerWords || LEGACY_ORDER_LINE.exec(t.scope ?? "")?.[1] || t.title;

async function actOnTicket(db: Db, id: string, taskId: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  const r = readerOf(db);
  const t = await r.get("tasks", { id: taskId });
  if (!t) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).decisionGone, 404);
  if (input.action !== "hecho" && input.action !== "aplazar") return refuse("INVALID_ACTION", say(DECISION_WORDS).ticketHere, 400);
  if (t.status !== "Ready") return refuse("ALREADY_ACTED", say(DECISION_WORDS).ticketAlready(t.key, t.status), 409, { ticket_status: t.status });
  const p = await r.get("projects", { id: t.projectId });
  const status = input.action === "hecho" ? "Done" : "Backlog";
  const ctx = { ...webCtx, tool: `screen.decision_${input.action}` };
  try {
    // Hecho is the owner's word that it is done: his own ticket's open checks are ticked with it.
    if (input.action === "hecho") {
      const open = await r.find("checks", { taskId: t.id, done: false, waivedAt: null });
      for (const c of open) await setCheck(db, { project: p!.slug, key: t.key, n: c.n, done: true } as never, ctx);
    }
    const fresh = await r.get("tasks", { id: t.id });
    await setTask(db, { project: p!.slug, key: t.key, status, version: fresh!.version, ...(input.action === "aplazar" ? { note: say(DECISION_WORDS).postponed() } : {}) } as never, ctx);
  } catch (e) {
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).notMoved, 409, e.detail);
    throw e;
  }
  return after(db, id, { action: input.action, at: new Date().toISOString(), result: { ticket: t.key, status } });
}

async function actOnQuestion(db: Db, id: string, qid: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  const q = await readerOf(db).get("questions", { id: qid });
  if (!q) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).decisionGone, 404);
  if (q.answeredAt) return refuse("ALREADY_ACTED", say(DECISION_WORDS).answered, 409, { answer: q.answer });
  const p = await readerOf(db).get("projects", { id: q.projectId });
  // PLA-197: Descartar closes the question as dismissed: no answer, nobody wakes, its ticket parks in Backlog.
  if (input.action === "descartar") {
    try {
      await answer(db, { project: p!.slug, question_id: q.id, answer: DISMISSED_ANSWER, dismissed: true }, { ...webCtx, tool: "screen.decision_dismiss" });
    } catch (e) {
      if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).answerRefused, 409, e.detail);
      throw e;
    }
    return after(db, id, { action: "descartar", at: new Date().toISOString(), result: {} });
  }
  let text: string;
  if (input.action === "elegir") {
    const picked = chosen(
      q.options.map((label, i) => ({ n: i + 1, label, recommended: false })),
      input.option,
    );
    if (!Array.isArray(picked)) return picked;
    if (picked.length !== 1) return refuse("INVALID_OPTION", say(DECISION_WORDS).oneOption, 400);
    text = picked[0]!.label;
  } else if (input.action === "responder") {
    text = input.text?.trim() ?? "";
    if (!text) return refuse("TEXT_REQUIRED", say(DECISION_WORDS).writeAnswer);
  } else return refuse("INVALID_ACTION", say(DECISION_WORDS).questionHere, 400);
  try {
    await answer(db, { project: p!.slug, question_id: q.id, answer: text }, { ...webCtx, tool: "screen.decision_answer" });
  } catch (e) {
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).answerRefused, 409, e.detail);
    throw e;
  }
  // PLA-I108-6: a module review answered lands its initiative now, not on the next heartbeat minute, so «Publicar» on
  // the same card finds it in the test copy.
  await (await import("./landing.js")).landAfterReview(db, q.id);
  return after(db, id, { action: input.action, at: new Date().toISOString(), result: { answer: text } });
}

// PLA-I36-2: a manual step, marked done as Bandeja does (the ticket may go back to Ready at once).
async function actOnStep(db: Db, id: string, blockerId: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  if (input.action === "aplicar") return applyStep(db, blockerId, input);
  if (input.action !== "hecho") return refuse("INVALID_ACTION", say(DECISION_WORDS).stepHere, 400);
  const r = readerOf(db);
  const b = await r.get("blockers", { id: blockerId, type: "human_action" });
  const t = b ? await r.get("tasks", { id: b.taskId }) : undefined;
  if (!b || !t) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).stepGone, 404);
  if (b.satisfiedAt) return refuse("ALREADY_ACTED", say(DECISION_WORDS).stepDone);
  const p = await r.get("projects", { id: t.projectId });
  const ctx = { ...webCtx, tool: "screen.decision_step" };
  try {
    await writeTx(db, p!, ctx, (tx, emit) => resolveHumanAction(tx, emit, p!.id, blockerId, webCtx.actor, input.text?.trim() || undefined));
  } catch (e) {
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).notMarked, 409, e.detail);
    throw e;
  }
  const state = { action: "hecho", at: new Date().toISOString(), result: {} };
  return { ok: true, state, decision: null };
}

// Volver a probar (src/api/verify.ts): the delivery stays as it is; its ticket's owner wakes to run the checks on the head.
async function verifyMessage(db: Db, id: string, m: ThreadMessage, projectId: string | null): Promise<DecisionDone | DecisionRefusal> {
  const link = m.links.find((l) => l.kind === "ticket");
  const t = link && projectId ? await ticketByKey(db, projectId, link.ref) : null;
  if (!t) return refuse("NO_TICKET", say(DECISION_WORDS).noTicket, 409);
  const prUrl = m.links.find((l) => l.kind === "pr")?.ref ?? t.prUrl;
  const pr = await newestPr(db, t, prUrl);
  const out = await requestVerify(db, t, pr?.headSha ?? null, pr?.headBranch ?? t.branch);
  if ("error" in out) return refuse(out.error, out.hint);
  return after(db, id, { action: "verificar", at: new Date().toISOString(), result: { ticket: t.key, wake: out.wake, role: out.role } });
}

// The file step: commit the lines to the ticket's PR, then resolve the step with a note that says where they went.
async function applyStep(db: Db, blockerId: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  const step = await stepOf(db, blockerId);
  if (!step) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).stepGone, 404);
  const open = await readerOf(db).get("blockers", { id: blockerId });
  if (open?.satisfiedAt) return refuse("ALREADY_ACTED", say(DECISION_WORDS).stepDone);
  const draft = fileStepOf(step.spec, String(step.spec.text ?? ""), step.t.prUrl);
  const path = input.path?.trim() || draft?.path;
  const lines = input.lines ?? draft?.lines;
  if (!path || !lines?.trim()) return refuse("FILE_EMPTY", say(DECISION_WORDS).fileEmpty, 400);
  const done = await applyFileStep(db, step.t, { path, lines, pr_url: draft?.pr_url ?? step.t.prUrl });
  if ("error" in done) return refuse(done.error, done.hint);
  const p = await readerOf(db).get("projects", { id: step.t.projectId });
  const note = done.added
    ? say(DECISION_WORDS).linesAdded(done.added, done.path, done.branch, done.commit ? done.commit.slice(0, 7) : "")
    : say(DECISION_WORDS).linesThere(done.path, done.branch);
  try {
    await writeTx(db, p!, { ...webCtx, tool: "screen.decision_file" }, (tx, emit) => resolveHumanAction(tx, emit, p!.id, blockerId, webCtx.actor, note));
  } catch (e) {
    if (e instanceof ToolError) return refuse(e.code, say(DECISION_WORDS).addedNotMarked, 409, e.detail);
    throw e;
  }
  // A new commit on a delivery whose repo has no CI makes its pass stale: ask its owner to run the checks again now.
  let verify: string | null = null;
  if (done.commit && step.t.status === "In review" && (await evidenceOf(db, step.t, done.pr_url))?.ci === "none") {
    const fresh = (await readerOf(db).get("tasks", { id: step.t.id })) ?? step.t;
    const out = await requestVerify(db, fresh, done.commit, done.branch);
    verify = "error" in out ? out.hint : (out.role ?? "owner");
  }
  return { ok: true, state: { action: "aplicar", at: new Date().toISOString(), result: { ...done, verify } }, decision: null };
}

export async function actOnDecision(db: Db, id: string, input: DecisionInput): Promise<DecisionDone | DecisionRefusal> {
  const m = /^([mtqb])-(.+)$/.exec(id);
  if (/^r-/.test(id)) return refuse("OWNER_CODE", say(DECISION_WORDS).publishInBandeja, 409);
  // PLA-I67-3: a lesson proposal.
  const lesson = /^l-(.+)$/.exec(id);
  if (lesson && UUID.test(lesson[1]!)) {
    const out = await actOnLesson(db, lesson[1]!, input.action);
    return "error" in out ? refuse(out.error, out.hint, out.status) : after(db, id, out.state);
  }
  if (!m || !UUID.test(m[2]!)) return refuse("DECISION_NOT_FOUND", say(DECISION_WORDS).noDecision, 404);
  if (m[1] === "m") return actOnMessage(db, id, m[2]!, input);
  if (m[1] === "t") return actOnTicket(db, id, m[2]!, input);
  if (m[1] === "b") return actOnStep(db, id, m[2]!, input);
  return actOnQuestion(db, id, m[2]!, input);
}

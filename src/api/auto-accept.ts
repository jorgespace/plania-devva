// PLA-I40-7: accepting a delivery without the owner. A project switch (settings.auto_accept), off unless he turns
// it on. With it on, a delivery a teammate made is accepted on the heartbeat tick when every one of these holds:
//   - it is a PR on a ticket In review, and nothing the screen would hold it for applies (no open check, CI not
//     red or still running, the last result not failing);
//   - no check on the ticket was waived by an agent on its own (PLA-I101-3: a waiver the owner gave, on the screen or
//     quoted word for word from his answer, never holds; under one review per module an agent's waiver goes in and
//     the module review lists it with its reason);
//   - its latest result is a pass, and a pass stands on the PR's current head;
//   - the PR's base is the test copy (MERGE_BASE), so never main or a release target.
// Accepting is the screen's own merge (thread-actions.ts), recorded as pr.merged with by: "auto" and the evidence
// id. Anything else waits for the owner as before, and autoVerdict says why in one short sentence.
import { oneBranchOf, stepRangeOf } from "../runner/one-branch.js";
import type { Db } from "../db/client.js";
import type { Project, Task, ThreadMessage } from "../db/schema.js";
import { loadSettings } from "../runner/limits.js";
import { resolveThread } from "../runner/threads.js";
import { decisionsRead, holdOnlyWaits, passOnHead, type Decision } from "./company-decisions.js";
import { ETAPA_WORDS, type Tablero } from "./etapa.js";
import { stackHold } from "../runner/stack.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { commitChecks } from "../runner/verification-hold.js";
import { velocidadOf } from "../runner/velocidad.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { readAt, riesgoOf } from "./riesgo.js";
import { startBranchOf } from "../runner/start-branch.js";
import { threadAction } from "./thread-actions.js";
import { defineWords, say } from "../words.js";
import { readScreen } from "../screen/setting.js";
import { ownerSaidSo } from "../mcp/checks.js";
import { AT_END_EV, anyAtEnd, BY_PO, ownerQuestionOf, quickLevel, stepChecks } from "../asking/at-end.js";
import { classifyTask, type CommitRange } from "../asking/facts.js";
import type { Classification } from "../asking/kinds.js";
import { effectiveLevel, type AskLevel } from "../asking/levels.js";
import { SYSTEM_ACTOR, isScreenActor, recordEvent, type Q } from "../mcp/tx.js";
import type { AcceptBy } from "./thread-actions.js";
import { builderQuestionOf, ownerAsk, type OwnerAsk } from "../asking/owner-question.js";

// PLA-I2-10: why a delivery was not accepted by itself, in the install's language; the Spanish is unchanged.
export const AUTO_ACCEPT_WORDS = defineWords({
  es: {
    notAPr: "Solo una entrega con PR se acepta sola.",
    notTeam: "No la entregó alguien del equipo.",
    notInReview: "La entrega ya no está en revisión.",
    photosPending: "Espera las fotos de la entrega.",
    visible: "Cambia lo que se ve: revísala tú.",
    // PLA-I111-5: what is unknown, and the files behind «Ver archivos».
    unknownVisibleFiles: (files: string[]) =>
      files.length
        ? `No se sabe si cambia la pantalla: el paso no lo dijo. Mira los archivos que tocó (${files.slice(0, 8).join(", ")}) y decide tú.`
        : "No se sabe si cambia la pantalla: el paso no lo dijo y no se pudo leer qué archivos tocó. Revísala tú.",
    behaves: "Cambia lo que hace la app, sin pantalla propia: pruébala tú con su prueba antes de aceptarla.",
    waived: "Tiene un punto exento: revísala tú.",
    noPass: "Faltan pruebas que pasen.",
    noPr: "Todavía no se lee el PR.",
    prClosed: "El PR ya no está abierto.",
    wrongBase: "El PR no va a la rama de trabajo.",
    noPassOnHead: "Falta una prueba que pase en el último commit.",
    stackFirst: (title: string) => `Espera a que entre «${title}», que va debajo.`,
    alwaysAsks: "Es de lo que siempre te pregunta (pagos, borrar datos, iniciar sesión o publicar): la decides tú.",
    // PLA-317: which of the four, and what made it so.
    alwaysAsksWhy: (kinds: string, why: string) => `${kinds}: siempre te pregunta, la decides tú.${why ? ` Por ${why}.` : ""}`,
    kinds: { payments: "Toca pagos", deleting_data: "Toca datos guardados", sign_in: "Toca el inicio de sesión", releases: "Cambia cómo se publica" } as Record<string, string>,
    byWords: "lo que dice el paso",
    // PLA-I108-6: «Al final», the product owner's approval and what it waits on.
    ownerQuestion: "Tiene una pregunta que solo tú respondes.",
    checksRunning: "Las comprobaciones siguen corriendo: PO lo aprueba cuando pasen.",
    checksFailed: "Las comprobaciones fallan: PO no lo aprueba así.",
    checksMissing: "Falta una comprobación que pase en el último commit: PO no lo aprueba sin ella.",
  },
  en: {
    notAPr: "Only a delivery with a PR is accepted by itself.",
    notTeam: "It was not delivered by someone on the team.",
    notInReview: "The delivery is no longer in review.",
    photosPending: "Waits for the delivery's pictures.",
    visible: "It changes what you see: review it yourself.",
    unknownVisibleFiles: (files: string[]) =>
      files.length
        ? `It is unknown whether it changes the screen: the step did not say. Look at the files it touched (${files.slice(0, 8).join(", ")}) and decide.`
        : "It is unknown whether it changes the screen: the step did not say and its files could not be read. Review it yourself.",
    behaves: "It changes what the app does, with no screen of its own: try it with its test before accepting it.",
    waived: "It has a waived check: review it yourself.",
    noPass: "Passing tests are missing.",
    noPr: "The PR cannot be read yet.",
    prClosed: "The PR is no longer open.",
    wrongBase: "The PR does not go to the working branch.",
    noPassOnHead: "A passing test on the latest commit is missing.",
    stackFirst: (title: string) => `Waits for «${title}», which goes under it, to land.`,
    alwaysAsks: "It is something that always asks you (payments, deleting data, sign-in or releases): you decide it.",
    alwaysAsksWhy: (kinds: string, why: string) => `${kinds}: it always asks you, you decide it.${why ? ` Because of ${why}.` : ""}`,
    kinds: { payments: "Touches payments", deleting_data: "Touches stored data", sign_in: "Touches sign-in", releases: "Changes how it ships" } as Record<string, string>,
    byWords: "what the step says",
    ownerQuestion: "It has a question only you answer.",
    checksRunning: "The checks are still running: the product owner approves it when they pass.",
    checksFailed: "The checks fail: the product owner does not approve it like this.",
    checksMissing: "A passing check on the latest commit is missing: the product owner does not approve it without one.",
  },
});

const UUID = /^m-([0-9a-f-]{36})$/;
const pending = (d: Decision) => d.state === null && d.actions.some((a) => a === "fusionar" || a === "aceptar");

// null: it would be accepted now. Otherwise why not, for the floor.
export async function autoVerdict(db: Db, p: Project, d: Decision, deps: { git?: GitFn } = {}): Promise<string | null> {
  const v = await verdictOf(db, p, d, deps);
  return v.waits ?? v.hold;
}

// PLA-303: the same rules, read once, telling apart what only waits (CI still running, the checks being run on the
// latest commit: it lifts by itself) from what holds it for the owner. hold null: it goes in by itself, now (waits
// null) or once what it waits on is done. autoVerdict's answer is waits ?? hold: a wait is always met before a hold.
// PLA-I108-6: by, who accepts it when nothing holds it: the project's switch ("auto"), or the product owner under
// «Al final» ("po").
// PLA-359: ask, for a fixed-kind hold, the question the owner reads in place of the rule and the code.
type Verdict = { hold: string | null; waits: string | null; by?: AcceptBy; ask?: OwnerAsk };
async function verdictOf(db: Db, p: Project, d: Decision, deps: { git?: GitFn }): Promise<Verdict> {
  const w = say(AUTO_ACCEPT_WORDS);
  const held = (hold: string) => ({ hold, waits: null });
  let waits: string | null = null;
  const id = UUID.exec(d.id)?.[1];
  if (d.kind !== "pr" || !id) return held(w.notAPr);
  if (!d.asker) return held(w.notTeam);
  if (d.hold && !holdOnlyWaits(d)) return held(d.hold);
  if (d.hold) waits = d.hold;
  // PLA-328: the pictures no longer hold the owner's Aceptar, but nobody looks at an automatic accept: it still holds
  // on missing pictures and waits for pictures being taken.
  if (d.photos_note) return held(d.photos_note);
  if (d.photos_pending) waits ??= w.photosPending;
  const r = readerOf(db);
  const msg = await r.get("threadMessages", { id });
  const key = msg?.links.find((l) => l.kind === "ticket")?.ref;
  const t = key ? await r.get("tasks", { projectId: p.id, key }) : undefined;
  if (!msg || !t || t.status !== "In review") return { hold: w.notInReview, waits };
  // PLA-I86-11: with the new screen on, a change of one of the four fixed kinds (payments, deleting data, sign-in,
  // releases; src/asking/kinds.ts) is never accepted by itself: it waits in «Siempre me pregunta». With the switch off
  // this check is skipped and the automatic accept is exactly as before.
  // PLA-I99-11 (ADR 0022): a step of an initiative on one branch merges nothing, so no step under it goes first, and it
  // is judged at its own last commit.
  const one = t.parentId ? await oneBranchOf(db, t.id) : null;
  const range = one ? await stepRangeOf(db, t.id) : null;
  // PLA-I108-6: a kind the owner put at «Al final» is approved by the product owner, whatever the project's older
  // switches say; a fixed kind in the step still waits for him. The step is read from its own commits (range), so a
  // risky file in an earlier step of the same branch does not hold this one.
  // PLA-I111-5: the four fixed kinds ask on every path, the older screen and every speed and switch included: before,
  // with the older screen, a payments step could go in on «Aprobar sola».
  const atEndStored = quickLevel(p.settings, t) === "at_end";
  const asking = await stepAsking(db, p, t, range);
  if (asking.c.fixed.length > 0) {
    const hold = alwaysAsksLine(asking.c);
    return { hold, waits, ask: ownerAsk(asking.c.fixed, hold, await builderQuestionOf(db, t.id)) };
  }
  const atEnd = (atEndStored || (await readScreen(db)) === "nueva") && asking.level === "at_end";
  if (atEnd) return poVerdict(db, p, d, t, msg, { one: !!one, to: range?.to ?? null, waits, git: deps.git });
  const under = one ? null : await stackHold(db, t.id);
  if (under) return { hold: w.stackFirst(under.title), waits };
  // PLA-I52-7: with only «solo lo que no se ve» on, a delivery that changes the screen (or that finish could not
  // classify) waits for the owner.
  // PLA-I73-3: with one review per module, a visible change is accepted on its photos (the owner sees every step's
  // before and after at Publicar); a risky one still waits.
  const modulo = velocidadOf(p.settings).revision === "por_modulo";
  // PLA-I111-5: the hold says what is missing: a screen to look at, a behaviour to try, or what is unknown and its files.
  const notSeen = async () => (t.cambio === "se_comporta" ? w.behaves : t.cambio ? w.visible : w.unknownVisibleFiles(await touchedFiles(db, t.id)));
  if (!p.settings.auto_accept && !modulo && t.cambio !== "no_se_ve") return { hold: await notSeen(), waits };
  if (modulo && !p.settings.auto_accept) {
    if (t.cambio !== "no_se_ve" && !t.muestra) return { hold: await notSeen(), waits };
    const files = await touchedFiles(db, t.id);
    const branch = t.branch ?? t.workspace?.branch ?? null;
    const risk = await riesgoOf(files, branch ? readAt(deps.git ?? defaultGit, repoPathOf(p.slug, p.settings), branch) : async () => null);
    if (risk) return { hold: risk.reason, waits };
  }
  if (!modulo && (await agentWaivers(db, t.id)).length > 0) return { hold: w.waived, waits };
  if (d.evidence?.verdict !== "pass" || (d.evidence.fail ?? 0) > 0) return { hold: w.noPass, waits };
  const url = msg.links.find((l) => l.kind === "pr")?.ref ?? t.prUrl;
  const [pr] = url ? await readerOf(db).find("pullRequests", { url }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 }) : [];
  if (!pr) return { hold: w.noPr, waits };
  if (pr.state !== "open") return { hold: w.prClosed, waits };
  // PLA-I2-5: the project's start branch, never a branch name on the screen.
  if (pr.baseBranch !== startBranchOf(p.settings)) return { hold: w.wrongBase, waits };
  // PLA-303: no pass on the latest commit only waits while one is on its way (CI running, the checks being run).
  // PLA-I108 (join): the delivered commit's own verification (PLA-I108-8) comes first: still running waits, failed
  // holds, a pass is the pass on the latest commit. A commit the lane has no result for is read as before, from the
  // pass on record (the product owner's approval, below, is stricter: no result where a list exists never approves).
  const last = range?.to ?? pr.headSha;
  const lane = await commitChecks(db, p, t, last, deps);
  if (lane === "running") return { hold: null, waits: waits ?? w.noPassOnHead };
  if (lane === "failed") return { hold: w.noPassOnHead, waits };
  if (lane !== "pass" && !(await passOnHead(db, t, last, pr.headBranch))) return d.verify || d.checks?.ci === "pending" ? { hold: null, waits: waits ?? w.noPassOnHead } : { hold: w.noPassOnHead, waits };
  return { hold: null, waits };
}

/**
 * PLA-I108-6: the product owner's approval of one step under «Al final». The same facts the automatic accept reads,
 * without the project's switches: the pull request goes to the start branch, the step's checks are green on its last
 * commit (stepChecks: checks still running wait, never approve; a failed or missing result never approves), every
 * Done-when point is checked (the card's own hold, read before this), and no human-only question is open on it.
 * The card itself is not offered while the commit's verification runs, and holds when it failed (verificationGate in
 * src/api/company-decisions.ts), and the accept refuses such a commit (landingRefusal in src/api/thread-actions.ts).
 */
async function poVerdict(db: Db, p: Project, d: Decision, t: Task, msg: ThreadMessage, o: { one: boolean; to: string | null; waits: string | null; git?: GitFn }): Promise<Verdict> {
  const w = say(AUTO_ACCEPT_WORDS);
  let waits = o.waits;
  if (await ownerQuestionOf(db, t.id)) return { hold: w.ownerQuestion, waits };
  const url = msg.links.find((l) => l.kind === "pr")?.ref ?? t.prUrl;
  const [pr] = url ? await readerOf(db).find("pullRequests", { url }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 }) : [];
  if (!pr) return { hold: w.noPr, waits };
  if (pr.state !== "open") return { hold: w.prClosed, waits };
  if (pr.baseBranch !== startBranchOf(p.settings)) return { hold: w.wrongBase, waits };
  // PLA-I108 (join): green is the verification of the step's delivered commit (commitChecks), not what the start
  // branch had; the pass on record only where the lane is not asked.
  const last = o.to ?? pr.headSha;
  const checks = await stepChecks(d, () => passOnHead(db, t, last, pr.headBranch), () => commitChecks(db, p, t, last, { git: o.git }), { oneBranch: o.one });
  if (checks === "failed") return { hold: w.checksFailed, waits };
  if (checks === "missing") return { hold: w.checksMissing, waits };
  if (checks === "running") waits ??= w.checksRunning;
  return { hold: null, waits, by: BY_PO };
}

/** PLA-I101-3: the waived checks of a ticket the owner did not waive himself: not on the screen, and the reason does not
 * carry his answer on this ticket word for word (PLA-320). An owner-approved waiver had held a step for him again. */
export async function agentWaivers(db: Db, taskId: string): Promise<{ n: number; text: string; reason: string }[]> {
  const rows = await readerOf(db).find("checks", { taskId, waivedAt: notNull() }, { orderBy: [{ column: "n" }] });
  const out: { n: number; text: string; reason: string }[] = [];
  for (const c of rows) {
    if (isScreenActor(c.waivedBy)) continue;
    if (c.waiveReason && (await ownerSaidSo(db as never, taskId, c.waiveReason))) continue;
    out.push({ n: c.n, text: c.text, reason: c.waiveReason ?? "" });
  }
  return out;
}

// What the floor shows under the switch: whether it is on, and why the oldest waiting delivery was not accepted.
// PLA-I82-13: modulo, one review per module: the card says steps go to the test copy on their photos.
// PLA-303: entra, the oldest one goes in by itself (hold is then what it still waits on, or null).
export type AutoAccept = { on: boolean; hold: string | null; invisible?: boolean; modulo?: boolean; entra?: boolean };
export async function autoAcceptOf(db: Db, p: Project, decisions: Decision[]): Promise<AutoAccept> {
  const on = !!p.settings.auto_accept;
  const invisible = !!p.settings.auto_accept_invisible;
  const modulo = velocidadOf(p.settings).revision === "por_modulo";
  if (!on && !invisible && !modulo) return { on, hold: null };
  // PLA-303: one markAlone already read has no actions left; its verdict travels with it.
  const d = decisions.filter((x) => x.project === p.slug && x.kind === "pr" && (pending(x) || (x.state === null && x.sola?.entra))).sort((a, b) => a.at.localeCompare(b.at))[0];
  const hold = !d ? null : d.sola ? d.sola.motivo : await autoVerdict(db, p, d);
  return { on, hold, ...(invisible ? { invisible } : {}), ...(modulo ? { modulo } : {}), ...(d?.sola?.entra ? { entra: true } : {}) };
}

/** Whether the sweep looks at a project at all: one of its accept-by-itself rules is on and its runs are not paused. */
// PLA-I108-6: and a project with a kind of work at «Al final», whose steps the product owner approves.
const swept = (p: Project) => (p.settings.auto_accept || p.settings.auto_accept_invisible || velocidadOf(p.settings).revision === "por_modulo" || anyAtEnd(p.settings)) && !p.runsPaused;

/** PLA-303: a delivery the next sweep accepts by itself is not the owner's decision. On the screen's reads (never the
 *  sweep's own), each open delivery of a swept project gets `sola`: one that goes in by itself (now, or once CI or the
 *  checks on its latest commit are done) loses its actions, so no Aceptar is offered and Te toca does not count it;
 *  one held for the owner keeps them and says why (risk, always asks, no photos, a waived check…). Mutates in place. */
// The screen reads every few seconds; the verdict reads the repo (the risk check). One verdict per delivery and its
// facts is kept for ALONE_TTL_MS, so a refetch does not read git again. The sweep never reads this cache.
const ALONE_TTL_MS = 20_000;
const aloneCache = new Map<string, { at: number; v: Verdict }>();
export const clearAloneCacheForTests = () => aloneCache.clear();

export async function markAlone(db: Db, decisions: Decision[], opts: { projects?: Project[]; companyPaused?: boolean; git?: GitFn; now?: number } = {}): Promise<void> {
  const open = decisions.filter((d) => d.kind === "pr" && pending(d) && d.project);
  if (!open.length) return;
  if (opts.companyPaused ?? (await loadSettings(db)).companyPaused) return;
  const all = opts.projects ?? (await readerOf(db).find("projects"));
  const now = opts.now ?? Date.now();
  for (const [k, c] of aloneCache) if (now - c.at > ALONE_TTL_MS) aloneCache.delete(k);
  for (const p of all.filter(swept)) {
    for (const d of open.filter((x) => x.project === p.slug)) {
      const k = JSON.stringify([d.id, p.settings.auto_accept ?? null, p.settings.velocidad ?? null, p.settings.asking ?? null, d.hold ?? null, d.checks?.ci ?? null, d.evidence?.verdict ?? null, d.at, d.verify?.state ?? null]);
      const hit = opts.git ? undefined : aloneCache.get(k);
      const v = hit ? hit.v : await verdictOf(db, p, d, { git: opts.git });
      if (!hit && !opts.git) aloneCache.set(k, { at: now, v });
      if (v.hold === null) {
        d.sola = { entra: true, motivo: v.waits };
        d.actions = [];
      } else d.sola = { entra: false, motivo: v.hold, ...(v.ask ? { pregunta: v.ask } : {}) };
    }
  }
}

/** PLA-303: the board's steps whose delivery goes in by itself are not «te toca» either: the step reads «en revisión»
 *  with that reason, and its turn waits on the merge, so the orbit and the list stop saying it waits for the owner. */
export function aloneOnBoard(slug: string, tablero: Tablero, decisions: readonly Decision[]): void {
  const alone = new Set(
    decisions.filter((d) => d.project === slug && d.state === null && d.sola?.entra).flatMap((d) => [d.ref, ...(d.links ?? []).filter((l) => l.kind === "ticket").map((l) => l.ref)]),
  );
  if (!alone.size) return;
  for (const t of [...tablero.initiatives.flatMap((i) => i.tickets), ...tablero.loose]) {
    if (!alone.has(t.key) || t.etapa.etapa !== "te_toca") continue;
    t.etapa = { ...t.etapa, etapa: "en_revision", holder: null, reason: say(ETAPA_WORDS).entraSola };
    if (t.turn?.turn === "owner" && t.turn.card === "delivery") t.turn = { turn: "outside", on: "merge", until: null };
  }
}

/** PLA-I108-6: a step that waits on a question the product owner answers («Al final») is not the owner's turn: it reads
 *  «en espera» and says who has it. keys: "<slug>/<step key>" (stepsWithPo in src/asking/at-end.ts). */
export function withPoOnBoard(slug: string, tablero: Tablero, keys: ReadonlySet<string>): void {
  for (const t of [...tablero.initiatives.flatMap((i) => i.tickets), ...tablero.loose]) {
    if (!keys.has(`${slug}/${t.key}`) || t.etapa.etapa !== "te_toca") continue;
    t.etapa = { ...t.etapa, etapa: "en_espera", holder: null, reason: say(ETAPA_WORDS).poAnswers };
    if (t.turn?.turn === "owner") t.turn = { turn: "agent_queued", agent: null, reason: "run_queued", detail: null };
  }
}

export type AutoAcceptSweep = { accepted: string[]; held: { ref: string | null; reason: string }[] };

// PLA-348: one sweep at a time in this process. The heartbeat's sweep and the one a passed verification asks for
// (kickAutoAccept) never read the same delivery together, so one delivery is never accepted twice.
let sweeps: Promise<unknown> = Promise.resolve();
let kickPending = false;

// One pass over the projects with the switch on. Called from the heartbeat tick; never throws for one delivery.
export function sweepAutoAccept(db: Db, now = new Date()): Promise<AutoAcceptSweep> {
  const p = sweeps.then(
    () => sweepOnce(db, now),
    () => sweepOnce(db, now),
  );
  sweeps = p.catch(() => undefined);
  return p;
}

/**
 * PLA-348: a sweep now, without waiting for the heartbeat. Measured on a five-step initiative: each step's approval
 * came 43 to 57 seconds after its checks had passed, the time left until the next tick. The verification lane calls
 * this when a commit's checks pass (src/jobs/index.ts wires it), so a step whose checks are green is approved at once.
 * Kicks that arrive while one waits its turn share it. Never throws.
 */
export function kickAutoAccept(db: Db): void {
  if (kickPending) return;
  kickPending = true;
  const run = () => {
    kickPending = false;
    return sweepOnce(db, new Date());
  };
  sweeps = sweeps.then(run, run).catch((e: unknown) => console.log(`[jobs] auto-accept after a passed verification failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`));
}

/** Tests: resolves once every sweep asked for so far has ended.
 * @internal */
export const autoAcceptSettled = async (): Promise<void> => {
  await sweeps;
};

async function sweepOnce(db: Db, now: Date): Promise<AutoAcceptSweep> {
  const out: AutoAcceptSweep = { accepted: [], held: [] };
  if ((await loadSettings(db)).companyPaused) return out;
  const on = (await readerOf(db).find("projects")).filter(swept);
  if (on.length === 0) return out;
  const decisions = await decisionsRead(db, now);
  for (const p of on) {
    for (const d of decisions.filter((x) => x.project === p.slug && x.kind === "pr" && pending(x))) {
      const v = await verdictOf(db, p, d, {});
      const why = v.waits ?? v.hold;
      if (why) {
        out.held.push({ ref: d.ref, reason: why });
        // PLA-I108-6: why it stopped is kept on the step (it was thrown away), once per reason and delivery.
        // A delivery that both waits (its checks still run) and is the owner's (a fixed kind, a missing pass) keeps
        // the owner's reason: the wait's words were recorded as a hold that never ended, and once the checks were
        // done the real reason was not written again (same reason, same delivery), so the step's page kept saying
        // «Las pruebas siguen corriendo» of a step that waits for him.
        await holdOnStep(db, p, d, v.hold ?? why, v.hold === null);
        continue;
      }
      try {
        const res = await threadAction(db, await resolveThread(db, p.slug), { message_id: UUID.exec(d.id)![1]!, action: d.actions.includes("fusionar") ? "fusionar" : "aceptar" }, v.by ?? "auto");
        if ("error" in res) out.held.push({ ref: d.ref, reason: res.hint });
        else if (d.ref) out.accepted.push(d.ref);
      } catch (e) {
        out.held.push({ ref: d.ref, reason: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return out;
}

/** PLA-I108-6: why the automatic accept stopped goes on the delivery's step (accept.held; acceptHoldsOf in
 *  src/asking/at-end.ts reads it for the step's page). Once per step, reason and delivery (the write's request id).
 *  Never throws: a missed record never stops the sweep. */
async function holdOnStep(db: Db, p: Project, d: Decision, why: string, waits: boolean): Promise<void> {
  if (!d.ref) return;
  const t = await readerOf(db).get("tasks", { projectId: p.id, key: d.ref }).catch(() => undefined);
  if (!t) return;
  const reason = why.slice(0, 500);
  await recordEvent(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "auto.accept", noNudge: true, requestId: `accept-held:${t.id}:${d.id}:${reason}`.slice(0, 480) }, AT_END_EV.held, t, { reason, waits }).catch(() => undefined);
}

export type StepAsking = { level: AskLevel; c: Classification };

/**
 * PLA-I108-6: the level that holds for a delivered step. Its files are its own: on an initiative's one branch, the
 * step's commit range (step.commits), not everything the branch adds over the start branch. range undefined: read it
 * from the store; null: the whole branch, as before.
 */
export async function stepAsking(db: Q, p: Pick<Project, "slug" | "settings">, t: Task, range?: CommitRange | null): Promise<StepAsking> {
  const own = range === undefined ? (t.parentId && (await oneBranchOf(db, t.id)) ? await stepRangeOf(db, t.id) : null) : range;
  const c = await classifyTask(db, p, t, { readSql: true, range: own });
  return { level: effectiveLevel(p.settings, c).level, c };
}

// PLA-I73-3: every file a delivery touched, from the runner's task.areas_touched events.
async function touchedFiles(db: Db, taskId: string): Promise<string[]> {
  const rows = await readerOf(db).find("events", { taskId, type: "task.areas_touched" });
  return [...new Set(rows.flatMap((r) => ((r.payload as { files?: unknown }).files as string[] | undefined) ?? []))];
}

/** PLA-317: the hold names the kinds that fired and the first file (or the step's words) behind each. */
// PLA-352: when code made the kind, the line that did is quoted after the file.
export function alwaysAsksLine(c: { fixed: readonly string[]; reasons: string[]; matched?: Partial<Record<string, string>> }): string {
  const w = say(AUTO_ACCEPT_WORDS);
  const kinds = c.fixed.map((k) => w.kinds[k] ?? k);
  const why = c.fixed
    .map((k) => [k, c.reasons.find((r) => r.startsWith(`${k}:`))] as const)
    .filter((x): x is readonly [string, string] => !!x[1])
    .map(([k, r]) => {
      const rest = r.slice(r.indexOf(":") + 1);
      if (rest === "words" || rest.startsWith("work_type")) return w.byWords;
      const where = rest.replace(/^(file|sql|unread|migration|code):/, "");
      const line = rest.startsWith("code:") ? c.matched?.[k] : undefined;
      return line ? `${where} («${line}»)` : where;
    });
  const list = (xs: string[]) => xs.join(", ");
  return w.alwaysAsksWhy(list(kinds), list([...new Set(why)]));
}

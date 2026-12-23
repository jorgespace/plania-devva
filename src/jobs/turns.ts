// PLA-I74-5: the watchdog. Every minute it reads every open step's turn (src/state/turn.ts). A step whose turn has been
// nobody's for over two minutes is logged once as turn.healed with its reason, and feeds the run report; the bar is
// zero. A step still nobody's two minutes later raises one owner card: a question only he answers. One log and one card
// per step within HEAL_WINDOW, so a step that keeps falling back never loops.
// PLA-I85-1 (fork PLA-I3-5): the watchdog wakes nobody any more. Its «wake» heals (wake the step's worker, after
// releasing a hold an ended run left) were the fallback for wakes the event table lost; the loop
// (src/runner/loop/act.ts) now queues every run the state wants, every pass, and takes an ended run's hold off itself
// (rule held-by-ended-run). A step the loop does not want and that is still nobody's (its worker already had its turn)
// is the owner's: the card. turn.healed says heal "loop" for those steps, and never woke anyone.
// PLA-170: a merged step whose production build failed is healed by asking Taller for the fix (the same step «Pedir
// arreglo» makes, one per failed deploy); its card, if that could not be asked, says the build failed.
// PLA-188: a step a run handed back is not healed (waking the same agent changes nothing): its card names who returned
// it and quotes what the run said. A card says Plania woke someone only when the heal did wake them.
// PLA-264: while the plan guard holds every new run (usage unknown, or a warning/limit at or over the owner's guard)
// (a server that has read the plan at least once), the step waiting for its run is nobody's fault: no card. A card moves the step to Needs owner, which kept it from
// running after the hold ended (the guided test's request stopped twice that way). turn.healed says why, with the
// time the hold ends when known; the company banner already shows the hold.
// PLA-I99-7: a step whose seat ended two runs in a row holding it without moving it (src/runner/held-turns.ts) is not
// woken a third time. No heal can take, so its card comes at once and quotes the last run's closing lines. When the
// owner answers a card and the step stalls again, he gets a new card (it opens with «Otra vez»): the one-card-per-window
// rule and the repeated-question refusal both stood in its way, and the step was left Ready with nobody's turn.
// PLA-337: a step whose run's technical question was filed as an operator card (src/mcp/ask-guard.ts) gets a card that
// says so: the cause was known and the owner read «it was ready and nobody took it».
// PLA-I108-1: a step whose newest run failed at start, and an initiative with Ready steps and nothing running for two
// minutes, are looked at too (src/jobs/turns-starts.ts): the step is queued again, with no card and no notification.
// PLA-350: a Ready step no run was queued for since it became Ready (turn «nobody», not_woken), and that the loop
// wants a run on, is queued by the watchdog once its two minutes are up: no pass of the loop did it in that time. It
// goes through the loop's own write (queueStepNow), so the step never has two queued runs whichever of the two asks
// first. A step the loop wants nothing on is not queued here: its card is the owner's, as before.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf, storeOf } from "../store/port.js";
import { gte, type NewRow } from "../store/types.js";
import { projectEtapas } from "../api/etapa.js";
import { arregloDePaso } from "../api/deploy-fix.js";
import { ask } from "../mcp/questions.js";
import { hasOpenOperatorCard } from "../mcp/ask-guard.js";
import { readDeployTruth, releasesByBranch } from "./deploy-truth.js";
import { ST } from "../state/status.js";
import { recordEvent, SYSTEM_ACTOR } from "../mcp/tx.js";
import { ToolError } from "../mcp/errors.js";
import { eventWakesEnabled } from "../runner/events.js";
import { notifyQueue } from "../runner/queue.js";
import { followMergeNow, type GithubDeps } from "./github.js";
import { lastReading, loadSettings, planView } from "../runner/limits.js";
import type { Nobody } from "../state/turn.js";
import { defineWords, say } from "../words.js";
import type { Job } from "./index.js";
import { loopTakesCare, queueStepNow } from "../runner/loop/act.js";
import { loadLoopState } from "../runner/loop/state.js";
import type { LoopState } from "../runner/loop/model.js";
import { resetStartWatchForTests, sweepFailedStarts } from "./turns-starts.js";

export const NOBODY_GRACE_MS = 2 * 60_000;
export const HEAL_WINDOW_MS = 30 * 60_000;
// PLA-188: how much of what a run said goes on the card (and in turn.healed).
const SAID_MAX = 280;
// The run's words reach the owner's screen: ticket keys are left out (rule 9).
const clip = (s: string) => {
  const one = s
    .replace(/\(?\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+(?:-\d+)?\b\)?/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return one.length > SAID_MAX ? `${one.slice(0, SAID_MAX - 1).trimEnd()}…` : one;
};

export const TURN_WORDS = defineWords({
  es: {
    card: (title: string, who: string | null, why: string) =>
      `Nadie mueve «${title}»: ${why}. Plania ${who ? `despertó a ${who}` : "lo intentó"} y el paso sigue quieto. Dile al equipo qué hacer, o muévelo tú.`,
    handedBack: (title: string, who: string, said: string | null) =>
      `${who} tomó «${title}» y lo devolvió sin terminar${said ? `. Dijo: «${said}»` : ""}. Plania no lo vuelve a despertar sin un cambio. Dale lo que falta o dile al equipo qué hacer.`,
    noProgress: (title: string, who: string, said: string | null) =>
      `${who} tomó «${title}» dos veces seguidas y terminó sin moverlo${said ? `. Lo último que dijo: «${said}»` : ""}. Plania no lo vuelve a despertar hasta que algo cambie. Dile qué hacer, o muévelo tú.`,
    technical: (title: string) =>
      `«${title}» está detenido por un problema técnico de Plania, no de tu app, y ya quedó anotado para quien mantiene Plania. No tienes que decidir nada sobre la app. Cuando esté arreglado, responde aquí para que el equipo lo retome.`,
    again: (card: string) => `Otra vez: ${card}`,
    team: "El equipo",
    why: {
      not_woken: "estaba listo y nadie lo tomó",
      held_by_ended_run: "lo retenía un trabajo que ya terminó",
      lease_lapsed: "quien lo tenía lo soltó sin terminar",
      sent_back: "lo devolviste y nadie lo retomó",
      ci_red: "las pruebas fallan y nadie las arregla",
      overdue: "espera algo de fuera que no llega",
      deploy_failed: "la construcción de producción falló y no se pudo pedir el arreglo",
      handed_back: "lo tomaron y lo devolvieron sin terminar",
      no_progress: "lo tomaron dos veces y terminaron sin moverlo",
      deploy_unseen: "espera publicarse y Plania no ve ningún despliegue; conecta en Camino › Despliegue el servicio que publica",
    } as Record<string, string>,
  },
  en: {
    card: (title: string, who: string | null, why: string) =>
      `“${title}” has nobody moving it: ${why}. Plania ${who ? `woke ${who}` : "tried"} and it is still stuck. Tell the team what to do, or move it yourself.`,
    handedBack: (title: string, who: string, said: string | null) =>
      `${who} took “${title}” and handed it back unfinished${said ? `. It said: “${said}”` : ""}. Plania will not wake it again without a change. Give it what is missing or tell the team what to do.`,
    noProgress: (title: string, who: string, said: string | null) =>
      `${who} took “${title}” twice in a row and ended without moving it${said ? `. The last thing it said: “${said}”` : ""}. Plania will not wake it again until something changes. Tell it what to do, or move it yourself.`,
    technical: (title: string) =>
      `“${title}” is held by a technical problem in Plania, not in your app, and it is already filed for whoever runs Plania. There is nothing to decide about the app. Once it is fixed, answer here so the team takes it again.`,
    again: (card: string) => `Again: ${card}`,
    team: "The team",
    why: {
      not_woken: "it was ready and nobody took it",
      held_by_ended_run: "a run that already ended held it",
      lease_lapsed: "whoever had it let go without finishing",
      sent_back: "you sent it back and nobody picked it up",
      ci_red: "the checks fail and nobody fixes them",
      overdue: "it waits on something outside that does not come",
      deploy_failed: "the production build failed and the fix could not be asked for",
      handed_back: "it was taken and handed back unfinished",
      no_progress: "it was taken twice and left without being moved",
      deploy_unseen: "it waits to be published and Plania sees no deploy; connect the service that publishes in Camino › Despliegue",
    } as Record<string, string>,
  },
});

// When each step was first seen nobody's (by project and key, with the status it had then). In memory: after a restart
// the two minutes start again, which only delays a heal.
const firstSeen = new Map<string, number>();
export const resetTurnWatchForTests = () => {
  firstSeen.clear();
  resetStartWatchForTests();
};

export type TurnSweep = { projects: number; items: number; nobody: number; healed: number; cards: number; merged?: number; retried?: number };

// PLA-I86-11 (the new screen, docs/screen.md): the last pass, for the header's «Nada atascado · revisado hace N s»: when
// it ran and which steps were nobody's then (project, title and the agent the step waits on, as a slug). In memory:
// after a restart it is null until the first pass, and the screen says it is checking.
export type TurnPass = { at: Date; nobody: { projectId: string; title: string; agent: string | null }[] };
let lastPass: TurnPass | null = null;
export const lastTurnPass = (): TurnPass | null => lastPass;
export const setLastTurnPassForTests = (p: TurnPass | null): void => {
  lastPass = p;
};

async function lastOf(db: Db, taskId: string, type: string, since: Date): Promise<{ at: Date } | null> {
  const [e] = await readerOf(db).find("events", { taskId, type, createdAt: gte(since) }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  return e ? { at: e.createdAt } : null;
}

// The watchdog's own log lines: an event row of the project, written as its own write.
const logEvent = (db: Db, row: NewRow<"events">) => storeOf(db).write(row.projectId, {}, (uow) => uow.insert("events", row));

// PLA-198: gh is how the watchdog asks GitHub about a step's PR before it wakes anyone (the job passes the real one;
// without it no call is made).
export async function sweepTurns(db: Db, now = new Date(), env: NodeJS.ProcessEnv = process.env, gh?: GithubDeps): Promise<TurnSweep> {
  const out: TurnSweep = { projects: 0, items: 0, nobody: 0, healed: 0, cards: 0 };
  const settings = await loadSettings(db);
  if (!eventWakesEnabled(env) || settings.companyPaused) return out;
  const reading = await lastReading(db);
  const plan = planView(reading, settings.planGuardPct, now, settings.guardOverride);
  const planHolds = reading && (plan.state === "stopped" || plan.state === "unknown") ? { until: plan.hold_until ?? (plan.state === "stopped" ? plan.resets_at : null) } : null;
  const all = await readerOf(db).find("projects", { runsPaused: false });
  const seen = new Set<string>();
  const nobody: TurnPass["nobody"] = [];
  // PLA-301: the loop's view, read once per sweep and only when a step waits on a wake.
  let loopState: Promise<LoopState> | null = null;
  const loopCares = async (projectId: string, key: string) => loopTakesCare(await (loopState ??= loadLoopState(db, now)), projectId, key);
  for (const p of all) {
    out.projects += 1;
    const etapas = await projectEtapas(db, p, now);
    // PLA-I108-1: steps whose start failed and that nothing is trying any more, and initiatives with nothing running.
    const retried = await sweepFailedStarts(db, p, [...etapas.byTicket.values()], now, !!planHolds).catch((e: unknown) => {
      console.error(`[jobs] turns ${p.slug} starts: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    });
    if (retried) out.retried = (out.retried ?? 0) + retried;
    for (const row of etapas.byTicket.values()) {
      if (!row.turn) continue;
      out.items += 1;
      if (row.turn.turn !== "nobody") continue;
      out.nobody += 1;
      nobody.push({ projectId: p.id, title: row.title, agent: row.turn.agent });
      const mark = `${p.id}:${row.key}:${row.status}`;
      seen.add(mark);
      const first = firstSeen.get(mark) ?? now.getTime();
      firstSeen.set(mark, first);
      if (now.getTime() - first < NOBODY_GRACE_MS) continue;
      const done = await healOrCard(db, p, row.key, row.title, row.turn, now, row.status, gh, planHolds, loopCares, env);
      if (done === "healed") out.healed += 1;
      if (done === "card") out.cards += 1;
      if (done === "merged") out.merged = (out.merged ?? 0) + 1;
    }
  }
  for (const k of [...firstSeen.keys()]) if (!seen.has(k)) firstSeen.delete(k);
  lastPass = { at: now, nobody };
  return out;
}

/** PLA-350: the run the loop wants on a Ready step that has had none since it became Ready, queued through the loop's
 *  own write (src/runner/loop/act.ts queueStepNow: its seat, its rule, one run per step whoever asks first). Null when
 *  a run was queued for it at some point (the loop's retries and the card are its path), the loop wants nothing on it
 *  (a test ticket, a step it gave up on) or is not on. */
async function wakeUnwoken(db: Db, p: Pick<Project, "id" | "slug">, taskId: string, key: string, now: Date, env: NodeJS.ProcessEnv): Promise<{ runId: string; agent: string; rule: string } | null> {
  const r = readerOf(db);
  const t = await r.get("tasks", { id: taskId });
  if (!t || t.status !== ST.ready || t.owner) return null;
  const [had] = await r.find("agentRuns", { projectId: p.id, taskKey: key, ...(t.statusChangedAt ? { queuedAt: gte(t.statusChangedAt) } : {}) }, { limit: 1 });
  if (had) return null;
  const q = await queueStepNow(db, now, { projectId: p.id, taskKey: key, env });
  if (!q) return null;
  await notifyQueue(db).catch(() => undefined);
  return { runId: q.runId, agent: q.agent, rule: q.rule };
}

async function healOrCard(
  db: Db,
  p: Project,
  key: string,
  title: string,
  turn: Nobody,
  now: Date,
  status?: string,
  gh?: GithubDeps,
  planHolds?: { until: string | null } | null,
  loopCares?: (projectId: string, key: string) => Promise<boolean>,
  env?: NodeJS.ProcessEnv,
): Promise<"healed" | "card" | "waiting" | "merged" | null> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId: p.id, key });
  if (!t) return null;
  const since = new Date(now.getTime() - HEAL_WINDOW_MS);
  // PLA-I99-7: one card per window, while the owner has not answered it. His answer ends that stall: a step that is
  // nobody's again after it is a new one, with its own log line, its own wait and its own card.
  const carded = await lastOf(db, t.id, "turn.unhealed", since);
  const answered = carded ? await lastOf(db, t.id, "question.answered", carded.at) : null;
  const healed = await lastOf(db, t.id, "turn.healed", answered?.at ?? since);
  // PLA-198: a step whose PR the owner already merged on GitHub follows the merge; nobody is woken to redo it.
  if (gh && turn.heal.kind === "wake" && status !== ST.merged && status !== ST.released) {
    const merged = await followMergeNow(db, p, key, { ...gh, now }).catch((e: unknown) => {
      console.error(`[jobs] turns ${p.slug} ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    });
    if (merged) return "merged";
  }
  // PLA-264: a step that only waits for its run while the plan guard holds every run: logged once, never a card.
  if (planHolds && turn.heal.kind === "wake") {
    if (healed) return "waiting";
    await logEvent(db, {
      projectId: p.id,
      taskId: t.id,
      taskKey: t.key,
      type: "turn.healed",
      actor: SYSTEM_ACTOR,
      payload: { reason: "plan_guard", heal: "loop", agent: turn.agent, released: false, woke: false, run_id: null, skipped: "the plan guard holds new runs", hold_until: planHolds.until },
    });
    return "healed";
  }
  // PLA-301: «the loop queues it» is said only when the loop really wants a run on this step. A step it does not want
  // (its runs crashed out, its plan has not started, no rule asks for it) is nobody's: the owner's card comes at once,
  // instead of a silent log and a card that answers nothing.
  const loopWants = turn.heal.kind === "wake" ? ((await loopCares?.(p.id, key)) ?? true) : true;
  // PLA-I99-7: a step its seat stalled on waits for nothing: the loop already gave it its two runs.
  const waits = loopWants && turn.why !== "no_progress";
  if (!healed) {
    const fix = turn.heal.kind === "deploy_fix" ? await arregloDePaso(db, p.slug, key, { system: true }) : null;
    // PLA-350: a Ready step nothing ever queued is queued here, now that its wait is over.
    const woken =
      turn.why === "not_woken" && turn.heal.kind === "wake"
        ? await wakeUnwoken(db, p, t.id, t.key, now, env ?? process.env).catch((e: unknown) => {
            console.error(`[jobs] turns ${p.slug} ${key}: ${e instanceof Error ? e.message : String(e)}`);
            return null;
          })
        : null;
    if (woken) {
      await recordEvent(db, p, { actor: SYSTEM_ACTOR, system: true, tool: "turn.watchdog" }, "turn.healed", { id: t.id, key: t.key }, { reason: turn.why, heal: "wake", agent: woken.agent, released: false, woke: true, run_id: woken.runId, skipped: null, rule: woken.rule });
      return "healed";
    }
    await logEvent(db, {
      projectId: p.id,
      taskId: t.id,
      taskKey: t.key,
      type: "turn.healed",
      actor: SYSTEM_ACTOR,
      payload: {
        reason: turn.why,
        // PLA-I85-1: a step whose heal was a wake is the loop's to queue; the watchdog only logs it.
        heal: turn.heal.kind === "wake" ? "loop" : turn.heal.kind,
        agent: turn.agent,
        released: false,
        woke: false,
        run_id: null,
        ...(turn.detail ? { said: clip(turn.detail) } : {}),
        skipped: turn.heal.kind === "wake" ? (loopWants ? "the loop queues it" : "the loop does not want it") : fix && "error" in fix ? fix.error : null,
        ...(fix && "key" in fix ? { fix_key: fix.key } : {}),
      },
    });
    if (waits) return "healed";
  }
  // One card per window, raised two minutes after the heal if it did not take (at once when no heal can take).
  if (waits && healed && now.getTime() - healed.at.getTime() < NOBODY_GRACE_MS) return "waiting";
  if (carded && !answered) return null;
  const w = say(TURN_WORDS);
  const [last] = await r.find("events", { taskId: t.id, type: "turn.healed" }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  const slug = typeof last?.payload?.agent === "string" ? last.payload.agent : null;
  const name = slug ? ((await r.get("agents", { slug }))?.name ?? null) : null;
  // PLA-188: «despertó a X» only when the heal woke X.
  const who = last?.payload?.woke === true ? name : null;
  let technical = false;
  try {
    // PLA-170: a merged step past its deploy wait, with no host answer at all, says what is missing instead of «outside».
    // PLA-207: never on a project that releases by branch: it has no deploy service to connect.
    const why = turn.why === "overdue" && status === ST.merged && !(await readDeployTruth(db, p.id)) && !(await releasesByBranch(db, p)) ? "deploy_unseen" : turn.why;
    // PLA-I99-7: the card closes the quote with its own full stop, so the quote's last one goes («…denegado».).
    const said = turn.detail ? clip(turn.detail).replace(/\.+$/, "") || null : null;
    // PLA-337: a step with an open operator card is stuck on Plania, and its card says so instead of «nobody took it».
    technical = await hasOpenOperatorCard(db, p, { title });
    const card = technical ? w.technical(title) : turn.why === "handed_back" ? w.handedBack(title, name ?? w.team, said) : turn.why === "no_progress" ? w.noProgress(title, name ?? w.team, said) : w.card(title, who, w.why[why] ?? w.why.not_woken!);
    // PLA-I99-7: an earlier card on this step was answered and it is stuck again.
    const [before] = await r.find("events", { taskId: t.id, type: "turn.unhealed" }, { limit: 1 });
    const question = before ? w.again(card) : card;
    // PLA-321: a question ask refused before, on a step that has not changed since, is not asked again every tick.
    const [refused] = await r.find("events", { taskId: t.id, type: "turn.refused" }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
    if (refused && (refused.payload as { question?: unknown }).question === question && refused.createdAt >= t.updatedAt) return null;
    try {
      await ask(db, { project: p.slug, key, question, human_only: true, urgency: "soon" }, { actor: SYSTEM_ACTOR, system: true, tool: "turn.watchdog" }, { ownWords: true, again: !!before });
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      await logEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: "turn.refused", actor: SYSTEM_ACTOR, payload: { question, error: e.code } });
      return null;
    }
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    return null;
  }
  await logEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: "turn.unhealed", actor: SYSTEM_ACTOR, payload: { reason: turn.why, ...(technical ? { technical: true } : {}) } });
  return "card";
}

export const turnsJob: Job = {
  name: "turns",
  intervalMs: 60_000,
  runOnce: async (db, now) => sweepTurns(db, now, process.env, { fetch: (url, init) => fetch(url, init), now }),
};

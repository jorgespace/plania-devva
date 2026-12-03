// PLA-I74-5: the watchdog. Every minute it reads every open step's turn (src/state/turn.ts). A step whose turn has been
// nobody's for over two minutes is logged once as turn.healed with its reason, and feeds the run report; the bar is
// zero. A step still nobody's two minutes later raises one owner card: a question only he answers. One log and one card
// per step within HEAL_WINDOW, so a step that keeps falling back never loops.
// PLA-I3-5: the watchdog wakes nobody any more. Its «wake» heals (wake the step's worker, after releasing a hold an
// ended run left) were the fallback for wakes the event table lost; the loop (src/runner/loop/act.ts) now queues every
// run the state wants, every pass, and takes an ended run's hold off itself (rule held-by-ended-run). A step the loop
// does not want and that is still nobody's (its worker already had its turn) is the owner's: the card. turn.healed
// says heal "loop" for those steps, and never woke anyone.
// PLA-170: a merged step whose production build failed is healed by asking Taller for the fix (the same step «Pedir
// arreglo» makes, one per failed deploy); its card, if that could not be asked, says the build failed.
// PLA-188: a step a run handed back is not healed (waking the same agent changes nothing): its card names who returned
// it and quotes what the run said. A card says Plania woke someone only when the heal did wake them.
import type { Db } from "../db/client.js";
import type { Project } from "../db/schema.js";
import { readerOf, storeOf } from "../store/port.js";
import { gte, type NewRow } from "../store/types.js";
import { projectEtapas } from "../api/etapa.js";
import { arregloDePaso } from "../api/deploy-fix.js";
import { ask } from "../mcp/questions.js";
import { readDeployTruth, releasesByBranch } from "./deploy-truth.js";
import { ST } from "../state/status.js";
import { SYSTEM_ACTOR } from "../mcp/tx.js";
import { ToolError } from "../mcp/errors.js";
import { eventWakesEnabled } from "../runner/events.js";
import { followMergeNow, type GithubDeps } from "./github.js";
import { loadSettings } from "../runner/limits.js";
import type { Nobody } from "../state/turn.js";
import { defineWords, say } from "../words.js";
import type { Job } from "./index.js";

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
      deploy_unseen: "espera publicarse y Plania no ve ningún despliegue; conecta en Despliegue el servicio que publica",
    } as Record<string, string>,
  },
  en: {
    card: (title: string, who: string | null, why: string) =>
      `“${title}” has nobody moving it: ${why}. Plania ${who ? `woke ${who}` : "tried"} and it is still stuck. Tell the team what to do, or move it yourself.`,
    handedBack: (title: string, who: string, said: string | null) =>
      `${who} took “${title}” and handed it back unfinished${said ? `. It said: “${said}”` : ""}. Plania will not wake it again without a change. Give it what is missing or tell the team what to do.`,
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
      deploy_unseen: "it waits to be published and Plania sees no deploy; connect the service that publishes in Despliegue",
    } as Record<string, string>,
  },
});

// When each step was first seen nobody's (by project and key, with the status it had then). In memory: after a restart
// the two minutes start again, which only delays a heal.
const firstSeen = new Map<string, number>();
export const resetTurnWatchForTests = () => firstSeen.clear();

export type TurnSweep = { projects: number; items: number; nobody: number; healed: number; cards: number; merged?: number };

// PLA-I3-17: the last pass, for the new screen's «Nada atascado · revisado hace N s»: when it ran and which steps were
// nobody's then (project, title and the agent the step waits on, as a slug). In memory: after a restart it is null
// until the first pass, and the screen says it is checking.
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
  if (!eventWakesEnabled(env) || (await loadSettings(db)).companyPaused) return out;
  const all = await readerOf(db).find("projects", { runsPaused: false });
  const seen = new Set<string>();
  const nobody: TurnPass["nobody"] = [];
  for (const p of all) {
    out.projects += 1;
    const etapas = await projectEtapas(db, p, now);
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
      const done = await healOrCard(db, p, row.key, row.title, row.turn, now, row.status, gh);
      if (done === "healed") out.healed += 1;
      if (done === "card") out.cards += 1;
      if (done === "merged") out.merged = (out.merged ?? 0) + 1;
    }
  }
  for (const k of [...firstSeen.keys()]) if (!seen.has(k)) firstSeen.delete(k);
  lastPass = { at: now, nobody };
  return out;
}

async function healOrCard(db: Db, p: Project, key: string, title: string, turn: Nobody, now: Date, status?: string, gh?: GithubDeps): Promise<"healed" | "card" | "waiting" | "merged" | null> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId: p.id, key });
  if (!t) return null;
  const since = new Date(now.getTime() - HEAL_WINDOW_MS);
  const healed = await lastOf(db, t.id, "turn.healed", since);
  // PLA-198: a step whose PR the owner already merged on GitHub follows the merge; nobody is woken to redo it.
  if (gh && turn.heal.kind === "wake" && status !== ST.merged && status !== ST.released) {
    const merged = await followMergeNow(db, p, key, { ...gh, now }).catch((e: unknown) => {
      console.error(`[jobs] turns ${p.slug} ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    });
    if (merged) return "merged";
  }
  if (!healed) {
    const fix = turn.heal.kind === "deploy_fix" ? await arregloDePaso(db, p.slug, key, { system: true }) : null;
    await logEvent(db, {
      projectId: p.id,
      taskId: t.id,
      taskKey: t.key,
      type: "turn.healed",
      actor: SYSTEM_ACTOR,
      payload: {
        reason: turn.why,
        // PLA-I3-5: a step whose heal was a wake is the loop's to queue; the watchdog only logs it.
        heal: turn.heal.kind === "wake" ? "loop" : turn.heal.kind,
        agent: turn.agent,
        released: false,
        woke: false,
        run_id: null,
        ...(turn.detail ? { said: clip(turn.detail) } : {}),
        skipped: turn.heal.kind === "wake" ? "the loop queues it" : fix && "error" in fix ? fix.error : null,
        ...(fix && "key" in fix ? { fix_key: fix.key } : {}),
      },
    });
    return "healed";
  }
  // One card per window, raised two minutes after the heal if it did not take.
  if (now.getTime() - healed.at.getTime() < NOBODY_GRACE_MS) return "waiting";
  if (await lastOf(db, t.id, "turn.unhealed", since)) return null;
  const w = say(TURN_WORDS);
  const [last] = await r.find("events", { taskId: t.id, type: ["turn.healed"] }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
  const slug = typeof last?.payload?.agent === "string" ? last.payload.agent : null;
  const name = slug ? ((await r.get("agents", { slug }))?.name ?? null) : null;
  // PLA-188: «despertó a X» only when the heal woke X.
  const who = last?.payload?.woke === true ? name : null;
  try {
    // PLA-170: a merged step past its deploy wait, with no host answer at all, says what is missing instead of «outside».
    // PLA-207: never on a project that releases by branch: it has no deploy service to connect.
    const why = turn.why === "overdue" && status === ST.merged && !(await readDeployTruth(db, p.id)) && !(await releasesByBranch(db, p)) ? "deploy_unseen" : turn.why;
    const said = turn.detail ? clip(turn.detail) : null;
    const question = turn.why === "handed_back" ? w.handedBack(title, name ?? w.team, said) : w.card(title, who, w.why[why] ?? w.why.not_woken!);
    await ask(db, { project: p.slug, key, question, human_only: true, urgency: "soon" }, { actor: SYSTEM_ACTOR, tool: "turn.watchdog" });
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    return null;
  }
  await logEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: "turn.unhealed", actor: SYSTEM_ACTOR, payload: { reason: turn.why } });
  return "card";
}

export const turnsJob: Job = {
  name: "turns",
  intervalMs: 60_000,
  runOnce: async (db, now) => sweepTurns(db, now, process.env, { fetch: (url, init) => fetch(url, init), now }),
};

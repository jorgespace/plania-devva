// Plania Light: the light-sync job. Off unless a Light address and secret are set: PLANIA_LIGHT_URL and
// PLANIA_LIGHT_SECRET in .env, or the Plania Light page on the screen (src/light/settings.ts); src/outbound.ts,
// optional. Every connection goes from this machine out to Light, never the other way.
//   - A change on the bus (src/events.ts) starts a 15 s window; whatever else changes in it goes in the same send.
//   - With no change, a heartbeat whose rhythm Plania picks (PLA-366): every 30 s while Plania works (a run starting
//     or running, or a plan change in the last 5 minutes), then 15, 30 and 60 minutes apart while idle, so Light's
//     database can sleep. Every send says by when the next one goes out (next_beat_by): Light cannot tell idle
//     from down on its own, so it warns only once that time has passed.
//   - One send: buildLightSnapshot (src/light/snapshot.ts), the contract (src/lib/light-contract.ts), then the
//     fail-closed check (src/light/clean.ts): one finding and nothing is sent; the fields go to Plomería, never the
//     values. Then a signed POST to ${PLANIA_LIGHT_URL}/api/sync (src/light/sign.ts).
//   - Light answers with the ideas the owner left there: each becomes a card in Te toca (src/light/ideas.ts), and the
//     next send tells Light it arrived (received), and later what became of it (accepted with its key, or discarded).
//   - PLA-I122: and with the owner's answers and comments. They are applied here with the screen's own functions
//     (src/light/answers.ts), and a second send at once tells Light what happened. The answer also lists the photos of
//     the cards that Light lacks; those go one by one to /api/photos (src/light/photos.ts).
//   - Light cannot call, so between sends Plania asks it every 30 s whether something waits (/api/pending: a signed
//     question, a yes or a no that Light keeps in its cache). A yes is a send now, so an answer never waits an hour.
import type { Db } from "../db/client.js";
import { bus, type EventBus, type PlaniaEvent } from "../events.js";
import { lightSnapshotSchema, pendingStateSchema, SCHEMA_VERSION, syncResponseSchema, type LightSnapshot } from "../lib/light-contract.js";
import { answerUpdatesOf, applyAnswers, markAnswersReported, receiveAnswers } from "../light/answers.js";
import type { PhotoSource } from "../light/cards.js";
import { finalCheck, plainKnownSecrets } from "../light/clean.js";
import { ideaUpdatesOf, markReported, receiveIdeas } from "../light/ideas.js";
import { sendPhotos } from "../light/photos.js";
import { isLightConfig, lightConfig, lightSource, signedHeaders, type LightConfig } from "../light/sign.js";
import { buildLightSnapshot, type SnapshotDeps } from "../light/snapshot.js";
import { lightKeys, readAnswers, readIdeas, writeSync } from "../light/state.js";
import { readerOf } from "../store/port.js";

export const DEBOUNCE_MS = 15_000;
/** PLA-366: the heartbeat while Plania works. */
export const BUSY_BEAT_MS = 30_000;
/** PLA-366: the gaps while idle, one per idle send; the last one repeats. */
export const IDLE_BEATS_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000] as const;
/** PLA-366: a plan change keeps Plania busy this long. */
export const BUSY_WINDOW_MS = 5 * 60_000;
/** A send with no runner behind it (Probar conexión with the jobs off) promises the longest idle gap. */
const LONGEST_GAP_MS = IDLE_BEATS_MS[IDLE_BEATS_MS.length - 1]!;
const TIMEOUT_MS = 20_000;
/** PLA-I122: how often Plania asks Light whether something waits, and how long it waits for that yes or no. */
export const ASK_MS = 30_000;
const ASK_TIMEOUT_MS = 8_000;

export type LightFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export type LightSyncDeps = {
  config: LightConfig;
  fetch: LightFetch;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** Passed through to buildLightSnapshot (tests: markAlone, version). */
  snapshot?: Pick<SnapshotDeps, "markAlone" | "version">;
  /** Tests: a snapshot of their own, to prove the checks after the builder hold on their own. */
  build?: (db: Db, deps: SnapshotDeps) => Promise<LightSnapshot>;
};

export type SyncOutcome =
  // tell: an answer from Light ended (applied or refused), or photos are still missing: Light should hear again soon.
  | { sent: true; projects: number; ideas: number; answers: number; photos: number; tell: boolean }
  | { sent: false; reason: "blocked"; fields: { field: string; rule: string }[] }
  | { sent: false; reason: "contract"; issues: string[] }
  | { sent: false; reason: "refused"; status: number; detail: string }
  | { sent: false; reason: "unreachable"; detail: string };

/** What a send says about itself: a heartbeat or a change, and how long until the next send at the latest. */
export type Beat = { heartbeat?: boolean; gapMs?: number };

/** One send. Records how it went in machine_state (light.sync) and never throws for a refusal or a failed network. */
export async function syncLight(db: Db, deps: LightSyncDeps, beat: Beat = {}): Promise<SyncOutcome> {
  const heartbeat = beat.heartbeat ?? false;
  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  const known = plainKnownSecrets(deps.env ?? process.env);
  const ideas = await readIdeas(db);
  const ideaUpdates = ideaUpdatesOf(ideas);
  const answerUpdates = answerUpdatesOf(await readAnswers(db));
  const photos = new Map<string, PhotoSource>();
  const nextBeatBy = new Date(now.getTime() + Math.max(0, beat.gapMs ?? LONGEST_GAP_MS));
  const snapshot = await (deps.build ?? buildLightSnapshot)(db, { ...deps.snapshot, now, known, heartbeat, nextBeatBy, fromLight: lightKeys(ideas), ideaUpdates, answerUpdates, photos });

  const parsed = lightSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".")}: ${i.code}`);
    await writeSync(db, { last_attempt_at: at, heartbeat, error: `CONTRACT: ${issues.join("; ")}`.slice(0, 500), blocked: [] });
    return { sent: false, reason: "contract", issues };
  }
  // Fail-closed: the payload exactly as it will be sent, every string in it.
  const body = JSON.stringify(parsed.data satisfies LightSnapshot);
  const found = finalCheck(JSON.parse(body), known);
  if (found.length) {
    const fields = found.slice(0, 20);
    await writeSync(db, { last_attempt_at: at, heartbeat, error: "BLOCKED: the secret check found something; nothing was sent", blocked: fields });
    return { sent: false, reason: "blocked", fields };
  }

  let status = 0;
  let text = "";
  try {
    const res = await deps.fetch(`${deps.config.url}/api/sync`, { method: "POST", headers: signedHeaders(deps.config.secret, body, now), body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = res.status;
    text = await res.text();
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    await writeSync(db, { last_attempt_at: at, heartbeat, error: `UNREACHABLE: ${detail}`, blocked: [] });
    return { sent: false, reason: "unreachable", detail };
  }
  if (status !== 200) {
    // 401 signature or clock, 409 another contract version, 422 the contract with field paths, 429 too often.
    const detail = text.slice(0, 300);
    const code = status === 409 ? "SCHEMA_VERSION" : status === 422 ? "CONTRACT_REJECTED" : status === 401 || status === 403 ? "SIGNATURE" : "REFUSED";
    await writeSync(db, { last_attempt_at: at, heartbeat, error: `${code} ${status}: ${detail}`.slice(0, 500), blocked: [] });
    return { sent: false, reason: "refused", status, detail };
  }
  let answer: ReturnType<typeof syncResponseSchema.safeParse>;
  try {
    answer = syncResponseSchema.safeParse(JSON.parse(text));
  } catch {
    answer = syncResponseSchema.safeParse(null);
  }
  if (!answer.success) {
    await writeSync(db, { last_attempt_at: at, heartbeat, error: "ANSWER: Light answered 200 with something that is not a sync answer", blocked: [] });
    return { sent: false, reason: "refused", status, detail: "bad answer" };
  }
  // Light has the snapshot: what it was told about ideas is settled, and the ideas it handed back are kept.
  await markReported(db, ideaUpdates, now);
  const fresh = await receiveIdeas(db, answer.data.pending_ideas, now);
  await markAnswersReported(db, answerUpdates, now);
  await receiveAnswers(db, answer.data.pending_answers, now);
  await writeSync(db, { last_attempt_at: at, last_ok_at: at, projects: parsed.data.projects.length, heartbeat, error: null, blocked: [] });
  if (fresh) {
    // The new cards show in Te toca at once; the next send (this event wakes it) tells Light they arrived.
    for (const slug of new Set(answer.data.pending_ideas.map((i) => i.project_slug))) bus.publish({ type: "decision", project: slug });
  }
  // Kept first, applied after: an answer that cannot be applied, or a process that dies here, loses nothing.
  const applied = await applyAnswers(db, known, deps.now);
  for (const slug of applied.projects) bus.publish({ type: "decision", project: slug });
  const wanted = answer.data.wanted_photos.filter((id) => photos.has(id));
  let sentPhotos = 0;
  try {
    sentPhotos = await sendPhotos(db, wanted, photos, async (photo) => {
      const res = await deps.fetch(`${deps.config.url}/api/photos`, { method: "POST", headers: signedHeaders(deps.config.secret, photo, (deps.now ?? (() => new Date()))()), body: photo, signal: AbortSignal.timeout(TIMEOUT_MS) });
      return res.status;
    });
  } catch {
    // The network failed: Light asks for what it still lacks in the next answer.
  }
  return { sent: true, projects: parsed.data.projects.length, ideas: fresh, answers: applied.done, photos: sentPhotos, tell: applied.done > 0 || (sentPhotos > 0 && sentPhotos < wanted.length) };
}

/** PLA-I122: asks Light whether something waits for Plania. False for no, and for any answer that is not a clear yes. */
export async function askPending(deps: Pick<LightSyncDeps, "config" | "fetch" | "now">): Promise<boolean> {
  const body = JSON.stringify({ schema_version: SCHEMA_VERSION, ask: "pending" });
  try {
    const res = await deps.fetch(`${deps.config.url}/api/pending`, { method: "POST", headers: signedHeaders(deps.config.secret, body, (deps.now ?? (() => new Date()))()), body, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
    if (res.status !== 200) return false;
    const answer = pendingStateSchema.safeParse(JSON.parse(await res.text()));
    return answer.success && answer.data.pending;
  } catch {
    return false;
  }
}

export type LightSyncRunner = {
  stop(): void;
  /** Waits for the send in flight, if any (tests). */
  idle(): Promise<void>;
  /** Milliseconds until the heartbeat the last send promised (0 once due), or null before the first send. */
  promisedIn(): number | null;
};

/** PLA-366: any agent run starting or running. */
export async function hasLiveRun(db: Db): Promise<boolean> {
  return (await readerOf(db).count("agentRuns", { status: ["starting", "running"] })) > 0;
}

/**
 * PLA-366: the gap to the next heartbeat. Busy: the busy beat, and the idle ladder starts over. Idle: the ladder's
 * step for this many idle sends in a row, the last step repeating.
 */
export function nextGap(busy: boolean, idleSends: number, busyMs: number = BUSY_BEAT_MS, idleMs: readonly number[] = IDLE_BEATS_MS): number {
  if (busy) return busyMs;
  return idleMs[Math.min(idleSends, idleMs.length - 1)]!;
}

export type LightSyncOpts = {
  bus?: EventBus;
  log?: (line: string) => void;
  debounceMs?: number;
  busyBeatMs?: number;
  idleBeatsMs?: readonly number[];
  busyWindowMs?: number;
  /** PLA-I122: how often to ask Light whether something waits (0: never). */
  askMs?: number;
  /** Tests: whether a run is live (default: agent_runs starting or running). */
  isBusy?: (db: Db) => Promise<boolean>;
};

/**
 * Starts the job: a 15 s window after a change, a heartbeat at the gap the last send promised (30 s while busy,
 * 15 then 30 then 60 minutes while idle), one send at a time, and a first send at start. `withDb` gives the job its
 * database handle for each send.
 */
export function startLightSync(withDb: <T>(fn: (db: Db) => Promise<T>) => Promise<T>, deps: LightSyncDeps, opts: LightSyncOpts = {}): LightSyncRunner {
  const log = opts.log ?? ((line: string) => console.log(line));
  const debounceMs = opts.debounceMs ?? DEBOUNCE_MS;
  const busyMs = opts.busyBeatMs ?? BUSY_BEAT_MS;
  const idleMs = opts.idleBeatsMs ?? IDLE_BEATS_MS;
  const busyWindowMs = opts.busyWindowMs ?? BUSY_WINDOW_MS;
  const isBusy = opts.isBusy ?? hasLiveRun;
  const askMs = opts.askMs ?? ASK_MS;
  let window: NodeJS.Timeout | null = null;
  let beat: NodeJS.Timeout | null = null;
  let inFlight: Promise<void> | null = null;
  let again = false;
  // PLA-I122: the send in flight ended an answer: the next one goes at once instead of after the window.
  let tell = false;
  let asking = false;
  let stopped = false;
  // When the last plan change came (runner clock), how many idle sends in a row, and when the next heartbeat is due.
  let lastChange = Number.NEGATIVE_INFINITY;
  let idleSends = 0;
  let dueAt: number | null = null;

  const armBeat = () => {
    if (beat) clearTimeout(beat);
    beat = null;
    if (stopped || dueAt === null) return;
    beat = setTimeout(() => {
      beat = null;
      // A change window or a send in flight re-arms the beat when its own send ends.
      if (!window && !inFlight) send(true);
    }, Math.max(0, dueAt - Date.now()));
  };

  const send = (heartbeat: boolean) => {
    if (stopped) return;
    if (inFlight) {
      again = true;
      return;
    }
    const startedAt = Date.now();
    inFlight = withDb(async (db) => {
      const busy = startedAt - lastChange < busyWindowMs || (await isBusy(db));
      const gapMs = nextGap(busy, idleSends, busyMs, idleMs);
      idleSends = busy ? 0 : idleSends + 1;
      // Promised before the send: a send that fails still keeps the rhythm, and the next one goes out on time.
      dueAt = startedAt + gapMs;
      return syncLight(db, deps, { heartbeat, gapMs });
    })
      .then((out) => {
        // One send tells Light what became of its answers; it ends none itself, so this does not loop.
        if (out.sent && out.tell) tell = true;
        if (!out.sent) log(`[jobs] light-sync: not sent (${out.reason}${"status" in out ? ` ${out.status}` : ""}${"fields" in out ? `: ${out.fields.map((f) => `${f.field} ${f.rule}`).join(", ")}` : ""})`);
      })
      .catch((e) => log(`[jobs] light-sync failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        inFlight = null;
        // A send that threw before promising still needs a next beat.
        if (dueAt === null || dueAt < startedAt) dueAt = startedAt + busyMs;
        armBeat();
        if (tell) {
          tell = false;
          again = false;
          send(false);
        } else if (again) {
          again = false;
          schedule();
        }
      });
  };
  const schedule = () => {
    if (window || stopped) return;
    window = setTimeout(() => {
      window = null;
      send(false);
    }, debounceMs);
  };
  const onEvent = (e: PlaniaEvent) => {
    // The machine's own footprint changes are not the plan.
    if (e.type === "footprint") return;
    // Busy from now on: the change goes out in the window, and that send promises the busy beat.
    lastChange = Date.now();
    schedule();
  };
  const unsubscribe = (opts.bus ?? bus).subscribe(onEvent);
  const ask = askMs
    ? setInterval(() => {
        // A send in flight brings the answers itself.
        if (stopped || asking || inFlight) return;
        asking = true;
        void askPending(deps)
          .then((yes) => {
            if (yes && !stopped && !inFlight) send(false);
          })
          .finally(() => {
            asking = false;
          });
      }, askMs)
    : null;
  ask?.unref();
  send(false);
  return {
    stop() {
      stopped = true;
      unsubscribe();
      if (ask) clearInterval(ask);
      if (beat) clearTimeout(beat);
      if (window) clearTimeout(window);
      beat = null;
      window = null;
    },
    idle: async () => {
      while (inFlight) await inFlight;
    },
    promisedIn: () => (dueAt === null ? null : Math.max(0, dueAt - Date.now())),
  };
}

type WithDb = <T>(fn: (db: Db) => Promise<T>) => Promise<T>;

/** Starts a runner from the settings now in force (.env, else the screen's), or says once why it stays off. */
function startFromSettings(withDb: WithDb, log: (line: string) => void, env: NodeJS.ProcessEnv, fetchImpl: LightFetch): LightSyncRunner | null {
  const config = lightConfig(env);
  if (!config) return null;
  if (!isLightConfig(config)) {
    log(`[jobs] light-sync off: ${config.error}`);
    void withDb((db) => writeSync(db, { error: `CONFIG: ${config.error}`, blocked: [] })).catch(() => {});
    return null;
  }
  log(`[jobs] light-sync on (${lightSource(env) === "env" ? ".env" : "set on the screen"})`);
  return startLightSync(withDb, { config, fetch: fetchImpl, env }, { log });
}

// The job the server runs now, so the screen can turn it on, off or onto a new Light without a restart. Null while
// the background jobs are off (pnpm dev:api, tests): saving on the screen is then kept for the next start.
let running: { withDb: WithDb; log: (line: string) => void; env: NodeJS.ProcessEnv; fetch: LightFetch; runner: LightSyncRunner | null } | null = null;

/**
 * For startJobs: on when the settings are there (.env, else the screen's); a half or wrong setting is said once in
 * the log and in Plomería. The runner it returns stops whatever reloadLightSync started since.
 */
export function lightSyncFromEnv(withDb: WithDb, log: (line: string) => void, env: NodeJS.ProcessEnv = process.env, fetchImpl: LightFetch = (url, init) => fetch(url, init)): LightSyncRunner | null {
  running = { withDb, log, env, fetch: fetchImpl, runner: startFromSettings(withDb, log, env, fetchImpl) };
  const mine = running;
  return {
    stop() {
      mine.runner?.stop();
      mine.runner = null;
      if (running === mine) running = null;
    },
    idle: async () => {
      await mine.runner?.idle();
    },
    promisedIn: () => mine.runner?.promisedIn() ?? null,
  };
}

/**
 * The settings changed on the screen: stop the job and start it again from what is in force now. False when the
 * background jobs are not running in this process (the new settings take effect at the next start).
 */
export function reloadLightSync(): boolean {
  if (!running) return false;
  running.runner?.stop();
  running.runner = startFromSettings(running.withDb, running.log, running.env, running.fetch);
  return true;
}

/**
 * PLA-366: milliseconds until the heartbeat the running job promised Light, so a send made outside it (Probar
 * conexión) promises the same time. Null when no job runs here.
 */
export const lightPromisedIn = (): number | null => running?.runner?.promisedIn() ?? null;

/** Whether light-sync can run in this process (the background jobs are on). */
export const lightSyncHosted = (): boolean => running !== null;

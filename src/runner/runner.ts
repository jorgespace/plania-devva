// PLA-I29: the autonomous runner. A wake of a claude_code agent passes the checks (switches,
// coalescing, cooldown, goal, base branch, plan guard, cap), then starts one supervised
// `claude -p` in a worktree outside every repo. When it exits, its result is read: modelUsage goes
// to report_tokens per model, the turns/session/subtype to heartbeat_runs, the session to agent_sessions.
// Summaries never carry paths, env values, tokens or money.
import { commitHooks, commitInstructions } from "../camino/commits.js";
import { workPatternOf } from "../camino/store.js";
import { FRAMES_ONLY, canvasesRoot } from "../pedidos/frames.js";
import { isLargeStep, resolveMotor, turnsFor } from "./motor.js";
import { execFile } from "node:child_process";
import { projectEnvNames, testEnvNames, testEnvOf } from "./run-env.js";
import { ENV_FILES, parseEnv } from "../maquinas/env.js";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import path from "node:path";
import { resolveClaudeBin } from "../lib/claude-bin.js";
import { defaultRunLogDir, defaultRunTmpDir } from "../lib/run-dirs.js";
import { makeDb, type Db } from "../db/client.js";
import { bus } from "../events.js";
import { ActivityTracker, setRunActivity } from "./activity.js";
import type { Agent, AgentRun, AdapterConfig, RunTrigger, Project } from "../db/schema.js";
import { registerFootprint, releaseFootprint } from "../mcp/footprint.js";
import { SYSTEM_ACTOR, WEB_ACTOR, recordEvent, type Ctx, type Q } from "../mcp/tx.js";
import { reportTokens, type ReportTokensInput } from "../mcp/usage.js";
import { storeOf, readerOf } from "../store/port.js";
import { lt, lte, ne, notNull } from "../store/types.js";
import type { Reader, UnitOfWork } from "../store/types.js";
import { CONSULTA_DENY_RULES, DENY_RULES, PO_DENY_RULES, QA_DENY_RULES, SKETCH_DENY_RULES, TRIAL_DENY_RULES, afterEditHooks, buildKeyRules, denySettings, personalRulesFor, selfRules } from "./deny.js";
import { addSketchCopy, sketchEnvProblem, sketchPathFor, sketchPrompt, sketchResult, sketchRunRules, type SketchAngle } from "./sketch-run.js";
import { SKETCH_OUTPUT_MAX, setSketch, sketchById, sketchStatusOf } from "../sketches/store.js";
import { isSelfProject, liveDatabaseName, liveStorePrefix, selfRunEnv, selfRunProblem, serverRoot } from "../self/plania-self.js";
import { RESERVED_SERVERS, catalogEntry, connectionHook, type McpServerConfig } from "./conexiones.js";
import { runConnections, runModes, sealConnections } from "./conexiones-store.js";
import { issueRunToken, revokeRunToken, sweepRunTokens } from "../auth/run-tokens.js";
import { DELIVERY_HOOK_SCRIPT, deliveryHook, knownSecrets, scrubText } from "../lib/scan/delivery.js";
import { closingLines, heldTurnOf, type HeldTurnInput } from "./held-turns.js";
import { dropVerifyCredit, verifyCreditMs } from "./verify-credit.js";
import { workspaceEnvExtra } from "./verify.js";
import { dropIdleTestDbs, prepareTestDbs } from "./test-db.js";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import { HELD_TURN } from "../state/no-progress.js";
import { appEnvOf } from "../maquinas/machines.js";
import { kitLines, kitRoot, skillVersion, writeKitPlugin, type KitWritten } from "./kit.js";
import { rolePrompt } from "./prompts.js";
import { runActor } from "./run-actor.js";
import { mannerBlock, mannerVersion, resolvedKit } from "./skills.js";
import { lessonBlock, lessonsForRun, recordKnowledge } from "./lessons.js";
import { voiceBlock } from "../brand/voz.js";
import { addTrialCopy, setTrial, trialById, trialIdOfRun, trialKit, trialPathFor, trialPrompt, trialResult, trialScope, trialStatusOf } from "./trial.js";
import { fixedWords, lessonRoomOf } from "./lesson-watch.js";
import { consultaById, consultaPrompt, ideaConsultaPrompt, ideaKeyOfReason } from "../pedidos/consultas.js";
import { marksPrompt, marksRequestOfRun } from "../brand/marks.js";
import { uploadDir } from "../brand/upload.js";
import { ACTIVE_STATUSES, LIVE_STATUSES, activeRunOn, consultaIdOfRun, insertRun, kickQueue, notifyQueue, setQueueKick, sketchIdOfRun, workKeyOf } from "./queue.js";
import { runSession, sessionsOf } from "./run-session.js";
import {
  admissionOrder,
  builderRoom,
  capHold,
  ceilingFull,
  availableMemoryMb,
  bump,
  memoryLoad,
  memoryRoom,
  maxSwapPctOf,
  overloadOf,
  runFootprintMb,
  runShareMb,
  livePidsOn,
  freeDiskGb,
  lockKeysOf,
  planWeight,
  projectLimits,
  readCounters,
  reapLostStarts,
  reapLostWorkers,
  releaseLocks,
  takeLocks,
  workerCapacity,
  workerId,
  type HeldCode,
  type MachineFacts,
} from "./admission.js";
import { areasOverlap, setTask } from "../mcp/writes.js";
import { isShared, sharedAreasOf } from "./touched.js";
import { PREGUNTA_MARK } from "../captures/preguntas.js";
import { tallerDatabase } from "../captures/prueba.js";
import { runEnded } from "./run-end.js";
import { EVENT_SUMMARY, enqueueWake, serviceAgent } from "./events.js";
import { functionDef, functionOf, functionPrompt, offeredTools, planiaToolNames } from "./functions.js";
import { consultaTools, roleTools, withoutDenied } from "./role-tools.js";
import { SKETCH_SLOTS, capacityFacts, capacityHold, agentFacts, agentHold, projectGoal } from "./hold.js";
// PLA-I83-5: the loop in shadow (off unless PLANIA_LOOP=shadow): records loop.diff, starts nothing.
import { loopPass, startLoopTimer } from "./loop/act.js";
import { hostedProjects, remotePortable } from "./remote-hosting.js";

export { projectGoal };
import { asistenteHome } from "./threads.js";
import { qaBriefFor } from "./qa.js";
import { closeQaBriefFor } from "./close-qa.js";
import {
  COMPANY,
  PROMPT_DOCS,
  ROLE_TOOLS,
  lastReading,
  loadSettings,
  planGuardSummary,
  planView,
  readingStale,
  recordReading,
  roleOf,
  writeVia,
  type RunnerRole,
} from "./limits.js";
import {
  childEnv,
  defaultKill,
  defaultProbePid,
  defaultSpawn,
  exitPathOf,
  supervise,
  type DetachedSpawn,
  type ExitInfo,
  type KillFn,
  type ProbePid,
  type SpawnFn,
  type Supervised,
} from "./process.js";
import { attachRun, motorDirOf, runIsLive, startRun } from "./engine/index.js";
import { containerJson, containerUrl, sealedLaunch, sealedStopOf, withClaudeSandbox } from "./sealed-container.js";
import { DEFAULT_START_BRANCH, startBranchOf } from "./start-branch.js";
import { isSignedOut } from "./signed-out.js";
import { noteSignInEnding } from "./sign-in-ending.js";
import { envFailuresOf, raiseEnvCards, type EnvFailureKind } from "./env-failures.js";
import { runToolDirs } from "./run-path.js";
import { REFUSAL_STOP, StreamReader, parseStream, parseUsageText, type PlanWindowReading, type RunResult } from "./stream.js";
import { NO_COUNTS, costOf, minusEarlier, sumTokens, totalOf, type ModelTokens } from "../lib/run-tokens.js";
import { clearPacks, packLines, packsInDiff, packsOf, writePacks } from "./packs.js";
import { earlyBaseOf, stackBaseOf, type StackBase } from "./stack.js";
import { afterStartFailure } from "./start-retry.js";
import { continueSession, continuesLine, keepSession, oneSessionFor, sessionOnReturn, type Continued } from "./one-session.js";
import { checkSkeleton, recordSkeletonBuilt, skeletonForStep, skeletonIdeaOf, skeletonLine, type BuiltSkeleton } from "./skeleton-step.js";
import { velocidadOf } from "./velocidad.js";
import { decideOneBranch, oneBranchOf, placeOf, type OneBranch } from "./one-branch.js";
import { decideStepPlace, markStepPlace, ownFolderLive, ownFoldersKey, ownPlaceOf, type Place, type StepPlacing } from "./parallel-steps.js";
import { cloneModules } from "../lib/clone-modules.js";
import { SHIM as HEAVY_SHIM, dropHeavyWaits, heavyEnv, heavyWaitMs, waitsDir } from "./heavy.js";
import { macWall, planiaPlaces, sealedFolderProblem, sealedKindOf, sealedSignInProblem, wallOf, type SealedKind } from "./sealed.js";
import { planStepFor } from "../mcp/plan-step.js";
import { protocolText } from "../mcp/protocol.js";
import { autoMemoryOff, isolationOf } from "./isolation.js";
import { branchFor, checkBase, inheritedBase, defaultGit, ensureReadCopy, ensureWorktree, readCopyPathFor, repoPathOf, scratchPathFor, worktreePathFor, worktreeRoot, carefulGit, resetGitThrottleForTests, type GitFn } from "./worktree.js";
import { taskImagePaths } from "../pedidos/images.js";
import { carryReferences, markOpened, referenceLines, type ReferenceLine } from "./references.js";
import { personalize } from "../owner.js";
import { languageLine } from "./owner-language.js";
import { storedRunnerToken } from "../install-state.js";
import { defineWords, say } from "../words.js";
import { PO_ENTREGA } from "../../ui/src/lib/po-entrega-words.js";
import { ST } from "../state/status.js";
import { PLAN_UNREACHABLE } from "./loop/model.js";

// PLA-I2-10: the stop reason the owner reads when they stop a run, in the install's language; the Spanish is unchanged.
export const RUNNER_WORDS = defineWords({
  es: { stoppedFromCompany: "detenido desde Compañía" },
  en: { stoppedFromCompany: "stopped from Company" },
});

export type ReadyWork = {
  project: string;
  key: string;
  title: string;
  priority: string | null;
  workType: string | null;
  ownerAgent: string | null;
};

export type RunnerDeps = {
  // PLA-I2-9: the running server's own checkout, to tell a run of Plania itself (src/self/plania-self.ts). Tests set it.
  serverRoot?: string;
  // PLA-257: the other Plania places a sealed run's wall denies; tests set it (planiaPlaces reads this Mac).
  planiaPlaces?: typeof planiaPlaces;
  spawn?: SpawnFn;
  kill?: KillFn;
  git?: GitFn;
  // PLA-I108-5: runs the project's checks on the early skeleton's last commit (the shell by default). Tests set it.
  verifyExec?: Exec;
  probePid?: ProbePid;
  // Runs the free `claude -p /usage` and returns its result text, or null.
  probeUsage?: () => Promise<string | null>;
  reportTokens?: (db: Db, input: ReportTokensInput, ctx: Ctx) => Promise<unknown>;
  // PLA-I96-4: the clock the resume decision reads (tests move it); the real time when unset.
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  logDir?: string;
  tmpDir?: string;
  worktreeRoot?: string;
  graceMs?: number;
  timeoutMs?: number;
  liveFlushMs?: number;
  // false skips register_footprint for created worktrees (tests without a machine row).
  footprints?: boolean;
  // PLA-I60-2: free memory and disk (tests pass fixed numbers).
  machine?: () => Promise<MachineFacts> | MachineFacts;
  // PLA-I82-25: a build's test variables (tests pass a fake project env).
  testEnv?: (project: Project, cwd: string) => Record<string, string>;
  // PLA-I100-3: the folders appended to a run's PATH (tests pass fixed ones).
  toolDirs?: (env: NodeJS.ProcessEnv, cwd: string) => string[];
  // PLA-I60-3: start runs through wrapper.mjs (default when spawn is not injected), and how to spawn it.
  detached?: boolean;
  spawnDetached?: DetachedSpawn;
  pollMs?: number;
  probeWrapper?: (pid: number, runId: string) => Promise<boolean>;
};

export type WakeOutcome =
  | { kind: "started"; runId: string; summary: string; taskKey: string | null }
  | { kind: "queued"; runId: string; summary: string; taskKey: string | null }
  | { kind: "coalesced"; summary: string }
  // recorded: the runner already wrote the heartbeat_runs row.
  | { kind: "skipped" | "fail"; summary: string; taskKey: string | null; recorded?: boolean };

type LiveRun = { runId: string; agentId: string; projectId: string; role: string; proc: Supervised; finished: Promise<void>; stopReason: string | null };

const live = new Map<string, LiveRun>();
let lastProbeAt = 0;
const PROBE_EVERY_MS = 5 * 60_000;
const MINUTE = 60_000;
const DONE_STATUSES: string[] = [ST.merged, ST.released, ST.done, ST.wontDo];
export const RUNNER_ADAPTER = "claude_code" as const;

// Serializes the checks and the start so two wakes never both take the last slot.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

// A company row written in the background (a reservation, a stop asked for a run another worker supervises): a
// write of its own that never fails its caller, also when no store is open.
const backgroundWrite = (fn: (uow: UnitOfWork) => Promise<unknown>): void => {
  void Promise.resolve()
    .then(() => storeOf(makeDb().db).write(COMPANY, {}, fn))
    .catch(() => undefined);
};

// PLA-I41-3: a slot reservation (the Morning brief). While it is up, wakes queue instead of starting,
// drainQueue starts nothing and the heartbeat wakes no one; live runs are never stopped.
let reservation: { label: string; since: Date } | null = null;

// True when this call took the reservation; false when one is already up (its holder releases it).
// PLA-I60-2: the reservation holds one slot of the ceiling (not the whole runner). It is also written to
// runner_reservations so admission in another process counts it; this process counts its own at once.
export function reserveSlot(label: string): boolean {
  if (reservation) return false;
  reservation = { label: label.slice(0, 80), since: new Date() };
  const holder = `${workerId()}:${reservation.since.getTime()}`;
  reservationHolder = holder;
  const row = { label: reservation.label, slots: 1, holder, expiresAt: new Date(Date.now() + 3 * 60 * MINUTE) };
  void queueReservationWrite(() => storeOf(makeDb().db).write(COMPANY, {}, (uow) => uow.insert("runnerReservations", row)));
  return true;
}

// PLA-202: the row's insert and delete were fire-and-forget on separate pool clients. A drain right after a release
// could still read the row (reserved 1, so a ceiling of 1 admitted nothing), and a slow insert could land after its
// delete and hold a slot for 3 hours. The writes now run one after another, and admission waits for them.
let reservationWrites: Promise<void> = Promise.resolve();
function queueReservationWrite(write: () => Promise<unknown>): Promise<void> {
  reservationWrites = reservationWrites.then(write).then(
    () => undefined,
    () => undefined,
  );
  return reservationWrites;
}

let reservationHolder: string | null = null;
// Resolves once the row is gone; callers may ignore it, since admission waits for pending reservation writes.
export function releaseReservation(): Promise<void> {
  reservation = null;
  const holder = reservationHolder;
  reservationHolder = null;
  if (!holder) return reservationWrites;
  return queueReservationWrite(() => storeOf(makeDb().db).write(COMPANY, {}, (uow) => uow.delete("runnerReservations", { holder })));
}

export const slotReservation = (): { label: string; since: Date } | null => (reservation ? { ...reservation } : null);

// Resolves once every wake or drain already inside the serial chain has finished, so a run started
// by one of them shows in liveRuns() before the caller looks.
export const settleRunner = (): Promise<void> => serial(async () => undefined);

export const liveRuns = (): { runId: string; agentId: string; projectId: string; role: string }[] =>
  [...live.values()].map(({ runId, agentId, projectId, role }) => ({ runId, agentId, projectId, role }));

// Tests: resolves once the run's process exited and its result is stored.
export async function waitForRun(runId: string): Promise<void> {
  await live.get(runId)?.finished;
}

export async function waitForAllRuns(): Promise<void> {
  await Promise.all([...live.values()].map((run) => run.finished));
}

// PLA-348: the folder and branch the early skeleton's checks are running on (lock key → when the mark lapses). The
// skeleton's run has ended and let go of its locks, and the checks take minutes in its folder: since the build order
// no longer waits for the skeleton, step 1 could be admitted meanwhile and take that folder from under the commands,
// and a pass could be kept for a tree step 1 was already editing. Admission holds a run that needs one of these keys
// until the checks end. In memory: the checks run in this process and end with it. The deadline is for a path that
// throws before the mark is taken off.
const skeletonChecks = new Map<string, number>();
const SKELETON_CHECKS_MAX_MS = 30 * MINUTE;
function checksRunOn(key: string, now = Date.now()): boolean {
  const until = skeletonChecks.get(key);
  if (until == null) return false;
  if (until > now) return true;
  skeletonChecks.delete(key);
  return false;
}

export function resetRunnerForTests(): void {
  skeletonChecks.clear();
  live.clear();
  reservation = null;
  lastProbeAt = 0;
  chain = Promise.resolve();
  repoChains.clear();
  resetGitThrottleForTests();
}

const home = (env: NodeJS.ProcessEnv) => env.HOME || homedir();
// PLA-I2-4: the system's own places (src/lib/run-dirs.ts): ~/Library/Logs on macOS, the XDG dirs on Linux.
const logDirOf = (deps: RunnerDeps, env: NodeJS.ProcessEnv) => deps.logDir ?? defaultRunLogDir(env);
const tmpDirOf = (deps: RunnerDeps) => deps.tmpDir ?? defaultRunTmpDir(deps.env ?? process.env);
const rootOf = (deps: RunnerDeps, env: NodeJS.ProcessEnv) => deps.worktreeRoot ?? worktreeRoot(env);
// NEWPROJ-4: exported for the readiness list (./readiness.ts), which looks for the same binary without running it.
// PLA-I2-4: the rule itself is shared with the brief and the machine check (src/lib/claude-bin.ts): the adapter's
// variable, CLAUDE_CODE_BIN, ~/.local/bin/claude, then claude on PATH.
export function claudeCommand(config: AdapterConfig | null, env: NodeJS.ProcessEnv): string {
  return resolveClaudeBin(env, { commandEnv: config?.command_env });
}

const sysCtx = (tool: string): Ctx => ({ actor: { ...SYSTEM_ACTOR, machine: hostname() }, system: true, tool });

// A run's rows change in a serialized store write under the run's project: the write the handle is already in
// (admission), else one of their own.
const runWrite = <T>(q: Q, run: Pick<AgentRun, "projectId">, fn: (uow: UnitOfWork) => Promise<T>): Promise<T> => writeVia(q, fn, run.projectId);

// ---- Context the checks read

export type WakeContext = {
  agent: Agent;
  role: RunnerRole | null;
  project: Project | null;
  task: ReadyWork | null;
  taskRow: { id?: string | null; branch: string | null; base: string | null } | null;
};

// PLA-I32-5: an agent's project is its team's (project_id); Asistente's is its home project (where its runs
// are recorded). Rows from before 0041: a capability that names a project, else po-<project>.
async function projectOfAgent(db: Q, agent: Agent): Promise<Project | null> {
  const r = readerOf(db);
  if (agent.projectId) return (await r.get("projects", { id: agent.projectId })) ?? null;
  if (roleOf(agent) === "asistente") return asistenteHome(db, process.env);
  const names = [...agent.capabilities, ...(agent.slug.startsWith("po-") ? [agent.slug.slice(3)] : [])];
  if (names.length === 0) return null;
  const [row] = await r.find("projects", { slug: names }, { orderBy: [{ column: "slug" }], limit: 1 });
  return row ?? null;
}

// The ticket's branch, and its base: its own, else its initiative's.
async function taskBranchInfo(db: Q, projectId: string, key: string): Promise<{ id: string | null; branch: string | null; base: string | null }> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId, key });
  if (!t) return { id: null, branch: null, base: null };
  const parent = t.parentId ? await r.get("tasks", { id: t.parentId }) : undefined;
  // PLA-213 (guided test 4): an initiative made without a base got «main» by default, and every step under it failed
  // «base not allowed» before it started, with nothing to tell the owner. A protected base a step only inherits is
  // that old default: the step starts from the project's start branch. A base set on the step itself still counts.
  // PLA-I89-2: the same rule create_task/set_task check an initiative's base against (worktree.ts).
  return { id: t.id, branch: t.branch, base: t.baseBranch ?? inheritedBase(parent?.baseBranch) };
}

// PLA-89: Research and Artist are woken for an idea's stage (research, design). A wake queued for a stage the idea
// has left (it moved on, or went back) ends without a run: on MIA-IDEA4 (guided test PLA-86) two such wakes would
// have redone Research and Design after the idea had reached Plan. Returns the stage it is on now, or null to run.
const STAGE_OF_ROLE: Partial<Record<RunnerRole, string>> = { research: "research", artist: "design" };
/**
 * PLA-I88-5: the stage a queued stage wake is stale at, or null when it runs. «Traer los marcos» wakes Artist on an
 * idea long past design on purpose (it only uploads the old canvas's frames), so a frames-only wake always runs.
 */
export function staleStageWake(role: RunnerRole | null, kind: string | undefined, stage: string | null | undefined, reason: string | null | undefined): string | null {
  if (role === "artist" && reason?.startsWith(FRAMES_ONLY)) return null;
  return stageMovedOn(role, kind, stage);
}

export function stageMovedOn(role: RunnerRole | null, kind: string | null | undefined, stage: string | null | undefined): string | null {
  const want = role ? STAGE_OF_ROLE[role] : undefined;
  if (!want || kind !== "idea" || !stage) return null;
  return stage === want ? null : stage;
}
async function ideaStageOf(db: Q, projectId: string, key: string): Promise<{ kind: string; stage: string | null } | null> {
  const t = await readerOf(db).get("tasks", { projectId, key });
  return t ? { kind: t.kind, stage: t.stage } : null;
}

async function loadContext(db: Q, agent: Agent, task: ReadyWork | null): Promise<WakeContext> {
  const role = roleOf(agent);
  let project: Project | null = null;
  if (task) project = (await readerOf(db).get("projects", { slug: task.project })) ?? null;
  else project = await projectOfAgent(db, agent);
  const taskRow = task && project ? await taskBranchInfo(db, project.id, task.key) : null;
  return { agent, role, project: project ?? null, task, taskRow };
}

// ---- Checks

type Preflight = { ok: true } | { ok: false; kind: "skipped" | "fail" | "cap"; summary: string };

async function probeIfUnknown(db: Db, deps: RunnerDeps, now: Date): Promise<void> {
  if (Date.now() - lastProbeAt < PROBE_EVERY_MS) return;
  lastProbeAt = Date.now();
  const probe = deps.probeUsage ?? defaultProbeUsage(deps.env ?? process.env);
  const text = await probe().catch(() => null);
  const reading = text ? parseUsageText(text) : null;
  if (reading) await recordReading(db, { ...reading, source: "usage_probe", at: now });
}

// PLA-I40-2: skipRest and pastGuard are the owner's "start now" from the screen, for one run: the rest between
// runs is not counted, and the plan guard reads as with the override on. Every other check stands.
// noCap (PLA-I60-2): admission checks the plan and the caps itself, inside its write.
async function preflight(db: Q, ctx: WakeContext, now: Date, deps: RunnerDeps, opts: { fromQueue?: string; skipRest?: boolean; pastGuard?: boolean; consulta?: boolean; trial?: boolean; marks?: boolean; sketch?: boolean; trigger?: RunTrigger; noCap?: boolean } = {}): Promise<Preflight> {
  const settings = await loadSettings(db);
  const { agent, role, project, task } = ctx;
  if (!project) return { ok: false, kind: "skipped", summary: "skipped: no project" };
  // PLA-I40-1: the switches, the rest and the goal are one verdict (hold.ts), the same one the screen reads.
  const facts = role || settings.companyPaused ? await agentFacts(db, { agent, role, project, settings, now }) : null;
  // PLA-I57-1: the owner's question is answered between runs, and needs no project goal.
  // PLA-I60-4: the rest paces only the agent's own periodic wakes (trigger cadence). Events, the owner's asks,
  // questions, retries, QA and the brief never wait for it.
  const rests = (opts.trigger ?? "cadence") === "cadence" && !opts.skipRest && !opts.consulta;
  const own = facts ? agentHold(rests ? facts : { ...facts, cooldownMinutes: 0 }) : null;
  if (own?.scope === "company") return { ok: false, kind: "skipped", summary: "skipped: company paused" };
  if (!role) return { ok: false, kind: "skipped", summary: "skipped: no runner role" };
  if (own?.code === "paused") return { ok: false, kind: "skipped", summary: `skipped: project ${project.slug} paused` };
  if (own?.code === "rest") return { ok: false, kind: "skipped", summary: "skipped: cooldown" };
  // PLA-I67-6: a skill trial is the owner's own ask, about a delivery already made: no goal and no ticket needed.
  // PLA-118: logo marks (Artist, «[marcas <id>]») are the owner's own ask too: no ticket and no goal needed.
  if (own?.code === "no_goal" && !opts.consulta && !opts.trial && !opts.marks) return { ok: false, kind: "skipped", summary: "skipped: no goal" };
  // PLA-I86-3: a sketch run is the owner's ask for one idea, with no ticket of its own.
  // PLA-I102-4: a question (consulta) needs no ticket either, whoever's seat answers it (Research's, about an idea).
  if (!task && role !== "product-owner" && role !== "asistente" && !opts.trial && !opts.marks && !opts.sketch && !opts.consulta) return { ok: false, kind: "skipped", summary: "no ready work" };

  if (task) {
    // PLA-I2-5: the project's start branch is the only base (settings.start_branch, never a protected one).
    const start = startBranchOf(project.settings);
    // PLA-I99-10: a step of an initiative on one branch is checked on that branch.
    const one = ctx.taskRow?.id ? await oneBranchOf(db, ctx.taskRow.id) : null;
    const base = checkBase(one?.branch ?? ctx.taskRow?.branch ?? branchFor(task.key, await workPatternOf(db, project.id)), ctx.taskRow?.base ?? null, start);
    if (!base.ok) return { ok: false, kind: "fail", summary: "fail: base not allowed" };
  }

  if (opts.noCap) return { ok: true };
  const guard = opts.pastGuard ? { ...settings, guardOverride: true } : settings;
  // PLA-50: a question counts against its own lane, not the general cap.
  const lane = opts.consulta ? "consulta" : opts.sketch ? "sketch" : "work";
  let capacity = await capacityFacts(db, guard, now, lane);
  if (capacity.plan.state === "unknown") {
    await probeIfUnknown(db as Db, deps, now);
    capacity = await capacityFacts(db, guard, now, lane);
  }
  const full = capacityHold(capacity);
  if (full?.code === "usage") return { ok: false, kind: "skipped", summary: planGuardSummary(capacity.plan) };
  // PLA-I41-3: while the Morning brief holds the slot, a wake queues and the queue waits.
  if (reservation) return { ok: false, kind: "cap", summary: opts.fromQueue ? "queued" : `queued: slot reserved (${reservation.label})` };
  if (full?.code === "slot") return { ok: false, kind: "cap", summary: opts.fromQueue ? "queued" : "queued: cap reached" };
  return { ok: true };
}

// ---- Wake

function outcomeOf(r: AdmitResult, runId: string, taskKey: string | null): WakeOutcome {
  const o = r.outcomes.get(runId);
  if (!o) return { kind: "queued", runId, summary: "queued", taskKey };
  if (o.kind === "started") return o.outcome;
  if (o.kind === "held") return { kind: "queued", runId, summary: o.summary, taskKey };
  return { kind: o.status, summary: o.summary, taskKey, recorded: true };
}

export async function wakeClaude(
  db: Db,
  input: { agent: Agent; task: ReadyWork | null; now: Date; trigger?: RunTrigger },
  deps: RunnerDeps = {},
): Promise<WakeOutcome> {
  return serial(async () => {
    const ctx = await loadContext(db, input.agent, input.task);
    const taskKey = input.task?.key ?? null;
    // Coalescing (PLA-I60-1): a wake for work this agent already has queued or live writes nothing.
    if (ctx.project && (await activeRunOn(db, input.agent.id, ctx.project.id, workKeyOf(taskKey)))) return { kind: "coalesced", summary: "coalesced" };

    const pre = await preflight(db, ctx, input.now, deps, { trigger: input.trigger ?? "cadence" });
    if (!pre.ok && pre.kind !== "cap") return { kind: pre.kind, summary: pre.summary, taskKey };
    const settings = await loadSettings(db);
    const out = await insertRun(db, {
      agent: input.agent,
      project: ctx.project!,
      role: ctx.role!,
      taskKey,
      trigger: input.trigger ?? "cadence",
      summary: pre.ok ? "starting" : pre.summary,
      queuedAt: input.now,
      reserveTokens: settings.reserveTokens,
    });
    if (out.kind === "coalesced") return { kind: "coalesced", summary: "coalesced" };
    // PLA-I60-2: it starts through admission like every run (caps, lock keys, plan projection).
    return outcomeOf(await admit(db, input.now, deps, { only: out.run.id }), out.run.id, taskKey);
  });
}

// PLA-I67-6: the owner's «Probar». The trial's run is queued and admitted like any run (caps, plan guard); the
// trial row follows it (queued while it waits, skipped or failed when it cannot start).
export async function startTrial(db: Db, input: { agent: Agent; trialId: string; now: Date }, deps: RunnerDeps = {}): Promise<WakeOutcome> {
  return serial(async () => {
    const trial = await trialById(db, input.trialId);
    if (!trial) return { kind: "fail", summary: "fail: no such trial", taskKey: null };
    const project = (await readerOf(db).get("projects", { id: trial.projectId })) ?? null;
    const role = roleOf(input.agent);
    if (!project || !role) {
      await setTrial(db, trial.id, { status: "skipped", summary: "skipped: no runner role", finishedAt: input.now });
      return { kind: "skipped", summary: "skipped: no runner role", taskKey: null };
    }
    const settings = await loadSettings(db);
    const out = await insertRun(db, { agent: input.agent, project, role, taskKey: null, trialId: trial.id, trigger: "trial", summary: "starting", queuedAt: input.now, reserveTokens: settings.reserveTokens });
    if (out.kind === "coalesced") return { kind: "coalesced", summary: "coalesced" };
    await setTrial(db, trial.id, { runId: out.run.id });
    const outcome = outcomeOf(await admit(db, input.now, deps, { only: out.run.id }), out.run.id, null);
    if (outcome.kind === "queued") await setTrial(db, trial.id, { status: "queued", summary: outcome.summary });
    return outcome;
  });
}

// PLA-I40-2: the owner's "Que empiece ya". Starts this agent's queued run now, or, with none queued, one run on
// the Ready work given. The rest between runs is skipped for this run only (nothing is stored, so the next run
// waits its full rest); pastGuard also lets it past the plan guard. The switches, the goal, the base branch and
// the cap all stand: with every slot taken the run stays queued and takes the next one.
export type ForcedStart =
  | { kind: "started" | "queued"; runId: string; taskKey: string | null; summary: string }
  | { kind: "busy" | "idle" }
  | { kind: "held" | "fail"; summary: string };

export async function startNow(
  db: Db,
  input: { agent: Agent; task: ReadyWork | null; pastGuard?: boolean; now: Date; reason?: string },
  deps: RunnerDeps = {},
): Promise<ForcedStart> {
  return serial(async () => {
    // PLA-I60-1: an agent may have several runs, one per work item. With a task given, that task's run is the one;
    // without, the oldest queued run.
    const r = readerOf(db);
    const mine = await r.find("agentRuns", { agentId: input.agent.id, status: [...ACTIVE_STATUSES] }, { orderBy: [{ column: "queuedAt" }] });
    const onTask = input.task ? mine.filter((x) => x.workKey === workKeyOf(input.task!.key)) : mine;
    if (input.task ? onTask.some((x) => x.status !== "queued") : mine.length > 0 && mine.every((x) => x.status !== "queued")) return { kind: "busy" };
    const queued = onTask.find((x) => x.status === "queued") ?? null;
    if (!queued && !input.task) return { kind: "idle" };
    const task = queued ? (queued.taskKey ? await readyWorkOf(db, queued.projectId, queued.taskKey) : null) : input.task;
    const ctx = await loadContext(db, input.agent, task);
    if (!ctx.project && queued) ctx.project = (await r.get("projects", { id: queued.projectId })) ?? null;
    const marksRun = !task && ctx.role === "artist" && queued?.lane === "work" && !!ctx.project && !!marksRequestOfRun(ctx.project.slug, queued.reason);
    const pre = await preflight(db, ctx, input.now, deps, { skipRest: true, pastGuard: input.pastGuard, consulta: queued?.lane === "consulta", sketch: queued?.lane === "sketch", marks: marksRun });
    if (!pre.ok && pre.kind !== "cap") return { kind: "held", summary: pre.summary };
    let run = queued;
    if (!run) {
      const out = await insertRun(db, {
        agent: input.agent,
        project: ctx.project!,
        role: ctx.role!,
        taskKey: task?.key ?? null,
        trigger: "owner",
        // PLA-I49-5: the reason goes to the prompt; the summary is display text.
        reason: input.reason ?? null,
        summary: input.reason ? `${EVENT_SUMMARY} ${input.reason}` : pre.ok ? "starting" : "queued: cap reached",
        queuedAt: input.now,
        reserveTokens: (await loadSettings(db)).reserveTokens,
      });
      if (out.kind === "coalesced") return { kind: "busy" };
      run = out.run;
    }
    const admitted = outcomeOf(await admit(db, input.now, deps, { only: run.id, skipRest: true, pastGuard: input.pastGuard }), run.id, run.taskKey);
    if (admitted.kind === "queued") return { kind: "queued", runId: run.id, taskKey: run.taskKey, summary: admitted.summary };
    if (admitted.kind !== "started") return { kind: "fail", summary: admitted.summary };
    const out = admitted;
    const forced = run;
    await runWrite(db, { projectId: ctx.project!.id }, (uow) =>
      uow.insert("events", {
        projectId: ctx.project!.id,
        taskKey: forced.taskKey,
        type: "wake.forced",
        actor: WEB_ACTOR,
        payload: { agent: input.agent.slug, role: ctx.role, run_id: forced.id, past_guard: !!input.pastGuard },
      }),
    );
    return { kind: "started", runId: run.id, taskKey: run.taskKey, summary: out.summary };
  });
}

// PLA-18: would a wake of this agent on this ticket start now? The same checks the queue runs. A full cap
// and an agent inside its cooldown count as yes: a queued event wake waits for those instead of being dropped.
export async function canStart(db: Db, agent: Agent, projectId: string, taskKey: string, now: Date, deps: RunnerDeps = {}): Promise<{ ok: boolean; summary: string }> {
  const task = await readyWorkOf(db, projectId, taskKey);
  if (!task) return { ok: false, summary: "skipped: no such ticket" };
  const pre = await preflight(db, await loadContext(db, agent, task), now, deps, { trigger: "retry" });
  if (pre.ok) return { ok: true, summary: "" };
  return { ok: pre.kind === "cap" || pre.summary === "skipped: cooldown", summary: pre.summary };
}

// ---- Admission (PLA-I60-2)
//
// Queued runs start here, from any process: one serialized store write decides which runs start (status starting,
// their lock keys taken, worker and lease set); the processes spawn after it commits. Checks, in order: the run's own
// verdict (switches, goal, base branch, the rest for cadence runs), the company ceiling minus reserved slots, this
// worker's capacity and the machine's free memory and disk, the start rate, the plan guard (a stopped plan ends the run
// as before; a projection that would cross the guard holds it), the project's lane cap, the agent's cap, the lock keys,
// and overlapping areas for code runs. A run that waits keeps a held_code the screen reads. `only` admits one run (a
// wake or the owner's «Que empiece ya»); skipRest and pastGuard apply to it alone.
// PLA-I60-8: remote, admission on behalf of a worker on another machine (POST /api/runner/admit). It takes only runs of
// the projects that worker hosts and can run there (remotePortable), counts that worker's capacity and the memory it
// reported, and starts nothing here: the admitted rows come back in `admitted` for the worker to launch.
export type RemoteAdmit = { id: string; capacity: number; projectIds: string[]; machine: MachineFacts };
// again (PLA-291): a follow-up pass of one admit, after a pass that reached its start cap; the loop already ran.
export type AdmitOptions = { only?: string; skipRest?: boolean; pastGuard?: boolean; remote?: RemoteAdmit; again?: boolean };
export type AdmitResult = {
  // How long the admission write ran (the load test's number); with several passes, the longest.
  txMs?: number;
  // How long it waited in the store's write queue for other writes to finish, all passes together.
  waitMs?: number;
  // PLA-291: how many store writes this admit took (one per ADMIT_BATCH starts).
  passes?: number;
  started: number;
  dropped: number;
  // PLA-291: the pass stopped at its start cap (ADMIT_BATCH) with runs it had not read yet: admit runs another.
  more?: boolean;
  outcomes: Map<string, { kind: "started"; outcome: WakeOutcome } | { kind: "held"; code: HeldCode; summary: string } | { kind: "ended"; status: "skipped" | "fail"; summary: string }>;
  // PLA-I60-8: with opts.remote, the runs admitted for that worker (status starting, its worker id, locks taken).
  admitted?: { run: AgentRun; ctx: WakeContext }[];
};

const HOLD_SUMMARY: Record<HeldCode, string> = {
  project_cap: "queued: project cap reached",
  agent_cap: "queued: agent cap reached",
  ceiling: "queued: cap reached",
  machine: "queued: machine is low on memory or disk",
  start_rate: "queued: start rate",
  plan: "queued: plan projection over the guard",
  rest: "queued: cooldown",
  lock: "queued: same branch or ticket is busy",
  areas: "queued: same files are busy",
  seat_paused: "queued: the owner paused this seat",
};

// Queue order: questions first, then the owner's own asks, then the ticket's priority (none last), then the oldest.
const PRIORITY_ORDER = ["P0", "P1", "P2", "P3"];
const priorityRank = (p: string | null): number => {
  const i = PRIORITY_ORDER.indexOf(p ?? "");
  return i === -1 ? 9 : i + 1;
};

// PLA-291: how many runs one admission write starts. Each start reads and writes about fifteen rows in it; a pass
// that started 70 runs held the lock for most of a second while every other admitter waited. A pass
// that reaches the cap commits and says so (more), and admit runs another at once, so one admit still starts the whole
// burst, in short writes. «Que empiece ya» (only) and a remote worker's admit are not capped: the first starts
// one run, the second as many as the worker asked for.
export const ADMIT_BATCH = 3;
const admitBatchOf = (env: NodeJS.ProcessEnv): number => {
  const n = Number(env.PLANIA_ADMIT_BATCH);
  return Number.isInteger(n) && n > 0 ? n : ADMIT_BATCH;
};

async function machineFacts(db: Db, deps: RunnerDeps, env: NodeJS.ProcessEnv): Promise<MachineFacts> {
  if (deps.machine) return deps.machine();
  // Tests turn the real memory and disk reading off (helpers.ts); a test that needs it passes deps.machine.
  if (process.env.PLANIA_MACHINE_CHECK === "0") return { freeMb: Number.POSITIVE_INFINITY, freeDiskGb: Number.POSITIVE_INFINITY };
  // PLA-I82-1 follow-up: a run's share is what this worker's live runs take now.
  const pids = await livePidsOn(db, workerId(env));
  const runMb = await runFootprintMb(pids);
  // PLA-I92-6: swap in use and memory pressure too.
  return { freeMb: await availableMemoryMb(), freeDiskGb: await freeDiskGb(rootOf(deps, env)), ...(runMb ? { runMb } : {}), ...(await memoryLoad()) };
}

export async function admit(db: Db, now: Date, deps: RunnerDeps = {}, opts: AdmitOptions = {}): Promise<AdmitResult> {
  // PLA-291: passes of at most ADMIT_BATCH starts each, until one does not reach the cap. Only the first runs the loop.
  const result = await admitPass(db, now, deps, opts);
  result.passes = 1;
  for (let pass = 1; result.more && pass < 1000; pass++) {
    const r = await admitPass(db, new Date(), deps, { ...opts, again: true });
    result.started += r.started;
    result.dropped += r.dropped;
    for (const [id, o] of r.outcomes) result.outcomes.set(id, o);
    if (r.admitted) result.admitted = [...(result.admitted ?? []), ...r.admitted];
    result.txMs = Math.max(result.txMs ?? 0, r.txMs ?? 0);
    result.waitMs = (result.waitMs ?? 0) + (r.waitMs ?? 0);
    result.more = r.more;
    result.passes += 1;
  }
  return result;
}

async function admitPass(db: Db, now: Date, deps: RunnerDeps, opts: AdmitOptions): Promise<AdmitResult> {
  const env = deps.env ?? process.env;
  const result: AdmitResult = { started: 0, dropped: 0, outcomes: new Map() };
  // PLA-202: a reservation taken or released in this process is in runner_reservations before the counters read it.
  await reservationWrites;
  // PLA-I85-1: one loop pass before admission's own write, outside it (it takes the global write lock for each run it
  // queues), so what the plan wants is queued before admission takes runs. Never for «Que empiece ya» (only), which
  // must not pay for a pass. Errors never reach admission.
  // PLA-I60-8: nor for a remote worker's call; the server's own admission loop runs it.
  const remote = opts.remote ?? null;
  if (!opts.only && !remote && !opts.again) await loopPass(db, now, { env, source: "admission" }).catch(() => undefined);
  const settings = await loadSettings(db);
  // The free /usage probe runs outside the write.
  // PLA-144: probe whenever the last reading is stale, also with the override on (state "ok" there), so the screen's
  // meter gets a fresh figure without waiting for a run to start.
  if (readingStale(await lastReading(db), now)) await probeIfUnknown(db, deps, now);
  const machine = remote ? remote.machine : await machineFacts(db, deps, env);
  const worker = remote ? remote.id : workerId(env);
  const capacity = remote ? remote.capacity : workerCapacity(env);
  const minFreeMb = env.PLANIA_MIN_FREE_MB !== undefined ? Number(env.PLANIA_MIN_FREE_MB) : settings.minFreeMb;
  const maxSwapPct = maxSwapPctOf(env);
  const root = rootOf(deps, env);

  type Admitted = { run: AgentRun; ctx: WakeContext };
  type Decided = { admitted: Admitted[]; outcomes: AdmitResult["outcomes"]; dropped: number; more: boolean };
  const txStart = performance.now();
  let lockedAt = txStart;
  // On main this was one transaction under an advisory lock. Here it is one serialized store write: every count,
  // check and lock key it reads cannot change before it writes. After a commit conflict the store runs it again, so
  // it starts from nothing each time and its result is used only once it committed.
  const decided = await storeOf(db).write(COMPANY, {}, async (uow): Promise<Decided> => {
    lockedAt = performance.now();
    const tx = uow.sql;
    const outcomes: AdmitResult["outcomes"] = new Map();
    let dropped = 0;
    let more = false;
    await reapLostStarts(tx, now);
    await reapLostWorkers(tx, worker, now);
    await uow.delete("runnerReservations", { expiresAt: lte(now) });
    const c = await readCounters(tx, now, reservation ? 1 : 0);
    // PLA-I82-1 follow-up: runs this pass started have not taken their memory yet; each counts its share.
    let startedHere = 0;
    const reading = await lastReading(tx);

    // Queued runs (one, with `only`) whose not_before has passed, of a project that exists, with their ticket's
    // priority; at most 1000, in queue order.
    const projectById = new Map((await uow.find("projects")).map((p) => [p.id, p]));
    const waiting = (await uow.find("agentRuns", opts.only ? { status: "queued", id: opts.only } : { status: "queued" })).filter(
      (run) => projectById.has(run.projectId) && (!remote || remote.projectIds.includes(run.projectId)) && (!run.notBefore || run.notBefore.getTime() <= now.getTime()),
    );
    const keyed = waiting.filter((run) => run.taskKey !== null);
    const taskByKey = new Map(
      (keyed.length ? await uow.find("tasks", { projectId: [...new Set(keyed.map((run) => run.projectId))], key: [...new Set(keyed.map((run) => run.taskKey!))] }) : []).map((t) => [`${t.projectId}:${t.key}`, t]),
    );
    const inOrder = waiting
      .map((run) => ({ run, priority: run.taskKey ? (taskByKey.get(`${run.projectId}:${run.taskKey}`)?.priority ?? null) : null, slug: projectById.get(run.projectId)!.slug }))
      .sort(
        (a, b) =>
          Number(b.run.lane === "consulta") - Number(a.run.lane === "consulta") ||
          Number(b.run.trigger === "owner") - Number(a.run.trigger === "owner") ||
          priorityRank(a.priority) - priorityRank(b.priority) ||
          a.run.queuedAt.getTime() - b.run.queuedAt.getTime(),
      )
      .slice(0, 1000);
    // PLA-I60-8: a run a remote worker can take on a project it hosts is that worker's; this process leaves it
    // queued. A remote worker takes only those. Anything else of a hosted project (a sketch, a trial, QA, a
    // sealed run) stays here.
    const hosted = await hostedProjects(tx, worker, now);
    const queued =
      !remote && hosted.size === 0
        ? inOrder
        : inOrder.filter(({ run }) => {
            const portable = remotePortable(run, projectById.get(run.projectId)!);
            return remote ? portable : !(hosted.has(run.projectId) && portable);
          });
    // Round-robin over projects, starting after the one admitted last, so a busy project never starves the others.
    const rr = await uow.get("machineState", { key: "runner.rr" });
    const lastProject = (rr?.value as { project?: string } | undefined)?.project ?? "";
    // PLA-I98-9: the order is admissionOrder's (admission.ts), the one the loop's simulation plays. The query's own order
    // and not_before filter only choose which 1000 rows it reads.
    const ordered = admissionOrder(
      queued,
      (q) => ({ projectId: q.run.projectId, project: q.slug, lane: q.run.lane, trigger: q.run.trigger, priority: q.priority ?? null, queuedAt: q.run.queuedAt.getTime(), notBefore: q.run.notBefore ? q.run.notBefore.getTime() : null }),
      now.getTime(),
      lastProject,
    );

    const out: Admitted[] = [];
    // PLA-291: a hold's write waits for the end of the pass, then each held run is
    // written once, with the last reason this pass gave it.
    const heldWrites = new Map<string, { code: HeldCode; detail: Record<string, unknown> }>();
    const hold = async (run: AgentRun, code: HeldCode, detail: Record<string, unknown>) => {
      outcomes.set(run.id, { kind: "held", code, summary: HOLD_SUMMARY[code] });
      // Written when the reason changes (the numbers in it move every pass; the screen reads live counts anyway).
      // PLA-58: an areas hold names the ticket and files, so a different one is written too.
      const moved = run.heldCode !== code || (code === "areas" && JSON.stringify(run.heldDetail ?? {}) !== JSON.stringify(detail));
      if (moved) heldWrites.set(run.id, { code, detail });
    };
    // lane: only that lane's runs, or a test (PLA-292: every lane but the question one).
    const holdRest = async (from: number, code: HeldCode, detail: Record<string, unknown>, lane?: string | ((lane: string) => boolean)) => {
      const inLane = (l: string) => (lane === undefined ? true : typeof lane === "string" ? l === lane : lane(l));
      const rest = ordered.slice(from).filter((q) => inLane(q.run.lane) && !outcomes.has(q.run.id));
      for (const q of rest) outcomes.set(q.run.id, { kind: "held", code, summary: HOLD_SUMMARY[code] });
      // PLA-I92-6: a machine hold that turns into an overload one (or back) is written too: the screen says which.
      const ids = rest.filter((q) => q.run.heldCode !== code || (code === "machine" && (q.run.heldDetail as { overload?: string } | null)?.overload !== detail.overload)).map((q) => q.run.id);
      if (ids.length) await uow.update("agentRuns", { id: ids }, { heldCode: code, heldDetail: detail });
    };
    const stopped = new Set<string>(); // lanes a plan projection stopped
    let lastAdmitted: string | null = null;

    const agentIds = [...new Set(ordered.map((q) => q.run.agentId))];
    const agentById = new Map((agentIds.length ? await uow.find("agents", { id: agentIds }) : []).map((a) => [a.id, a]));
    // PLA-I102-4: seats answering a question about an idea right now. That seat starts nothing else meanwhile, and
    // such a question waits while its seat or a stage run on that idea is busy (one run of a seat at a time).
    const asking = new Set((await uow.find("agentRuns", { status: [...LIVE_STATUSES], lane: "consulta" })).filter((r) => r.reason?.includes("[idea ")).map((r) => r.agentId));
    const batch = opts.only || remote ? Number.POSITIVE_INFINITY : admitBatchOf(env);
    for (const [n, q] of ordered.entries()) {
      const run = q.run;
      if (outcomes.has(run.id) || stopped.has(run.lane)) continue;
      if (startedHere >= batch) {
        more = true;
        break;
      }
      // A full ceiling (or a slot reserved for the Morning brief) leaves the work queue as it is. The ceiling counts
      // work runs; questions have their own slots per project (PLA-50) and wait only while the brief holds its slot.
      // PLA-I98-9: ceilingFull (admission.ts), shared with the loop's simulation.
      if (ceilingFull(run.lane, c, settings.maxConcurrent)) {
        await holdRest(n, "ceiling", { running: c.work, cap: settings.maxConcurrent, reserved: c.reserved }, "work");
        // PLA-I41-3: the wake says the Morning brief holds the slot.
        if (c.reserved > 0) for (const id of ordered.slice(n).filter((x) => x.run.lane === "work").map((x) => x.run.id)) outcomes.set(id, { kind: "held", code: "ceiling", summary: `queued: slot reserved (${reservation?.label ?? "reserved"})` });
        stopped.add("work");
        continue;
      }
      if (run.lane === "consulta" && c.reserved > 0) {
        await hold(run, "ceiling", { running: c.work, cap: settings.maxConcurrent, reserved: c.reserved });
        outcomes.set(run.id, { kind: "held", code: "ceiling", summary: `queued: slot reserved (${reservation?.label ?? "reserved"})` });
        continue;
      }
      // The caps first: they need no read, and most of a long queue waits on them (load test, PLA-I60-6).
      const agent = agentById.get(run.agentId);
      if (!agent) continue;
      // PLA-I71-3: a seat the owner paused starts nothing; its runs wait in the queue until it is resumed.
      if (agent.pausedAt) {
        await hold(run, "seat_paused", {});
        continue;
      }
      // PLA-I102-4: a question about an idea, and the seat's other work, one at a time.
      const askedIdea = run.lane === "consulta" ? ideaKeyOfReason(run.reason) : null;
      if (askedIdea) {
        if ((c.byAgent.get(agent.id) ?? 0) > 0 || asking.has(agent.id)) {
          await hold(run, "agent_cap", { running: (c.byAgent.get(agent.id) ?? 0) + (asking.has(agent.id) ? 1 : 0), cap: 1 });
          continue;
        }
        const [stageRun] = await uow.find("agentRuns", { projectId: run.projectId, taskKey: askedIdea, status: [...LIVE_STATUSES] }, { limit: 1 });
        if (stageRun) {
          await hold(run, "lock", { keys: [`task:${askedIdea}`] });
          continue;
        }
      } else if (asking.has(agent.id)) {
        await hold(run, "agent_cap", { running: 1, cap: 1 });
        continue;
      }
      {
        // PLA-I73-5: lanes. Unless the owner set the project's caps by hand, a project runs settings.velocidad.carriles
        // work runs at once (2 by default) and its Taller seat that many steps; areas still never overlap (below).
        // PLA-I89-4: computed in admission.ts, the same numbers Motores and get_project show.
        // PLA-I86-3: a sketch run counts against SKETCH_SLOTS of its project, never against the work cap.
        // PLA-I98-9: capHold (admission.ts), shared with the loop's simulation.
        const capped = capHold(run, agent, projectById.get(run.projectId)?.settings, c, SKETCH_SLOTS);
        if (capped) {
          await hold(run, capped.code, capped.detail);
          continue;
        }
      }
      const task = run.taskKey ? await readyWorkOf(tx, run.projectId, run.taskKey) : null;
      const ctx = await loadContext(tx, agent, task);
      if (!ctx.project) ctx.project = (await uow.get("projects", { id: run.projectId })) ?? null;
      const mine = opts.only === run.id;
      // PLA-118: a task-less Artist run woken for a marks request still drawing.
      const marksRun = !task && ctx.role === "artist" && run.lane === "work" && !!ctx.project && !!marksRequestOfRun(ctx.project.slug, run.reason);
      const pre = await preflight(tx, ctx, now, deps, { fromQueue: run.id, consulta: run.lane === "consulta", trial: run.trigger === "trial", marks: marksRun, sketch: run.lane === "sketch", trigger: run.trigger, skipRest: mine && opts.skipRest, noCap: true });
      if (!pre.ok && pre.summary === "skipped: cooldown") {
        await hold(run, "rest", {});
        continue;
      }
      if (!pre.ok) {
        await endWithoutProcess(tx, run, pre.kind === "fail" ? "fail" : "skipped", pre.summary, now);
        outcomes.set(run.id, { kind: "ended", status: pre.kind === "fail" ? "fail" : "skipped", summary: pre.summary });
        dropped += 1;
        continue;
      }
      if (run.lane === "work" && run.taskKey && ctx.role && STAGE_OF_ROLE[ctx.role]) {
        const t = await ideaStageOf(tx, run.projectId, run.taskKey);
        const now_ = staleStageWake(ctx.role, t?.kind, t?.stage, run.reason);
        if (now_) {
          const summary = `skipped: the idea moved on (stage ${now_})`;
          await endWithoutProcess(tx, run, "skipped", summary, now);
          outcomes.set(run.id, { kind: "ended", status: "skipped", summary });
          dropped += 1;
          continue;
        }
      }
      // The plan: a stopped (or unknown) plan ends the run as it always did; requeueHeld queues it again later.
      const view = planView(reading, settings.planGuardPct, now, settings.guardOverride || (mine && !!opts.pastGuard));
      if (view.state === "unknown" || view.state === "stopped") {
        const summary = planGuardSummary(view);
        await endWithoutProcess(tx, run, "skipped", summary, now);
        outcomes.set(run.id, { kind: "ended", status: "skipped", summary });
        dropped += 1;
        continue;
      }

      const onWorker = c.byWorker.get(worker) ?? 0;
      // PLA-I86-3 (00-macbook M5): on 8 GB the sketches of one round run one after another. A sketch waits (machine) while
      // another sketch of its project is live, unless the machine's measured room holds one more; an unread machine
      // (the reading off) is no room. Only that sketch waits: the rest of the queue goes on.
      const liveSketches = run.lane === "sketch" ? (c.byProjectLane.get(`${run.projectId}:sketch`) ?? 0) : 0;
      if (liveSketches > 0 && (!Number.isFinite(machine.freeMb) || !memoryRoom(machine, minFreeMb, startedHere))) {
        await hold(run, "machine", { free_mb: Number.isFinite(machine.freeMb) ? Math.round(machine.freeMb) : null, run_mb: Math.round(runShareMb(machine)), running: liveSketches, lane: "sketch" });
        outcomes.set(run.id, { kind: "held", code: "machine", summary: "queued: one sketch at a time" });
        continue;
      }
      // PLA-I92-6: heavy swap use or memory pressure «critical» is a full machine: no new run while one is live here. The
      // rest of the queue waits with it (the detail says why). PLA-I92-6 (review): never the first run, not even under
      // critical pressure (admission never holds the first run); swap counts only with low free memory or pressure warn.
      const over = overloadOf(machine, maxSwapPct, minFreeMb);
      if (over && onWorker > 0) {
        await holdRest(n, "machine", { overload: over.reason, swap_used_mb: over.swap_used_mb, swap_total_mb: over.swap_total_mb, pressure: over.pressure, running: onWorker, capacity });
        break;
      }
      // PLA-I82-1 follow-up (owner's call, 2026-12-01): with a run live, one more starts only if, after it and the
      // ones this pass already started take their measured share, the floor is still free.
      // PLA-292 (owner's call, 2026-12-17): a question skips the memory floor. It waited for a work run to end, up to
      // 14 minutes, where the target is 10 seconds. It still stops at the worker's capacity, the disk floor and an
      // overloaded machine (above). A work or sketch run short of the floor holds the rest of those lanes only, so a
      // question further down the order (another project's, by round-robin) is still read.
      const floorShort = onWorker > 0 && !memoryRoom(machine, minFreeMb, startedHere);
      const diskShort = onWorker > 0 && machine.freeDiskGb < settings.minFreeDiskGb;
      if (onWorker >= capacity || diskShort || (floorShort && run.lane !== "consulta")) {
        const detail = { free_mb: Math.round(machine.freeMb), run_mb: Math.round(runShareMb(machine)), free_disk_gb: Math.round(machine.freeDiskGb), running: onWorker, capacity };
        if (onWorker >= capacity || diskShort) {
          await holdRest(n, "machine", detail);
          break;
        }
        await holdRest(n, "machine", detail, (lane) => lane !== "consulta");
        for (const lane of new Set(ordered.slice(n).map((x) => x.run.lane))) if (lane !== "consulta") stopped.add(lane);
        continue;
      }
      if (c.startsLastMinute >= settings.maxStartsPerMinute) {
        await holdRest(n, "start_rate", { per_minute: settings.maxStartsPerMinute });
        break;
      }
      const motor = await motorOfRun(tx, agent, run);
      const weight = planWeight(motor.model, motor.effort, settings.estPctPerRun);
      if (!view.override && view.five_hour_pct != null) {
        const projected = view.five_hour_pct + c.weightSince(reading?.at ?? null) + weight;
        if (projected >= view.guard_pct) {
          await holdRest(n, "plan", { pct: view.five_hour_pct, projected: Math.round(projected), guard: view.guard_pct });
          stopped.add("work");
          stopped.add("consulta");
          stopped.add("sketch");
          continue;
        }
      }
      const limits = projectLimits(ctx.project?.settings?.runner);
      const team = !!agent.projectId;
      const project = ctx.project!;
      // PLA-I60-8: read and written on the admission's own write; one started from inside it would wait on itself.
      // PLA-I99-10 (ADR 0022): a builder's step of an initiative may put that initiative on one branch here, once, in
      // this same write; a step of an initiative already on one branch locks the initiative's folder and branch, so two steps of
      // one initiative never run at once while lanes still split initiatives and standalone tickets.
      const pattern = task ? await workPatternOf(tx, project.id) : null;
      const one = task && ctx.taskRow?.id ? (ctx.role === "taller" ? await decideOneBranch(tx, ctx.taskRow.id, pattern) : await oneBranchOf(tx, ctx.taskRow.id)) : null;
      // PLA-I108-12 (ADR 0024): a builder's step that does not depend on a sibling being built gets a folder and a branch
      // of its own, so both are built at once; else it takes the initiative's, and waits while siblings' work in their
      // own folders is still to be joined (src/runner/parallel-steps.ts).
      const placing: StepPlacing | null =
        one && task && ctx.taskRow?.id && ctx.role === "taller" && run.lane === "work"
          ? await decideStepPlace(tx, { id: ctx.taskRow.id, key: task.key }, one, { settings: project.settings, room: builderRoom(project.settings, agent, settings.maxConcurrent), repoHere: !remote && existsSync(repoPathOf(project.slug, project.settings, env)) })
          : null;
      if (placing && !placing.place && (placing.hold || (await ownFolderLive(tx, project.id, one!)))) {
        await hold(run, "lock", { keys: [ownFoldersKey(project.id, one!)] });
        continue;
      }
      const place: Place | null = task ? (placing?.place ?? placeOf({ key: task.key, branch: ctx.taskRow?.branch ?? null }, one, pattern)) : null;
      const branch = place?.branch ?? null;
      const trialId = trialIdOfRun(run);
      // PLA-I86-3: a sketch's own folder and branch are its lock keys, so the sketches of one idea never share them.
      const sketchId = run.lane === "sketch" ? sketchIdOfRun(run) : null;
      const sketchRow = sketchId ? await sketchById(tx, sketchId) : null;
      // PLA-348: the product owner's run on an idea whose early skeleton is being built does not wait for it. Both took
      // the idea's folder, branch and key, so the owner's «Constrúyelo» waited for the whole skeleton (measured: 117 s
      // with nothing to show). The product owner writes the plan, never the app's files: it works in its scratch folder
      // meanwhile and takes that folder alone. Step 1 still waits for the skeleton: its branch is the skeleton's.
      // The same while the skeleton's checks still run in that folder (skeletonChecks): the build order does not wait
      // for them either.
      const ownFolder = place ? safePath(() => worktreePathFor(root, project.slug, place.folderKey)) : null;
      const beside =
        !remote && !!place && ctx.role === "product-owner" && run.lane === "work" && !!run.taskKey && !sketchId && !trialId && ((await skeletonLiveOn(tx, project.id, run.taskKey, run.id)) || (!!ownFolder && checksRunOn(`cwd:${ownFolder}`)));
      const cwd = run.lane === "consulta" ? null : sketchId ? safePath(() => sketchPathFor(root, project.slug, sketchId)) : trialId ? safePath(() => trialPathFor(root, project.slug, trialId)) : place && !beside ? safePath(() => worktreePathFor(root, project.slug, place.folderKey)) : scratchPathFor(root, project.slug, agent.slug);
      const keys = beside ? lockKeysOf({ projectId: project.id, taskKey: null, branch: null, cwd }) : lockKeysOf({ projectId: project.id, taskKey: run.taskKey, branch: run.lane === "consulta" ? null : (sketchRow?.branch ?? branch), cwd });
      // PLA-348: a run that needs the folder or the branch the skeleton's checks are running on waits for them.
      const checking = keys.filter((k) => checksRunOn(k));
      if (checking.length) {
        await hold(run, "lock", { keys: checking, skeleton_checks: true });
        continue;
      }
      const taken = await takeLocks(tx, run.id, run.lane === "consulta" ? keys.filter((k) => !k.startsWith("task:")) : keys);
      if (!taken.ok) {
        await hold(run, "lock", { keys: taken.held });
        continue;
      }
      const clash = limits.serializeAreas && ctx.role === "taller" && task ? await areasClash(tx, project.id, task.key, sharedAreasOf(project.settings?.runner)) : null;
      if (clash) {
        await releaseLocks(tx, run.id);
        await hold(run, "areas", clash);
        continue;
      }
      const [updated] = await uow.update(
        "agentRuns",
        { id: run.id, status: "queued" },
        // PLA-292: held_code and held_detail stay: what held the run last is still on its row once it has started, so a
        // slow start can be explained afterwards. Only queued runs' held_code is read on screen.
        { status: "starting", workerId: worker, leaseUntil: new Date(now.getTime() + 2 * MINUTE), startedAt: now, planWeight: weight },
      );
      if (!updated) {
        await releaseLocks(tx, run.id);
        continue;
      }
      if (placing && one && ctx.taskRow?.id && task) await markStepPlace(tx, project.id, { id: ctx.taskRow.id, key: task.key }, one, placing);
      bump(c, { projectId: run.projectId, lane: run.lane, agentId: agent.id, team, weight }, worker, now);
      if (askedIdea) asking.add(agent.id);
      startedHere += 1;
      out.push({ run: updated, ctx });
      lastAdmitted = q.slug;
    }
    if (heldWrites.size) {
      for (const [id, h] of heldWrites) await uow.update("agentRuns", { id }, { heldCode: h.code, heldDetail: h.detail });
    }
    if (lastAdmitted) {
      const value = { project: lastAdmitted };
      if (rr) await uow.update("machineState", { key: "runner.rr" }, { value, updatedAt: uow.now });
      else await uow.insert("machineState", { key: "runner.rr", value });
    }
    return { admitted: out, outcomes, dropped, more };
  });

  result.txMs = performance.now() - lockedAt;
  result.waitMs = lockedAt - txStart;
  result.outcomes = decided.outcomes;
  result.dropped = decided.dropped;
  result.more = decided.more;
  if (remote) {
    result.admitted = decided.admitted;
    return result;
  }
  // Spawn outside the write, concurrently; git on one repo is serialized by its own lock (start).
  await Promise.all(
    decided.admitted.map(async ({ run, ctx }) => {
      const outcome = await start(db, run, ctx, deps).catch(async (e: unknown) => {
        const summary = `fail: start (${String((e as Error)?.message ?? e).slice(0, 80)})`;
        await endWithoutProcess(db, run, "fail", summary, new Date());
        return { kind: "fail", summary, taskKey: run.taskKey, recorded: true } as WakeOutcome;
      });
      result.outcomes.set(run.id, outcome.kind === "started" ? { kind: "started", outcome } : { kind: "ended", status: outcome.kind === "skipped" ? "skipped" : "fail", summary: outcome.summary });
      if (outcome.kind === "started") result.started += 1;
    }),
  );
  return result;
}

/** PLA-348: whether the early skeleton of this idea is being built right now by another run (stage-docs.ts
 *  EARLY_REASON names the idea in the run's reason). */
async function skeletonLiveOn(tx: Q, projectId: string, taskKey: string, selfId: string): Promise<boolean> {
  const rows = await readerOf(tx).find("agentRuns", { projectId, taskKey, status: [...LIVE_STATUSES] });
  return rows.some((r) => r.id !== selfId && skeletonIdeaOf(r.reason) === taskKey);
}

/** PLA-348: admission started this run beside the idea's early skeleton: the lock it holds is its scratch folder's. */
async function admittedInScratch(db: Db, runId: string, scratch: string): Promise<boolean> {
  return !!(await readerOf(db).get("runLocks", { runId, lockKey: `cwd:${scratch}` }));
}

// One git writer per repo. On main a Postgres advisory lock held it across processes; the store has no such lock, so
// this serializes the git work of this process on each repo (carefulGit still retries git's own lock errors).
const repoChains = new Map<string, Promise<unknown>>();
async function withRepoLock<T>(_db: Db, repo: string, fn: () => Promise<T>): Promise<T> {
  const next = (repoChains.get(repo) ?? Promise.resolve()).then(fn, fn);
  const tail = next.catch(() => undefined);
  repoChains.set(repo, tail);
  void tail.then(() => {
    if (repoChains.get(repo) === tail) repoChains.delete(repo);
  });
  return next;
}

const safePath = (fn: () => string): string | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};

// A code run waits while a live code run in the same project lists areas that overlap its ticket's.
// PLA-58: the live run's areas include what it really changed (sweepTouched). And shared paths (shadcn's
// components/ui, package.json, lockfiles…) are everyone's: while a live run touches one, every other code run
// waits; a ticket that declares one waits for any live code run. The hold names the other ticket and the files.
export async function areasClash(tx: Q, projectId: string, key: string, shared: string[] = []): Promise<{ with: string; files: string[] } | null> {
  const r = readerOf(tx);
  const a = (await r.get("tasks", { projectId, key }))?.areas ?? [];
  const mineShared = a.filter((y) => isShared(y, shared));
  // The live code runs of the project on another ticket, each with its ticket's areas (a run whose ticket is gone has
  // no row to join, as the inner join had none).
  for (const o of await r.find("agentRuns", { projectId, status: ["starting", "running"], role: "taller", taskKey: ne(key) })) {
    if (o.taskKey === null) continue;
    const t = await r.get("tasks", { projectId: o.projectId, key: o.taskKey });
    if (!t) continue;
    const theirs = t.areas ?? [];
    const files = [
      ...theirs.filter((x) => a.some((y) => areasOverlap(x, y))),
      ...theirs.filter((x) => isShared(x, shared)),
      ...mineShared,
    ];
    if (files.length) return { with: t.key, files: [...new Set(files)].slice(0, 3) };
  }
  return null;
}

// The motor a run would start with (for its plan weight).
async function motorOfRun(tx: Q, agent: Agent, run: AgentRun): Promise<{ model: string | null; effort: string | null }> {
  const settings = await loadSettings(tx);
  const m = resolveMotor({
    consulta: run.lane === "consulta",
    sketch: run.lane === "sketch",
    seat: { model: agent.motorModel, effort: agent.motorEffort, consultaModel: agent.consultaModel, consultaEffort: agent.consultaEffort },
    company: { model: settings.defaultModel, effort: settings.defaultEffort },
  });
  return { model: m.model, effort: m.effort };
}

// PLA-I60-2: admission a moment after something is queued or finishes, instead of at the next heartbeat tick. Every
// insertRun and finishRun kicks the queue (notifyQueue); this process admits (debounced). The heartbeat job still
// drains every minute as the fallback. Only the server with jobs on starts this.
let admitTimer: NodeJS.Timeout | null = null;
export function startAdmissionLoop(db: Db, deps: RunnerDeps = {}, log: (line: string) => void = () => {}): () => void {
  const soon = () => {
    if (admitTimer) return;
    admitTimer = setTimeout(() => {
      admitTimer = null;
      void drainQueue(db, new Date(), deps).then(
        (r) => r.started && log(`[runner] admitted ${r.started}`),
        (e: unknown) => log(`[runner] admit failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }, 250);
  };
  setQueueKick(soon);
  const timers = [
    setInterval(() => void renewWorker(db, deps.env ?? process.env).catch(() => undefined), 30_000),
    setInterval(() => void actOnStopRequests(db).catch(() => undefined), 5_000),
  ];
  void renewWorker(db, deps.env ?? process.env).catch(() => undefined);
  // PLA-I85-1: the loop's own 60 s timer (the floor: a lost nudge costs one timer pass); none when off. A committed write
  // that may change what the plan wants nudges the loop in this process (nudgeLoop).
  const stopLoop = startLoopTimer(db, deps.env ?? process.env, log);
  return () => {
    timers.forEach((t) => clearInterval(t));
    stopLoop();
    setQueueKick(() => {});
  };
}

// Queued runs, through admission. Kept under its old name for the heartbeat job and the tests.
export async function drainQueue(db: Db, now: Date, deps: RunnerDeps = {}): Promise<{ started: number; dropped: number }> {
  return serial(async () => {
    const r = await admit(db, now, deps);
    return { started: r.started, dropped: r.dropped };
  });
}

async function readyWorkOf(db: Q, projectId: string, key: string): Promise<ReadyWork | null> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId, key });
  const p = t ? await r.get("projects", { id: t.projectId }) : undefined;
  if (!t || !p) return null;
  return { project: p.slug, key: t.key, title: t.title, priority: t.priority, workType: t.workType, ownerAgent: t.ownerAgent };
}

// The run ends, its lock keys go and its heartbeat row is written, in one write (admission's, when it ends there).
async function endWithoutProcess(db: Q, run: AgentRun, status: "skipped" | "fail", summary: string, now: Date): Promise<void> {
  await runWrite(db, run, async (uow) => {
    // PLA-I60-8: guarded, so a run another path already ended (a reaper, a remote finish) is not rewritten or counted twice.
    const rows = await uow.update("agentRuns", { id: run.id, status: [...ACTIVE_STATUSES] }, { status, summary: summary.slice(0, 500), endedAt: now, heldCode: null });
    if (!rows.length) return;
    await releaseLocks(uow.sql, run.id);
    // PLA-I76-1: a run that ends before its process (or never had one) gives its token back too.
    await revokeRunToken(uow.sql, run.id);
    // PLA-I67-6: a trial that never started says why (the plan guard, a paused project, its copy could not be made).
    const trialId = trialIdOfRun(run);
    if (trialId) await setTrial(uow.sql, trialId, { status: trialStatusOf(status), summary, finishedAt: now });
    // PLA-I86-3: so does a sketch.
    const sketchId = run.lane === "sketch" ? sketchIdOfRun(run) : null;
    if (sketchId) await uow.update("sketches", { id: sketchId, status: ["queued", "running"] }, { status: "failed", summary: summary.slice(0, 500), endedAt: now });
    await uow.insert("heartbeatRuns", {
      agentId: run.agentId,
      startedAt: run.queuedAt,
      endedAt: now,
      status,
      adapter: RUNNER_ADAPTER,
      summary: summary.slice(0, 500),
      taskKey: run.taskKey,
    });
  });
}

// ---- Start

// PLA-71: the owner's request for changes (thread-actions changes) that is newer than the ticket's last move to In
// review: the request this run has to answer. Null when the ticket was not sent back since it was last delivered.
// PLA-I2-10: the request is the note's owner_changes field. LEGACY_CHANGES_LIKE / LEGACY_CHANGES_PREFIX read notes
// written before that field existed (Spanish only); they are the one documented fallback (test/i2-10-server.test.ts).
export const LEGACY_CHANGES_LIKE = "Cambios que pide %";
export const LEGACY_CHANGES_PREFIX = /^Cambios que pide [^:\n]{1,80}:\s*/;
export async function ownerChangesOf(db: Db, projectId: string, taskKey: string): Promise<string | null> {
  const events = await readerOf(db).find("events", { projectId, taskKey });
  // The ticket's last move to In review (none: 0).
  const since = events.filter((e) => e.type === "task.status" && e.payload?.to === ST.inReview).reduce((a, e) => Math.max(a, e.id), 0);
  // payload->>'x': a string as it is, any other JSON value as its text, a JSON null as none.
  const textOf = (v: unknown): string | null => (v == null ? null : typeof v === "string" ? v : JSON.stringify(v));
  const legacy = (text: string | null) => !!text && text.startsWith(LEGACY_CHANGES_LIKE.slice(0, -1));
  const row = events
    .filter((e) => e.type === "note" && e.id > since && (Object.hasOwn(e.payload ?? {}, "owner_changes") || legacy(textOf(e.payload?.text))))
    .sort((a, b) => b.id - a.id)[0];
  const changes = textOf(row?.payload?.owner_changes);
  const note = textOf(row?.payload?.text);
  const text = changes ?? (note ? note.replace(LEGACY_CHANGES_PREFIX, "") : null);
  return text ? text.trim().slice(0, 1500) || null : null;
}

// PLA-316: Plania sent the last delivery back because its PR clashed with work accepted since (conflictBack writes a
// note of kind merge_conflict). Seen in a guided initiative: the next run never read the ticket log, compared against a
// stale origin, found nothing to do and delivered the same commit. The note newer than the last move to In review rides
// in the prompt, like the owner's own send-back.
export async function conflictBackOf(db: Db, projectId: string, taskKey: string): Promise<string | null> {
  const log = await readerOf(db).find("events", { projectId, taskKey });
  const since = log.filter((e) => e.type === "task.status" && e.payload?.to === ST.inReview).reduce((a, e) => Math.max(a, e.id), 0);
  const back = log.filter((e) => e.type === "note" && e.id > since && e.payload?.kind === "merge_conflict").sort((a, b) => b.id - a.id)[0];
  const text = typeof back?.payload?.text === "string" ? back.payload.text.trim() : null;
  return text ? text.slice(0, 500) : null;
}

// PLA-I82-11 (guided test 4): a re-run asked the owner the same question again minutes after they answered it. The
// owner's answers on the ticket (newest first, at most ANSWERS_IN_PROMPT) ride in every run on it.
export const ANSWERS_IN_PROMPT = 6;
export async function ownerAnswersOf(db: Db, projectId: string, taskKey: string): Promise<{ question: string; answer: string }[]> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId, key: taskKey });
  if (!t) return [];
  const rows = (await r.find("questions", { projectId, taskId: t.id, answeredAt: notNull(), answer: notNull() }, { orderBy: [{ column: "answeredAt", desc: true }], limit: ANSWERS_IN_PROMPT })).map((q) => ({
    question: q.question,
    answer: q.answer,
  }));
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return rows.map((r) => ({ question: clip(r.question.replace(/\s+/g, " ").trim(), 300), answer: clip(String(r.answer).replace(/\s+/g, " ").trim(), 500) }));
}

export function userPrompt(input: {
  agent: string;
  role: string;
  // PLA-I2-5: startBranch is settings.start_branch through startBranchOf; absent reads as the default.
  project: { slug: string; title: string; startBranch?: string };
  goal: { title: string; why: string } | null;
  task: { key: string; title: string } | null;
  workspace: { path: string; branch: string | null } | null;
  sessionId: string;
  reason?: string | null;
  // PLA-I46-12: the skill packs this role carries, their one line and where the body was written.
  packs?: { name: string; when: string; file: string }[];
  // PLA-I54-2: absolute paths of the pictures the owner attached to the request (src/pedidos/images.ts).
  images?: string[];
  // AUDIT-3: the same packs delivered as a plugin outside the worktree (src/runner/kit.ts).
  kit?: KitWritten[];
  // AUDIT-1: the project's checks (settings.qa.verify), named so the builder runs them before it delivers.
  verify?: { name: string; command: string }[];
  // PLA-I108-8: the project keeps the list inside finish (settings.qa.verify_on_finish true), as before.
  verifyInFinish?: boolean;
  // AUDIT-7: a fresh session on work that was already started, and why.
  handoff?: string | null;
  // PLA-71: what the owner asked to change when he sent this delivery back (his words), newest first.
  changes?: string | null;
  // PLA-316: Plania sent the last delivery back for a clash with the base (conflictBackOf).
  conflict?: string | null;
  // PLA-I67-4: the seat's references, copied into the run's temp folder (src/runner/references.ts).
  references?: ReferenceLine[];
  // PLA-I73-2: the delivered step this one is stacked on (its branch is this worktree's starting point).
  stackedOn?: { key: string; title: string; branch: string } | null;
  // PLA-I99-10 (ADR 0022): the initiative this step builds on one branch with its other steps.
  // PLA-I108-12 own: the branch of this step's own folder, when it is built beside its siblings (ADR 0024).
  oneBranch?: { key: string; branch: string; own?: string } | null;
  // PLA-I108-5: this step is the skeleton and an earlier run already built it (src/runner/skeleton-step.ts).
  skeleton?: Pick<BuiltSkeleton, "idea" | "branch" | "commit" | "checked"> | null;
  // PLA-I108-11: this run goes on in the session that built the step before it (src/runner/one-session.ts).
  continues?: { after: { key: string; title: string } | null; initiative: string } | null;
  // PLA-I82-11: the owner's answers to questions on this ticket, newest first.
  answers?: { question: string; answer: string }[];
  // PLA-I3-12 (PLA-I86-1): the function a function seat plays. Its run is offered only its allow-list, so the lines
  // naming tools it does not have are left out (a verifier or a tender never claims; none of them posts in the thread).
  fn?: string | null;
}): string {
  const company = input.role === "asistente";
  const fn = input.fn ?? null;
  const startBranch = input.project.startBranch ?? DEFAULT_START_BRANCH;
  const lines = [
    company
      ? `You are ${input.agent} (asistente), the company's chief of staff, woken by the Plania runner. Your runs are recorded in project ${input.project.slug}.`
      : `You are ${input.agent} (${input.role}) for project ${input.project.slug} (${input.project.title}), woken by the Plania runner.`,
    input.goal ? `Project goal: ${input.goal.title}${input.goal.why ? ` (why: ${input.goal.why})` : ""}` : "Project goal: none set.",
    input.task
      ? `Ticket: ${input.task.key}: ${input.task.title}`
      : fn
        ? "Ticket: none. Read the project's cards in Plania and take the next step your function owns."
        : "Ticket: none. Read the project in Plania (get_resume) and take the next step toward the goal.",
  ];
  if (company) lines.splice(1, 2, input.task ? `Ticket: ${input.task.key}: ${input.task.title}` : "Ticket: none. Read the company thread (thread_read company) first.");
  lines.push(`Every Plania write takes ${runActor(input.sessionId)}.`); // PLA-183
  if (input.reason) lines.push(`Why you woke: ${input.reason}.`);
  // PLA-71: a delivery the owner sent back. Without this line a fresh session saw only «ticket ready», took the work
  // for unfinished, re-ran the checks and delivered the same thing again.
  if (input.changes)
    lines.push(
      `The owner sent your last delivery of this ticket back. Their words: «${input.changes}». Do exactly that before you call finish again; re-running the checks alone does not answer them. If what they ask is in your muestra (the views Plania shows them), fix the muestra.`,
    );
  // PLA-I99-12 (ADR 0022): on an initiative's one branch the clash is the whole initiative's, met once: this step merges
  // the start branch in, and finish does not check the base again.
  if (input.conflict && input.oneBranch)
    lines.push(
      `Plania sent this step back because the initiative's one pull request no longer merges into ${startBranch}: «${input.conflict}». This once, run git fetch origin ${startBranch} (your origin copy is stale), merge origin/${startBranch} into ${input.oneBranch.own ?? input.oneBranch.branch}, resolve every clash keeping both sides, run the checks, push, then call finish. Change nothing else: the other steps of the initiative stay as delivered.`,
    );
  else if (input.conflict)
    lines.push(
      `Plania sent your last delivery of this ticket back because its PR no longer merges: «${input.conflict}». First run git fetch origin ${startBranch} (your origin copy is stale), merge origin/${startBranch} into your branch, resolve every clash keeping both sides, run the checks, push, then call finish. finish refuses a branch that still clashes (BRANCH_CONFLICTS_BASE).`,
    );
  if (input.answers?.length) {
    lines.push(
      "The owner already answered these questions on this ticket. Apply the answers; do not ask them again (ask refuses a repeat):",
      ...input.answers.map((a) => `- «${a.question}» → «${a.answer}»`),
    );
  }
  // PLA-I32-3/5: the conversation is where the owner reads you.
  lines.push(
    ...(fn
      ? []
      : [
          company
            ? "Answer the owner in the company thread with thread_post (thread company); write in a project's thread when it is about that project. Never merge anything."
            : `End the run with one line in your project's thread (thread_post, thread ${input.project.slug}): what you did, with a link to it, and what you need.`,
        ]),
    languageLine(),
  );
  if (input.workspace) {
    lines.push(`Workspace: ${input.workspace.path}${input.workspace.branch ? ` on branch ${input.workspace.branch}` : ""}, base ${startBranch}.`);
  }
  if (input.oneBranch?.own) {
    // PLA-I108-12 (ADR 0024): built beside its siblings, in a folder and on a branch of its own.
    const o = input.oneBranch;
    lines.push(
      `This step is one of initiative ${o.key}'s, which is built on one branch, ${o.branch}, with one pull request. Other steps of it that do not depend on yours are being built at the same time, so this step has a folder and a branch of its own: ${o.own}, cut from ${o.branch} with every step yours waits on already in it. Commit on ${o.own} only, and stay in the files your step owns: a sibling is editing its own. Never check out, push, merge into or rebase ${o.branch}, and ${input.conflict ? `apart from the one merge of ${startBranch} asked above, never` : "never"} merge or rebase ${startBranch}. When you deliver, open_pr gives back the initiative's pull request and finish joins your commits onto ${o.branch} itself and has the quick checks run on the result. If finish answers STEP_NOT_INTEGRATED with files, a sibling joined first and changed the same lines: run git merge ${o.branch} here, resolve those files keeping both changes, run the quick checks, commit, and call finish again with the new commit. If you come back to this step after it was delivered, run git merge ${o.branch} first so you build on what the initiative has now.`,
    );
  } else if (input.oneBranch) {
    const o = input.oneBranch;
    lines.push(
      `This step is one of initiative ${o.key}'s, which is built on one branch: ${o.branch}, in this one folder, with every step of it as commits. The steps delivered before this one are already here. Commit on top of what is there; ${input.conflict ? `apart from the one merge of ${startBranch} asked above, never` : "never"} merge or rebase ${startBranch} into it, and never start a new branch.`,
    );
  }
  if (input.stackedOn) {
    const b = input.stackedOn;
    lines.push(
      `This step is stacked on ${b.key} «${b.title}», delivered and still in review: your branch starts from ${b.branch}, so its code is already here. Build on it, do not redo it. Your PR still goes into ${startBranch}; until ${b.key} merges it also shows that step's commits, which is expected. If ${b.key} is sent back and changes, rebase onto origin/${b.branch} before you deliver.`,
    );
  }
  // PLA-I108-11: the session already holds the project; without this line it would read it all again.
  if (input.continues && input.task) lines.push(continuesLine({ after: input.continues.after, initiative: input.continues.initiative, task: input.task.key }));
  // PLA-I108-5: without this line step 1's run saw only «ticket ready» and built the skeleton a second time.
  if (input.skeleton && !input.changes && !input.conflict) lines.push(skeletonLine(input.skeleton));
  lines.push(...packLines(input.packs ?? []));
  lines.push(...kitLines(input.kit ?? []));
  if (input.handoff) {
    lines.push(
      `This is a fresh session on work that was already started (${input.handoff}). Before you change anything: read the ticket and its notes (start returns them), then run git status and git log --oneline origin/${startBranch}..HEAD in the workspace to see what exists. Continue from there; do not start over.`,
    );
  }
  if (input.verify?.length && input.task && !/-IDEA\d+$/.test(input.task.key)) {
    lines.push(
      // PLA-I99-6: finish is the full run. Builders ran the whole list themselves and finish ran it again (a median of
      // 188 and 236 seconds, then 161 and 228, on the two projects with a real list).
      // PLA-I108-8: by default the list runs after finish, outside the run, on a clean checkout of the delivered commit.
      input.verifyInFinish
        ? "Checks Plania runs on your delivery, inside finish, once, on the commit you deliver. While you build, run only the tests next to your change and the type check; do not run this whole list yourself first. finish refuses a delivery that fails one and returns its failing lines; the time it takes does not count against this run's limit:"
        : "Checks Plania runs on your delivery, once, on the commit you deliver, after finish. While you build, run only the tests next to your change and the type check; do not run this whole list yourself first. finish records the delivery and answers at once: do not wait for the checks. They run outside your run on a clean checkout of that commit, so only committed work counts; if one fails, the step comes back to you with its failing lines:",
      ...input.verify.map((v) => `- ${v.name}: \`${v.command}\``),
    );
  }
  if (input.images?.length) {
    lines.push("Pictures the owner attached to this request (open each one with the Read tool before you answer):", ...input.images.map((p) => `- ${p}`));
  }
  lines.push(...referenceLines(input.references ?? []));
  // PLA-I49-6: an idea (PREFIX-IDEA<n>) is not a ticket and start refuses it. Research and Artist woken on an idea's
  // stage work on the idea itself: read it, write the stage doc on it, move its stage.
  const idea = !!input.task && /-IDEA\d+$/.test(input.task.key);
  const framesOnly = idea && input.role === "artist" && !!input.reason?.startsWith(FRAMES_ONLY);
  lines.push(
    framesOnly
      ? `This is an idea, not a ticket: do not call start or claim on it. Read it with get_task; its stage stays where it is.`
      : idea
      ? `This is an idea, not a ticket: do not call start or claim on it. Read it with get_task, deliver your stage with deliver_stage (key ${input.task!.key}; it checks the content and writes the stage doc), then move its stage with set_task.`
      : fn === "verifier" || fn === "tender"
        ? "Read the ticket with get_task; never call start or claim on it."
        : `Plania first: open the ticket with start (actor session_id ${input.sessionId}, that workspace) before you touch code.`,
    `Never main: commit on your branch, open PRs into ${startBranch} only, never merge. Stop when the ticket is In review or when only the owner can decide (ask).`,
  );
  // PLA-I61-2 (La idea abierta): the owner sees the design on the screen only through its frames in Plania.
  if (framesOnly) {
    // PLA-I88-5: «Traer los marcos»: the reason above says what to do; no new canvas, no stage delivery.
    lines.push(`Only the frames this time: export them from the existing canvas under ${canvasesRoot()}/${input.task!.key}/ and attach them with attach_frames. Nothing else.`);
  } else if (idea && input.role === "artist") {
    lines.push(
      `Draw the canvas under ${canvasesRoot()}/${input.task!.key}/, export one PNG per frame, and put them on the idea with attach_frames (key ${input.task!.key}): each frame's id (A1, B3), name, group (its option's letter: A, B, C), what it does (hace) and why (porque), in order. The owner sees the design only through those frames and picks among your options, then deliver the Design stage with deliver_stage with options, recommended and, after his notes, answers.`,
    );
  }
  return personalize(lines.join("\n")); // PLA-I2-14: "the owner" reads as the display name
}

// AUDIT-2: the role prompt and its version, "<doc version>:<first 12 of its sha256>". The Plania doc is the live copy;
// with no doc the repo's kit/roles/<role>.md is used and the version reads "git:<sha>".
export async function promptDoc(db: Db, role: RunnerRole, env: NodeJS.ProcessEnv): Promise<{ markdown: string; version: string } | null> {
  // NEWPROJ-2: the lookup is shared with project creation and the hire sheet (src/runner/prompts.ts).
  const prompt = await rolePrompt(db, role, env);
  return prompt ? { markdown: prompt.markdown, version: prompt.version } : null;
}

// AUDIT-9: what the owner keeps about a project that cannot be found by reading its repo: three project docs,
// appended to the role prompt on a session's first run. Cut at CONTEXT_MAX_LINES so it stays a map.
export const CONTEXT_DOCS = ["Context: Glossary", "Context: Commands", "Context: Map"] as const;
export const CONTEXT_MAX_LINES = 200;
export async function projectContext(db: Db, projectId: string): Promise<string | null> {
  const rows = (await readerOf(db).find("docs", { projectId, taskId: null, title: [...CONTEXT_DOCS] })).map((d) => ({ title: d.title, markdown: d.markdown }));
  const parts = CONTEXT_DOCS.map((title) => rows.find((r) => r.title === title))
    .filter((r): r is { title: string; markdown: string } => !!r && !!r.markdown.trim())
    .map((r) => `## ${r.title.replace(/^Context:\s*/, "")}\n\n${r.markdown.trim()}`);
  if (parts.length === 0) return null;
  const lines = parts.join("\n\n").split("\n");
  const body = lines.length > CONTEXT_MAX_LINES ? [...lines.slice(0, CONTEXT_MAX_LINES), `(cut at ${CONTEXT_MAX_LINES} lines)`] : lines;
  return `# Project context\n\nKept by the owner in Plania. It holds only what reading the repo does not tell you.\n\n${body.join("\n")}`;
}

// PLA-147: the owner's pinned rules ride with every role prompt. Idea-stage runs (Research, Artist) never call
// start, so before this a pinned «everything local» never reached Research, which recommended a hosted store.
// Live only: retired and superseded decisions are left out. Newest first, capped so the prompt stays short.
export const PINNED_MAX = 25;
export async function pinnedDecisionsBlock(db: Db, projectId: string): Promise<string | null> {
  const r = readerOf(db);
  const pinned = await r.find("decisions", { projectId, pinned: true, retiredAt: null }, { orderBy: [{ column: "createdAt", desc: true }] });
  const superseded = new Set(pinned.length ? (await r.find("decisionSupersessions", { supersedesId: pinned.map((d) => d.id) })).map((s) => s.supersedesId) : []);
  const rows = { rows: pinned.filter((d) => !superseded.has(d.id)).slice(0, PINNED_MAX) };
  if (rows.rows.length === 0) return null;
  return [
    "# Pinned decisions",
    "",
    "The owner's standing rules for this project. Follow them. An option that breaks one is flagged as breaking it and is never your recommendation; if one blocks the work, ask the owner.",
    "",
    ...rows.rows.map((r) => `- ${r.line.replace(/\s+/g, " ").trim()}`),
  ].join("\n");
}

// AUDIT-7: resume the session, or start clean with a handoff? A session that failed, whose delivery QA sent back, or
// that grew past PLANIA_RESUME_MAX_CONTEXT tokens carries its dead ends; a fresh one reads the ticket and git instead.
// PLANIA_RETRY_FRESH: "1" (default) fresh in those cases, "0" always resume, "ab" fresh for every other such run, so
// agent_runs.resumed splits them evenly and the scoreboard can compare both.
// PLA-I96-4: and a session whose last call is older than PLANIA_RESUME_COLD_MINUTES (default 55) has lost its prompt
// cache (it lasts one hour): resumed, it rewrites its whole context (a median 67k tokens), dearer than a clean start.
export const COLD_MINUTES = 55;
// Finished runs, the newest first: by when each ended (or was queued, if it never did).
const byEnd = (runs: AgentRun[]): AgentRun[] => {
  const at = (x: AgentRun) => (x.endedAt ?? x.queuedAt).getTime();
  return runs.sort((a, b) => at(b) - at(a));
};
export async function freshReason(db: Db, run: AgentRun, env: NodeJS.ProcessEnv, now: Date = new Date()): Promise<string | null> {
  const mode = env.PLANIA_RETRY_FRESH ?? "1";
  if (mode === "0") return null;
  const r = readerOf(db);
  // The newest finished run on this work: by when it ended (or was queued, if it never did).
  const [prior] = byEnd(await r.find("agentRuns", { agentId: run.agentId, projectId: run.projectId, workKey: run.workKey, status: ["ok", "fail", "stopped"] }));
  const max = Number(env.PLANIA_RESUME_MAX_CONTEXT) > 0 ? Number(env.PLANIA_RESUME_MAX_CONTEXT) : 120_000;
  let why: string | null = null;
  if (prior?.status === "fail") why = "the last run on it failed";
  else if (prior?.contextTokens != null && prior.contextTokens > max) why = "the earlier session grew too long";
  else if (prior?.endedAt) {
    const cold = Number(env.PLANIA_RESUME_COLD_MINUTES) > 0 ? Number(env.PLANIA_RESUME_COLD_MINUTES) : COLD_MINUTES;
    if (now.getTime() - prior.endedAt.getTime() > cold * 60_000) why = "the earlier session went cold";
  }
  if (!why && run.taskKey) {
    const [lane] = await r.find("qaLanes", { projectId: run.projectId, taskKey: run.taskKey }, { orderBy: [{ column: "createdAt", desc: true }], limit: 1 });
    if (lane?.returned) why = "QA sent the delivery back";
  }
  if (!why) return null;
  if (mode === "ab" && parseInt(run.id.replace(/-/g, "").slice(-2), 16) % 2 === 1) return null;
  return why;
}

// PLA-I103-5 (H-5): a seat's motor can change between runs (Motores). A session's thinking blocks belong to the model
// that wrote them: resumed on another model they are dropped, or the resume is refused. So a session is resumed only
// on the model its last run was started with; otherwise the run starts clean with the handoff note. Not an A/B: it
// holds whatever PLANIA_RETRY_FRESH says. No earlier run recorded on the session: nothing to compare, resume as before.
export async function modelChangeReason(db: Db, run: AgentRun, sessionId: string, model: string | null): Promise<string | null> {
  const [last] = byEnd(await readerOf(db).find("agentRuns", { agentId: run.agentId, projectId: run.projectId, workKey: run.workKey, claudeSessionId: sessionId, status: ["ok", "fail", "stopped"] }));
  if (!last) return null;
  const name = (m: string | null) => m?.trim().toLowerCase() || null;
  return name(last.requestedModel) === name(model) ? null : "the model changed since the earlier session";
}

export type ClaudeArgsInput = {
  prompt: string;
  settingsPath: string;
  mcpConfigPath: string;
  systemPromptPath: string | null;
  maxTurns: number;
  resume: string | null;
  // PLA-I46-9: a QA review of a small change runs on a smaller model. PLA-I59-1: every run's motor (motor.ts).
  model?: string | null;
  effort?: string | null;
  // AUDIT-3: the run's kit (a plugin folder in its temp dir); also granted for reading, so a run can open a skill's file.
  pluginDir?: string | null;
  // PLA-I67-4: more folders the run may read (its references).
  addDirs?: string[];
  // AUDIT-3 (PLANIA_RUN_ISOLATION): "project" loads no user-level settings, skills or CLAUDE.md of the account the
  // server runs as. Unset: as before, the CLI's defaults. PLA-I95-2: "bare" is gone (it skipped Plania's hooks).
  isolation?: string | null;
  // AUDIT-6: a JSON Schema the run's final answer must match (the QA report).
  jsonSchema?: unknown;
  // PLA-I3-12 (PLA-I86-1): a function's run: the Plania tools it is offered (pre-approved) and every other one (removed
  // from its context). Null or unset: no flag, every tool offered as before.
  allowedTools?: string[] | null;
  disallowedTools?: string[] | null;
  // PLA-I95-3: the built-in tools the run is offered (--tools), its role's list. Null or unset: the CLI's default set.
  tools?: readonly string[] | null;
};

/** PLA-I95-5: kit/endings.md, the stops a builder must not make. A kit folder without it (a moved kit) reads the
 *  checkout's own. */
export function endingsBlock(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const file of [path.join(kitRoot(env), "endings.md"), path.resolve(import.meta.dirname, "../../kit/endings.md")]) {
    if (existsSync(file)) return readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim() || null;
  }
  return null;
}

/**
 * PLA-I95-4: the run's limits, one factual line at the end of every lane's prompt: the turn cap the runner passes as
 * --max-turns, the minutes after which it stops the run, and when it started (the server's clock). No countdown: a
 * visible budget changes how much a run spends.
 */
export function limitsLine(input: { turns: number; minutes: number; startedAt: Date }): string {
  const at = input.startedAt.toISOString().slice(0, 16).replace("T", " ");
  return `Your limits: at most ${input.turns} turns and ${input.minutes} minutes; this run started at ${at} UTC. Plania stops the run at either limit. Before the end, commit and leave the ticket so the next run can pick it up.`;
}

// PLA-I95-2: isolationOf moved to isolation.ts (the machine check reads it too); kept exported from here.
export { isolationOf };

export function claudeArgs(input: ClaudeArgsInput): string[] {
  const args = [
    "-p",
    input.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "auto",
    "--permission-prompts",
    "none",
    "--settings",
    input.settingsPath,
    "--mcp-config",
    input.mcpConfigPath,
    "--strict-mcp-config",
    "--max-turns",
    String(input.maxTurns),
  ];
  // PLA-I95-6: the role prompt goes on every run, resumed or not: the CLI ignores it until a resumed session is
  // compacted, and after that it is what the session's prompt is rendered from.
  if (input.systemPromptPath) args.push("--append-system-prompt-file", input.systemPromptPath);
  if (input.resume) args.push("--resume", input.resume);
  if (input.model) args.push("--model", input.model);
  if (input.effort) args.push("--effort", input.effort);
  if (input.pluginDir) args.push("--plugin-dir", input.pluginDir, "--add-dir", input.pluginDir);
  for (const dir of input.addDirs ?? []) args.push("--add-dir", dir);
  if (input.isolation === "project") args.push("--setting-sources", "project,local");
  if (input.jsonSchema) args.push("--json-schema", JSON.stringify(input.jsonSchema));
  if (input.tools?.length) args.push("--tools", input.tools.join(","));
  if (input.allowedTools?.length) args.push("--allowedTools", input.allowedTools.join(","));
  if (input.disallowedTools?.length) args.push("--disallowedTools", input.disallowedTools.join(","));
  return args;
}

// Plania only. The token stays in the child env; the file names the variable, never the value.
// AUDIT-6: browser adds a second server for a QA run that walks through the app (settings.qa.browser).
export type McpStdio = { command: string; args: string[] };
// timeout: finish may run the project's checks before it answers (AUDIT-1) and sends nothing while it does. Claude Code
// drops an HTTP tool call that is silent for five minutes whatever MCP_TOOL_TIMEOUT says, and the server would go on
// and commit a delivery the run was told had failed. The per-server timeout lifts that for Plania alone.
// PLA-82 (F-12): X-Plania-Run names the run, so its writes are its roster agent's even when it invents a session_id.
export const PLANIA_TOOL_TIMEOUT_MS = 30 * 60_000;
// PLA-I75: connections are the seat's catalog servers (src/runner/conexiones-store.ts); Plania and the QA browser
// keep their names whatever a connection is called.
export const mcpConfig = (url: string, browser: McpStdio | null = null, run: string | null = null, connections: Record<string, McpServerConfig> = {}) => ({
  mcpServers: {
    ...Object.fromEntries(Object.entries(connections).filter(([name]) => !RESERVED_SERVERS.has(name))),
    plania: {
      type: "http",
      url,
      headers: { Authorization: "Bearer ${PLANIA_RUNNER_TOKEN}", ...(run ? { "X-Plania-Run": run } : {}) },
      timeout: PLANIA_TOOL_TIMEOUT_MS,
    },
    ...(browser ? { browser } : {}),
  },
});

// The browser tools a QA walk-through uses: Playwright's MCP server, headless, with a profile it throws away.
// PLA-I75: pinned like every connection (it was @latest and changed version unseen): the catalog's Playwright version.
// PLANIA_BROWSER_MCP replaces the command (the first word is the program, the rest its arguments).
export const QA_BROWSER_VERSION = catalogEntry("playwright")!.version;
// PLA-I105-2: a builder's run gets the same browser when the project can start a copy (settings.capture), to walk the
// copy the look tool started (states only reachable by clicking). Not for a read-only run, a trial, a sketch, a sealed
// run (MCP servers run outside its wall) or a run on a remote worker. BUILDER_BROWSER_HOOK keeps it on this machine.
export const BUILDER_BROWSER_HOOK = path.resolve(import.meta.dirname, "../../scripts/look-browser-hook.mjs");
export const builderBrowser = (r: { role: string; lane: string; capture: boolean; readOnly: boolean; trial: boolean; sketch: boolean; sealed: boolean; remote: boolean }): boolean =>
  r.role === "taller" && r.lane === "work" && r.capture && !r.readOnly && !r.trial && !r.sketch && !r.sealed && !r.remote;
export const builderBrowserHook = (): { matcher: string; hooks: { type: "command"; command: string; timeout: number }[] } => ({
  matcher: "^mcp__browser__.*",
  hooks: [{ type: "command", command: `node ${JSON.stringify(BUILDER_BROWSER_HOOK)}`, timeout: 15 }],
});
export function browserServer(env: NodeJS.ProcessEnv): McpStdio {
  const words = (env.PLANIA_BROWSER_MCP?.trim() || `npx -y @playwright/mcp@${QA_BROWSER_VERSION} --headless --isolated`).split(/\s+/);
  return { command: words[0]!, args: words.slice(1) };
}

// PLA-I88-8: a builder's run on a step says what it is doing now (writing, testing, opening the PR); each change is
// kept by run id (src/runner/activity.ts) and the open screens read the step again.
function trackActivity(reader: StreamReader, run: Pick<AgentRun, "id" | "role" | "taskKey">, project: Pick<Project, "slug" | "settings">): void {
  if (run.role !== "taller" || !run.taskKey) return;
  const key = run.taskKey;
  reader.activity = new ActivityTracker((project.settings?.qa?.verify ?? []).map((v) => v.command));
  reader.onActivity = () => {
    setRunActivity(run.id, reader.activity?.current ?? null);
    bus.publish({ type: "task", project: project.slug, key });
  };
}

// The stream's running totals reach agent_runs every few seconds while the run is live.
function liveFlusher(db: Db, run: Pick<AgentRun, "id" | "projectId">, reader: StreamReader, every: number): (chunk: string) => void {
  let last = 0;
  return (chunk) => {
    reader.feed(chunk);
    if (Date.now() - last < every) return;
    last = Date.now();
    const t = reader.liveTokens;
    // Only while the row still says running: a run that already ended keeps its final counts.
    void runWrite(db, run, (uow) =>
      uow.update(
        "agentRuns",
        { id: run.id, status: "running" },
        { turns: reader.liveTurns, inputTokens: t.input, outputTokens: t.output, cacheReadTokens: t.cacheRead, cacheCreateTokens: t.cacheCreate, tokensTotal: totalOf(t) },
      ),
    ).catch(() => undefined);
  };
}

// PLA-I60-8 (T8): where a run starts. local is this machine (the default). remote is a worker on another machine:
// start() then makes no copy, spawns nothing and writes its files to a staging folder; it returns what the worker needs
// in place.out (src/runner/remote.ts builds the package from it). The worker makes the copy with its own git.
export type CheckoutPlan =
  | { op: "worktree"; key: string; branch: string; base: string; from: string | null }
  | { op: "read_copy"; base: string }
  | { op: "scratch" };
export type RemotePlace = {
  kind: "remote";
  root: string;
  home: string;
  mcpUrl: string;
  out?: { command: string; args: string[]; cwd: string; checkout: CheckoutPlan; env: Record<string, string>; names: string[]; tmp: string; timeoutMs: number; readOnly: boolean };
};

async function start(db: Db, run: AgentRun, ctx: WakeContext, deps: RunnerDeps, place: RemotePlace | null = null): Promise<WakeOutcome> {
  const env = deps.env ?? process.env;
  const project = ctx.project!;
  const role = ctx.role!;
  const taskKey = run.taskKey;
  const fail = async (summary: string): Promise<WakeOutcome> => {
    await endWithoutProcess(db, run, "fail", summary, new Date());
    // NEWPROJ-5: a run that never started writes no event, so open screens kept showing the step as about to
    // start until their next poll. Tell them now.
    bus.publish({ type: "task", project: project.slug, ...(taskKey ? { key: taskKey } : {}) });
    // PLA-I108-1: the failure leaves an event, and a machine cause is retried by the loop (src/runner/start-retry.ts).
    await afterStartFailure(db, { run, project: { id: project.id, slug: project.slug }, summary, env });
    return { kind: "fail", summary, taskKey, recorded: true };
  };

  // PLA-I2-2: .env first, else the token first start stored.
  const token = storedRunnerToken(env);
  if (!token) return fail("fail: missing env PLANIA_RUNNER_TOKEN");
  const settings = await loadSettings(db);
  const root = place ? place.root : rootOf(deps, env);
  let copyPlan: CheckoutPlan = { op: "scratch" };
  // PLA-I57-1: a question from Preguntar. Read-only, in the project's own checkout, fresh session, no packs.
  const consultaId = consultaIdOfRun(run);
  const consulta = consultaId ? await consultaById(db, consultaId) : null;
  // PLA-I67-6: a skill trial, in its own throwaway copy (src/runner/trial.ts).
  const trialId = trialIdOfRun(run);
  const trial = trialId ? await trialById(db, trialId) : null;
  if (trialId && !trial) return fail("fail: no such trial");
  // PLA-I86-3: a sketch («Borrador»), in its own copy on its own local branch (src/runner/sketch-run.ts).
  const sketchId = run.lane === "sketch" ? sketchIdOfRun(run) : null;
  const sketch = sketchId ? await sketchById(db, sketchId) : null;
  if (sketchId && !sketch) return fail("fail: no such sketch");

  // Where the run works: the ticket's worktree, or a scratch folder for a PO with no ticket.
  let cwd: string;
  let worktree: string | null = null;
  let stacked: StackBase | null = null;
  let oneBranch: OneBranch | null = null;
  let ownFolder: Place | null = null;
  let branch: string | null = null;
  let readCopy: { branch: string | null; commit: string | null; fallback?: string } | null = null;
  if (place) {
    // PLA-I60-8: the worker makes the copy; here only its path and what to check out. Admission sends no sketch or
    // trial to a remote worker (remote-hosting.ts).
    if (ctx.task) {
      // PLA-I99-10: a step of an initiative on one branch works in the initiative's folder, on its branch.
      oneBranch = ctx.taskRow?.id ? await oneBranchOf(db, ctx.taskRow.id) : null;
      const at: Place = placeOf({ key: ctx.task.key, branch: ctx.taskRow?.branch ?? null }, oneBranch, await workPatternOf(db, project.id));
      const wanted = at.branch;
      stacked = !oneBranch && ctx.taskRow?.id ? await stackBaseOf(db, ctx.taskRow.id) : null;
      const early = !oneBranch && !stacked && ctx.taskRow?.id ? await earlyBaseOf(db, ctx.taskRow.id) : null;
      const path_ = safePath(() => worktreePathFor(root, project.slug, at.folderKey));
      if (!path_) return fail("fail: bad worktree name");
      cwd = path_;
      worktree = path_;
      branch = wanted;
      copyPlan = { op: "worktree", key: at.folderKey, branch: wanted, base: startBranchOf(project.settings), from: at.from ?? stacked?.branch ?? early?.branch ?? null };
    } else if (consulta) {
      cwd = readCopyPathFor(root, project.slug);
      readCopy = { branch: startBranchOf(project.settings), commit: null };
      copyPlan = { op: "read_copy", base: startBranchOf(project.settings) };
    } else {
      cwd = scratchPathFor(root, project.slug, ctx.agent.slug);
    }
  } else if (sketch) {
    const repo = repoPathOf(project.slug, project.settings, env);
    const target = sketchPathFor(root, project.slug, sketch.id);
    const made = await withRepoLock(db, repo, () => addSketchCopy({ repo, target, branch: sketch.branch, base: startBranchOf(project.settings) }, carefulGit(deps.git ?? defaultGit)));
    if (!made.ok) {
      await setSketch(db, sketch, { status: "failed", summary: made.summary, endedAt: new Date() }).catch(() => undefined);
      return fail(made.summary);
    }
    cwd = target;
    worktree = target;
    branch = sketch.branch;
    if (deps.footprints !== false) {
      await registerFootprint(
        db,
        { project: project.slug, kind: "worktree", locator: target, purpose: `Sketch (Borrador) ${sketch.n} of ${sketch.taskKey}`, teardown: `git -C ${repo} worktree remove --force ${target} && git -C ${repo} branch -D ${sketch.branch}`, task_key: sketch.taskKey },
        { ...sysCtx("runner.worktree"), actor: { ...sysCtx("runner.worktree").actor, session_id: `runner-${ctx.agent.slug}` } },
      ).catch(() => undefined);
    }
  } else if (trial) {
    const repo = repoPathOf(project.slug, project.settings, env);
    const target = trialPathFor(root, project.slug, trial.id);
    const made = await withRepoLock(db, repo, () => addTrialCopy({ repo, target, base: trial.baseCommit ?? "" }, carefulGit(deps.git ?? defaultGit)));
    if (!made.ok) return fail(made.summary);
    cwd = target;
    worktree = target;
  } else if (ctx.task && role === "product-owner" && (await admittedInScratch(db, run.id, scratchPathFor(root, project.slug, ctx.agent.slug)))) {
    // PLA-348: admitted beside the idea's early skeleton, which is being built in the idea's folder: the plan is
    // written from the product owner's own folder.
    cwd = scratchPathFor(root, project.slug, ctx.agent.slug);
    mkdirSync(cwd, { recursive: true });
  } else if (ctx.task) {
    const repo = repoPathOf(project.slug, project.settings, env);
    // PLA-I99-10 (ADR 0022): a step of an initiative on one branch works in the initiative's folder on its branch, and
    // starts where the step before it ended; no stacking and no skeleton base (the skeleton's branch is the initiative's).
    oneBranch = ctx.taskRow?.id ? await oneBranchOf(db, ctx.taskRow.id) : null;
    // PLA-I108-12 (ADR 0024): a builder's step admitted to a folder of its own (its newest step.place marker) works there,
    // on its own branch, cut from the initiative's branch as it stands on this machine.
    ownFolder = role === "taller" && ctx.taskRow?.id ? await ownPlaceOf(db, { id: ctx.taskRow.id, key: ctx.task.key }, oneBranch) : null;
    const at: Place = ownFolder ?? placeOf({ key: ctx.task.key, branch: ctx.taskRow?.branch ?? null }, oneBranch, await workPatternOf(db, project.id));
    const wanted = at.branch;
    // PLA-I60-2: one git writer per repo (withRepoLock), with lock errors retried.
    // PLA-I73-2: a step stacked on a delivered one starts from that step's branch.
    stacked = !oneBranch && ctx.taskRow?.id ? await stackBaseOf(db, ctx.taskRow.id) : null;
    // PLA-I73-6: step 1 starts from the skeleton built early on the idea's branch.
    const early = !oneBranch && !stacked && ctx.taskRow?.id ? await earlyBaseOf(db, ctx.taskRow.id) : null;
    const from = at.from ?? stacked?.branch ?? early?.branch;
    // PLA-339: a live folder that holds the branch (the early skeleton's) is moved here only when nothing works in it.
    const made = await withRepoLock(db, repo, () =>
      ensureWorktree({ repo, root, project: project.slug, key: at.folderKey, branch: wanted, base: startBranchOf(project.settings), ...(from ? { from } : {}), ...(at.own ? { fromLocal: true } : {}), idle: (folder) => folderIdle(db, folder) }, carefulGit(deps.git ?? defaultGit)),
    );
    if (!made.ok) {
      if (made.summary === "fail: no repo" && role !== "taller") {
        cwd = scratchPathFor(root, project.slug, ctx.agent.slug);
        mkdirSync(cwd, { recursive: true });
      } else return fail(made.summary.startsWith("fail: base") ? "fail: base not allowed" : made.summary);
    } else {
      cwd = made.path;
      worktree = made.path;
      branch = made.branch;
      // PLA-I73-4: a new worktree gets the checkout's modules as an instant clone when the lockfile matches.
      if (made.created) await lendModules(project, repo, made.path);
      else await lending.get(made.path);
      if ((made.created || made.moved) && deps.footprints !== false) {
        await registerFootprint(
          db,
          {
            project: project.slug,
            kind: "worktree",
            locator: made.path,
            purpose: ownFolder && oneBranch ? `Runner worktree for step ${ctx.task.key} of initiative ${oneBranch.key} on ${made.branch} (${ctx.agent.slug})` : oneBranch ? `Runner worktree for initiative ${oneBranch.key} on ${oneBranch.branch} (${ctx.agent.slug})` : `Runner worktree for ${ctx.task.key} (${ctx.agent.slug})`,
            teardown: `git -C ${repo} worktree remove ${made.path}`,
            task_key: oneBranch?.key ?? ctx.task.key,
          },
          { ...sysCtx("runner.worktree"), actor: { ...sysCtx("runner.worktree").actor, session_id: `runner-${ctx.agent.slug}` } },
        ).catch(() => undefined);
      }
    }
  } else if (consulta && existsSync(repoPathOf(project.slug, project.settings, env))) {
    // PLA-66: a fresh read-only copy at origin/sandbox; the owner's checkout only if that copy cannot be made.
    const repo = repoPathOf(project.slug, project.settings, env);
    const copy = await withRepoLock(db, repo, () => ensureReadCopy({ repo, root, project: project.slug, base: startBranchOf(project.settings) }, carefulGit(deps.git ?? defaultGit)));
    if (copy.ok) {
      cwd = copy.path;
      readCopy = { branch: copy.branch, commit: copy.commit };
      if (copy.created && deps.footprints !== false) {
        await registerFootprint(
          db,
          { project: project.slug, kind: "worktree", locator: copy.path, purpose: `Read copy for Preguntar (${project.slug}), moved to origin/sandbox before each question`, teardown: `git -C ${repo} worktree remove --force ${copy.path}` },
          { ...sysCtx("runner.worktree"), actor: { ...sysCtx("runner.worktree").actor, session_id: `runner-${ctx.agent.slug}` } },
        ).catch(() => undefined);
      }
    } else {
      cwd = repo;
      readCopy = { branch: null, commit: null, fallback: copy.summary };
    }
  } else {
    cwd = scratchPathFor(root, project.slug, ctx.agent.slug);
    mkdirSync(cwd, { recursive: true });
  }

  // Resume this agent's session on this work in this project, only in the folder it ran in.
  const session = await readerOf(db).get("agentSessions", { agentId: ctx.agent.id, projectId: project.id, workKey: run.workKey });
  // PLA-I46-9: a QA run is always a fresh session, so its review has not seen anyone's earlier reasoning.
  // PLA-I99-4: a QA run no lane owns may be an initiative's close (its one walk of the whole).
  const qa = role === "qa" ? ((await qaBriefFor(db, run.id, cwd)) ?? (await closeQaBriefFor(db, run.id, cwd))) : null;
  // PLA-I60-8: a session lives on the machine it ran on; a remote run's is recorded as "<worker>:<cwd>" (sessionPlace).
  const resumable = !qa && !consulta && !trial && !sketch && session && session.cwd === sessionPlace(place ? run.workerId : null, cwd) ? session.claudeSessionId : null;
  // PLA-I83-7 (Trabajo encerrado): whether this run is walled in on the Mac, and as what (src/runner/sealed.ts).
  // PLA-I3-12 (PLA-I86-1): a function seat (planner, worker, verifier, tender) runs with its function's prompt, skills and
  // tool allow-list from the kit (kit/functions/), and with the mechanics of the role it runs as (role, above).
  const fn = functionOf(ctx.agent, env);
  const fnDef = fn ? functionDef(fn, env) : null;
  // PLA-I3-7: the wall is a container when El motor is set up, else the Mac's own sandbox, else there is none (wallOf).
  // A run its project's settings ask to seal never starts without a wall.
  const asked = sealedKindOf(project.settings, { role, fn, consulta: !!consulta, trial: !!trial });
  const sealWall = wallOf(motorDirOf(env));
  // PLA-I86-3 (00-macbook M2): a sketch is sealed as a worker, whatever settings.sealed says, where there is a wall. With
  // none (Windows without El motor) it runs under its deny rules, with no key and no Plania (sketch-run.ts).
  const sealedKind: SealedKind | null = asked ?? (sketch && sealWall ? "worker" : null);
  const checkout = deps.serverRoot ?? serverRoot();
  if (sealedKind) {
    // Refused before anything is written or started: the wall is only what A2 measured. A container's own checks (its
    // sign-in, its image) are sealedLaunch's, below.
    const problem = !sealWall ? "sealed run needs El motor (PLANIA_MOTOR_DIR)" : sealWall === "mac" ? (sealedSignInProblem(env) ?? sealedFolderProblem(cwd, checkout)) : null;
    if (problem) return fail(`fail: ${problem}`);
  }
  // AUDIT-7: a session that failed, was sent back or grew long is not resumed; the run starts clean with a handoff.
  // PLA-I103-5: nor one whose last run was on another model than this run's (a resumable run is never QA, a question
  // or a sketch, so its model is the seat's, else the company's: the same resolveMotor answers below).
  const switched = resumable
    ? await modelChangeReason(db, run, resumable, resolveMotor({ seat: { model: ctx.agent.motorModel, effort: ctx.agent.motorEffort, consultaModel: ctx.agent.consultaModel, consultaEffort: ctx.agent.consultaEffort }, company: { model: settings.defaultModel, effort: settings.defaultEffort } }).model).catch(() => null)
    : null;
  const handoff = switched ?? (resumable ? await freshReason(db, run, env, deps.now?.() ?? new Date()).catch(() => null) : null);
  // PLA-I108-11: a step of a small initiative that has no session of its own yet goes on with the session that built
  // the step before it, in the initiative's one folder (src/runner/one-session.ts). A step that was already worked on
  // keeps its own rules above.
  let continued: Continued | null = null;
  // PLA-I108-12: a step built in a folder of its own, beside its siblings, has a session of its own; the initiative's
  // shared session stays with the steps built one after another in the initiative's folder.
  if (role === "taller" && !session && oneBranch && !ownFolder && ctx.taskRow?.id && !qa && !consulta && !trial && !sketch && !sealedKind) {
    const one = await oneSessionFor(db, ctx.taskRow.id, project.settings).catch(() => null);
    const model = resolveMotor({ seat: { model: ctx.agent.motorModel, effort: ctx.agent.motorEffort, consultaModel: ctx.agent.consultaModel, consultaEffort: ctx.agent.consultaEffort }, company: { model: settings.defaultModel, effort: settings.defaultEffort } }).model;
    if (one) continued = await continueSession(db, run, one, { place: sessionPlace(place ? run.workerId : null, cwd), model, env, now: deps.now?.() ?? new Date() }).catch(() => null);
  }
  // PLA-I108 (join): a step of a small initiative that comes back with a session of its own (its checks failed in the
  // verification lane, PLA-I108-8) resumes the initiative's session as it is now, and never while another step's run is
  // on it (sessionOnReturn in src/runner/one-session.ts).
  let back: { resume: string | null; fresh: string | null } | null = null;
  if (role === "taller" && resumable && !handoff && oneBranch && ctx.taskRow?.id && !sealedKind) {
    const one = await oneSessionFor(db, ctx.taskRow.id, project.settings).catch(() => null);
    const model = resolveMotor({ seat: { model: ctx.agent.motorModel, effort: ctx.agent.motorEffort, consultaModel: ctx.agent.consultaModel, consultaEffort: ctx.agent.consultaEffort }, company: { model: settings.defaultModel, effort: settings.defaultEffort } }).model;
    if (one) back = await sessionOnReturn(db, run, one, { own: resumable, place: sessionPlace(place ? run.workerId : null, cwd), model, env, now: deps.now?.() ?? new Date() }).catch(() => null);
  }
  // PLA-I83-7: a sealed run is never resumed: a session started unsealed must not continue sealed with what it read.
  const resume = handoff || sealedKind ? null : back ? back.resume : (resumable ?? continued?.resume ?? null);

  const tmp = path.join(tmpDirOf(deps), run.id);
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  let systemPromptPath: string | null = null;
  let promptVersion: string | null = null;
  let mannerStamp: string | null = null;
  // PLA-I95-6: the file is written on a resume too. The CLI sends a resumed session's recorded prompt until the
  // conversation is compacted, then renders it again from this launch's flags: without the file a compacted session
  // would lose its role, context and pinned decisions. The stamps (prompt and «tu manera» versions) stay a fresh
  // session's: before a compaction the resumed run still has what its first run got.
  {
    const doc = fn ? functionPrompt(fn, env) : await promptDoc(db, role, env);
    if (!doc && !resume) {
      rmSync(tmp, { recursive: true, force: true });
      return fail(fn ? `fail: no prompt (kit/functions/${fn}.md)` : `fail: no prompt doc (${PROMPT_DOCS[role]})`);
    }
    if (doc) {
      if (!resume) promptVersion = doc.version;
      // AUDIT-9: the project's own context rides with the role prompt (not for the company's Asistente or a QA review,
      // which judges the change on its own).
      const own = role === "asistente" || qa ? null : await projectContext(db, project.id).catch(() => null);
      const pinned = role === "asistente" || qa ? null : await pinnedDecisionsBlock(db, project.id).catch(() => null);
      const base = own && pinned ? `${own}\n\n${pinned}` : (own ?? pinned);
      // PLA-I68-4: the commit rules chosen in Camino, the text the page shows, for the builder.
      const commitsText = role === "taller" ? await commitInstructions(db, project).catch(() => null) : null;
      const context = base && commitsText ? `${base}\n\n${commitsText}` : (base ?? (commitsText ? `# Project context\n\n${commitsText}` : null));
      systemPromptPath = path.join(tmp, "role-prompt.md");
      // PLA-I67-2: «tu manera», the owner's text for this agent, after the role prompt and the context (not for QA or
      // a question from Preguntar, which run on the role alone).
      const manner = qa || consulta ? null : mannerBlock(ctx.agent.manner);
      if (manner && !resume) mannerStamp = mannerVersion(ctx.agent.manner);
      // PLA-I95-1: the whole protocol, which the server's instructions only point to (Claude Code cuts those at 4,096
      // characters). A trial or a sketch reaches no Plania server, so it gets none.
      const protocol = trial || sketch ? null : `# Plania protocol\n\n${protocolText()}`;
      // PLA-I95-5: a builder's system prompt ends with the stops it must not make (kit/endings.md), there from its
      // first request. Not for a question, a QA review, a trial or a sketch, which deliver nothing.
      const endings = role === "taller" && !consulta && !qa && !trial && !sketch ? endingsBlock(env) : null;
      const parts = [doc.markdown.trimEnd(), context, manner, protocol, endings].filter((x): x is string => !!x);
      writeFileSync(systemPromptPath, parts.length > 1 ? `${parts.join("\n\n")}\n` : doc.markdown, { mode: 0o600 });
    }
  }
  const settingsPath = path.join(tmp, "settings.json");
  // PLA-I52-6: a run that answers the owner's question about a delivery reads only, like QA.
  const asks = (run.reason ?? "").includes(PREGUNTA_MARK);
  if (asks) {
    const h = await (deps.git ?? defaultGit)(["rev-parse", "HEAD"], cwd).catch(() => null);
    askHeads.set(run.id, h && h.code === 0 ? h.stdout.trim() : null);
  }
  // PLA-I66-5: Artist drawing logo marks reads only (its scratch folder) and answers with deliver_marks.
  const marksReq = !consulta && !trial && role === "artist" && !ctx.task ? marksRequestOfRun(project.slug, run.reason) : null;
  const readOnly = !!consulta || role === "qa" || asks || !!marksReq;
  // AUDIT-1: a builder's run formats or type-checks after each edit when the project names a command for it.
  const editHooks = !readOnly && !sketch && role === "taller" ? afterEditHooks(project.settings?.qa?.after_edit) : undefined;
  // PLA-I68-4: Camino's commit rules, checked before a builder's run pushes or opens a PR (and after each commit when
  // the owner asked); only once the owner chose them in Camino.
  const commitHook = !readOnly && !sketch && role === "taller" ? await commitHooks(db, project, tmp, startBranchOf(project.settings)).catch(() => null) : null;
  // PLA-I75 (Conexiones): the seat's own tools from the catalog, pinned, reading only unless the owner turned a write
  // tool on (a read-only run gets none). PLA-I76-1: keys never reach the run (sealConnections, below). A trial
  // carries none. A read that fails leaves the run with Plania alone, and the run's events say so.
  // PLA-I83-7: MCP servers run outside the Mac's sandbox, so a sealed run carries none of the seat's connections.
  // PLA-I86-3: nor does a sketch: it reaches no key.
  // PLA-I60-8: nor does a run on a remote worker (its keys would have to leave this machine).
  // PLA-I105-2: a builder on a project Plania can start a copy of carries the built-in browser (see builderBrowser).
  const ownBrowser = builderBrowser({ role, lane: run.lane, capture: !!project.settings?.capture, readOnly, trial: !!trial, sketch: !!sketch, sealed: !!sealedKind, remote: !!place });
  const conn = trial || sealedKind || sketch || place
    ? null
    : await runConnections(db, ctx.agent, { project, env, readOnly, planiaDb: liveDatabaseName(env.DATABASE_URL), qaBrowser: !!qa?.browser || ownBrowser }).catch((e: unknown) => {
        console.warn(`[runner] run ${run.id}: connections not read, Plania only (${e instanceof Error ? e.message : String(e)})`);
        return { servers: {}, deny: [], allow: {}, env: {}, skipped: [{ server: "*", why: "unknown" as const }] };
      });
  // PLA-I75 review: deny rules can only name tools Plania knows; this hook refuses every other tool of a connected server.
  const allowFile = path.join(tmp, "conexiones-allow.json");
  const connHook = conn && Object.keys(conn.servers).length ? connectionHook(Object.keys(conn.servers), allowFile) : null;
  if (connHook) writeFileSync(allowFile, JSON.stringify({ servers: conn!.allow }), { mode: 0o600 });
  if (conn?.skipped.length) {
    await runWrite(db, run, (uow) =>
      uow.insert("events", { projectId: project.id, taskKey: run.taskKey, type: "run.connections_skipped", actor: { agent: "plania", session_id: "plania-runner" }, payload: { run_id: run.id, agent: ctx.agent.slug, skipped: conn.skipped } }),
    ).catch(() => undefined);
  }
  // PLA-I76-2: a run that can write checks every commit, push and PR for secrets before it leaves (patterns, plus every
  // secret value Plania holds, passed as salted hashes only).
  const secretHook = readOnly ? null : deliveryHook(tmp, startBranchOf(project.settings), knownSecrets(env, appValuesOf(project)));
  const pre = [...(secretHook ? [secretHook] : []), ...(commitHook?.PreToolUse ?? []), ...(connHook ? [connHook] : []), ...(ownBrowser ? [builderBrowserHook()] : [])];
  const hooks =
    editHooks || commitHook || connHook || secretHook || ownBrowser
      ? { ...(pre.length ? { PreToolUse: pre } : {}), ...(editHooks?.PostToolUse || commitHook?.PostToolUse ? { PostToolUse: [...(editHooks?.PostToolUse ?? []), ...(commitHook?.PostToolUse ?? [])] } : {}) }
      : undefined;
  // PLA-I2-9: a run of Plania itself also may not reach the live database or apply a migration. On this branch the live
  // data is a devva store: the rules name the live store's prefix and the engine's token file.
  const self = isSelfProject(repoPathOf(project.slug, project.settings, env), deps.serverRoot ?? serverRoot());
  // PLA-334: a product owner's work run may plan but not write the app's files, commit, push or open a PR.
  const laneRules = sketch ? [...SKETCH_DENY_RULES, ...sketchRunRules(repoPathOf(project.slug, project.settings, env))] : consulta ? CONSULTA_DENY_RULES : trial ? TRIAL_DENY_RULES : marksReq ? QA_DENY_RULES : role === "qa" || asks ? QA_DENY_RULES : role === "product-owner" ? PO_DENY_RULES : [];
  const connDeny = conn?.deny ?? [];
  // PLA-I83-7: a sealed run also carries the live-store group and, on the Mac, its wall (sandbox block + path deny rules).
  // With the setting off the file is byte for byte what it was.
  const liveRules = self || sealedKind ? selfRules(liveStorePrefix(env), env.DEVVA_TOKEN_FILE) : [];
  const wall =
    sealedKind && sealWall === "mac"
      ? macWall({ checkout, worktreesRoot: root, shim: HEAVY_SHIM, self, others: (deps.planiaPlaces ?? planiaPlaces)({ checkout, worktreesRoot: root, env }) })
      : null;
  // PLA-I87-6: no reading the owner's personal folders, unless the project's repo or the run's copy lives in one.
  const personal = personalRulesFor(place ? place.home : home(env), place ? [cwd, root] : [repoPathOf(project.slug, project.settings, env), cwd, root, checkout]);
  // PLA-298: a build Llaves handed app keys may not print them (src/runner/deny.ts buildKeyRules). Same condition as the
  // build's test variables below.
  const handed = role === "taller" && run.lane === "work" && !trial && !readOnly && !self && !place ? testEnvNames(project.settings) : [];
  const keyRules = handed.length ? buildKeyRules(handed, buildKeyDirs(project)).map((r) => r.rule) : [];
  const runSettings = { ...denySettings([...laneRules, ...liveRules, ...(wall?.deny ?? []), ...connDeny, ...keyRules], personal), ...(hooks ? { hooks } : {}), ...(wall ? { sandbox: wall.sandbox } : {}) };
  // PLA-I3-7: inside the container Claude Code's own sandbox is on as well; the deny rules stay as policy.
  const inContainer = !!sealedKind && sealWall === "container";
  writeFileSync(settingsPath, JSON.stringify(inContainer ? withClaudeSandbox(runSettings) : runSettings), { mode: 0o600 });
  // A run sealed in a container writes its own event once it has started, with the container's name and image.
  if (sealedKind && !inContainer) {
    await runWrite(db, run, (uow) =>
      uow.insert("events", { projectId: project.id, taskKey: run.taskKey, type: "run.sealed", actor: { agent: "plania", session_id: "plania-runner" }, payload: { run_id: run.id, kind: sealedKind } }),
    ).catch(() => undefined);
  }
  const mcpConfigPath = path.join(tmp, "mcp.json");
  // PLA-I67-6: a trial reaches no Plania server at all, so it cannot write to the delivery's ticket.
  // PLA-I76-1: keyed servers start through the key launcher (local) or Plania's proxy (remote); no value in the config.
  // PLA-I60-8: a remote worker's runs reach Plania over the LAN address (PLANIA_REMOTE_MCP_URL).
  // PLA-I3-7: a container reaches the machine's loopback through the host's name.
  const localMcpUrl = env.PLANIA_MCP_URL || "http://127.0.0.1:3737/mcp";
  const planiaMcpUrl = place ? place.mcpUrl : inContainer ? containerUrl(localMcpUrl) : localMcpUrl;
  const sealed = conn ? sealConnections(conn.servers, conn.env, { tmp, planiaMcpUrl }) : {};
  runModes.set(run.id, readOnly);
  // PLA-I86-3: a sketch reaches no Plania server either, so it cannot open a PR, finish or write to the plan.
  writeFileSync(mcpConfigPath, JSON.stringify(trial || sketch ? { mcpServers: {} } : mcpConfig(planiaMcpUrl, qa?.browser || ownBrowser ? browserServer(env) : null, runSession(run.id), sealed)), { mode: 0o600 });

  // PLA-I46-12: only this role's packs, written fresh (whatever an earlier run left is cleared first).
  // AUDIT-3: by default they go in a plugin in the run's temp folder, loaded with --plugin-dir, and the worktree is
  // left alone (whatever an older run left there is cleared). PLANIA_KIT_MODE=worktree keeps the older delivery.
  // PLA-I67-2: the factory kit merged with the owner's skills in scope (src/runner/skills.ts).
  const carried = consulta ? [] : trial ? await trialKit(db, ctx.agent, trial, env, role) : await resolvedKit(db, ctx.agent, env, fn ?? role);
  const inWorktree = !place && env.PLANIA_KIT_MODE === "worktree";
  const packs = inWorktree ? writePacks(cwd, carried) : [];
  if (!inWorktree && !consulta && !place) clearPacks(cwd);
  const kitDir = path.join(tmp, "kit");
  const kit = inWorktree ? [] : writeKitPlugin(kitDir, carried);
  // AUDIT-1: the builder is told the checks its delivery will meet.
  // PLA-I99-2: a step of an initiative names the entries finish runs for it; the close runs the ones marked close.
  const isStep = role === "taller" && ctx.taskRow?.id ? !!(await readerOf(db).get("tasks", { id: ctx.taskRow.id }))?.parentId : false;
  const checks = role === "taller" && ctx.task ? (project.settings?.qa?.verify ?? []).filter((v) => !isStep || v.when !== "close").map((v) => ({ name: v.name, command: v.command })) : [];
  // PLA-I82-25: a build gets the project's test variables from the app's env as Plania keeps it, never by reading the
  // main checkout itself; the worktree's own env files win.
  // PLA-363: they, and the checks it is told about, name its initiative's own test database, made before it starts.
  const builds = role === "taller" && run.lane === "work" && !trial && !readOnly && !place && !isSelfProject(repoPathOf(project.slug, project.settings, env), deps.serverRoot ?? serverRoot());
  const shared = builds ? (deps.testEnv ?? ((p: Project, dir: string) => buildTestEnv(p, dir)))(project, cwd) : {};
  const ownTests = builds ? await prepareTestDbs(db, project, ctx.task?.key ?? null, appValuesOf(project), shared, checks.map((v) => v.command)) : null;
  const testEnv = ownTests?.env ?? shared;
  const verify = checks.map((v) => ({ ...v, command: ownTests?.command(v.command) ?? v.command }));

  // PLA-I67-4: the seat's references, copied into this run's temp folder and recorded as carried. Not for a question
  // (Preguntar) or a QA review, which judge on their own.
  const refsDir = path.join(tmp, "refs");
  const references = consulta || qa || trial || sketch ? [] : await carryReferences(db, { projectId: project.id, agentId: ctx.agent.id, runId: run.id, dir: refsDir }).catch(() => [] as ReferenceLine[]);

  const goal = await projectGoal(db, project.id);
  const planiaSession = runSession(run.id);
  const idea = sketch ? ((await readerOf(db).get("tasks", { projectId: project.id, key: sketch.taskKey })) ?? null) : null;
  // PLA-I102-4: a question about one idea (Sigue investigando) gets Research's question prompt for that idea.
  const askedKey = consulta ? ideaKeyOfReason(run.reason) : null;
  const askedRow = askedKey ? await readerOf(db).get("tasks", { projectId: project.id, key: askedKey }) : undefined;
  const askedIdea = askedKey ? { key: askedKey, title: askedRow?.title ?? askedKey } : null;
  const sketchRound = sketch ? await readerOf(db).get("sketchRounds", { id: sketch.roundId }) : undefined;
  const prompt = sketch
    ? sketchPrompt({ agent: ctx.agent.name, role, project: { slug: project.slug, title: project.title }, idea: { key: sketch.taskKey, title: idea?.title ?? sketch.taskKey, scope: idea?.scope?.trim() ? idea.scope.slice(0, 4000) : null, ownerWords: idea?.ownerWords ?? null }, angle: sketch.angle as SketchAngle, n: sketch.n, count: sketchRound?.count ?? 1, cwd, branch: sketch.branch, kit })
    : trial
    ? trialPrompt({ agent: ctx.agent.name, role, project: { slug: project.slug, title: project.title }, trial, scope: await trialScope(db, trial.projectId, trial.taskKey).catch(() => null), cwd, kit })
    : consulta && askedIdea
    ? ideaConsultaPrompt({ agent: ctx.agent.name, project: { slug: project.slug, title: project.title }, idea: askedIdea, consulta, cwd, sessionId: planiaSession })
    : consulta
    ? consultaPrompt({ agent: ctx.agent.name, project: { slug: project.slug, title: project.title }, consulta, cwd, sessionId: planiaSession, copy: readCopy })
    : marksReq
      ? marksPrompt({ agent: ctx.agent.name, project: { slug: project.slug, title: project.title }, request: marksReq, sessionId: planiaSession, imageDir: uploadDir(project.slug) })
      : qa?.prompt ?? userPrompt({
    agent: ctx.agent.name,
    role,
    project: { slug: project.slug, title: project.title, startBranch: startBranchOf(project.settings) },
    goal,
    task: ctx.task ? { key: ctx.task.key, title: ctx.task.title } : null,
    workspace: { path: cwd, branch },
    stackedOn: stacked,
    oneBranch: oneBranch ? { key: oneBranch.key, branch: oneBranch.branch, ...(ownFolder ? { own: ownFolder.branch } : {}) } : null,
    skeleton: role === "taller" && ctx.taskRow?.id ? await skeletonForStep(db, ctx.taskRow.id).catch(() => null) : null,
    continues: continued?.resume && resume === continued.resume && oneBranch ? { after: continued.after, initiative: oneBranch.key } : null,
    sessionId: planiaSession,
    reason: run.reason?.trim() || null,
    packs,
    kit,
    verify,
    verifyInFinish: project.settings?.qa?.verify_on_finish === true,
    handoff: handoff ?? back?.fresh ?? null,
    fn,
    changes: ctx.task ? await ownerChangesOf(db, project.id, ctx.task.key).catch(() => null) : null,
    conflict: ctx.task ? await conflictBackOf(db, project.id, ctx.task.key).catch(() => null) : null,
    answers: ctx.task ? await ownerAnswersOf(db, project.id, ctx.task.key).catch(() => []) : [],
    images: ctx.task ? await taskImagePaths(db, project.id, ctx.task.key).catch(() => []) : [],
    references,
  });
  // PLA-I67-3: the owner's approved lessons ride in the prompt, bounded (not for QA, a question, or a delivery question).
  // PLA-I67-5: within what the always-on budget leaves after the role prompt, «tu manera» and the skill list.
  const carriedLessons = consulta || qa || asks ? [] : await lessonsForRun(db, ctx.agent, lessonRoomOf(await fixedWords(db, ctx.agent, carried, env))).catch(() => []);
  const lessonText = lessonBlock(carriedLessons);
  // PLA-I69-5, PLA-130: how the app addresses people (Marca → Estilo → Trato) rides in every run that writes for it.
  const voiceText = consulta || qa ? "" : voiceBlock(project.slug);
  // PLA-I59-1: the motor this run asks for (QA lane > the seat, or its Preguntar values > the company > none).
  // PLA-I73-6: a Taller step's own effort from the plan.
  const stepRow = role === "taller" && ctx.taskRow?.id ? ((await readerOf(db).get("tasks", { id: ctx.taskRow.id })) ?? null) : null;
  const planStep = stepRow ? await planStepFor(db, stepRow).catch(() => null) : null;
  const stepEffort = planStep?.effort ?? null;
  const motor = resolveMotor({
    stepEffort,
    qaModel: qa?.model ?? null,
    consulta: !!consulta,
    sketch: !!sketch,
    seat: { model: ctx.agent.motorModel, effort: ctx.agent.motorEffort, consultaModel: ctx.agent.consultaModel, consultaEffort: ctx.agent.consultaEffort },
    company: { model: settings.defaultModel, effort: settings.defaultEffort },
  });
  // PLA-I3-12 (PLA-I86-1): what a function's run is offered of Plania's tools: its allow-list, and every other tool the
  // server registers named as disallowed so it is not in the run's context. The server still serves and checks every
  // tool. A trial reaches no Plania server, so it is offered nothing either way.
  // PLA-I97-8: a role seat gets its role's list from kit/tools.json the same way (no list there: every tool, as before).
  // PLA-I103-3 (H-4): a Preguntar run (consulta) gets the kit's consulta list, reads and answer_consulta, whoever's
  // seat answers it (PLA-I86-1: the planner's function list has no answer_consulta, which that run must call).
  let offered: { allowed: string[]; disallowed: string[] } | null = null;
  const listed = trial || sketch ? null : consulta ? consultaTools() : fnDef ? fnDef.tools : roleTools(role);
  if (listed) {
    const all = await planiaToolNames().catch(() => null);
    if (!all) {
      rmSync(tmp, { recursive: true, force: true });
      return fail("fail: the tool list could not be read");
    }
    // PLA-I97-8: a tool the run's own settings deny (its lane's rules) is not pre-approved; it goes to disallowed.
    offered = offeredTools({ tools: withoutDenied(listed, [...DENY_RULES, ...laneRules]) }, all);
  }
  // PLA-I82-34: a Haiku build or a large step gets more turns.
  const maxTurns = turnsFor({ base: settings.maxTurns, consulta: !!consulta, model: motor.model, large: role === "taller" && isLargeStep(planStep) });
  // PLA-I95-4: every lane's prompt says the run's real limits, so a run can plan its end instead of being cut off.
  const limitsText = limitsLine({ turns: maxTurns, minutes: settings.timeoutMinutes, startedAt: new Date() });
  const args = claudeArgs({
    prompt: [prompt, lessonText, voiceText, limitsText].filter(Boolean).join("\n\n"),
    allowedTools: offered?.allowed ?? null,
    disallowedTools: offered?.disallowed ?? null,
    // PLA-I95-3: the role's built-in tools (a function seat runs as its role).
    tools: ROLE_TOOLS[role],
    settingsPath,
    mcpConfigPath,
    systemPromptPath,
    maxTurns,
    resume,
    model: motor.model,
    effort: motor.effort,
    pluginDir: kit.length ? kitDir : null,
    addDirs: references.some((r) => r.path) ? [refsDir] : [],
    isolation: isolationOf(env),
    // AUDIT-6: the QA report comes back as validated JSON (the fenced block in its brief stays as the fallback).
    jsonSchema: qa?.jsonSchema ?? null,
  });
  const command = claudeCommand(ctx.agent.adapterConfig, env);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = path.join(logDirOf(deps, env), `${stamp}-${ctx.agent.slug}-${run.id.slice(0, 8)}.jsonl`);
  const startedAt = new Date();

  // Plan readings are written as they stream; the run's end waits for them, so the next wake reads them.
  const readings: Promise<unknown>[] = [];
  const reader = new StreamReader((reading) => {
    readings.push(recordReading(db, { ...reading, source: "stream", runId: run.id }).catch(() => undefined));
  });
  trackActivity(reader, run, project);
  const onStdout = liveFlusher(db, run, reader, deps.liveFlushMs ?? 5_000);
  // PLA-I60-3: the real runner starts the run through wrapper.mjs, detached, so it outlives a server restart. Tests
  // that inject spawn keep the piped child.
  // AUDIT-1: finish may run the project's checks before it answers, so a Plania tool call may take minutes.
  // PLA-I2-13: an allow-list; the project's settings.runner.env names the extra variables its runs get.
  // PLA-158 (F-31): a builder's run on a project whose copies have their own bases works on <db>_taller, never the
  // app's database: the variable goes in the process environment, which wins over the app's env files.
  let tallerEnv: Record<string, string> = {};
  // PLA-I60-8: a remote worker's build uses that machine's own env files and database; none of the three below.
  if (role === "taller" && run.lane === "work" && !trial && !readOnly && !place) {
    const made = await tallerDatabase(db, project);
    if (made && !made.ok) return fail(`fail: no taller database (${made.error})`);
    if (made) tallerEnv = made.env;
  }
  // PLA-I82-25: testEnv (above) carries the project's test variables; the taller database wins over them.
  // PLA-I73-5: Taller's heavy commands take turns through the heavy-work queue.
  // PLA-I99-8: with the run's id, so the wrapper notes the time it waits for a slot (not counted against its limit).
  const heavy = role === "taller" && run.lane === "work" && !trial && !readOnly && !place ? heavyEnv(root, env, process.platform, run.id) : {};
  // PLA-I76-1: the run's own token, revoked when it ends; never the runner's long-lived one. Connection keys are not
  // here either: sealConnections put them in one-shot key files and Plania's proxy.
  // PLA-I103-4: a question run's token reads and answers (answer_consulta); the server refuses it any other write.
  // PLA-I86-3: a sketch gets no token (it reaches no Plania), none of the project's named variables, no test variables,
  // no Taller database and no heavy queue (those three need lane work, above); it does not start if any slipped in.
  // PLA-I95-2: PLANIA_RUN_MEMORY=off starts the run with Claude Code's auto-memory off.
  const memoryEnv: Record<string, string> = autoMemoryOff(env) ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } : {};
  // PLA-I103-16 (H-17): a run of Plania itself starts with the store's prefix naming its folder's own throwaway store and
  // the jobs off, never without them (src/self/plania-self.ts selfRunEnv). The check below still refuses a start whose
  // variables or folder point at the live one. Not for a remote worker's run: that machine has its own store.
  const selfEnv = self && !sketch && !place ? selfRunEnv(env, cwd) : null;
  if (self && !sketch && !place && !selfEnv) {
    rmSync(tmp, { recursive: true, force: true });
    return fail("fail: the run's test database would be the live database");
  }
  // PLA-I100-3: the run's shell finds node, the project's package manager, gh and Postgres's client programs: their
  // folders, looked for on this machine, go after what PATH has (a remote run's are looked for on its own machine).
  const toolDirs = place ? [] : (deps.toolDirs ?? runToolDirs)(env, cwd);
  const runEnvValue = sketch
    ? childEnv(env, memoryEnv, [], toolDirs)
    : childEnv(env, { ...memoryEnv, ...testEnv, ...tallerEnv, ...heavy, ...selfEnv, PLANIA_RUNNER_TOKEN: await issueRunToken(db, run.id, place ? null : hostname(), { answerOnly: !!consulta }), ...(env.MCP_TOOL_TIMEOUT ? {} : { MCP_TOOL_TIMEOUT: String(30 * MINUTE) }) }, projectEnvNames(project.settings), toolDirs);
  const sketchProblem = sketch ? sketchEnvProblem(runEnvValue, project, appValuesOf(project)) : null;
  if (sketch && sketchProblem) {
    rmSync(tmp, { recursive: true, force: true });
    await setSketch(db, sketch, { status: "failed", summary: `fail: ${sketchProblem}`, endedAt: new Date() }).catch(() => undefined);
    return fail(`fail: ${sketchProblem}`);
  }
  if (place) {
    // PLA-I60-8: what the remote worker starts. Its own environment is the base there; only what Plania adds travels
    // (the run's token, revoked when the run ends, and the tool timeout). Status stays starting until the worker's
    // heartbeat names the process; the knowledge rows are written now, as a local start writes them.
    place.out = {
      command: path.basename(command),
      args,
      cwd,
      checkout: copyPlan,
      // The one token issued above (runEnvValue), never a second one.
      env: { ...memoryEnv, PLANIA_RUNNER_TOKEN: runEnvValue.PLANIA_RUNNER_TOKEN!, ...(env.MCP_TOOL_TIMEOUT ? { MCP_TOOL_TIMEOUT: env.MCP_TOOL_TIMEOUT } : { MCP_TOOL_TIMEOUT: String(30 * MINUTE) }) },
      // The project's extra variable names (settings.runner.env); their values come from the worker's environment.
      names: projectEnvNames(project.settings),
      tmp,
      timeoutMs: settings.timeoutMinutes * MINUTE,
      readOnly,
    };
    await runWrite(db, run, (uow) =>
      uow.update("agentRuns", { id: run.id }, { resumed: !!resume, claudeSessionId: resume, cwd, worktreePath: worktree, branch, requestedModel: motor.model, requestedEffort: motor.effort, promptVersion, skills: carried.map(skillVersion), mannerVersion: mannerStamp }),
    );
    await recordKnowledge(db, run.id, { skills: carried, manner: mannerStamp, lessons: carriedLessons }).catch(() => undefined);
    return { kind: "started", runId: run.id, summary: `started on ${run.workerId ?? "a remote worker"}${resume ? " (resumed)" : ""}`, taskKey };
  }
  // PLA-I2-9: the check behind the deny rules: a run of Plania itself never starts pointed at the live database (here,
  // the live store). PLA-I83-7: nor does a sealed run, by its variables; its folder is the product's, whose env files
  // say nothing about Plania's store.
  const selfProblem = self || sealedKind ? selfRunProblem(runEnvValue, self ? cwd : null, env) : null;
  if (selfProblem) return fail(`fail: ${selfProblem}`);
  const supervised = {
    command,
    args,
    cwd,
    env: runEnvValue,
    logPath,
    timeoutMs: deps.timeoutMs ?? settings.timeoutMinutes * MINUTE,
    // PLA-I99-6: the time the run waits inside finish while Plania runs the project's checks does not count.
    // PLA-I99-8: nor the time its own heavy commands wait for a slot.
    extraMs: () => verifyCreditMs(sessionsOf(run.id)) + heavyWaitMs(waitsDir(root, run.id)),
    graceMs: deps.graceMs ?? 30_000,
    kill: deps.kill ?? defaultKill,
    onStdout,
  };
  // PLA-I3-6: with PLANIA_MOTOR_DIR set and El motor answering there, the motor owns the run; otherwise the wrapper.
  // PLA-I3-7: a sealed run starts only on the motor, in its container; with no motor, or no sign-in for the container,
  // it does not start at all (never unsealed).
  // PLA-I83-7: a run sealed by the Mac's sandbox carries its wall in its settings file, and starts like any other.
  let proc: Supervised;
  if (sealedKind && inContainer) {
    const endSealed = async (why: string) => {
      await revokeRunToken(db, run.id).catch(() => undefined);
      rmSync(tmp, { recursive: true, force: true });
      return fail(`fail: ${why}`);
    };
    const motorDir = motorDirOf(env);
    if (!motorDir) return endSealed("sealed run needs El motor (PLANIA_MOTOR_DIR)");
    const hooksDir = path.dirname(DELIVERY_HOOK_SCRIPT);
    const sealed = sealedLaunch({ kind: sealedKind, slug: project.slug, settings: project.settings?.sealed, runId: run.id, cwd, runDir: tmp, hooksDir, args, env: runEnvValue });
    if (!sealed.ok) return endSealed(sealed.why);
    for (const file of [settingsPath, mcpConfigPath]) writeFileSync(file, containerJson(readFileSync(file, "utf8"), tmp, hooksDir), { mode: 0o600 });
    try {
      proc = await startRun({ ...supervised, command: sealed.launch.command, args: sealed.launch.args, env: sealed.launch.env, runId: run.id, pollMs: deps.pollMs, motorDir, container: sealed.launch.container });
    } catch (e) {
      return endSealed(`sealed run not started (${e instanceof Error ? e.message : String(e)})`);
    }
    // Names only: which container and image, never the environment.
    await runWrite(db, run, (uow) =>
      uow.insert("events", { projectId: project.id, taskKey: run.taskKey, type: "run.sealed", actor: { agent: "plania", session_id: "plania-runner" }, payload: { run_id: run.id, kind: sealedKind, container: sealed.launch.container.name, image: sealed.launch.container.image } }),
    ).catch(() => undefined);
  } else {
    proc = (deps.detached ?? !deps.spawn)
      ? await startRun({ ...supervised, runId: run.id, spawnDetached: deps.spawnDetached, pollMs: deps.pollMs, motorDir: motorDirOf(env) })
      : supervise({ ...supervised, spawn: deps.spawn ?? defaultSpawn });
  }

  await runWrite(db, run, (uow) =>
    uow.update(
      "agentRuns",
      { id: run.id },
      {
        status: "running",
        summary: "running",
        pid: proc.pid,
        resumed: !!resume,
        claudeSessionId: resume,
        cwd,
        worktreePath: worktree,
        branch,
        logPath,
        startedAt,
        requestedModel: motor.model,
        requestedEffort: motor.effort,
        // AUDIT-2: what this run was given (a resumed session keeps the prompt it started with, so none is named).
        promptVersion,
        skills: carried.map(skillVersion),
        mannerVersion: mannerStamp,
      },
    ),
  );
  // PLA-I67-3: one row per skill, lesson and manner version this run carried.
  // PLA-I67-6: not for a trial, so the seat's counts read only real work.
  if (sketch) await setSketch(db, sketch, { status: "running", runId: run.id, worktreePath: worktree, summary: "running" });
  else if (!trial) await recordKnowledge(db, run.id, { skills: carried, manner: mannerStamp, lessons: carriedLessons }).catch(() => undefined);
  else await setTrial(db, trial.id, { status: "running", summary: "running", afterSkills: carried.map(skillVersion) });

  const entry: LiveRun = { runId: run.id, agentId: ctx.agent.id, projectId: project.id, role, proc, finished: Promise.resolve(), stopReason: null };
  entry.finished = proc.done
    .then(async (exit) => {
      await Promise.all(readings);
      return exit;
    })
    // PLA-I3-7: a container stopped from outside ends as stopped, not failed.
    .then((exit) => finishRun(db, { run: { ...run, startedAt }, agent: ctx.agent, project, reader, exit, stopReason: entry.stopReason ?? sealedStopOf(exit), cwd }, deps))
    .catch(() => undefined)
    .finally(() => {
      live.delete(run.id);
      rmSync(tmp, { recursive: true, force: true });
      if (!consulta) clearPacks(cwd);
    });
  live.set(run.id, entry);
  return { kind: "started", runId: run.id, summary: `started${resume ? " (resumed)" : ""}`, taskKey };
}

// PLA-I76-2: the app env file's values (for the delivery hook's hashed list); none when the app is not on this machine.
function appValuesOf(project: Project): Map<string, string> {
  try {
    return appEnvOf(project).env.values;
  } catch {
    return new Map();
  }
}

// PLA-381: the checkout's modules for a new worktree. The app's install scripts run on them with the app's own values
// (a new worktree has no env file), never the server's. A failure leaves no modules: the run installs them itself.
// lending: the folders being prepared now. A run whose folder prewarmQueued is still preparing waits for it: its scripts
// may take a while, and a failed one removes the modules.
const lending = new Map<string, Promise<unknown>>();
async function lendModules(project: Project, repo: string, to: string): Promise<void> {
  const env = checkoutEnv(workspaceEnvExtra(to, appValuesOf(project)));
  const work = cloneModules(repo, to, (cmd, o) => shellExec(cmd, { ...o, env })).catch(() => false);
  lending.set(to, work);
  await work;
  lending.delete(to);
}

// PLA-298: the folders that hold the app's env file (the repo and the start copy), for buildKeyRules.
function buildKeyDirs(project: Project): string[] {
  try {
    const { dirs } = appEnvOf(project);
    return [dirs.repo, dirs.prueba].filter((d): d is string => !!d);
  } catch {
    return [];
  }
}

// PLA-298: rewrite a finished run's log with every known value hidden. Atomic, mode 0600; a log it cannot read or
// write is left as it is (the run's record does not depend on it). True when something was hidden.
export function scrubRunLog(logPath: string, known: string[]): boolean {
  if (!known.length) return false;
  // JSON escapes some characters; a value is hidden in the form it was written in, raw and JSON-escaped.
  const forms = [...new Set(known.flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]))];
  let hid = false;
  // The stream log and the wrapper's exit file (it may carry the last output lines).
  for (const file of [logPath, exitPathOf(logPath)]) {
    try {
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      const clean = scrubText(text, forms);
      if (clean === text) continue;
      const tmp = `${file}.plania-${process.pid}-${Date.now()}`;
      writeFileSync(tmp, clean, { mode: 0o600 });
      renameSync(tmp, file);
      hid = true;
    } catch {
      // unreadable or unwritable: left as it is
    }
  }
  return hid;
}

// PLA-I82-25: the project's test variables for a build in cwd (src/runner/run-env.ts testEnvOf), from the app's env as
// Plania keeps it; names the worktree's own env files set are left out. Nothing is written into the checkout.
export function buildTestEnv(project: Project, cwd: string, app: Map<string, string> = appValuesOf(project)): Record<string, string> {
  if (!app.size) return {};
  const own = new Set<string>();
  for (const f of ENV_FILES) {
    try {
      const full = path.join(cwd, f);
      if (existsSync(full)) for (const k of parseEnv(readFileSync(full, "utf8")).keys()) own.add(k);
    } catch {
      // unreadable: the app's value goes in
    }
  }
  return testEnvOf(app, project.settings, own);
}

// ---- Finish

// PLA-I60-8: where a session can be resumed. A local run's is its folder; a remote run's is its worker and folder, so a
// session is never resumed on a machine that does not have it, even where two machines use the same folder names.
export const sessionPlace = (remoteWorker: string | null | undefined, cwd: string): string => (remoteWorker ? `${remoteWorker}:${cwd}` : cwd);

export type FinishInput = {
  /** PLA-I60-8: the worker on another machine the run ran on (finishRemote); null for this machine's own runs. */
  remoteWorker?: string | null;
  run: AgentRun;
  agent: Agent;
  project: Project;
  reader: StreamReader;
  exit: ExitInfo;
  stopReason: string | null;
  cwd: string;
};

// PLA-I52-6: the head a question run started at, checked again when it ends (it must not have moved).
const askHeads = new Map<string, string | null>();
export async function askHeadCheck(runId: string, cwd: string, git: GitFn): Promise<{ before: string | null; after: string | null; moved: boolean } | null> {
  if (!askHeads.has(runId)) return null;
  const before = askHeads.get(runId) ?? null;
  askHeads.delete(runId);
  const h = await git(["rev-parse", "HEAD"], cwd).catch(() => null);
  const after = h && h.code === 0 ? h.stdout.trim() : null;
  return { before, after, moved: !!before && !!after && before !== after };
}
export const markAskHead = (runId: string, head: string | null) => askHeads.set(runId, head);

// Plania's own calls are counted elsewhere; null when the run used no other server.
const mcpCallsOf = (reader: StreamReader) => {
  const t = reader.mcpTally();
  delete t.plania;
  return Object.keys(t).length ? t : null;
};

// PLA-I60-8: the remote side's entry points (src/runner/remote.ts).
export const startRemote = (db: Db, run: AgentRun, ctx: WakeContext, deps: RunnerDeps, place: RemotePlace) => start(db, run, ctx, deps, place);
export const endRunWithoutProcess = endWithoutProcess;

// PLA-I96-1: what a run used itself. A result line with model_usage_since_last_result says it; an older CLI's says only
// the session's running total, which is cut by what the session's earlier runs already recorded.
export async function ownModelsOf(db: Db, runId: string, result: RunResult): Promise<ModelTokens[]> {
  if (result.ownUsage || !result.sessionId || !result.models.length) return result.models;
  const earlier = (await readerOf(db).find("agentRuns", { claudeSessionId: result.sessionId, id: ne(runId), status: ["ok", "fail", "stopped"] }).catch(() => [])).reduce(
    (sum, r) => ({ input: sum.input + r.inputTokens, output: sum.output + r.outputTokens, cacheRead: sum.cacheRead + r.cacheReadTokens, cacheCreate: sum.cacheCreate + r.cacheCreateTokens }),
    { ...NO_COUNTS },
  );
  return minusEarlier(result.models, earlier);
}

export async function finishRun(db: Db, input: FinishInput, deps: RunnerDeps = {}): Promise<void> {
  const { run, agent, project, reader, exit } = input;
  // PLA-I76-1: the run is over; its token stops working before anything else is recorded.
  runModes.delete(run.id);
  setRunActivity(run.id, null);
  await revokeRunToken(db, run.id).catch(() => undefined);
  const heads = await askHeadCheck(run.id, input.cwd, deps.git ?? defaultGit);
  if (heads?.moved) {
    await runWrite(db, run, (uow) =>
      uow.insert("events", { projectId: project.id, taskKey: run.taskKey, type: "probador.answer_moved_head", actor: { agent: "plania", session_id: "plania-probador" }, payload: { run_id: run.id, before: heads.before, after: heads.after } }),
    ).catch(() => undefined);
  }
  reader.end();
  // PLA-298: the run's log on this machine keeps no secret value: the app's keys (a build may have been handed some)
  // and Plania's own are replaced with «(oculto)» once the run is over, before anything reads the log again.
  {
    const logPath = run.logPath ?? (await readerOf(db).get("agentRuns", { id: run.id }).catch(() => undefined))?.logPath ?? null;
    if (logPath) scrubRunLog(logPath, knownSecrets(deps.env ?? process.env, appValuesOf(project)));
  }
  const result = reader.result;
  const endedAt = new Date();
  let status: "ok" | "fail" | "stopped";
  let summary: string;
  let tokens = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 };
  let usageKnown = true;
  let turns = reader.liveTurns;
  const stopped = input.stopReason && input.stopReason !== "timeout" ? input.stopReason : null;
  let refused = false;

  if (result) {
    // PLA-I96-1: the run's own usage, never the session's running total carried over from earlier runs.
    result.models = await ownModelsOf(db, run.id, result);
    tokens = sumTokens(result.models);
    // A result with turns but no modelUsage spent tokens nobody can count: unknown, which blocks.
    // PLA-I2-12: a signed-out Claude spent nothing; its missing usage must not block the next run.
    const signedOut = isSignedOut(result);
    // PLA-I100-2: every run says when this machine's Claude sign-in ends; near the end the owner gets one card.
    if (result.credentialExpiresAt) await noteSignInEnding(db, { expiresAt: result.credentialExpiresAt, project, machine: input.remoteWorker ?? null }, { env: deps.env ?? process.env }).catch(() => undefined);
    usageKnown = result.hasModelUsage || result.numTurns === 0 || signedOut;
    if (!usageKnown) tokens = reader.liveTokens;
    turns = result.numTurns;
    const sid = result.sessionId ? `, session ${result.sessionId.slice(0, 8)}` : "";
    if (stopped) {
      status = "stopped";
      summary = `stopped: ${stopped} (${result.subtype}, ${turns} turns${sid})`;
    } else if (signedOut) {
      status = "fail";
      summary = `fail: signed out (${turns} turns${sid})`;
    } else if (result.refusal) {
      // PLA-I103-8 (H-8): the model declined to go on (stop reason refusal). Not an ordinary failure: the same run
      // again would be declined again, so it is recorded apart (stop reason refusal, with the category) and the
      // failed-run sweep hands the step to the owner instead of retrying it (src/runner/failed.ts).
      status = "fail";
      summary = `fail: model refusal (category ${result.refusal.category ?? "none"}, ${turns} turns${sid})`;
      refused = true;
    } else if (result.isError || result.subtype !== "success") {
      status = "fail";
      summary = `fail: ${result.subtype} (${turns} turns${sid})`;
    } else {
      status = "ok";
      summary = `ok: ${result.subtype}, ${turns} turns${sid}`;
    }
    const report = deps.reportTokens ?? reportTokens;
    if (run.taskKey && usageKnown) {
      for (const m of result.models) {
        await report(
          db,
          {
            project: project.slug,
            agent: agent.slug,
            task_key: run.taskKey,
            run_id: `${run.id}/${m.model}`.slice(0, 120),
            model: m.model,
            input: m.input,
            output: m.output,
            cache_read: m.cacheRead,
            cache_create: m.cacheCreate,
            at: endedAt.toISOString(),
          },
          sysCtx("runner.report_tokens"),
        ).catch(() => undefined);
      }
    }
  } else {
    // No result event (exit 143 after SIGTERM, a crash): 0 tokens reported, not an error.
    // The week's usage still counts what the stream showed so far.
    tokens = reader.liveTokens;
    status = stopped ? "stopped" : "fail";
    summary = stopped ? `stopped: ${stopped} (no result)` : "fail: no result";
  }
  if (exit.timedOut && status !== "ok") summary = `${summary} after timeout`.slice(0, 500);
  // PLA-I95-2: a run that loaded the account's own plugins (run isolation off) says so.
  if (reader.userPlugins.length) summary = `${summary} · personal plugins loaded: ${reader.userPlugins.join(", ")}`.slice(0, 500);
  // PLA-301: a run whose plan server never came up (the server restarted under it) did nothing on the plan. It ends as a
  // lost wake (stop reason plan_unreachable, one of the loop's CRASH_STOPS): the loop queues the step again after a
  // pause instead of counting this run as the worker's turn and handing the step to the owner.
  let stopReason = input.stopReason;
  if (refused) stopReason = REFUSAL_STOP;
  if (status !== "stopped" && run.lane !== "consulta" && reader.planUnreachable()) {
    status = "fail";
    summary = `fail: plan server unreachable (${reader.planServer ?? "unknown"}, ${turns} turns)`;
    stopReason = PLAN_UNREACHABLE;
  }

  // PLA-I46-12: a skill pack never reaches the app repo. One in the branch diff (or staged) fails the run.
  const consultaRun = run.lane === "consulta";
  const leaked = consultaRun ? [] : await packsInDiff(input.cwd, deps.git ?? defaultGit, startBranchOf(project.settings)).catch(() => [] as string[]);
  if (leaked.length > 0) {
    status = "fail";
    summary = `fail: pack file in the diff (${leaked.slice(0, 3).join(", ")}${leaked.length > 3 ? ", …" : ""})`;
  }

  const sessionId = result?.sessionId ?? reader.sessionId;
  // PLA-I67-6, PLA-I86-3: a trial or a sketch keeps no session and leaves nothing else behind (below).
  const trialId = trialIdOfRun(run);
  const sketchId = run.lane === "sketch" ? sketchIdOfRun(run) : null;
  // PLA-I100-1: the failed and refused tool calls sorted by fixed rules; the agent is never asked.
  const toolFailures = reader.toolFailures();
  const envFailures = envFailuresOf(toolFailures);
  // PLA-I108-5: the early skeleton's run leaves where its branch ended, so step 1 delivers it instead of building it
  // again (src/runner/skeleton-step.ts).
  // PLA-348: written before the run lets go of the branch. The build order no longer waits for the skeleton, so step 1
  // may already be queued behind this run's locks: it must find the skeleton recorded the moment it can start.
  const skeletonIdea = status === "ok" && !consultaRun ? skeletonIdeaOf(run.reason) : null;
  const stillLive = skeletonIdea && run.taskKey === skeletonIdea ? !!(await readerOf(db).get("agentRuns", { id: run.id, status: [...LIVE_STATUSES] })) : false;
  const skeletonEnd = stillLive ? await recordSkeletonBuilt(db, { project, ideaKey: skeletonIdea!, cwd: input.cwd, runId: run.id }, { git: deps.git ?? defaultGit }).catch(() => null) : null;
  // PLA-348: its checks run in this folder after the run lets go of it: marked before the release, so no admission
  // pass sees the folder and the branch free in between (skeletonChecks).
  const checkKeys = skeletonEnd?.clean ? (await readerOf(db).find("runLocks", { runId: run.id }).catch(() => [])).map((r) => r.lockKey).filter((k) => k.startsWith("cwd:") || k.startsWith("branch:")) : [];
  for (const k of checkKeys) skeletonChecks.set(k, Date.now() + SKELETON_CHECKS_MAX_MS);
  const checksDone = () => {
    if (!checkKeys.length) return;
    for (const k of checkKeys) skeletonChecks.delete(k);
    checkKeys.length = 0;
    kickQueue();
  };
  // PLA-I60-6: the end and the lock release in one write (the load test saw a finished run holding keys); the
  // session and the heartbeat row go in that same write.
  const finished = await runWrite(db, run, async (uow) => {
    const rows = await uow.update(
      "agentRuns",
      // PLA-I60-3: finishing is idempotent: a run another path already finished writes nothing more.
      { id: run.id, status: ["starting", "running"] },
      {
        status,
        summary: summary.slice(0, 500),
        endedAt,
        turns,
        claudeSessionId: sessionId,
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        cacheReadTokens: tokens.cacheRead,
        cacheCreateTokens: tokens.cacheCreate,
        tokensTotal: totalOf(tokens),
        // PLA-I96-2: the run's own list-price cost (null when the usage is unknown or the line carried none).
        costUsd: result && usageKnown ? costOf(result.models) : null,
        usageKnown,
        exitCode: exit.code,
        stopReason,
        // AUDIT-2 / AUDIT-7: the skills the stream showed it using, and how much context its last turn carried.
        skillsUsed: [...reader.skillsUsed].sort().slice(0, 40),
        contextTokens: reader.contextTokens,
        // PLA-I75: each mcp__ call the stream showed, ran, failed or blocked (Conexiones reads it).
        mcpCalls: mcpCallsOf(reader),
        // PLA-I100-1: what the run tripped on that was its environment's, by kind (Máquinas reads it).
        envFailures,
      },
    );
    if (rows.length === 0) return rows;
    await releaseLocks(uow.sql, run.id);
    // PLA-I57-1: a question's run never replaces the PO's own session (it ran elsewhere, with a different prompt).
    if (sessionId && !consultaRun && !trialId && !sketchId) {
      const key = { agentId: agent.id, projectId: project.id, workKey: run.workKey };
      const at = sessionPlace(input.remoteWorker, input.cwd);
      const session = await uow.get("agentSessions", key);
      if (session) await uow.update("agentSessions", key, { claudeSessionId: sessionId, cwd: at, runs: session.runs + 1, updatedAt: uow.now });
      else await uow.insert("agentSessions", { ...key, claudeSessionId: sessionId, cwd: at, runs: 1 });
    }
    if (!sketchId)
      await uow.insert("heartbeatRuns", {
        agentId: agent.id,
        startedAt: run.startedAt ?? run.queuedAt,
        endedAt,
        status: status === "stopped" ? "skipped" : status,
        adapter: RUNNER_ADAPTER,
        summary: summary.slice(0, 500),
        taskKey: trialId ? null : run.taskKey,
      });
    return rows;
  });
  if (finished.length === 0) return checksDone();
  // PLA-I67-4: which of the references it carried the run opened.
  await markOpened(db, run.id, reader.filesRead).catch(() => 0);
  // PLA-I100-1: a kind that repeats in this project gets one card for whoever runs Plania, never one per occurrence.
  if (envFailures) await raiseEnvCards(db, project, { env: deps.env ?? process.env, kinds: Object.keys(envFailures) as EnvFailureKind[], failures: toolFailures }).catch(() => undefined);

  // PLA-I86-3: a sketch keeps its answer and what it built; its copy stays until the owner keeps one and the round
  // discards the others (src/sketches/round.ts). Nothing else follows: it keeps no session and delivers nothing.
  if (sketchId) {
    const row = await sketchById(db, sketchId);
    if (row && (row.status === "running" || row.status === "queued")) {
      const secrets = knownSecrets(deps.env ?? process.env, appValuesOf(project));
      const diff = await sketchResult(deps.git ?? defaultGit, input.cwd).catch(() => null);
      await setSketch(db, row, {
        status: sketchStatusOf(status),
        summary,
        output: result?.resultText?.trim() ? scrubText(result.resultText.trim(), secrets).slice(0, SKETCH_OUTPUT_MAX) : null,
        diff: diff ? scrubText(diff, secrets) : null,
        endedAt,
      }).catch(() => undefined);
    }
    await notifyQueue(db);
    return;
  }
  // PLA-I67-6: a trial keeps its answer and what it changed in its copy, then the copy goes. Nothing else follows.
  if (trialId) {
    const git = deps.git ?? defaultGit;
    const diff = await trialResult(git, repoPathOf(project.slug, project.settings, deps.env ?? process.env), input.cwd).catch(() => null);
    await setTrial(db, trialId, { status: trialStatusOf(status), summary, afterOutput: result?.resultText?.trim() ? scrubText(result.resultText.trim(), knownSecrets(deps.env ?? process.env)).slice(0, 6000) : null, afterDiff: diff ? scrubText(diff, knownSecrets(deps.env ?? process.env)) : diff, finishedAt: endedAt });
    await notifyQueue(db);
    return;
  }
  // PLA-I108-11: a builder's step of a small initiative leaves its session as the initiative's, for the next step.
  if (sessionId && !consultaRun && run.taskKey && roleOf(agent) === "taller") {
    const step = await readerOf(db).get("tasks", { projectId: project.id, key: run.taskKey });
    const one = step ? await oneSessionFor(db, step.id, project.settings).catch(() => null) : null;
    // PLA-I108-12: not the session of a step built in a folder of its own (the shared one lives in the initiative's folder).
    if (one && !(await ownPlaceOf(db, { id: step!.id, key: run.taskKey }, { key: one.initiative.key, branch: "" }).catch(() => null))) await keepSession(db, { agentId: agent.id, projectId: project.id, one, claudeSessionId: sessionId, place: sessionPlace(input.remoteWorker, input.cwd) }).catch(() => undefined);
  }

  // PLA-155, PLA-334: a step the PO's run found needs code, or left code on, goes to Taller (handPoCodeToTaller).
  if (roleOf(agent) === "product-owner" && run.taskKey && !consultaRun) await handPoCodeToTaller(db, project, run.taskKey, input.cwd, deps.git ?? defaultGit, agent).catch((e: unknown) => console.warn(`[runner] run ${run.id}: the PO's step was not handed to Taller (${e instanceof Error ? e.message : String(e)})`));
  // PLA-362: a team question the PO's run was given and did not answer goes back to the owner at once (the heartbeat
  // catches the rest). Loaded here, not at the top: po-duties reaches the runner's events.
  if (roleOf(agent) === "product-owner" && run.taskKey && !consultaRun)
    await import("../asking/po-duties.js")
      .then((m) => m.returnUnansweredToOwner(db, { projectId: project.id, taskKey: run.taskKey! }))
      .catch((e: unknown) => console.warn(`[runner] run ${run.id}: the PO's unanswered questions did not go back to the owner (${e instanceof Error ? e.message : String(e)})`));
  // PLA-I99-7: a run that ended ok still holding its step is recorded with whether it moved it and its closing lines,
  // before the pass below, so the loop stops waking a seat that keeps ending that way (src/runner/held-turns.ts).
  dropVerifyCredit(sessionsOf(run.id));
  // PLA-I105-1: the copy the run looked at (its app, port and database) goes with the run.
  await runEnded(db, sessionsOf(run.id));
  dropHeavyWaits(waitsDir(rootOf(deps, deps.env ?? process.env), run.id));
  if (status === "ok" && run.taskKey && !consultaRun) {
    const said = closingLines(result?.resultText ? scrubText(result.resultText, knownSecrets(deps.env ?? process.env, appValuesOf(project))) : null);
    await recordHeldTurn(db, { run, agent, project, cwd: input.cwd, git: deps.git ?? defaultGit, said }).catch(() => null);
  }
  // PLA-I40-6, PLA-104, PLA-I85-1: a run that ends frees its slot; one loop pass queues what is still wanted there (a PO's
  // next request, Taller's next Ready ticket), whatever the run's status.
  await loopPass(db, new Date(), { env: deps.env ?? process.env, source: "run.ended" }).catch(() => null);
  // PLA-I60-1: wakes that arrived for this work while it ran get one more run (a stopped run's work is the owner's call).
  const absorbed = finished[0]!.absorbed?.trim();
  if (absorbed && status !== "stopped") {
    await enqueueWake(db, {
      agent,
      project: { id: project.id, slug: project.slug },
      taskKey: run.taskKey,
      consultaId: consultaIdOfRun(run),
      reason: `events while you worked: ${absorbed}`.slice(0, 2000),
      trigger: "retry",
    }).catch(() => null);
  }
  await notifyQueue(db);
  // PLA-I108-5: the project's checks, once, on the skeleton's commit (minutes: after the queue moved on).
  if (skeletonEnd)
    await prepareTestDbs(db, project, run.taskKey, appValuesOf(project), workspaceEnvExtra(input.cwd, appValuesOf(project)), (project.settings?.qa?.verify ?? []).map((v) => v.command))
      .then((tests) => checkSkeleton(db, { project, cwd: input.cwd }, skeletonEnd, { git: deps.git ?? defaultGit, exec: tests.exec(deps.verifyExec ?? shellExec), env: tests.env }))
      .catch((e: unknown) => {
        console.warn(`[runner] run ${run.id}: the skeleton's checks did not run (${e instanceof Error ? e.message : String(e)})`);
      })
      // PLA-348: the folder and the branch are free now: whoever waited for them is looked at.
      .finally(checksDone);
}

// PLA-I99-7: a run that ended ok still holding its step leaves one turn.ended_holding event on it, with whether it moved
// the step (src/runner/held-turns.ts). Null: it holds nothing.
export async function recordHeldTurn(db: Db, input: HeldTurnInput): Promise<{ moved: boolean } | null> {
  const held = await heldTurnOf(db, input);
  if (!held) return null;
  await recordEvent(db, input.project, sysCtx("runner.held_turn"), HELD_TURN, held.task, held.payload);
  return { moved: held.moved };
}

// PLA-155, PLA-334: Plania checks at the end of a product owner's run what its step needs, instead of trusting the
// prompt («you never write the app's code»). A step the run typed as code (or bug, or debt) with a scope and Done when,
// or one where the run left changed files in its copy, is Taller's: Ready, owned by Taller, with the copy's branch when
// it holds changes, and Taller is woken once (the loop's want for it is then met by that run). It no longer matters
// whether the run left the step In progress, Ready or waiting on the owner: in a real run the PO asked the owner for
// permission to push (Needs owner), the owner said yes, and no answer could make that true; the step stayed the PO's.
const PO_HANDS_FROM = new Set<string>([ST.inProgress, ST.ready, ST.needsOwner]);
const TALLER_CODE_TYPES = new Set(["code", "bug", "debt"]);
export async function handPoCodeToTaller(db: Db, project: Project, key: string, cwd: string, git: GitFn, po?: { id: string }): Promise<boolean> {
  const r = readerOf(db);
  const t = await r.get("tasks", { projectId: project.id, key });
  if (!t || t.kind !== "ticket" || !PO_HANDS_FROM.has(t.status)) return false;
  // Another seat's step (Taller's already, or a specialist's) is not the PO's to hand over.
  if (po && t.ownerAgent && t.ownerAgent !== po.id) return false;
  const st = await git(["status", "--porcelain"], cwd).catch(() => null);
  const changed = st && st.code === 0 ? st.stdout.split("\n").filter((l) => l.trim()).map((l) => l.slice(3)) : [];
  const checkCount = await r.count("checks", { taskId: t.id });
  const scopedCode = !!t.workType && TALLER_CODE_TYPES.has(t.workType) && !!t.scope.trim() && checkCount > 0;
  if (changed.length === 0 && !scopedCode) return false;
  const ref = { id: project.id, slug: project.slug };
  const taller = await serviceAgent(db, "taller", ref);
  if (!taller) return false;
  // Not a poller's move (system): In progress → Ready is an ordinary move, which the reaper makes for an expired lease.
  const base = { ...sysCtx("runner.po_code"), system: false };
  const head = changed.length ? await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd).catch(() => null) : null;
  const branch = head && head.code === 0 && head.stdout.trim() && head.stdout.trim() !== "HEAD" ? head.stdout.trim() : null;
  const now = await r.get("tasks", { id: t.id });
  const w = say(PO_ENTREGA);
  await setTask(
    db,
    {
      project: project.slug,
      key,
      version: now!.version,
      owner_agent: taller.slug,
      // In progress → Ready drops the lease the ended run left. The run's own session cannot release it any more: a run
      // that has ended holds nothing (claim's heldBy), so PLA-155's release was refused and its hand-over never
      // happened. Needs owner leaves only through the owner's answer (an agent never answers his question): the step is
      // Taller's and his answer sends it on.
      ...(now!.status === ST.ready || now!.status === ST.needsOwner ? {} : { status: ST.ready }),
      ...(t.workType && TALLER_CODE_TYPES.has(t.workType) ? {} : { work_type: "code" }),
      ...(branch ? { branch } : {}),
      note: changed.length ? w.leftFiles(changed) : w.needsCode,
    } as never,
    base,
  );
  if (now!.status !== ST.needsOwner) await enqueueWake(db, { agent: taller, project: ref, taskKey: key, reason: changed.length ? "the PO left code it cannot commit" : "the PO scoped it as code", trigger: "event" });
  return true;
}

// ---- Stop live runs (kill switches)

// SIGINT now (the run saves its branch), SIGTERM and SIGKILL follow if it does not exit.
export function stopLive(filter: (run: { agentId: string; projectId: string; role: string }) => boolean, reason: string): number {
  let n = 0;
  for (const run of live.values()) {
    if (run.stopReason || !filter(run)) continue;
    run.stopReason = reason;
    run.proc.stop(reason);
    n += 1;
  }
  return n;
}

// PLA-I36-9: stop one run (Detener on Compañía), not its project. false when it is not live in this process.
export function stopRun(runId: string, reason = say(RUNNER_WORDS).stoppedFromCompany): boolean {
  const run = live.get(runId);
  // PLA-I60-3: a run another process supervises is stopped by that process (stop_requested, actOnStopRequests).
  if (!run) {
    backgroundWrite((uow) => uow.update("agentRuns", { id: runId, status: ["starting", "running"] }, { stopRequested: reason.slice(0, 200) }));
    return false;
  }
  if (run.stopReason) return false;
  run.stopReason = reason;
  run.proc.stop(reason);
  return true;
}

// NEWPROJ-7: deleting a project stops every run of it this process supervises (the asistente's too) and waits
// until each has exited and written its end, so the rows go only after the processes are gone. A run that ignores
// SIGINT gets SIGTERM and SIGKILL from its supervisor; waitMs caps the wait. Returns how many were signalled.
export async function stopProjectRuns(projectId: string, reason: string, waitMs = 30_000, db: Db = makeDb().db): Promise<number> {
  const runs = [...live.values()].filter((run) => run.projectId === projectId);
  const n = stopLive((run) => run.projectId === projectId, reason);
  // PLA-I60-8: runs on a worker on another machine are asked through their row (the worker's heartbeat stops them).
  const remote = await askRemoteStop(db, reason, (run) => run.projectId === projectId).catch(() => 0);
  if (runs.length === 0 && remote === 0) return n;
  const deadline = Date.now() + waitMs;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([Promise.all(runs.map((run) => run.finished)), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))]);
  clearTimeout(timer);
  // The rows go only after the remote runs have written their end (or the wait runs out; they then end as worker lost).
  while (remote > 0 && Date.now() < deadline) {
    if (!(await liveRemoteRuns(readerOf(db), (run) => run.projectId === projectId)).length) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return n + remote;
}

// PLA-I60-8: the live runs on a remote worker (runner_workers.remote) that match.
async function liveRemoteRuns(r: Reader, match: (run: AgentRun) => boolean): Promise<AgentRun[]> {
  const remote = (await r.find("runnerWorkers", { remote: true })).map((w) => w.id);
  return remote.length ? (await r.find("agentRuns", { status: [...LIVE_STATUSES], workerId: remote })).filter(match) : [];
}

/** Asks every live run on a remote worker that matches to stop (once: a stop already asked is kept). */
async function askRemoteStop(db: Db, reason: string, match: (run: AgentRun) => boolean): Promise<number> {
  const unasked = (run: AgentRun) => run.stopRequested === null && match(run);
  // Read first: this runs on every tick, and with nothing to ask there is nothing to write.
  if (!(await liveRemoteRuns(readerOf(db), unasked)).length) return 0;
  return writeVia(db, async (uow) => {
    const ids = (await liveRemoteRuns(uow, unasked)).map((run) => run.id);
    return ids.length ? (await uow.update("agentRuns", { id: ids }, { stopRequested: reason.slice(0, 200) })).length : 0;
  });
}

// Each tick: switches off stop the live runs in their scope. No token budgets (PLA-21).
export async function enforceLive(db: Db, _now: Date): Promise<number> {
  const settings = await loadSettings(db);
  // PLA-I60-8: the switches reach runs on workers on other machines too, through their rows.
  if (settings.companyPaused) return stopLive(() => true, "company paused") + (await askRemoteStop(db, "company paused", () => true));
  const paused = new Set((await readerOf(db).find("projects", { runsPaused: true })).map((p) => p.id));
  let n = paused.size ? await askRemoteStop(db, "project paused", (run) => run.role !== "asistente" && paused.has(run.projectId)) : 0;
  if (live.size === 0) return n;
  const projectIds = [...new Set([...live.values()].map((run) => run.projectId))];
  const rows = await readerOf(db).find("projects", { id: projectIds });
  for (const p of rows) if (p.runsPaused) n += stopLive((run) => run.projectId === p.id && run.role !== "asistente", `project ${p.slug} paused`);

  return n;
}

// ---- Server start: runs left by an earlier server (PLA-I60-3)
//
// A run this worker started through wrapper.mjs keeps going while the server restarts. At boot, each live row of
// this worker (or with no worker, from before 0060):
//   the wrapper wrote its exit file    finish it from the log and that file
//   the wrapper is still alive         attach to it: tail the log from the start, finish when it ends
//   neither                            the old rule: its process group gets SIGINT then SIGKILL, and the row ends
//                                      as fail: orphaned (tokens from the log's result event when there is one)
// Rows of another worker are that worker's. Queued rows stay queued: admission takes them as it always would.
export async function sweepOrphans(db: Db, deps: RunnerDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const me = workerId(env);
  const rows = await readerOf(db).find("agentRuns", { status: ["starting", "running"] });
  const kill = deps.kill ?? defaultKill;
  const probe = deps.probePid ?? defaultProbePid;
  // PLA-I3-6: a run the motor holds is live too.
  const probeWrapper = deps.probeWrapper ?? ((pid: number, runId: string) => runIsLive(pid, runId, motorDirOf(env)));
  const settings = await loadSettings(db);
  let n = 0;
  for (const run of rows) {
    if (live.has(run.id)) continue;
    if (run.workerId && run.workerId !== me) continue;
    const exitFile = run.logPath ? exitPathOf(run.logPath) : null;
    if (run.status === "running" && run.logPath && exitFile && (existsSync(exitFile) || (run.pid && (await probeWrapper(run.pid, run.id))))) {
      if (await reattach(db, run, deps, settings.timeoutMinutes * MINUTE)) {
        n += 1;
        continue;
      }
    }
    if (run.pid && (await probe(run.pid))) {
      kill(run.pid, "SIGINT");
      await new Promise((r) => setTimeout(r, deps.graceMs ?? 5_000));
      if (await probe(run.pid)) kill(run.pid, "SIGKILL");
    }
    let parsed: StreamReader | null = null;
    if (run.logPath && existsSync(run.logPath)) {
      try {
        parsed = parseStream(readFileSync(run.logPath, "utf8"));
      } catch {
        parsed = null;
      }
    }
    const result = parsed?.result ?? null;
    if (result) result.models = await ownModelsOf(db, run.id, result);
    const tokens = result?.hasModelUsage ? sumTokens(result.models) : (parsed?.liveTokens ?? { ...NO_COUNTS });
    const known = !!result?.hasModelUsage;
    const summary = run.status === "starting" ? "fail: start lost" : known ? "fail: orphaned (result kept)" : "fail: orphaned (usage unknown)";
    // PLA-I46-12: the dead run's packs leave its folder too.
    if (run.cwd && existsSync(run.cwd)) clearPacks(run.cwd);
    // The end, the lock release and the heartbeat row in one write, only while the row is still live.
    const ended = await runWrite(db, run, async (uow) => {
      const rows = await uow.update(
        "agentRuns",
        { id: run.id, status: ["starting", "running"] },
        {
          status: "fail",
          summary,
          endedAt: uow.now,
          usageKnown: known,
          inputTokens: tokens.input,
          outputTokens: tokens.output,
          cacheReadTokens: tokens.cacheRead,
          cacheCreateTokens: tokens.cacheCreate,
          tokensTotal: totalOf(tokens),
          costUsd: known && result ? costOf(result.models) : null,
          stopReason: "orphaned",
        },
      );
      if (rows.length === 0) return rows;
      await releaseLocks(uow.sql, run.id);
      await uow.insert("heartbeatRuns", {
        agentId: run.agentId,
        startedAt: run.startedAt ?? run.queuedAt,
        endedAt: uow.now,
        status: "fail",
        adapter: RUNNER_ADAPTER,
        summary,
        taskKey: run.taskKey,
      });
      return rows;
    });
    if (ended.length === 0) continue;
    n += 1;
  }
  // PLA-I76-1: a run token whose run is over (a restart, a path that did not revoke it) stops working here.
  await sweepRunTokens(db).catch(() => undefined);
  return n;
}

// Follow a run found live (or already ended) after a restart, and finish it like any other.
async function reattach(db: Db, run: AgentRun, deps: RunnerDeps, timeoutMs: number): Promise<boolean> {
  const r = readerOf(db);
  const agent = await r.get("agents", { id: run.agentId });
  const project = await r.get("projects", { id: run.projectId });
  if (!agent || !project || !run.logPath) return false;
  const reader = new StreamReader((reading) => {
    void recordReading(db, { ...reading, source: "stream", runId: run.id }).catch(() => undefined);
  });
  trackActivity(reader, run, project);
  const left = Math.max(60_000, timeoutMs - (Date.now() - (run.startedAt ?? run.queuedAt).getTime()));
  // extraMs: the wrapper's side reads it; El motor enforces its own time budget.
  const follow = {
    runId: run.id,
    motorDir: motorDirOf(deps.env ?? process.env),
    pid: run.pid,
    logPath: run.logPath,
    timeoutMs: left,
    extraMs: () => verifyCreditMs(sessionsOf(run.id)) + heavyWaitMs(waitsDir(rootOf(deps, deps.env ?? process.env), run.id)),
    graceMs: deps.graceMs ?? 30_000,
    pollMs: deps.pollMs,
    onStdout: liveFlusher(db, run, reader, deps.liveFlushMs ?? 5_000),
    kill: deps.kill ?? defaultKill,
  };
  const proc = await attachRun(follow);
  const cwd = run.cwd ?? "";
  const entry: LiveRun = { runId: run.id, agentId: agent.id, projectId: project.id, role: run.role, proc, finished: Promise.resolve(), stopReason: run.stopRequested };
  entry.finished = proc.done
    .then((exit) => finishRun(db, { run, agent, project, reader, exit, stopReason: entry.stopReason ?? sealedStopOf(exit), cwd }, deps))
    .catch(() => undefined)
    .finally(() => {
      live.delete(run.id);
      rmSync(path.join(tmpDirOf(deps), run.id), { recursive: true, force: true });
      if (run.lane !== "consulta" && cwd && existsSync(cwd)) clearPacks(cwd);
    });
  live.set(run.id, entry);
  await runWrite(db, run, (uow) => uow.update("agentRuns", { id: run.id }, { workerId: workerId(deps.env ?? process.env), leaseUntil: new Date(uow.now.getTime() + 2 * MINUTE) }));
  return true;
}

// PLA-I60-3: every 30 s this worker says it is alive and renews the lease of each live run it supervises; every
// few seconds it acts on stops asked from any process (stop_requested). Lost workers are reaped in admission.
export async function renewWorker(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const me = workerId(env);
  await storeOf(db).write(COMPANY, {}, async (uow) => {
    const seen = { machine: hostname(), capacity: workerCapacity(env), seenAt: uow.now };
    if (await uow.get("runnerWorkers", { id: me })) await uow.update("runnerWorkers", { id: me }, seen);
    else await uow.insert("runnerWorkers", { id: me, ...seen });
    const ids = [...live.keys()];
    if (ids.length) await uow.update("agentRuns", { id: ids, status: ["starting", "running"] }, { leaseUntil: new Date(uow.now.getTime() + 2 * MINUTE), workerId: me });
  });
  await keepRunClaims(db, [...live.keys()]).catch(() => undefined);
}

// PLA-I82-6 (guided test 4): a Taller run claimed its ticket for the default lease and worked past it; the lease ran out,
// the ticket went back to Ready with nobody on it and the run's later writes risked NOT_OWNER. While this worker
// supervises a live run, the tickets that run's session holds (still In progress, not yet reaped) keep a lease of at
// least CLAIM_KEEP from `now`. A run that died is not in `runIds`, so its claim expires as before.
export const CLAIM_KEEP_MS = 10 * MINUTE;
export async function keepRunClaims(db: Db, runIds: string[], now: Date = new Date()): Promise<string[]> {
  if (!runIds.length) return [];
  const alive = await readerOf(db).find("agentRuns", { id: runIds, status: ["starting", "running"] });
  const sessions = new Set(alive.flatMap((r) => sessionsOf(r.id)));
  if (!sessions.size) return [];
  const until = new Date(now.getTime() + CLAIM_KEEP_MS);
  const held = (await readerOf(db).find("tasks", { status: ST.inProgress, owner: notNull(), leaseUntil: lt(until) })).filter((t) => {
    const session = (t.owner as { session_id?: unknown } | null)?.session_id;
    return typeof session === "string" && sessions.has(session);
  });
  if (!held.length) return [];
  // Each ticket's own project write; the lease is checked again inside it (a reaper or a release may have come first).
  const kept: string[] = [];
  for (const t of held) {
    const rows = await storeOf(db).write(t.projectId, {}, async (uow) => {
      const cur = await uow.get("tasks", { id: t.id });
      const session = (cur?.owner as { session_id?: unknown } | null)?.session_id;
      if (!cur || cur.status !== ST.inProgress || !cur.leaseUntil || cur.leaseUntil.getTime() >= until.getTime() || typeof session !== "string" || !sessions.has(session)) return [];
      return uow.update("tasks", { id: t.id }, { leaseUntil: until, lastSeenAt: now, expiringWarnedAt: null });
    });
    kept.push(...rows.map((r) => r.key));
  }
  return kept;
}

export async function actOnStopRequests(db: Db): Promise<number> {
  const ids = [...live.keys()];
  if (ids.length === 0) return 0;
  const rows = await readerOf(db).find("agentRuns", { id: ids, stopRequested: notNull() });
  let n = 0;
  for (const r of rows) if (stopRun(r.id, r.stopRequested ?? "detenido")) n += 1;
  return n;
}

// ---- Worktree cleanup

// A runner worktree whose ticket is Merged, Released, Done or Won't do (and no run is live in it)
// is removed and its footprint released.
export async function cleanupWorktrees(db: Db, deps: RunnerDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  // Each worktree of a run whose ticket is closed, once per (worktree, project, ticket), unless a queued,
  // starting or running run uses it.
  const r = readerOf(db);
  const runs = await r.find("agentRuns");
  const busy = new Set(runs.filter((x) => x.worktreePath !== null && (ACTIVE_STATUSES as readonly string[]).includes(x.status)).map((x) => x.worktreePath));
  const seen = new Set<string>();
  const rows: { path: string; slug: string; settings: Project["settings"]; key: string }[] = [];
  for (const run of runs) {
    if (run.worktreePath === null || run.taskKey === null || busy.has(run.worktreePath)) continue;
    const p = await r.get("projects", { id: run.projectId });
    const t = p ? await r.get("tasks", { projectId: run.projectId, key: run.taskKey }) : undefined;
    if (!p || !t || !DONE_STATUSES.includes(t.status)) continue;
    const id = JSON.stringify([run.worktreePath, p.slug, run.taskKey]);
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({ path: run.worktreePath, slug: p.slug, settings: p.settings, key: run.taskKey });
  }
  let n = 0;
  for (const row of rows) {
    if (!existsSync(row.path)) continue;
    const repo = repoPathOf(row.slug, row.settings, env);
    // PLA-I60-2: under the repo's git lock, and never while a run holds this folder.
    // PLA-I92-1: nor while anything else still works in it (folderInUse): a live ticket's worktree vanished mid-run and
    // its checks failed with `spawn /bin/sh ENOENT`. The packs are cleared only once the folder is known to be free.
    const removed = await withRepoLock(db, repo, async () => {
      if (await folderInUse(db, row.path)) return false;
      clearPacks(row.path);
      return removeBuildFolder({ repo, path: row.path, root: rootOf(deps, env) }, carefulGit(deps.git ?? defaultGit));
    });
    if (!removed) continue;
    if (deps.footprints !== false) {
      // PLA-I82-31: the runner registered it as runner-<seat>; releasing as anyone else was FOOTPRINT_HELD and the row
      // stayed live. It is released as the session that holds it.
      const fp = await readerOf(db).get("footprints", { kind: "worktree", locator: row.path, releasedAt: null });
      const session = fp?.holder?.session_id ?? "runner-cleanup";
      await releaseFootprint(db, { project: row.slug, kind: "worktree", locator: row.path }, { ...sysCtx("runner.worktree"), actor: { ...sysCtx("runner.worktree").actor, session_id: session } }).catch(
        () => undefined,
      );
    }
    n += 1;
  }
  // PLA-363: an initiative whose last folder is gone takes its test database with it.
  if (deps.footprints !== false) await dropIdleTestDbs(db, { root: rootOf(deps, env), env }).catch((e: unknown) => console.log(`[test-db] cleanup: ${e instanceof Error ? e.message : String(e)}`));
  return n;
}

// PLA-I92-1: whether something still works in a build folder, so no sweep may remove it: a run holds its lock
// (`cwd:<path>`, taken at admission and kept until the run ends), a run that is queued, starting or running names it,
// or a ticket that is not closed has it as its workspace or is the ticket the folder is named after. The sweep found
// the folder through some closed ticket's old run; any of these says the folder is someone's live checkout.
export async function folderInUse(db: Db, folder: string): Promise<boolean> {
  const r = readerOf(db);
  if (await r.get("runLocks", { lockKey: `cwd:${folder}` })) return true;
  const named = await r.find("agentRuns", { worktreePath: folder });
  const active = (x: AgentRun) => (ACTIVE_STATUSES as readonly string[]).includes(x.status);
  if (named.some(active) || (await r.count("agentRuns", { cwd: folder, status: [...ACTIVE_STATUSES] })) > 0) return true;
  const open = (t: { status: string }) => !DONE_STATUSES.includes(t.status);
  if ((await r.find("tasks", { workspace: notNull() })).some((t) => t.workspace?.worktree_path === folder && open(t))) return true;
  const projectIds = [...new Set(named.map((x) => x.projectId))];
  return projectIds.length > 0 && (await r.find("tasks", { projectId: projectIds, key: path.basename(folder) })).some(open);
}

// PLA-339: whether nothing runs in a folder right now, so it may be moved to another step's place: no run holds its
// lock (`cwd:<path>`) and no run that is starting or running names it. Unlike folderInUse, an open ticket or idea the
// folder is named after does not keep it: the early skeleton's folder belongs to an idea that stays open.
export async function folderIdle(db: Db, folder: string): Promise<boolean> {
  // PLA-348: the early skeleton's checks are running in it.
  if (checksRunOn(`cwd:${folder}`)) return false;
  const r = readerOf(db);
  if (await r.get("runLocks", { lockKey: `cwd:${folder}` })) return false;
  if (await r.count("agentRuns", { worktreePath: folder, status: [...LIVE_STATUSES] })) return false;
  return !(await r.count("agentRuns", { cwd: folder, status: [...LIVE_STATUSES] }));
}

// PLA-I82-31 (guided test 4): free disk fell from 35 GB to 12 GB in two hours of builds: merged tickets' worktrees stayed,
// because `git worktree remove` refuses a folder with changes or untracked files (a build's leftovers). The ticket has
// landed, so the folder goes: forced, and when git still refuses (or no longer knows it), removed from disk if it is
// inside the runner's worktree root, then pruned from git's list.
export async function removeBuildFolder(input: { repo: string; path: string; root: string }, git: GitFn): Promise<boolean> {
  const out = await git(["worktree", "remove", "--force", "--force", input.path], input.repo).catch(() => null);
  if (out?.code === 0 && !existsSync(input.path)) return true;
  const inside = path.resolve(input.path).startsWith(path.resolve(input.root) + path.sep);
  if (!inside) return out?.code === 0;
  rmSync(input.path, { recursive: true, force: true });
  await git(["worktree", "prune"], input.repo).catch(() => null);
  return !existsSync(input.path);
}

// ---- PLA-I60-6: run logs (and their exit files) older than 14 days go, except the newest 500.
export function pruneRunLogs(dir: string, now = new Date(), keep = 500, days = 14): number {
  let names: string[];
  try {
    names = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return 0;
  }
  const files = names.map((f) => ({ f, at: statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  const cutoff = now.getTime() - days * 24 * 60 * MINUTE;
  let n = 0;
  for (const { f, at } of files.slice(keep)) {
    if (at >= cutoff) continue;
    rmSync(path.join(dir, f), { force: true });
    rmSync(path.join(dir, `${f}.exit.json`), { force: true });
    n += 1;
  }
  return n;
}
export const runLogDir = (deps: RunnerDeps = {}): string => logDirOf(deps, deps.env ?? process.env);

// ---- The free /usage probe

// PLA-263: /usage also sums this Mac's own sessions now, and took 52-61 s here; at a 60 s timeout it was killed
// every time, so an idle server never got a fresh reading and the plan guard skipped every run ("usage unknown").
export const PROBE_TIMEOUT_MS = 180_000;
export function defaultProbeUsage(env: NodeJS.ProcessEnv = process.env, timeoutMs = PROBE_TIMEOUT_MS): () => Promise<string | null> {
  return () =>
    new Promise((resolve) => {
      const command = claudeCommand(null, env);
      const cwd = defaultRunTmpDir(env);
      mkdirSync(cwd, { recursive: true });
      const started = Date.now();
      const failed = (why: string) => {
        console.log(`[runner] /usage probe failed after ${Math.round((Date.now() - started) / 1000)} s: ${why}`);
        resolve(null);
      };
      execFile(command, ["-p", "/usage", "--output-format", "json", "--strict-mcp-config"], { cwd, env: childEnv(env), timeout: timeoutMs }, (err, stdout) => {
        if (err) return failed((err as { killed?: boolean }).killed ? `timed out (${Math.round(timeoutMs / 1000)} s)` : `exit ${(err as { code?: unknown }).code ?? "?"}`);
        try {
          const parsed = JSON.parse(String(stdout)) as { result?: unknown; num_turns?: unknown };
          if (typeof parsed.result === "string") return resolve(parsed.result);
          failed("no result text");
        } catch {
          failed("not JSON");
        }
      });
    });
}

export const newRunId = (): string => randomUUID();
export type { PlanWindowReading };

// PLA-I73-4: a Taller step waiting in the queue (lanes full, or the machine busy) gets its worktree made now, with its
// modules cloned and, when stacked, cut from the step under it, so the run starts on a ready checkout. At most `limit`
// per tick; the footprint is the one start would register.
export async function prewarmQueued(db: Db, deps: RunnerDeps = {}, limit = 2): Promise<string[]> {
  const env = deps.env ?? process.env;
  const root = rootOf(deps, env);
  const r = readerOf(db);
  const rows = await r.find("agentRuns", { status: "queued", role: "taller", taskKey: notNull() }, { orderBy: [{ column: "queuedAt" }], limit: 20 });
  const made: string[] = [];
  for (const row of rows) {
    if (made.length >= limit) break;
    const project = await r.get("projects", { id: row.projectId });
    if (!project) continue;
    const t = await r.get("tasks", { projectId: project.id, key: row.taskKey! });
    if (!t || t.status !== ST.ready) continue;
    // PLA-I99-10: a step of an initiative on one branch warms the initiative's folder (once: it is kept between steps).
    // A step whose initiative is not decided yet while una_rama is on is left to admission, which decides it: a folder
    // of its own made now would be the old shape's.
    const one = await oneBranchOf(db, t.id);
    if (!one && t.parentId && velocidadOf(project.settings).una_rama) continue;
    const at = placeOf({ key: t.key, branch: t.branch }, one, await workPatternOf(db, project.id));
    const target = worktreePathFor(root, project.slug, at.folderKey);
    if (existsSync(target)) continue;
    const repo = repoPathOf(project.slug, project.settings, env);
    if (!existsSync(repo)) continue;
    const agent = await r.get("agents", { id: row.agentId });
    const stacked = one ? null : await stackBaseOf(db, t.id);
    const from = at.from ?? stacked?.branch ?? (one ? undefined : (await earlyBaseOf(db, t.id))?.branch);
    const branch = at.branch;
    const out = await withRepoLock(db, repo, () =>
      ensureWorktree({ repo, root, project: project.slug, key: at.folderKey, branch, base: startBranchOf(project.settings), ...(from ? { from } : {}) }, carefulGit(deps.git ?? defaultGit)),
    ).catch(() => null);
    if (!out?.ok || !out.created) continue;
    await lendModules(project, repo, out.path);
    if (deps.footprints !== false) {
      const purpose = one ? `Runner worktree for initiative ${one.key} on ${one.branch} (${agent?.slug ?? "taller"})` : `Runner worktree for ${t.key} (${agent?.slug ?? "taller"})`;
      await registerFootprint(
        db,
        { project: project.slug, kind: "worktree", locator: out.path, purpose, teardown: `git -C ${repo} worktree remove ${out.path}`, task_key: one?.key ?? t.key },
        { ...sysCtx("runner.worktree"), actor: { ...sysCtx("runner.worktree").actor, session_id: `runner-${agent?.slug ?? "taller"}` } },
      ).catch(() => undefined);
    }
    made.push(t.key);
  }
  return made;
}

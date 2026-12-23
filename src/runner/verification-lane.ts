// PLA-I108-8: the verification lane. finish used to run the project's whole verify list and the host's build inside the
// builder's turn, in its worktree (44 % of all builder time, measured). Now finish records the delivery after its fast
// checks and asks for a verification of the delivered commit; this lane runs it:
//   - on a clean checkout of exactly that commit, in a folder of the lane's own (<worktrees>/<project>/_verificacion),
//     never in the builder's worktree, which the next step may already be writing in;
//   - one result per commit (src/runner/verification.ts): the QA lane, the close, a redelivery of the same commit and the
//     landing read it instead of running the list again; a newer commit of the same branch replaces a queued run;
//   - where the project's GitHub checks run the same commands, a green run on the commit is the result and the local run
//     is skipped (or stopped before its next command);
//   - a failing check sends the step back to the builder (In review → Ready) with the failing output; the builder's
//     session is resumed (it did not fail and QA did not send it back, so the runner keeps the session);
//   - the machine's own failures (no repo, no checkout, a failed install, a vanished folder) retry quietly 2, 10 and 30
//     minutes later, as the QA lane's do, and only then end as an error with their reason.
// The heavy slot (src/runner/heavy.ts) is taken per command, not for the whole list: between two commands anything else
// that waits for the slot (a builder's look, a photo pass) gets its turn, so it never waits behind a whole list.
// PLA-I108-9: the install is skipped when the lockfile did not change since the folder's last install, and a new folder
// borrows the project checkout's node_modules as a clone instead of installing (src/runner/install-skip.ts).
// State lives in the verifications table: a queued run waits there, and a run a server restart cut short is put back in
// the queue by the next sweep (sweepVerifications), as sweepQa does for its lanes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import type { Db } from "../db/client.js";
import type { Project, Task, Verification, VerificationCheck } from "../db/schema.js";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import { isInstallStep, withInstallLock } from "../captures/install-lock.js";
import { cloneModules } from "../lib/clone-modules.js";
import { appEnvOf, projectOf } from "../maquinas/machines.js";
import { ToolError } from "../mcp/errors.js";
import { SYSTEM_ACTOR, writeTx, type Ctx } from "../mcp/tx.js";
import { ST } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { notNull } from "../store/types.js";
import { say } from "../words.js";
import { defaultInstall, installFresh, markInstalled } from "./install-skip.js";
import { inHeavySlot, type HeavyQueue } from "./heavy.js";
import { stepRangeOf } from "./one-branch.js";
import { kickQueue } from "./queue.js";
import { askedCommands, requestVerification, sameSha, setVerification, type VerificationQueue, type VerificationRead } from "./verification.js";
import { VERIFICATION_WORDS } from "./verification-hold.js";
import { cwdGone, retryStep, tailOf, workspaceEnvExtra, type LoadFn } from "./verify.js";
import { prepareTestDbs } from "./test-db.js";
import { defaultGit, repoPathOf, worktreeRoot, type GitFn } from "./worktree.js";

// The events the lane writes on the step. A pass is verify.local (the same event finish wrote when it ran the list
// itself, so the run report, the history and the QA lane's reuse read it unchanged), with lane: true. A failure is
// verify.failed, with lane: true and returned when the step went back.
export const VERIFICATION_EV = { queued: "verification.queued", error: "verification.error", retry: "verification.retry" } as const;

export const VERIFICATION_FOLDER = "_verificacion";
// The machine's own failures wait this long before each new try (the QA lane's waits).
export const VERIFICATION_RETRY_MS: readonly number[] = [2 * 60_000, 10 * 60_000, 30 * 60_000];
// A queued run whose commit GitHub is checking with the same commands waits this long for GitHub before it runs here.
export const CI_WAIT_MS = 10 * 60_000;

export type VerificationDeps = {
  env?: NodeJS.ProcessEnv;
  git?: GitFn;
  exec?: Exec;
  exists?: (p: string) => boolean;
  worktreeRoot?: string;
  appEnv?: () => Map<string, string>;
  load?: LoadFn;
  heavyQueue?: HeavyQueue;
  /** The text of the project's GitHub workflow files (tests inject it); null when it has none. */
  workflows?: (dir: string) => string | null;
  /** Lends the project checkout's node_modules to a new folder (tests inject it). */
  clone?: (from: string, to: string) => Promise<boolean>;
  /** Tests: the sweep returns once the run it started has ended (the heartbeat does not wait). */
  wait?: boolean;
};

const laneActor = () => ({ ...SYSTEM_ACTOR, machine: hostname() });
const laneCtx = (tool = "verification"): Ctx => ({ actor: laneActor(), system: true, tool });
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "?");
const laneLog = (line: string): void => console.log(`[verify] ${line}`);

// PLA-348: what follows a commit's pass, set by the server's jobs (src/jobs/index.ts): the automatic accept looks at the
// delivery now instead of at the next heartbeat tick. A hook, because the accept lives above the runner.
let afterPass: ((db: Db) => void) | null = null;
export const setAfterVerificationPass = (fn: ((db: Db) => void) | null): void => {
  afterPass = fn;
};

// One verification at a time in this server; each of its commands takes a heavy slot of the machine.
const running = new Map<string, { job: Promise<void>; cancel: { github: boolean } }>();
/** Tests: resolves once every run in this process has ended.
 * @internal */
export async function waitForVerifications(): Promise<void> {
  while (running.size) await Promise.all([...running.values()].map((r) => r.job));
}

// ---- GitHub covers the list

const defaultWorkflows = (dir: string): string | null => {
  const folder = path.join(dir, ".github", "workflows");
  try {
    const files = readdirSync(folder).filter((f) => /\.ya?ml$/.test(f));
    return files.length ? files.map((f) => readFileSync(path.join(folder, f), "utf8")).join("\n") : null;
  } catch {
    return null;
  }
};
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Whether the project's GitHub workflows run every command of the list (the same command text, install steps aside).
 *  A list with nothing to ask is not covered: there is nothing a green run would prove. */
export function ciCoversList(workflows: string | null, items: { name?: string | null; command: string }[]): boolean {
  if (!workflows) return false;
  const text = squash(workflows);
  const asked = askedCommands(items);
  return asked.length > 0 && asked.every((c) => text.includes(squash(c)));
}

/** GitHub's checks on exactly this commit, as the poller last read them: success, pending, failure, or null (unknown). */
export async function ciAtCommit(db: Db, projectId: string, commit: string): Promise<string | null> {
  const rows = await readerOf(db).find("pullRequests", { projectId, headSha: notNull(), state: "open" });
  const row = rows.find((r) => sameSha(r.headSha, commit));
  return row ? (row.ciState ?? "pending") : null;
}

// ---- What finish asks


/** What finish asks the lane to verify, read before the delivery is written: the delivered commit (the one the result
 *  names, else the folder's HEAD) and the list this delivery runs (src/runner/delivery-list.ts). null: nothing to run. */
export async function planAfterFinish(
  db: Db,
  p: Pick<Project, "settings">,
  t: Pick<Task, "id" | "parentId">,
  o: { cwd: string; head: string; named?: string | null; branch: string | null; git: GitFn },
): Promise<VerificationQueue | null> {
  const named = o.named?.trim() || "";
  let commit = o.head;
  if (named && !sameSha(o.head, named)) {
    const r = await o.git(["rev-parse", "--verify", "--quiet", `${named}^{commit}`], o.cwd).catch(() => null);
    if (r && r.code === 0 && r.stdout.trim()) commit = r.stdout.trim();
  }
  if (!commit) return null;
  const { deliveryListOf } = await import("./delivery-list.js");
  const { oneBranchOf } = await import("./one-branch.js");
  const list = await deliveryListOf(db, p, t, o.cwd, { git: o.git, commit: named || commit });
  const items = list.items.map((v) => ({ name: v.name, command: v.command, ...(v.timeout_minutes ? { timeout_minutes: v.timeout_minutes } : {}) }));
  if (askedCommands(items).length === 0) return null;
  const one = list.quick && t.parentId ? await oneBranchOf(db, t.id) : null;
  return { commit, items, branch: one?.branch ?? o.branch, rangeFrom: list.rangeFrom };
}

/** Queues the verification of a delivery finish just recorded. Returns what the builder is told. */
export async function queueAfterFinish(db: Db, p: Pick<Project, "id" | "slug">, t: { id: string; key: string }, q: VerificationQueue): Promise<{ state: VerificationRead["state"]; commit: string; checks: string[] }> {
  const read = await requestVerification(db, { projectId: p.id, commit: q.commit, scope: "step", items: q.items, task: t, branch: q.branch, rangeFrom: q.rangeFrom });
  if (read.state === "queued") {
    await writeTx(db, p, laneCtx(), async (_tx, emit) => {
      await emit(VERIFICATION_EV.queued, t, { verification_id: read.id, commit: q.commit, checks: q.items.map((v) => v.name) });
    }).catch(() => undefined);
  }
  // PLA-348: a commit that had already passed (a redelivery, the skeleton's commit) runs nothing: its approval is
  // looked at now, as after a pass of the lane's own.
  if (read.state === "pass") {
    try {
      afterPass?.(db);
    } catch {
      // The heartbeat's own sweep accepts it a tick later.
    }
  }
  return { state: read.state, commit: read.commit, checks: q.items.map((v) => v.name) };
}

/** Starts a sweep in the background right after a finish, so a queued run does not wait for the next heartbeat. */
export function kickVerifications(db: Db): void {
  void sweepVerifications(db).catch((e) => laneLog(`sweep failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`));
}

// ---- The sweep

export type VerificationSweep = { started: number; held: number; github: number; requeued: number };

/** One pass: a run an earlier server left half-done goes back to the queue; a queued run GitHub already answered is
 *  closed with that answer; the oldest queued run starts when none is running. Never throws. */
export async function sweepVerifications(db: Db, now = new Date(), deps: VerificationDeps = {}): Promise<VerificationSweep> {
  const out: VerificationSweep = { started: 0, held: 0, github: 0, requeued: 0 };
  // Runs left mid-way by an earlier server start over.
  const r = readerOf(db);
  for (const v of await r.find("verifications", { status: "running" })) {
    if (running.has(v.id)) continue;
    await setVerification(db, v.id, { status: "queued", startedAt: null }, "running");
    out.requeued += 1;
    laneLog(`${v.taskKey ?? short(v.commit)} at ${short(v.commit)}: left running by an earlier server, queued again`);
  }
  const env = deps.env ?? process.env;
  const active = await r.find("verifications", { status: ["queued", "running"] }, { orderBy: [{ column: "createdAt" }] });
  for (const v of active) {
    try {
      const p = await r.get("projects", { id: v.projectId });
      if (!p) continue;
      const repo = repoPathOf(p.slug, p.settings, env);
      // GitHub ran the same commands on this commit: its green run is the result.
      const covered = ciCoversList((deps.workflows ?? defaultWorkflows)(repo), v.items);
      const ci = covered ? await ciAtCommit(db, p.id, v.commit) : null;
      if (ci === "success") {
        const live = running.get(v.id);
        if (live) {
          // Stopped before its next command; the run itself records the result.
          live.cancel.github = true;
          continue;
        }
        await passByGithub(db, p, v);
        out.github += 1;
        continue;
      }
      if (v.status !== "queued") continue;
      if (ci === "pending" && now.getTime() - v.createdAt.getTime() < CI_WAIT_MS) {
        out.held += 1;
        continue;
      }
      if (running.size > 0 || (v.retryAt && v.retryAt.getTime() > now.getTime())) {
        out.held += 1;
        continue;
      }
      const [claimed] = await setVerification(db, v.id, { status: "running", startedAt: now, hold: null }, "queued");
      if (!claimed) continue;
      const cancel = { github: false };
      const job = runVerification(db, claimed, p, cancel, deps)
        .catch((e) => machineFail(db, p, claimed, say(VERIFICATION_WORDS).crashed(e instanceof Error ? e.message.split("\n")[0]! : String(e)), "crash"))
        .catch((e) => laneLog(`${claimed.taskKey ?? short(claimed.commit)} crashed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`))
        .finally(() => {
          running.delete(claimed.id);
          // PLA-348: the list's commands took memory admission counts; a run it held for the machine is looked at now
          // that they ended, not at the next heartbeat tick (measured: two steps waited 43 s more for it).
          kickQueue();
        });
      running.set(claimed.id, { job, cancel });
      out.started += 1;
      laneLog(`start ${claimed.taskKey ?? ""} at ${short(claimed.commit)} (${claimed.items.length} checks)`);
      if (deps.wait) await job;
    } catch (e) {
      laneLog(`${v.taskKey ?? short(v.commit)}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  return out;
}

async function taskOf(db: Db, v: Pick<Verification, "taskId">): Promise<Task | null> {
  if (!v.taskId) return null;
  return (await readerOf(db).get("tasks", { id: v.taskId })) ?? null;
}

async function passByGithub(db: Db, p: Project, v: Verification, ran: VerificationCheck[] = []): Promise<void> {
  const done = new Set(ran.map((c) => c.command));
  const checks: VerificationCheck[] = [...ran, ...v.items.filter((i) => !isInstallStep(i) && !done.has(i.command)).map((i) => ({ name: i.name, command: i.command, ok: true, exit_code: null, duration_s: 0, tail: "", skipped: true }))];
  await setVerification(db, v.id, { status: "pass", source: "github", checks, output: null, hold: null, endedAt: new Date() });
  await passed(db, p, v, checks, "github");
  laneLog(`${v.taskKey ?? ""} at ${short(v.commit)}: GitHub ran the same checks and they are green; not run here`);
}

// The step hears the pass as verify.local: head and commands say which commit passed which list (the QA lane's reuse).
async function passed(db: Db, p: Project, v: Verification, checks: VerificationCheck[], source: "lane" | "github"): Promise<void> {
  const t = await taskOf(db, v);
  if (!t) return;
  await writeTx(db, p, laneCtx(), async (_tx, emit) => {
    await emit("verify.local", t, {
      duration_s: checks.reduce((a, c) => a + c.duration_s, 0),
      checks: checks.map((c) => ({ name: c.name, duration_s: c.duration_s, ...(c.attempts ? { attempts: c.attempts } : {}), ...(c.flaky ? { flaky: true } : {}), ...(c.skipped ? { skipped: true } : {}) })),
      head: v.commit,
      clean: true,
      commands: checks.filter((c) => c.ok).map((c) => c.command),
      lane: true,
      source,
      verification_id: v.id,
    });
  }).catch(() => undefined);
  try {
    afterPass?.(db);
  } catch {
    // The heartbeat's own sweep accepts it a tick later.
  }
}

async function machineFail(db: Db, p: Project, v: Verification, why: string, step: string): Promise<void> {
  const reason = cut(why, 300);
  const fresh = await readerOf(db).get("verifications", { id: v.id });
  const tries = fresh?.tries ?? v.tries;
  const t = await taskOf(db, v);
  if (tries >= VERIFICATION_RETRY_MS.length) {
    await setVerification(db, v.id, { status: "error", hold: reason, endedAt: new Date() });
    if (t) await writeTx(db, p, laneCtx(), async (_tx, emit) => emit(VERIFICATION_EV.error, t, { verification_id: v.id, commit: v.commit, step, reason, tries: tries + 1, machine: true, text: say(VERIFICATION_WORDS).machine(reason) })).catch(() => undefined);
    laneLog(`${v.taskKey ?? ""} at ${short(v.commit)}: error at ${step} after ${tries + 1} tries: ${reason}`);
    return;
  }
  await setVerification(db, v.id, { status: "queued", hold: reason, tries: tries + 1, startedAt: null, retryAt: new Date(Date.now() + VERIFICATION_RETRY_MS[tries]!) });
  if (t) await writeTx(db, p, laneCtx(), async (_tx, emit) => emit(VERIFICATION_EV.retry, t, { verification_id: v.id, commit: v.commit, step, reason, n: tries + 1, machine: true })).catch(() => undefined);
  laneLog(`${v.taskKey ?? ""} at ${short(v.commit)}: stopped by the machine at ${step}: ${reason}; try ${tries + 2} of ${VERIFICATION_RETRY_MS.length + 1} in ${Math.round(VERIFICATION_RETRY_MS[tries]! / 60_000)} min`);
}

/** The lane's folder standing on exactly this commit, with nothing of an earlier run's edits in it. null: it could not. */
export async function cleanCheckout(repo: string, folder: string, commit: string, branch: string | null, git: GitFn, exists: (p: string) => boolean = existsSync): Promise<{ created: boolean } | null> {
  const stands = async () => {
    const r = await git(["rev-parse", "HEAD"], folder).catch(() => null);
    return !!r && r.code === 0 && sameSha(r.stdout.trim(), commit);
  };
  // The commit lives in the repository already when the builder's worktree is on this machine; else it is fetched.
  const have = async () => (await git(["cat-file", "-e", `${commit}^{commit}`], repo).catch(() => null))?.code === 0;
  if (!(await have())) {
    if (branch) await git(["fetch", "--quiet", "origin", branch], repo).catch(() => null);
    if (!(await have())) await git(["fetch", "--quiet", "origin", commit], repo).catch(() => null);
  }
  if (exists(folder)) {
    const moved = await git(["checkout", "--detach", "--force", commit], folder).catch(() => null);
    if (!moved || moved.code !== 0) return null;
    // Untracked leftovers of an earlier run go; ignored folders (node_modules, a build cache) stay.
    await git(["clean", "-fd", "--quiet"], folder).catch(() => null);
    return (await stands()) ? { created: false } : null;
  }
  await git(["worktree", "prune"], repo).catch(() => null);
  const added = await git(["worktree", "add", "--detach", folder, commit], repo).catch(() => null);
  if (!added || added.code !== 0) return null;
  return (await stands()) ? { created: true } : null;
}

/** The folder's dependencies: nothing when the lockfile did not change since its last install; a clone of the project
 *  checkout's modules for a folder that has none; else the install. Returns the failure's last line, or null. */
export async function ensureInstalled(
  slug: string,
  repo: string,
  cwd: string,
  command: string | null,
  o: { exec: Exec; env: NodeJS.ProcessEnv; timeoutMs?: number; clone?: (from: string, to: string) => Promise<boolean>; known?: string[] },
): Promise<{ ok: true; how: "skipped" | "cloned" | "installed" | "none" } | { ok: false; command: string; line: string }> {
  if (!command) return { ok: true, how: "none" };
  if (installFresh(cwd, command)) return { ok: true, how: "skipped" };
  return withInstallLock(slug, async () => {
    const clone = o.clone ?? ((from: string, to: string) => cloneModules(from, to, (c, opts) => o.exec(c, { ...opts, env: o.env })));
    if (!existsSync(path.join(cwd, "node_modules")) && (await clone(repo, cwd).catch(() => false))) {
      markInstalled(cwd, command);
      return { ok: true as const, how: "cloned" as const };
    }
    const r = await o.exec(command, { cwd, timeoutMs: o.timeoutMs ?? 15 * 60_000, env: o.env });
    if (r.code !== 0) return { ok: false as const, command, line: tailOf(`${r.stdout}\n${r.stderr}`, o.known).split("\n").slice(-1)[0] ?? "" };
    markInstalled(cwd, command);
    return { ok: true as const, how: "installed" as const };
  });
}

async function runVerification(db: Db, v: Verification, p: Project, cancel: { github: boolean }, deps: VerificationDeps): Promise<void> {
  const env = deps.env ?? process.env;
  const git = deps.git ?? defaultGit;
  const exec = deps.exec ?? shellExec;
  const exists = deps.exists ?? existsSync;
  const w = say(VERIFICATION_WORDS);
  const repo = repoPathOf(p.slug, p.settings, env);
  if (!exists(repo)) return machineFail(db, p, v, w.noRepo, "repo");
  const cwd = path.join(deps.worktreeRoot ?? worktreeRoot(env), p.slug, VERIFICATION_FOLDER);
  const made = await cleanCheckout(repo, cwd, v.commit, v.branch, git, exists);
  if (!made) return machineFail(db, p, v, w.noCheckout(short(v.commit)), "checkout");

  // The app's env values for names the folder's own env files do not set, as the builder's finish had them (PLA-200).
  let app: Map<string, string> = new Map();
  try {
    app = deps.appEnv ? deps.appEnv() : appEnvOf(await projectOf(db, p.slug)).env.values;
  } catch {
    // no app folder on this machine
  }
  // PLA-363: on the initiative's own test database.
  const tests = await prepareTestDbs(db, p, v.taskKey, app, workspaceEnvExtra(cwd, app), v.items.map((i) => i.command));
  const extra = tests.env;
  const known = [...new Set([...app.values(), ...Object.values(extra)])];
  const runEnv = checkoutEnv(extra);

  // PLA-I108-9: the install, once per lockfile. The list's own install step when it has one, else the lockfile's default
  // (the builder's worktree had its modules; a clean folder has none).
  const own = v.items.find((i) => isInstallStep(i));
  const installed = await ensureInstalled(p.slug, repo, cwd, own?.command ?? defaultInstall(cwd), { exec, env: runEnv, timeoutMs: (own?.timeout_minutes ?? 15) * 60_000, clone: deps.clone, known });
  if (!installed.ok) return machineFail(db, p, v, cwdGone(cwd, exists) ? w.noFolder : w.noInstall(installed.command, installed.line), "install");

  const ci = await ciAtCommit(db, p.id, v.commit).catch(() => null);
  const checks: VerificationCheck[] = [];
  for (const item of v.items) {
    if (isInstallStep(item)) continue;
    if (cancel.github) return passByGithub(db, p, v, checks);
    // One heavy slot per command, released between commands.
    const step = await inHeavySlot(
      () =>
        retryStep(() => tests.exec(exec)(item.command, { cwd, timeoutMs: (item.timeout_minutes ?? 15) * 60_000, env: runEnv }), {
          load: deps.load,
          ciGreen: ci === "success",
          tail: (o, ok) => (ok ? "" : tailOf(o, known)),
        }),
      deps.heavyQueue,
    );
    if (!step.ok && cwdGone(cwd, exists)) return machineFail(db, p, v, w.noFolder, "verify");
    checks.push({ name: item.name, command: item.command, ok: step.ok, exit_code: step.exit_code, duration_s: step.duration_s, tail: step.tail, ...(step.attempts ? { attempts: step.attempts } : {}), ...(step.flaky ? { flaky: true } : {}) });
    if (!step.ok) break;
  }
  const bad = checks.find((c) => !c.ok) ?? null;
  // A green GitHub run that arrived while the last command ran still wins over a local failure of the same commands.
  if (bad && cancel.github) return passByGithub(db, p, v, checks.filter((c) => c.ok));
  await setVerification(db, v.id, { status: bad ? "fail" : "pass", source: "lane", checks, output: bad ? bad.tail : null, hold: null, endedAt: new Date() });
  // PLA-I104-4: a check whose test lives in the product is counted from this list's outcome.
  const { countProductTests } = await import("./review-run.js");
  await countProductTests(db, p, cwd, checks, { taskKey: v.taskKey ?? "", agent: null, exists }).catch(() => undefined);
  laneLog(`end ${v.taskKey ?? ""} at ${short(v.commit)}: ${bad ? `fail on ${bad.name}` : "pass"}${installed.how !== "none" ? ` (install ${installed.how})` : ""}`);
  if (!bad) return passed(db, p, v, checks, "lane");
  await failed(db, p, v, checks, bad);
}

// A failing check: kept on the step (verify.failed, with the commit) and the step goes back to the builder with the
// output, when it is still the delivery the owner would see (In review, at this commit).
async function failed(db: Db, p: Project, v: Verification, checks: VerificationCheck[], bad: VerificationCheck): Promise<void> {
  const t = await taskOf(db, v);
  if (!t) return;
  const range = t.parentId ? await stepRangeOf(db, t.id) : null;
  // A later delivery of this step replaced this commit: its own verification speaks for it.
  const current = !range || sameSha(range.to, v.commit);
  let returned = false;
  if (t.status === ST.inReview && current) {
    const { setTask } = await import("../mcp/writes.js");
    const note = say(VERIFICATION_WORDS).returned(short(v.commit), bad.name, bad.command, bad.tail).slice(0, 4000);
    try {
      await setTask(db, { project: p.slug, key: t.key, status: ST.ready, version: t.version, note } as never, { actor: laneActor(), tool: "verification.return" });
      returned = true;
    } catch (e) {
      const why = e instanceof ToolError ? e.code : e instanceof Error ? e.message : String(e);
      await setVerification(db, v.id, { hold: cut(`could not send the step back: ${why}`, 300) });
      laneLog(`${t.key}: could not send the step back: ${why}`);
    }
  }
  await writeTx(db, p, laneCtx("verification.failed"), async (_tx, emit) => {
    await emit("verify.failed", t, {
      name: bad.name,
      command: bad.command,
      exit_code: bad.exit_code,
      tail: bad.tail.slice(-1500),
      head: v.commit,
      attempts: bad.attempts ?? 1,
      duration_s: checks.reduce((a, c) => a + c.duration_s, 0),
      lane: true,
      returned,
      verification_id: v.id,
    });
  }).catch(() => undefined);
  if (!returned) return;
  // Moving to Ready wakes Taller on a code ticket (the event hook). Any other owner is woken here, like QA's send-back.
  if (t.ownerAgent) {
    const owner = await readerOf(db).get("agents", { id: t.ownerAgent });
    const { enqueueWake } = await import("./events.js");
    if (owner) await enqueueWake(db, { agent: owner, project: { id: p.id, slug: p.slug }, taskKey: t.key, reason: "The delivery's checks failed: read the note on the ticket, fix it and deliver again" }).catch(() => undefined);
  }
}

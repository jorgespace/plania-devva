// PLA-I99-3: the close. Nothing checked an initiative as one piece: each step was photographed alone, and the review per
// initiative asked the owner with nothing new to look at. When the last step of an open initiative is delivered (every
// step In review or landed, at least one not published yet), Plania closes it once, on its branch:
//   1. the verify entries marked close (settings.qa.verify[].when, PLA-I99-2), run in a working copy of the branch, in
//      the heavy lane;
//   2. the project's whole photo set (every page of settings.capture, not only the screens one step changed), on a
//      throwaway copy of the app's database, like the QA lane's photos;
//   3. one result on the initiative (kind verify), and the close's events on it (close.started, close.passed or
//      close.failed);
//   4. only then the owner is asked: the module review waits for a passed close (closeCleared, src/api/module-review.ts).
// A failing close entry names the step most likely responsible, by the files each step's commits touched against the
// failing lines, and sends that one step back to the builder with the failing output (In review → Ready). The owner is
// not asked. Photos never send anything back (the owner's rule: photos never block): a still that failed is written on
// the result as a warning.
// The machine's own failures (no working copy, a branch that cannot be fetched, a failed install, a folder that vanished,
// a test copy that would not start) retry quietly 2, 10 and 30 minutes later (close.retry, hidden from the history), as
// the QA lane does (PLA-I99-5, PLA-308); only after the last try is the close recorded as the machine's error, on the
// initiative, never as a card on a step.
// The branch: the initiative's integration branch (one branch per initiative, PLA-I99-10); until an initiative has one,
// the branch of the step delivered last, which stacked steps build on (PLA-I73-2).
import { hostname } from "node:os";
import type { Db } from "../db/client.js";
import type { Actor, Agent, Project, Task } from "../db/schema.js";
import { checkoutEnv, runCapture, shellExec, type CaptureSummary } from "../captures/run.js";
import { makeCopyDatabase, PRUEBA_WORDS, syncEnvFile, type CopyDb } from "../captures/prueba.js";
import { measuredWaits } from "../captures/waits.js";
import { isInstallStep, withInstallLock } from "../captures/install-lock.js";
import { trackQaChecks } from "../captures/machine-turn.js";
import { isOneBranch } from "./one-branch.js";
import { warmCopyOf } from "../captures/look.js";
import { addResult } from "../mcp/evidence.js";
import { ToolError } from "../mcp/errors.js";
import { SYSTEM_ACTOR, writeTx, type Ctx } from "../mcp/tx.js";
import { setTask } from "../mcp/writes.js";
import { NO_DISPONIBLE, supported } from "../lib/system-support.js";
import { appEnvOf, projectOf } from "../maquinas/machines.js";
import { ST, OPEN_INITIATIVE } from "../state/status.js";
import { readerOf } from "../store/port.js";
import { defineWords, say } from "../words.js";
import { allDelivered, CLOSE_EV, closeEventsSince, closeNeeded, closeQaAgent, closeWork, deliveries, ENDED, stepsOf, type Step } from "./close-ready.js";
import { CLOSE_QA_REASON, parseCloseReport, type CloseFinding, type CloseReport } from "./close-qa.js";
import { canStart } from "./runner.js";
import { enqueueWake } from "./events.js";
import { loadSettings } from "./limits.js";
import { freePort, LANE_RETRY_MS, parseCounts, resultTextOf, startApp, tailOf, type QaDeps, type StartedApp } from "./qa.js";
import { existsSync, readFileSync } from "node:fs";
import { startBranchOf } from "./start-branch.js";
import { cwdGone, inHeavyLane, retryStep, workspaceEnvExtra } from "./verify.js";
import { prepareTestDbs } from "./test-db.js";
import { installFresh, markInstalled } from "./install-skip.js";
import { askedCommands, recordVerification, verificationOf } from "./verification.js";
import { defaultGit, ensureWorktree, repoPathOf, worktreeRoot, type GitFn } from "./worktree.js";

export const CLOSE_WORDS = defineWords({
  es: {
    returned: (initiative: string, checks: string, output: string) =>
      `La revisión final de «${initiative}» falló en ${checks}, y lo más probable es que venga de este paso (por los archivos que tocó). Corrígelo y vuelve a entregar; la revisión final corre otra vez cuando se entregue el último paso.\n\n${output}`,
    failedCite: (checks: string, step: string | null) => `Revisión final: falló ${checks}${step ? `; se devolvió ${step}` : ""}.`,
    passedCite: (n: number, stills: number, failedStills: number) =>
      `Revisión final: ${n === 0 ? "sin pruebas de cierre" : n === 1 ? "1 prueba de cierre pasó" : `${n} pruebas de cierre pasaron`}; ${stills === 1 ? "1 foto" : `${stills} fotos`} del proyecto entero${failedStills ? ` (${failedStills} no se pudieron tomar)` : ""}.`,
    noWorktree: (why: string) => `No pude preparar la copia de la rama de la iniciativa: ${why}`,
    noCommit: "La copia de la rama de la iniciativa no tiene un commit que leer.",
    noFolder: "La carpeta de la copia desapareció mientras corrían las pruebas.",
    noInstall: (command: string, line: string) => `No se pudo instalar (${command}): ${line}`,
    noApp: (why: string) => `La copia de prueba no arrancó para las fotos: ${why}`,
    machine: (why: string) => `La revisión final no pudo terminar en esta máquina después de varios intentos: ${why}`,
    // PLA-I99-4: the one QA walk at the close.
    qaReturned: (initiative: string, findings: string) =>
      `QA revisó «${initiative}» completa y encontró algo que este paso debe corregir antes de que el dueño lo vea:\n${findings}\n\nCorrígelo y vuelve a entregar; la revisión final corre otra vez cuando se entregue el último paso.`,
    finding: (what: string, where: string) => `- ${what}${where ? ` (${where})` : ""}`,
    qaCite: (verdict: "pass" | "fail", n: number) => `QA de la iniciativa completa: ${verdict === "pass" ? "pasó" : "falló"}${n ? `, ${n === 1 ? "1 hallazgo" : `${n} hallazgos`}` : ", sin hallazgos"}.`,
    qaNoReport: "QA no dejó su informe; el dueño revisa con las fotos.",
  },
  en: {
    returned: (initiative: string, checks: string, output: string) =>
      `The final check of «${initiative}» failed on ${checks}, most likely from this step (by the files it touched). Fix it and deliver again; the final check runs again once the last step is delivered.\n\n${output}`,
    failedCite: (checks: string, step: string | null) => `Final check: ${checks} failed${step ? `; ${step} was sent back` : ""}.`,
    passedCite: (n: number, stills: number, failedStills: number) =>
      `Final check: ${n === 0 ? "no close checks" : n === 1 ? "1 close check passed" : `${n} close checks passed`}; ${stills === 1 ? "1 photo" : `${stills} photos`} of the whole project${failedStills ? ` (${failedStills} could not be taken)` : ""}.`,
    noWorktree: (why: string) => `Could not prepare the copy of the initiative's branch: ${why}`,
    noCommit: "The copy of the initiative's branch has no commit to read.",
    noFolder: "The copy's folder vanished while the checks ran.",
    noInstall: (command: string, line: string) => `The install failed (${command}): ${line}`,
    noApp: (why: string) => `The test copy did not start for the photos: ${why}`,
    machine: (why: string) => `The final check could not finish on this machine after several tries: ${why}`,
    qaReturned: (initiative: string, findings: string) =>
      `QA reviewed the whole of «${initiative}» and found something this step must fix before the owner sees it:\n${findings}\n\nFix it and deliver again; the final check runs again once the last step is delivered.`,
    finding: (what: string, where: string) => `- ${what}${where ? ` (${where})` : ""}`,
    qaCite: (verdict: "pass" | "fail", n: number) => `QA of the whole initiative: ${verdict === "pass" ? "passed" : "failed"}${n ? `, ${n === 1 ? "1 finding" : `${n} findings`}` : ", no findings"}.`,
    qaNoReport: "QA left no report; the owner reviews with the photos.",
  },
});

// wait: the sweep returns once the close it started has ended (tests; the heartbeat does not wait).
// queueQa and runResult (PLA-I99-4): how the close's one QA run is queued and read back; the runner's by default.
export type CloseDeps = QaDeps & {
  wait?: boolean;
  // PLA-I108-10: the initiative's warm copy, when it is up (src/captures/look.ts).
  warmCopy?: typeof warmCopyOf;
  queueQa?: (input: { qa: Agent; project: Project; key: string; now: Date }) => Promise<{ runId: string } | { held: string }>;
  runResult?: (runId: string) => Promise<{ status: string; text: string | null } | null>;
};
type Initiative = { id: string; key: string; title: string; branch: string | null };
export type CloseCheck = { name: string; command: string; ok: boolean; exit_code: number | null; pass: number | null; fail: number | null; duration_s: number; tail: string; flaky?: boolean };

const closeActor = (): Actor => ({ agent: "plania", session_id: "close", machine: hostname() });
const closeCtx = (): Ctx => ({ actor: closeActor(), system: true, tool: "close" });
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "?");
const closeLog = (line: string): void => console.log(`[close] ${line}`);

// One close at a time in this server: it holds a working copy, the heavy lane and the photo copy.
const closing = new Map<string, Promise<void>>();

export type CloseSweep = { started: number; held: number; qa_queued: number };

/** One pass: starts the close of each initiative whose last step is in and that has none since. Never throws. */
export async function sweepCloses(db: Db, now = new Date(), deps: CloseDeps = {}): Promise<CloseSweep> {
  const out: CloseSweep = { started: 0, held: 0, qa_queued: 0 };
  const env = deps.env ?? process.env;
  const settings = await loadSettings(db);
  if (settings.companyPaused) return out;
  const r = readerOf(db);
  const inits = await r.find("tasks", { kind: "initiative", status: OPEN_INITIATIVE.filter((s) => s !== ST.onHold) });
  for (const i of inits) {
    if (closing.has(i.id)) continue;
    try {
      const p = await r.get("projects", { id: i.projectId });
      if (!p || p.runsPaused) continue;
      const repo = repoPathOf(p.slug, p.settings, env);
      const qa = await closeQaAgent(db, p);
      if (!closeNeeded(p, repo, !!qa, await isOneBranch(db, i.id))) continue;
      const steps = await stepsOf(db, i.id);
      if (!allDelivered(steps)) continue;
      const delivered = await deliveries(db, steps.map((s) => s.id));
      const last = delivered[0]?.at ?? null;
      if ((await closeEventsSince(db, i.id, last, ENDED)).length) continue;
      // PLA-I99-4: the checks and photos passed already: the close waits for, or reads, its one QA run.
      const [checked] = await closeEventsSince(db, i.id, last, [CLOSE_EV.checked]);
      if (checked) {
        if (qa) {
          const drove = await driveCloseQa(db, p, i, steps, checked, qa, now, deps);
          if (drove === "held") out.held += 1;
          if (drove === "queued") out.qa_queued += 1;
        } else await passClose(db, p, i, checked.payload as Checked, null);
        continue;
      }
      const retries = await closeEventsSince(db, i.id, last, [CLOSE_EV.retry]);
      if (retries.length && now.getTime() - retries[0]!.at.getTime() < LANE_RETRY_MS[Math.min(retries.length, LANE_RETRY_MS.length) - 1]!) {
        out.held += 1;
        continue;
      }
      // One at a time.
      if (closing.size > 0) {
        out.held += 1;
        continue;
      }
      const job = trackQaChecks(p.slug, runClose(db, p, i, steps, delivered, retries.length, qa, now, deps))
        .catch((e) => closeLog(`${i.key} crashed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`))
        .finally(() => closing.delete(i.id));
      closing.set(i.id, job);
      out.started += 1;
      if (deps.wait) await job;
    } catch (e) {
      closeLog(`${i.key}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  return out;
}

/** The branch a close runs on: the initiative's integration branch, else the branch of the step delivered last. */
export function closeBranchOf(i: Pick<Initiative, "branch">, steps: Pick<Step, "id" | "branch">[], delivered: { taskId: string }[], start: string): string | null {
  const own = i.branch?.trim();
  if (own && own !== start) return own;
  for (const d of delivered) {
    const s = steps.find((x) => x.id === d.taskId);
    if (s?.branch?.trim()) return s.branch.trim();
  }
  return null;
}

async function emitOn(db: Db, p: Project, target: { id: string; key: string }, type: string, payload: Record<string, unknown>): Promise<void> {
  await writeTx(db, p, closeCtx(), async (_tx, emit) => {
    await emit(type, target, payload);
  });
}

async function machineFail(db: Db, p: Project, i: Initiative, tries: number, why: string, step: string, head: string | null): Promise<void> {
  const reason = cut(why, 300);
  if (tries >= LANE_RETRY_MS.length) {
    await emitOn(db, p, i, CLOSE_EV.error, { machine: true, step, reason, tries: tries + 1, commit: head, text: say(CLOSE_WORDS).machine(reason) });
    closeLog(`${i.key} error at ${step} after ${tries + 1} tries: ${reason}`);
    return;
  }
  await emitOn(db, p, i, CLOSE_EV.retry, { machine: true, step, reason, n: tries + 1, commit: head });
  closeLog(`${i.key} stopped by the machine at ${step}: ${reason}; try ${tries + 2} of ${LANE_RETRY_MS.length + 1} in ${Math.round(LANE_RETRY_MS[tries]! / 60_000)} min`);
}

type Commit = { subject: string; files: string[] };
/** The commits on the branch since the start branch, each with its subject and the files it touched. */
async function commitsOf(git: GitFn, cwd: string, start: string): Promise<Commit[]> {
  const r = await git(["log", "--format=%x00%s", "--name-only", `origin/${start}..HEAD`], cwd);
  if (r.code !== 0) return [];
  return r.stdout
    .split("\0")
    .filter((b) => b.trim())
    .map((b) => {
      const [subject = "", ...rest] = b.split("\n");
      return { subject: subject.trim(), files: rest.map((l) => l.trim()).filter(Boolean) };
    });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** PLA-I99-3: the step a failing close most likely comes from: the one whose commits touched the most files the failing
 *  lines name (by path, or by file name). A tie, or no file named, goes to the step delivered last. Only a step still In
 *  review can be sent back; null when none is. */
export function blameStep(steps: Pick<Step, "id" | "key" | "status">[], delivered: { taskId: string }[], commits: Commit[], failing: string): string | null {
  const open = steps.filter((s) => s.status === ST.inReview);
  if (!open.length) return null;
  const order = (id: string) => {
    const n = delivered.findIndex((d) => d.taskId === id);
    return n === -1 ? Number.MAX_SAFE_INTEGER : n;
  };
  const scored = open.map((s) => {
    const mine = new Set<string>();
    const re = new RegExp(`(^|[^A-Za-z0-9-])${escapeRe(s.key)}(?![0-9])`, "i");
    for (const c of commits) if (re.test(c.subject)) for (const f of c.files) mine.add(f);
    let score = 0;
    for (const f of mine) {
      const base = f.split("/").pop() ?? f;
      if (failing.includes(f) || (base.length > 3 && new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRe(base)}\\b`).test(failing))) score += 1;
    }
    return { s, score };
  });
  scored.sort((a, b) => b.score - a.score || order(a.s.id) - order(b.s.id));
  return scored[0]!.s.key;
}

async function runClose(db: Db, p: Project, i: Initiative, steps: Step[], delivered: { taskId: string; at: Date }[], tries: number, qa: Agent | null, now: Date, deps: CloseDeps): Promise<void> {
  const env = deps.env ?? process.env;
  const git = deps.git ?? defaultGit;
  const exec = deps.exec ?? shellExec;
  const w = say(CLOSE_WORDS);
  const repo = repoPathOf(p.slug, p.settings, env);
  const start = startBranchOf(p.settings);
  const branch = closeBranchOf(i, steps, delivered, start);
  if (!branch) return machineFail(db, p, i, tries, w.noWorktree("no branch"), "worktree", null);
  await emitOn(db, p, i, CLOSE_EV.started, { branch, try: tries + 1 });
  closeLog(`${i.key} start on ${branch}${tries ? ` (try ${tries + 1})` : ""}`);
  // The folder: the initiative's own when it builds on one branch. A step's branch is already checked out in that
  // step's folder, and git refuses a second copy of a checked-out branch (every close failed at «worktree add»): the
  // close works in the step's folder, as the QA lane does. Every step is delivered, so no builder is writing there.
  const onOne = i.branch?.trim() === branch;
  const folder = onOne ? i.key : (steps.find((s) => s.branch?.trim() === branch)?.key ?? i.key);
  const made = await ensureWorktree({ repo, root: deps.worktreeRoot ?? worktreeRoot(env), project: p.slug, key: folder, branch, base: start }, git);
  if (!made.ok) return machineFail(db, p, i, tries, w.noWorktree(made.summary.replace(/^fail:\s*/, "")), "worktree", null);
  const cwd = made.path;
  // The branch may have moved since the copy was made: catch up, fast-forward only (never rewrites anything).
  await git(["fetch", "origin", made.branch], cwd);
  await git(["merge", "--ff-only", "FETCH_HEAD"], cwd);
  const rev = await git(["rev-parse", "HEAD"], cwd);
  const head = rev.code === 0 ? rev.stdout.trim() || null : null;
  if (!head) return machineFail(db, p, i, tries, w.noCommit, "commit", null);

  // 1. The close entries, in the heavy lane, with the app's env values like the QA lane's checks (PLA-I87-23).
  let app: Map<string, string> = new Map();
  try {
    app = deps.appEnv ? deps.appEnv() : appEnvOf(await projectOf(db, p.slug)).env.values;
  } catch {
    // no app folder on this machine
  }
  // PLA-I108-9: an initiative on one branch ran only the quick part of the list at each step: its close runs the whole
  // list and the build once, on this final commit. That result is kept for the commit (scope full), and a whole pass
  // the commit already has (an earlier close of the same commit) is reused instead of run again.
  const whole = await isOneBranch(db, i.id);
  const { list, photos } = closeWork(p, cwd, whole);
  // PLA-363: on the initiative's own test database, so another initiative's schema cannot fail this review.
  const own = await prepareTestDbs(db, p, i.key, app, workspaceEnvExtra(cwd, app), list.map((v) => v.command));
  const extra = own.env;
  const known = [...new Set([...app.values(), ...Object.values(extra)])];
  const kept = whole && askedCommands(list).length ? await verificationOf(db, p.id, head, { scope: "full", commands: askedCommands(list) }) : null;
  const reused = kept?.state === "pass";
  const checks: CloseCheck[] = reused ? kept.checks.map((c) => ({ name: c.name, command: c.command, ok: true, exit_code: c.exit_code, pass: null, fail: null, duration_s: 0, tail: "" })) : [];
  let outputs = "";
  const body = async (): Promise<string | null> => {
    for (const v of list) {
      const run = () => own.exec(exec)(v.command, { cwd, timeoutMs: (v.timeout_minutes ?? 15) * 60_000, env: checkoutEnv(extra) });
      if (isInstallStep(v)) {
        // PLA-I108-9: the lockfile did not change since this folder's last install: nothing to install.
        if (installFresh(cwd, v.command)) continue;
        const r = await withInstallLock(p.slug, run);
        if (r.code !== 0 && cwdGone(cwd)) return w.noFolder;
        if (r.code !== 0) return w.noInstall(v.command, tailOf(`${r.stdout}\n${r.stderr}`, 15, known).split("\n").slice(-1)[0] ?? "");
        markInstalled(cwd, v.command);
        continue;
      }
      const step = await retryStep(run, { load: deps.load, tail: (o) => tailOf(o, 15, known), okOf: (code, o) => code === 0 && (parseCounts(o).fail ?? 0) === 0 });
      if (!step.ok && cwdGone(cwd)) return w.noFolder;
      const counts = parseCounts(step.output);
      if (!step.ok) outputs += `\n${step.output}`;
      checks.push({ name: v.name, command: v.command, ok: step.ok, exit_code: step.exit_code, pass: counts.pass, fail: counts.fail, duration_s: step.duration_s, tail: step.tail, ...(step.flaky ? { flaky: true } : {}) });
    }
    return null;
  };
  const stopped = list.length && !reused ? await inHeavyLane(body) : null;
  if (stopped) return machineFail(db, p, i, tries, stopped, "verify", head);
  const failed = checks.filter((c) => !c.ok);
  if (whole && !reused && checks.length)
    await recordVerification(db, { projectId: p.id, commit: head, scope: "full", source: "close", ok: failed.length === 0, items: list.map((v) => ({ name: v.name, command: v.command })), checks: checks.map((c) => ({ name: c.name, command: c.command, ok: c.ok, exit_code: c.exit_code, duration_s: c.duration_s, tail: c.ok ? "" : c.tail, ...(c.flaky ? { flaky: true } : {}) })), output: failed[0]?.tail ?? null, task: { id: i.id, key: i.key }, branch: made.branch }).catch(() => undefined);

  if (failed.length) {
    const names = failed.map((c) => c.name).join(", ");
    const blamed = blameStep(steps, delivered, await commitsOf(git, cwd, start), outputs);
    const note = failed.map((c) => `- ${c.name} (\`${c.command}\`, exit ${c.exit_code ?? "?"}):\n${c.tail}`).join("\n\n");
    const sent = blamed ? await sendBack(db, p, i, blamed, w.returned(i.title, names, note).slice(0, 4000), head) : false;
    await addResult(db, { project: p.slug, key: i.key, kind: "verify", verdict: "fail", cite: w.failedCite(names, sent ? blamed : null), commit: head, branch: made.branch, command: failed.map((c) => c.command).join(" && ") } as never, closeCtx());
    await emitOn(db, p, i, CLOSE_EV.failed, { commit: head, branch: made.branch, step: sent ? blamed : null, named: blamed, checks: failed.map((c) => ({ name: c.name, command: c.command, exit_code: c.exit_code, tail: c.tail })) });
    closeLog(`${i.key} failed at ${short(head)} on ${names}${sent ? `; ${blamed} sent back` : blamed ? `; ${blamed} named, not sent back` : ""}`);
    return;
  }

  // 2. The whole photo set: every page, on a throwaway copy of the app's database. Photos never send anything back.
  let shot: CaptureSummary | null = null;
  let photoError: string | null = null;
  const cs = p.settings.capture;
  if (photos && cs && !supported("stills")) photoError = NO_DISPONIBLE;
  else if (photos && cs) {
    // PLA-I108-10: the initiative's warm copy (the one its builders looked at, in this same folder) is «después» when
    // it is up: no second database, no second server. Otherwise the close starts its own, as before.
    const warm = await (deps.warmCopy ?? warmCopyOf)(db, p.slug, i.key, cwd).catch(() => null);
    const port = warm ? 0 : await (deps.freePort ?? freePort)();
    const base = warm?.base_url ?? `http://localhost:${port}`;
    let started: StartedApp | null = null;
    let copy: Extract<CopyDb, { ok: true }> | null = null;
    try {
      let envFile: string | null = warm?.env_file ?? null;
      if (cs.database && !warm) {
        envFile = syncEnvFile(repo, cwd, p.settings.maquinas);
        const got = await (deps.copyDatabase ?? makeCopyDatabase)(db, { slug: p.slug, wt: cwd, envFile, cfg: cs.database, suffix: "_cierre", purpose: say(PRUEBA_WORDS).dbQa(p.slug) });
        if (!got.ok) return machineFail(db, p, i, tries, w.noApp(got.error), "photos", head);
        copy = got;
      }
      const dbEnv = warm?.env ?? copy?.env ?? {};
      if (!warm) started = await (deps.startApp ?? startApp)({ cwd, command: cs.start_command.replaceAll("{port}", String(port)), url: base + (cs.ready_path ?? "/"), port, timeoutMs: (await measuredWaits(db, p.slug)).qa_start_ms, env: dbEnv });
      if (started && !started.ok) return machineFail(db, p, i, tries, w.noApp(started.error ?? "?"), "photos", head);
      shot = await (deps.capture ?? runCapture)(db, { project: p.slug, checkout: cwd, base_url: base, commit: head, branch: made.branch, task_key: i.key, actor: closeActor(), env: dbEnv }, deps.captureDeps);
    } catch (e) {
      photoError = cut(e instanceof Error ? e.message : String(e), 300);
    } finally {
      await started?.stop().catch(() => undefined);
      await copy?.drop().catch(() => undefined);
    }
  }

  // 3. With a QA agent, the checks and photos are recorded as checked and the one QA run is queued; the close passes or
  // fails on its report (driveCloseQa). Without one, the close passes now. Either way: one result on the initiative.
  const ok = shot?.ok ?? 0;
  const bad = (shot?.failed ?? 0) + (photoError ? 1 : 0);
  const done: Checked = {
    commit: head,
    branch: made.branch,
    checks: checks.map((c) => ({ name: c.name, command: c.command, duration_s: c.duration_s, ...(c.flaky ? { flaky: true } : {}) })),
    photos: shot ? { run_id: shot.run_id, ok: shot.ok, failed: shot.failed, still_ids: shot.stills.filter((s) => s.status === "ok").map((s) => s.id) } : null,
    photo_error: photoError,
    cite: w.passedCite(checks.length, ok, bad) + (photoError ? ` ${photoError}` : ""),
    warn: bad > 0,
    command: list.map((v) => v.command).join(" && ") || null,
  };
  closeLog(`${i.key} checked at ${short(head)}: ${checks.length} close checks, ${ok} photos${bad ? `, ${bad} not taken` : ""}${qa ? "; QA next" : ""}`);
  if (!qa) return passClose(db, p, i, done, null);
  await emitOn(db, p, i, CLOSE_EV.checked, done);
  const [checked] = await closeEventsSince(db, i.id, null, [CLOSE_EV.checked]);
  if (checked) await driveCloseQa(db, p, i, steps, checked, qa, now, deps);
}

// What the close's checks and photos left, carried on close.checked and close.passed.
type Checked = {
  commit: string;
  branch: string;
  checks: { name: string; command: string; duration_s: number; flaky?: boolean }[];
  photos: { run_id: string | null; ok: number; failed: number; still_ids: string[] } | null;
  photo_error: string | null;
  cite: string;
  warn: boolean;
  command: string | null;
};
type QaShown = { verdict: "pass" | "fail"; notes: string; findings: CloseFinding[]; run_id: string | null; error?: string };

/** The close passed: one result on the initiative and close.passed, with the photos and QA's findings for the owner. */
async function passClose(db: Db, p: Project, i: Initiative, done: Checked, qa: QaShown | null): Promise<void> {
  const w = say(CLOSE_WORDS);
  const cite = done.cite + (qa ? ` ${qa.error ?? w.qaCite(qa.verdict, qa.findings.length)}` : "");
  await addResult(
    db,
    { project: p.slug, key: i.key, kind: "verify", verdict: done.warn || qa?.error ? "warn" : "pass", cite, commit: done.commit, branch: done.branch, command: done.command ?? undefined, counts: { pass: done.checks.length, fail: 0 } } as never,
    closeCtx(),
  );
  await emitOn(db, p, i, CLOSE_EV.passed, { ...done, qa });
  closeLog(`${i.key} passed at ${short(done.commit)}${qa ? ` (QA ${qa.error ? "no report" : `${qa.verdict}, ${qa.findings.length} findings`})` : ""}`);
}

// PLA-I99-4: at most this many QA runs per close: one, and again only when a run ended without a report.
const QA_RUNS_MAX = 2;

/** The close's one QA run: queued once, read once it ended. A failing verdict sends the step its first blocking finding
 *  names back (only a step In review can go back); a fail that names no such step reaches the owner as findings. */
async function driveCloseQa(
  db: Db,
  p: Project,
  i: Initiative,
  steps: Step[],
  checked: { at: Date; payload: unknown },
  qa: Agent,
  now: Date,
  deps: CloseDeps,
): Promise<"waiting" | "held" | "queued" | "concluded"> {
  const w = say(CLOSE_WORDS);
  const done = checked.payload as Checked;
  const queued = await closeEventsSince(db, i.id, new Date(checked.at.getTime() - 1), [CLOSE_EV.qaQueued]);
  const last = queued[0]?.payload as { run_id?: string } | undefined;
  if (last?.run_id) {
    const run = await (deps.runResult ?? ((id: string) => defaultRunResult(db, id, deps)))(last.run_id);
    if (run && ["queued", "starting", "running"].includes(run.status)) return "waiting";
    const report: CloseReport | null = run?.status === "ok" ? parseCloseReport(run.text, steps.map((s) => s.key)) : null;
    if (report) return concludeQa(db, p, i, steps, done, report, last.run_id);
    // Skipped or stopped by a hold, or ended without a report: once more, then the owner reviews without it.
    if (queued.length >= QA_RUNS_MAX) {
      await passClose(db, p, i, done, { verdict: "pass", notes: "", findings: [], run_id: last.run_id, error: w.qaNoReport });
      return "concluded";
    }
  }
  const got = await (deps.queueQa ?? ((input) => defaultQueueQa(db, input, deps)))({ qa, project: p, key: i.key, now });
  if ("held" in got) return "held";
  await emitOn(db, p, i, CLOSE_EV.qaQueued, { run_id: got.runId, agent: qa.slug, commit: done.commit, branch: done.branch, still_ids: done.photos?.still_ids ?? [], checks: done.checks.map((c) => ({ name: c.name, command: c.command })) });
  closeLog(`${i.key} QA run ${got.runId.slice(0, 8)} queued (${qa.slug})`);
  return "queued";
}

async function concludeQa(db: Db, p: Project, i: Initiative, steps: Step[], done: Checked, report: CloseReport, runId: string): Promise<"concluded"> {
  const w = say(CLOSE_WORDS);
  const shown: QaShown = { verdict: report.verdict, notes: report.notes, findings: report.findings, run_id: runId };
  if (report.verdict === "fail") {
    const open = new Set(steps.filter((s) => s.status === ST.inReview).map((s) => s.key));
    const named = report.findings.find((f) => f.blocks && f.step && open.has(f.step))?.step ?? null;
    if (named) {
      const mine = report.findings.filter((f) => f.step === named);
      const sent = await sendBack(db, p, i, named, w.qaReturned(i.title, mine.map((f) => w.finding(f.what, f.where)).join("\n")).slice(0, 4000), done.commit);
      if (sent) {
        await addResult(db, { project: p.slug, key: i.key, kind: "verify", verdict: "fail", cite: `${done.cite} ${w.qaCite("fail", report.findings.length)}`, commit: done.commit, branch: done.branch } as never, closeCtx());
        await emitOn(db, p, i, CLOSE_EV.failed, { commit: done.commit, branch: done.branch, step: named, named, qa: shown });
        closeLog(`${i.key} QA failed; ${named} sent back`);
        return "concluded";
      }
    }
  }
  await passClose(db, p, i, done, shown);
  return "concluded";
}

async function defaultQueueQa(db: Db, input: { qa: Agent; project: Project; key: string; now: Date }, deps: CloseDeps): Promise<{ runId: string } | { held: string }> {
  const { qa, project: p, key, now } = input;
  const ok = await canStart(db, qa, p.id, key, now, deps.runner);
  if (!ok.ok) return { held: ok.summary };
  const out = await enqueueWake(db, { agent: qa, project: { id: p.id, slug: p.slug }, taskKey: key, reason: `${CLOSE_QA_REASON} ${key}`, now, trigger: "qa" });
  return out.kind === "queued" ? { runId: out.runId } : { held: out.reason };
}

async function defaultRunResult(db: Db, runId: string, deps: CloseDeps): Promise<{ status: string; text: string | null } | null> {
  const run = await readerOf(db).get("agentRuns", { id: runId });
  if (!run) return null;
  const read = deps.readLog ?? ((f: string) => (existsSync(f) ? readFileSync(f, "utf8") : null));
  return { status: run.status, text: run.status === "ok" && run.logPath ? resultTextOf(read(run.logPath)) : null };
}

/** Sends one step back to the builder with the failing output (In review → Ready), as QA's send-back does. */
async function sendBack(db: Db, p: Project, i: Initiative, key: string, text: string, head: string): Promise<boolean> {
  const t = await readerOf(db).get("tasks", { projectId: p.id, key });
  if (!t || t.status !== ST.inReview) return false;
  try {
    await setTask(db, { project: p.slug, key: t.key, status: ST.ready, version: t.version, note: text } as never, { actor: { ...SYSTEM_ACTOR, machine: hostname() }, tool: "close.return" });
  } catch (e) {
    closeLog(`${i.key}: could not send ${key} back: ${e instanceof ToolError ? e.code : e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  await emitOn(db, p, { id: t.id, key: t.key }, CLOSE_EV.returned, { initiative: i.key, commit: head });
  await wakeOwner(db, p, t);
  return true;
}

// Moving to Ready wakes Taller on a code step through the loop; any other owner is woken here, like QA's send-back.
async function wakeOwner(db: Db, p: Project, t: Task): Promise<void> {
  if (!t.ownerAgent) return;
  const owner = await readerOf(db).get("agents", { id: t.ownerAgent });
  if (owner) await enqueueWake(db, { agent: owner, project: { id: p.id, slug: p.slug }, taskKey: t.key, reason: "The initiative's final check sent this step back: read the note on the ticket" }).catch(() => undefined);
}

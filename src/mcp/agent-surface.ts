import { ST } from "../state/status.js";
import { nextStepRange, oneBranchOf, pendingRange, STEP_COMMITS_EVENT } from "../runner/one-branch.js";
import type { Db } from "../db/client.js";
import type { Workspace } from "../db/schema.js";
import { roleOf } from "../runner/limits.js";
import { behaviourOf, cambioOf, changedFiles, DEFAULT_UI_GLOBS, MUESTRA_HINT, MUESTRA_NOT_FOUND_HINT, muestraPlaceholderIssue, muestraSelectorIssue, parseMuestra, uiFiles, type Cambio, type Muestra } from "../captures/muestra.js";
import { notFoundInHtml } from "../captures/not-found.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { MISSING_CWD_TEXT, ciGreenAtHead, failingTests, runVerifyList, verifyPlan, workspaceEnvExtra, type LoadFn } from "../runner/verify.js";
import { shellExec, type Exec } from "../captures/run.js";
import { readerOf, uowOf } from "../store/port.js";
import { getContext } from "./context.js";
import { addResultInTx, type AddResultInput } from "./evidence.js";
import { planStepFor } from "./plan-step.js";
import { ToolError, findProject, requireTask } from "./queries.js";
import { MIGRATION_SEQUENCE, migrationNumberOf } from "./sequences.js";
import { recordEvent, writeTx, type Ctx } from "./tx.js";
import { isVisualCheck } from "./visual-check.js";
import { photoRuleApplies } from "./visual-proof.js";
import { closeWithLooks, onceState, requireChangePhotos } from "../captures/once.js";
import { claim, closeOrderIfLanded, setTaskInTx } from "./writes.js";
import { defineWords, say } from "../words.js";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { knownSecrets, scanDelivery } from "../lib/scan/delivery.js";
import { beginVerify } from "../runner/verify-credit.js";
import { countProductTests, runStepChecks } from "../runner/review-run.js";
import { agentOfCtx } from "../runner/events.js";
import { VERIFY_WORK } from "../runner/verify.js";
import { hostname } from "node:os";
import { appEnvOf, projectOf } from "../maquinas/machines.js";
import { verifiesOffTurn } from "../runner/verification-hold.js";
import type { VerificationQueue } from "../runner/verification.js";
import { recordPlanMismatch, recordRouteMismatch } from "./route-record.js";
import { cambioOfStep } from "./stage-docs.js";
import { igualViews, mapKnown, reconcile, STEP_REACH, viewsOnScreens, type ReachRecord } from "../captures/codigo-real.js";
import { screensReached } from "../screen/map/reach.js";
import { codeIn, OWNER_QUESTION_EV, OWNER_QUESTION_WORDS, ownerQuestionSchema, type OwnerQuestion } from "../asking/owner-question.js";
import { classifyTask } from "../asking/facts.js";

// PLA-I2-10: the note Plania writes when a PO's ticket handed its work to Taller, in the install's language; the Spanish is unchanged.
export const SURFACE_WORDS = defineWords({
  es: {
    handedTo: (keys: string) => `Pasó a Taller: ${keys}. La entrega que revisas es la de ese ticket.`,
    // PLA-200: the step's note when a local check failed twice, differently, while GitHub's checks are green.
    flaky: (name: string, tests: string) =>
      `La revisión local «${name}» falló dos veces de forma distinta mientras las pruebas de GitHub están en verde: se cuenta como inestable y la entrega sigue.${tests ? ` Fallaron: ${tests}.` : ""}`,
  },
  en: {
    handedTo: (keys: string) => `Went to Taller: ${keys}. The delivery you review is that ticket's.`,
    flaky: (name: string, tests: string) =>
      `The local check “${name}” failed twice, differently, while GitHub's checks are green: it counts as flaky and the delivery goes on.${tests ? ` Failed: ${tests}.` : ""}`,
  },
});

// 2.13 (item 7): the two composite tools an agent needs most. start = claim + get_context, so a
// session opens a ticket in one call; finish = add_result + set_task In review in one transaction, so
// a ticket never reaches review without its evidence, its branch and its PR.

export type StartInput = { project: string; key: string; workspace?: Workspace; ttl_minutes?: number; since_cursor?: number; take_over?: boolean };

// The claim runs first and its errors are the caller's (CLAIM_HELD, NOT_CLAIMABLE, HANDOFF_HELD...).
// The context is then read for the workspace the claim settled on (a phase defaults to its
// initiative's integration branch), so it always finds the ticket just claimed.
export async function start(db: Db, input: StartInput, ctx: Ctx) {
  const claimed = await claim(db, { project: input.project, key: input.key, workspace: input.workspace, ttl_minutes: input.ttl_minutes, take_over: input.take_over }, ctx);
  const p = await findProject(db, input.project);
  const ws: Workspace = { ...(input.workspace ?? {}), ...((claimed as { workspace?: Workspace | null }).workspace ?? {}) };
  const context = await getContext(db, p, {
    workspace: { ...ws, machine: ws.machine ?? ctx.actor.machine },
    session_id: ctx.actor.session_id,
    since_cursor: input.since_cursor,
  });
  return { ...context, ...claimed };
}

export type FinishInput = {
  project: string;
  key: string;
  result: Omit<AddResultInput, "project" | "key">;
  pr_url?: string;
  branch?: string;
  version?: number;
  note?: string;
  no_pr_reason?: string;
  muestra?: unknown;
  // PLA-359: what the owner reads when the delivery waits for him as payments, deleting data, sign-in or releases.
  pregunta?: unknown;
};

// PLA-I52-1: how finish reads a branch's changed files (tests inject it). null = it could not tell.
// AUDIT-1: exec runs the project's checks (tests inject it); exists says whether the workspace folder is here.
// PLA-200: appEnv is the app's own env values (tests inject them; production reads the app's env file), load the
// machine's load per core.
export type FinishDeps = {
  changedFiles?: (repo: string, base: string, branch: string) => Promise<string[] | null>;
  git?: GitFn;
  exec?: Exec;
  exists?: (path: string) => boolean;
  appEnv?: () => Map<string, string>;
  load?: LoadFn;
  // PLA-I99-6: told every progressMs (default PROGRESS_MS) while the project's checks run, so the caller's tool call is
  // not dropped as silent; n counts the calls. The MCP server passes the request's progress notification.
  progress?: (message: string, n: number) => void;
  progressMs?: number;
  // PLA-I92-3: the running delivery copy (default: El Probador's, src/captures/prueba.ts entregaRead) and how its
  // pages are asked.
  // datos: the hash of the muestra rows the copy loaded (prueba.ts datosDe), null when none.
  deliveryCopy?: (slug: string) => { key: string | null; phase: string; port: number | null; commit?: string | null; datos?: string | null } | null;
  fetch?: typeof fetch;
};

type Verified = { name: string; ok: boolean; duration_s: number; attempts?: number; load?: number; flaky?: boolean; failing?: string[] };

// PLA-200: whether GitHub's checks are green on the commit the workspace stands on (the stored PR row, as the poller
// last read it). Unknown is false.
async function headOf(cwd: string, git: GitFn): Promise<string> {
  const head = await git(["rev-parse", "HEAD"], cwd).catch(() => null);
  return head && head.code === 0 ? head.stdout.trim() : "";
}

// PLA-I92-1: the ticket's workspace is registered on this machine and gone. Its checks cannot run, so the delivery is
// refused (it used to pass with a warning); the hint says how to get the folder back from the pushed branch.
function workspaceMissing(t: { key: string; branch: string | null; workspace: { branch?: string | null } | null }, folder: string, branch?: string): ToolError {
  const b = branch?.trim() || t.branch || t.workspace?.branch || "<branch>";
  return new ToolError("WORKSPACE_MISSING", {
    key: t.key,
    path: folder,
    branch: b,
    hint: `The workspace folder ${folder} is gone (${MISSING_CWD_TEXT}), so the project's checks cannot run. Push your commits, re-create the folder from the pushed branch (git worktree prune; git worktree add ${folder} ${b}), then call finish again`,
  });
}

// PLA-I99-6: how often a finish that is running the project's checks tells its caller so.
export const PROGRESS_MS = 20_000;

// PLA-I104-4: the owner's checks («revisiones») that Plania runs on every step, after the verify list, in the same
// folder. A catch refuses the finish with each check's message and failing lines, so the same run fixes it; a check
// that could not start is the machine's failure and only leaves a warning. Every run of a check is a catch row.
async function stepChecksGate(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  t: { id: string; key: string },
  cwd: string,
  ctx: Ctx,
  deps: FinishDeps,
  env: Record<string, string>,
  head: string,
): Promise<string[]> {
  const who = await agentOfCtx(db, { actor: ctx.actor, runSession: ctx.runSession }).catch(() => null);
  const ran = await runStepChecks(db, p, cwd, { exec: deps.exec, env, exists: deps.exists, taskKey: t.key, agent: who?.slug ?? null });
  const caught = ran.filter((r) => r.outcome === "caught");
  if (caught.length) {
    await recordEvent(db, p, { actor: ctx.actor, system: true, tool: "finish.review" }, "review.caught", { id: t.id, key: t.key }, { checks: caught.map((c) => ({ id: c.id, name: c.name, message: c.message, lines: c.lines.slice(-800) })), head: head || null }).catch(() => undefined);
    throw new ToolError("REVIEW_CHECK_CAUGHT", {
      key: t.key,
      caught: caught.map((c) => ({ catch: c.catch, name: c.name, message: c.message, lines: c.lines })),
      passed: ran.filter((r) => r.outcome === "passed").map((r) => r.name),
      hint: "Do what each message says in the workspace, commit, then call finish again. A catch that is plainly a false alarm: fix what you can and say so with catch_not_useful {catch}; the check still has to pass",
    });
  }
  return ran.filter((r) => r.outcome === "machine").map((r) => `check "${r.name}" could not run on this machine (${r.why}): not counted, the delivery goes on`);
}

// The folder a step's checks run in when the project has no verify list of its own: the same conditions as verifyPlan.
function stepFolder(t: { kind: string; workType: string | null; workspace: { worktree_path?: string | null; machine?: string | null } | null; owner: { session_id?: string } | null }, sessionId: string, exists: (p: string) => boolean): string | null {
  if (t.kind !== "ticket" || !VERIFY_WORK.has(t.workType ?? "code") || !t.owner || t.owner.session_id !== sessionId) return null;
  const ws = t.workspace;
  if (!ws?.worktree_path || (ws.machine && ws.machine !== hostname()) || !exists(ws.worktree_path)) return null;
  return ws.worktree_path;
}

// AUDIT-1: the project's checks, run in the ticket's workspace before the delivery is accepted. A failing one refuses
// the finish with its last lines, so the builder fixes it in the same run. Nothing is written when it refuses.
async function verifyCheck(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  input: FinishInput,
  ctx: Ctx,
  deps: FinishDeps,
): Promise<{ verified?: Verified[]; warning?: string; head?: string; clean?: boolean; commands?: string[]; queue?: VerificationQueue }> {
  const t = await requireTask(db, p.id, input.key);
  const plan = verifyPlan(p, t, ctx.actor.session_id, deps.exists);
  if (!plan.run && plan.missing) throw workspaceMissing(t, plan.missing, input.branch);
  if (!plan.run) {
    // PLA-I104-4: no verify list to run, but the owner's Plania-side checks still run when the folder is here.
    const folder = plan.warning ? null : stepFolder(t, ctx.actor.session_id, deps.exists ?? existsSync);
    const notes = folder ? await stepChecksGate(db, p, t, folder, ctx, deps, {}, await headOf(folder, deps.git ?? defaultGit)) : [];
    const warning = [plan.warning, ...notes].filter(Boolean).join("; ");
    return warning ? { warning } : {};
  }
  // PLA-200: the app's env values for what the worktree's own env files do not set (a build needs DATABASE_URL).
  let app: Map<string, string> = new Map();
  try {
    app = deps.appEnv ? deps.appEnv() : appEnvOf(await projectOf(db, p.slug)).env.values;
  } catch {
    // no app folder on this machine
  }
  // PLA-363: on the initiative's own test database.
  const { prepareTestDbs } = await import("../runner/test-db.js");
  const tests = await prepareTestDbs(db, await projectOf(db, p.slug), t.key, app, workspaceEnvExtra(plan.cwd, app), plan.items.map((v) => v.command));
  const env = tests.env;
  const head = await headOf(plan.cwd, deps.git ?? defaultGit);
  // PLA-I92-12 (review): the checks run on the worktree, not on HEAD: uncommitted edits could pass what the commit does
  // not. Clean only when git status says nothing changed (an unreadable status is not clean).
  // PLA-I108-2: a file the app's own server or build rewrote while Plania ran it is put back first and is not dirt.
  const { appWindow, settleTree } = await import("../captures/app-wrote.js");
  const clean = (await settleTree(deps.git ?? defaultGit, plan.cwd)).clean;
  // PLA-I108-8: the list no longer runs here, inside the builder's turn. finish records the delivery and the
  // verification lane runs the list on a clean checkout of the delivered commit (src/runner/verification-lane.ts); a
  // failure sends the step back with its output. settings.qa.verify_on_finish true keeps the run here, as before.
  // The owner's own checks (PLA-I104-4) still run now, in the folder: they are short and their catch is the same turn's.
  if (verifiesOffTurn(p)) {
    const { planAfterFinish } = await import("../runner/verification-lane.js");
    const queue = await planAfterFinish(db, p, t, { cwd: plan.cwd, head, named: input.result?.commit, branch: input.branch?.trim() || t.branch || t.workspace?.branch || null, git: deps.git ?? defaultGit });
    const notes = await stepChecksGate(db, p, t, plan.cwd, ctx, deps, env, head);
    return { ...(notes.length ? { warning: notes.join("; ") } : {}), head, clean, ...(queue ? { queue } : {}) };
  }
  // PLA-I108-5: step 1 delivered on the very commit the early skeleton ended at: the checks passed on it when the
  // skeleton was built (src/runner/skeleton-step.ts), so they are not run a second time. Asked before the general reuse
  // below (both read the commit's verification), so the delivery says where the pass came from.
  if (clean && head) {
    const { skeletonChecksAt } = await import("../runner/skeleton-step.js");
    const built = await skeletonChecksAt(db, t.id, head, plan.items).catch(() => null);
    if (built) return { head, clean, commands: plan.items.map((v) => v.command), verified: [], warning: `verify list not run again: it passed on this clean commit (${head.slice(0, 7)}) when the skeleton was built` };
  }
  // PLA-I101-2: a redelivery on the same clean commit (only the muestra changed, after the photos came back blank)
  // reuses the full pass this commit already had: the list took minutes and proves nothing new. Same rule as QA's reuse.
  if (clean && head) {
    const { finishVerifyAt } = await import("../runner/qa.js");
    if (await finishVerifyAt(db, t.id, head, plan.items)) return { head, clean, commands: plan.items.map((v) => v.command), verified: [], warning: `verify list not run again: it passed on this clean commit (${head.slice(0, 7)}) at the previous finish` };
  }
  const ciGreen = await ciGreenAtHead(db, t, head, input.pr_url);
  // PLA-I99-6: the list runs inside this call and may take many minutes (1,562 seconds in one real finish). That time
  // is not the run's: its clock stops counting against the run's limit (src/runner/verify-credit.ts), and the caller
  // hears a progress line while it waits.
  const waited = performance.now();
  const credited = beginVerify(ctx.runSession);
  let beats = 0;
  const beat = deps.progress
    ? setInterval(() => deps.progress!(`running the project's checks (${Math.round((performance.now() - waited) / 1000)} s so far)`, ++beats), deps.progressMs ?? PROGRESS_MS)
    : null;
  let ran: Awaited<ReturnType<typeof runVerifyList>>;
  try {
    // PLA-I108-2: what the build rewrites in the builder's folder (AGENTS.md on Next.js) is put back when the list ends.
    ran = await appWindow(deps.git ?? defaultGit, plan.cwd, () => runVerifyList(plan.cwd, plan.items, tests.exec(deps.exec ?? shellExec), { env, ciGreen, load: deps.load, exists: deps.exists }));
  } finally {
    if (beat) clearInterval(beat);
    credited();
  }
  const failed = ran.find((v) => !v.ok);
  // PLA-I104-4: a check whose test lives in the product is counted from this list's outcome (never fails the finish).
  const who = await agentOfCtx(db, { actor: ctx.actor, runSession: ctx.runSession }).catch(() => null);
  await countProductTests(db, p, plan.cwd, ran, { taskKey: t.key, agent: who?.slug ?? null, exists: deps.exists }).catch(() => undefined);
  if (failed) {
    const gone = !!failed.missing_cwd;
    // PLA-201: the refusal is kept on the step (verify.failed, with the commit it ran on), so the screen can say why a
    // step whose PR is ready never became a delivery, and offer to deliver it anyway.
    // PLA-I98-6: written as its own write (recordEvent), so the bus tells the screen at once and the card shows.
    await recordEvent(
      db,
      p,
      { actor: ctx.actor, system: true, tool: "finish.verify" },
      "verify.failed",
      { id: t.id, key: t.key },
      // PLA-I87-16: duration_s is every check's time in this finish, for the run report.
      { name: failed.name, command: failed.command, exit_code: failed.exit_code, tail: failed.tail.slice(-1500), head: head || null, attempts: failed.attempts ?? 1, load: failed.load ?? null, duration_s: ran.reduce((a, v) => a + v.duration_s, 0), ...(gone ? { missing_cwd: true } : {}) },
    ).catch(() => undefined);
    // PLA-I92-1: the folder vanished while the list ran (`spawn /bin/sh ENOENT`): no failing check, a missing folder.
    if (gone) throw workspaceMissing(t, plan.cwd, input.branch);
    throw new ToolError("VERIFY_FAILED", {
      key: t.key,
      failed: { name: failed.name, command: failed.command, exit_code: failed.exit_code, tail: failed.tail, attempts: failed.attempts ?? 1, load: failed.load ?? null },
      passed: ran.filter((v) => v.ok).map((v) => v.name),
      hint: `\`${failed.command}\` fails in the workspace. Fix it there, run it until it passes, commit, then call finish again`,
    });
  }
  const notes = await stepChecksGate(db, p, t, plan.cwd, ctx, deps, env, head);
  return {
    ...(notes.length ? { warning: notes.join("; ") } : {}),
    // PLA-I92-12: the commit and the commands that passed, so the QA lane of the same commit can reuse this result.
    head,
    clean,
    commands: plan.items.map((v) => v.command),
    verified: ran.map((v) => ({
      name: v.name,
      ok: v.ok,
      duration_s: v.duration_s,
      ...(v.attempts ? { attempts: v.attempts, load: v.load } : {}),
      ...(v.flaky ? { flaky: true, failing: [...new Set([...failingTests(v.first_tail ?? ""), ...failingTests(v.tail)])].slice(0, 12) } : {}),
    })),
  };
}

// PLA-I99-12 (ADR 0022): on an initiative's one branch a step answers for its own commits, not for the steps before it:
// the range this finish records (from the branch's end so far to the commit its result names). null: any other ticket,
// or a finish that names no commit, reads its whole branch against its base as before.
async function ownRange(db: Db, t: { id: string; parentId: string | null }, input: FinishInput): Promise<{ from: string | null; to: string } | null> {
  const to = input.result?.commit?.trim();
  if (!to || !t.parentId) return null;
  const one = await oneBranchOf(db, t.id);
  return one ? pendingRange(db, t.id, one, to) : null;
}

// The muestra check, before the transaction (it reads git). A code delivery on a project Plania photographs
// (settings.capture) that touches the screen needs a muestra, passed now or stored by an earlier finish. When
// Plania cannot read the diff (no repo on this machine, unknown branch) it does not refuse: the warning says so.
async function muestraCheck(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  input: FinishInput,
  deps: FinishDeps,
): Promise<MuestraSample> {
  let muestra: Muestra | null = null;
  if (input.muestra !== undefined && input.muestra !== null) {
    const parsed = parseMuestra(input.muestra);
    if (!parsed.ok) throw new ToolError("MUESTRA_INVALID", { field: parsed.field, hint: parsed.hint });
    // PLA-158 (F-28): a selector the browser cannot read is refused now, not found when photographing.
    const bad = muestraSelectorIssue(parsed.muestra);
    if (bad) throw new ToolError("MUESTRA_SELECTOR", bad);
    muestra = parsed.muestra;
  }
  const t = await requireTask(db, p.id, input.key);
  const plan = await planStepFor(db, t).catch(() => null);
  // PLA-I111-4: what the plan predicted, from its step (cambio, or the older se_ve), else the mark the ticket carries.
  const planned: Cambio | null = cambioOfStep(plan) ?? (t.seVe === true ? "se_ve" : t.seVe === false ? "no_se_ve" : null);
  // PLA-I109-2: the plan's mark decides whether this step shows something on a screen, not the files it touches.
  const seVe = typeof t.seVe === "boolean" ? t.seVe : typeof plan?.se_ve === "boolean" ? plan.se_ve : null;
  const plannedMuestra = plan?.muestra && !muestraSelectorIssue(plan.muestra) ? plan.muestra : null;
  // The older rule, where the diff does not decide: a se_ve false step sends no muestra; otherwise the plan's «Pruébalo»
  // for this step is the muestra when none was passed or stored (PLA-I73-3).
  const byPlan = () => {
    if (seVe === false && muestra) throw new ToolError("MUESTRA_NOT_EXPECTED", { key: t.key, hint: "the plan says this step changes nothing on a screen: finish without muestra; its visual items tick with any passing result" });
    if (!muestra && !t.muestra && seVe !== false && plannedMuestra) muestra = plannedMuestra;
  };
  const capture = p.settings?.capture;
  if (!capture || t.kind !== "ticket" || (t.workType ?? "code") !== "code") {
    byPlan();
    return { muestra, seVe };
  }
  const branch = input.branch?.trim() || t.branch || t.workspace?.branch;
  if (!branch) {
    byPlan();
    return { muestra, warning: "muestra not checked: no branch on the ticket or in this call" };
  }
  let base = p.settings?.release?.from ?? "main";
  if (t.parentId) {
    const parent = await readerOf(db).get("tasks", { id: t.parentId });
    if (parent?.baseBranch) base = parent.baseBranch;
  }
  const repo = repoPathOf(p.slug, p.settings ?? null);
  const read = deps.changedFiles ?? ((r, b, h) => changedFiles(deps.git ?? defaultGit, r, b, h));
  const own = await ownRange(db, t, input);
  const files = await read(repo, own?.from ?? base, own?.to ?? branch).catch(() => null);
  if (!files) {
    byPlan();
    // PLA-I111-4: a diff that cannot be read stays unknown (cambio null), so the step asks.
    return { muestra, unknown: true, warning: `muestra not checked: could not read ${own?.from ?? base}...${own?.to ?? branch} in ${repo}` };
  }
  const globs = capture.ui_globs ?? DEFAULT_UI_GLOBS;
  if (await mapKnown(db, p.id)) return byMap(db, p, t, { muestra, planned, plannedMuestra, files, base, branch });
  byPlan();
  const ui = uiFiles(files, globs);
  let cambio = cambioOf(files, globs);
  // PLA-I109-2: a step the plan marks se_ve false needs no muestra and no photo even when it touches screen files; the
  // kind of change is then read as behaviour (as an idea the owner says has no screen, src/sketches/round.ts).
  if (seVe === false) {
    if (cambio === "se_ve") cambio = "se_comporta";
    return { muestra: null, cambio, seVe, screen: ui.length > 0, ...(ui.length ? { warning: `the plan marks this step se_ve false but it touches screen files (${ui.slice(0, 6).join(", ")}): no photos are taken; if the owner will see a change, say so in the step's result` } : {}) };
  }
  if ((ui.length || seVe === true) && !muestra && !t.muestra) throw new ToolError("MUESTRA_REQUIRED", { key: t.key, base, branch, ui_files: ui.slice(0, 12), hint: MUESTRA_HINT });
  // PLA-I111-6: screen, the diff touched screen files (what decides a route mismatch).
  return { muestra, cambio, seVe, screen: ui.length > 0 };
}

type MuestraSample = {
  muestra: Muestra | null;
  cambio?: Cambio;
  warning?: string;
  seVe?: boolean | null;
  screen?: boolean;
  /** PLA-I111-4: the diff could not be read: the step's kind of change is unknown. */
  unknown?: boolean;
  /** PLA-I111-4: the app map decided (byMap): the reach to record, and whether the plan missed. */
  mapped?: { planned: Cambio | null; files: string[]; screens: string[]; mismatch: boolean; dropped_views: string[] };
};

// PLA-I111-4: on a project whose app map was read, the diff decides. The screens it reaches are the screens whose files
// hold a changed file; the 3x3 matrix (reconcile) says whether a muestra is required, refused or dropped. Only the
// muestra's views that open a reached screen are photographed; a planned muestra is never copied onto a step whose
// diff reaches no screen; a step planned to show nothing that reaches a screen needs one (MUESTRA_REQUIRED, naming the
// prediction), and the miss is recorded at finish (route.mismatch on the step and its initiative).
async function byMap(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  t: Awaited<ReturnType<typeof requireTask>>,
  a: { muestra: Muestra | null; planned: Cambio | null; plannedMuestra: Muestra | null; files: string[]; base: string; branch: string },
): Promise<MuestraSample> {
  const reached = await screensReached(db, p.id, a.files);
  const screens = reached.map((r) => r.route);
  const real: Cambio = screens.length ? "se_ve" : behaviourOf(a.files);
  const r = reconcile(a.planned, real);
  const mapped = { planned: a.planned, files: a.files.slice(0, 400), screens, mismatch: r.mismatch, dropped_views: [] as string[] };
  if (r.muestra === "refused" && a.muestra)
    throw new ToolError("MUESTRA_NOT_EXPECTED", { key: t.key, hint: "the plan says this step changes nothing on a screen and its diff reaches no screen of the app map: finish without muestra" });
  if (r.muestra !== "required") {
    const set = a.muestra ?? t.muestra;
    return { muestra: null, cambio: real, seVe: false, screen: false, mapped, ...(set ? { warning: `the diff reaches no screen of the app map: the muestra is set aside and no photos are taken` } : {}) };
  }
  const given = a.muestra ?? t.muestra ?? a.plannedMuestra;
  const hint = (why: string) => `${why} Screens it reaches: ${screens.slice(0, 8).join(", ")}. ${MUESTRA_HINT}`;
  const detail = { key: t.key, base: a.base, branch: a.branch, ui_files: [...new Set(reached.flatMap((x) => x.files))].slice(0, 12), screens: screens.slice(0, 12), ...(r.mismatch ? { planned: a.planned } : {}) };
  if (!given) throw new ToolError("MUESTRA_REQUIRED", { ...detail, hint: hint(r.mismatch ? `The plan said ${a.planned}, but the diff reaches screens: the owner sees them.` : "The diff reaches screens.") });
  const cut = viewsOnScreens(given, screens);
  if (!cut.muestra) throw new ToolError("MUESTRA_REQUIRED", { ...detail, views: given.vistas.map((v) => v.path), hint: hint("No view of the muestra opens a screen the diff reaches: give views of those screens.") });
  mapped.dropped_views = cut.dropped;
  return {
    muestra: cut.muestra,
    cambio: real,
    seVe: true,
    screen: true,
    mapped,
    ...(cut.dropped.length ? { warning: `views on screens the diff does not reach are not photographed: ${cut.dropped.join(", ")}` } : {}),
  };
}

// PLA-I92-3 (guided test 7): both deliveries of a run were photographed on the app's «Página no encontrada»: one
// view's path held a placeholder (/compartir/titulo/<enlace>), the other named a route that does not exist
// (/movie/603 for /pelicula/603). A placeholder is refused always. When this delivery's copy is running, each view
// without a path_command is asked once there: a 404, or a page whose title or heading is the not-found one, is
// refused. A copy that is off, slow or unreachable says nothing here: El Probador fails the photo later.
async function muestraPathCheck(p: Awaited<ReturnType<typeof findProject>>, key: string, head: string | null, muestra: Muestra | null, deps: FinishDeps): Promise<void> {
  if (!muestra) return;
  const bad = muestraPlaceholderIssue(muestra);
  if (bad) throw new ToolError("MUESTRA_PATH", bad);
  // PLA-I92-3 (review): no commit named in the result: the copy's commit cannot be matched, so no live probe.
  if (!head) return;
  const prueba = await import("../captures/prueba.js");
  const copyOf = deps.deliveryCopy ?? ((slug: string) => {
    const c = prueba.entregaRead(slug);
    return c ? { ...c, datos: prueba.datosDe(slug, "entrega") } : null;
  });
  const copy = copyOf(p.slug);
  if (!copy || copy.key !== key || copy.phase !== "live" || !copy.port) return;
  // A copy of an earlier commit of this delivery may lack a route this commit adds: only the commit the pass names.
  const sameCommit = (a: string, b: string) => a.startsWith(b.slice(0, 7)) || b.startsWith(a.slice(0, 7));
  if (!copy.commit || !sameCommit(head, copy.commit)) return;
  // PLA-I92-3 (review): the copy loads a muestra's datos only in El Probador's pass. A re-finish with new datos would be
  // checked against the old rows, so a path to a newly seeded record would 404 for good: no probe unless they match.
  if ((copy.datos ?? null) !== prueba.hashDatos(muestra.datos)) return;
  const ask = deps.fetch ?? fetch;
  for (const [i, v] of muestra.vistas.entries()) {
    if (v.path_command) continue;
    // PLA-I92-3 (review): the probe has no session: a view behind the test user's login is not asked.
    if (v.session) continue;
    const bare = v.path.split("#")[0] || "/";
    let status: number;
    let html = "";
    try {
      const r = await ask(`http://localhost:${copy.port}${bare}`, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
      status = r.status;
      if (status === 200 && (r.headers.get("content-type") ?? "text/html").includes("html")) html = (await r.text()).slice(0, 300_000);
    } catch {
      continue;
    }
    // PLA-I92-3 (review): a view with an estado shows a state on purpose: only a 404 says the path is wrong.
    const nf = status === 404 ? "404" : html && !v.estado ? notFoundInHtml(html) : null;
    if (nf) throw new ToolError("MUESTRA_PATH", { field: `muestra.vistas.${i}.path`, value: v.path, status, hint: `${MUESTRA_NOT_FOUND_HINT} (it answered ${nf === "404" ? "404" : `${status} with "${nf}"`})` });
  }
}

// PLA-I108-4: the checks of a muestra's signed-in views: an `as` that names no account of the project, and a view the
// test account was refused at the builder's own last look (src/captures/access.ts).
async function muestraAccessCheck(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput, sent: Muestra | null, commit?: string | null): Promise<void> {
  const capture = p.settings?.capture;
  if (!capture) return;
  const t = await requireTask(db, p.id, input.key);
  const muestra = sent ?? t.muestra ?? null;
  if (!muestra) return;
  const { accountOf, rolesOf } = await import("../captures/settings.js");
  for (const [i, v] of muestra.vistas.entries()) {
    if (v.as && !accountOf(capture, v.as)) throw new ToolError("MUESTRA_INVALID", { field: `muestra.vistas.${i}.as`, value: v.as, allowed: rolesOf(capture), hint: "no test account by that name in the project's settings.capture.session.accounts; use one of allowed, or leave as out for the project's own test user" });
  }
  const { viewAccessIssue } = await import("../captures/access.js");
  const issue = await viewAccessIssue(db, p, t.id, muestra, commit);
  if (issue) throw new ToolError("MUESTRA_ACCESS", issue);
}

// PLA-I76-2: git with room for a big diff (the default 1 MB buffer would read a large delivery as unreadable).
const bigGit: GitFn = (args, cwd) =>
  new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 120_000, maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

// PLA-I76-2: a delivery with a secret in its diff is refused before anything is written: token shapes, private keys,
// a real password in a URL, an env file, or any secret value Plania holds (its own environment, the app's env file).
// The error names file, line and rule, never the value. When the diff cannot be read, the finish goes on with a warning.
async function secretCheck(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput, deps: FinishDeps): Promise<{ warning?: string }> {
  const t = await requireTask(db, p.id, input.key);
  if (t.kind !== "ticket" || !["code", "bug", "debt"].includes(t.workType ?? "code")) return {};
  const branch = input.branch?.trim() || t.branch || t.workspace?.branch;
  if (!branch) return {};
  let base = p.settings?.release?.from ?? "main";
  if (t.parentId) {
    const parent = await readerOf(db).get("tasks", { id: t.parentId });
    if (parent?.baseBranch) base = parent.baseBranch;
  }
  const repo = repoPathOf(p.slug, p.settings ?? null);
  const git = deps.git ?? bigGit;
  await git(["fetch", "--quiet", "origin", base, branch], repo).catch(() => null);
  let diff: string | null = null;
  const own = await ownRange(db, t, input);
  const pairs: (readonly [string, string])[] = own
    ? [
        [own.from ?? `origin/${base}`, own.to],
        [own.from ?? base, own.to],
      ]
    : [
        [`origin/${base}`, `origin/${branch}`],
        [base, branch],
        [`origin/${base}`, branch],
      ];
  for (const [b, h] of pairs) {
    const r = await git(["diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", `${b}...${h}`], repo).catch(() => null);
    if (r && r.code === 0) {
      diff = r.stdout;
      break;
    }
  }
  if (diff === null) return { warning: `secrets not checked: could not read ${base}...${branch} in ${repo}` };
  let app: Map<string, string> = new Map();
  try {
    app = appEnvOf(await projectOf(db, p.slug)).env.values;
  } catch {
    // no app folder on this machine
  }
  const findings = scanDelivery(diff, knownSecrets(process.env, app));
  if (findings.length) {
    throw new ToolError("SECRET_IN_DIFF", {
      key: t.key,
      base,
      branch,
      findings: findings.slice(0, 20),
      // PLA-I103-7 (H-7): the list is cut at 20; total says how many there are, so a run fixes them all in one pass.
      total: findings.length,
      hint: "Take the secret out of the code (read it from the environment at run time; keep env files in .gitignore). If an earlier commit holds it, rewrite that commit, force-push the branch, then call finish again. A fake value in a test fixture may end its line with a `gitleaks:allow` comment; a real value is never allowed. Never print or copy the value.",
    });
  }
  return {};
}

// PLA-I82-24 (guided test 4): two builds both added migration 0014 and renumbered by hand, because nobody reserved a
// number. A code delivery that adds a numbered migration file must hold that number (reserve_sequence 'migration');
// one another ticket holds is refused too. When the diff cannot be read, nothing is said here (secretCheck warns).
async function migrationCheck(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput, deps: FinishDeps): Promise<void> {
  const t = await requireTask(db, p.id, input.key);
  if (t.kind !== "ticket" || !["code", "bug", "debt"].includes(t.workType ?? "code")) return;
  const branch = input.branch?.trim() || t.branch || t.workspace?.branch;
  if (!branch) return;
  let base = p.settings?.release?.from ?? "main";
  if (t.parentId) {
    const parent = await readerOf(db).get("tasks", { id: t.parentId });
    if (parent?.baseBranch) base = parent.baseBranch;
  }
  const repo = repoPathOf(p.slug, p.settings ?? null);
  const git = deps.git ?? bigGit;
  let added: string[] | null = null;
  for (const [b, h] of [
    [`origin/${base}`, `origin/${branch}`],
    [base, branch],
    [`origin/${base}`, branch],
  ] as const) {
    const r = await git(["diff", "--name-only", "--diff-filter=A", "--no-renames", `${b}...${h}`], repo).catch(() => null);
    if (r && r.code === 0) {
      added = r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
      break;
    }
  }
  const found = (added ?? []).map((file) => ({ file, n: migrationNumberOf(file) })).filter((m): m is { file: string; n: number } => m.n !== null);
  if (!found.length) return;
  const store = readerOf(db);
  const reservations = await store.find("sequenceReservations", { projectId: p.id, name: MIGRATION_SEQUENCE, value: found.map((m) => m.n) });
  const holderIds = [...new Set(reservations.map((h) => h.taskId).filter((x): x is string => !!x))];
  const holders = new Map((holderIds.length ? await store.find("tasks", { id: holderIds }) : []).map((x) => [x.id, x]));
  const held = reservations.map((h) => {
    const holder = h.taskId ? holders.get(h.taskId) : undefined;
    return { value: h.value, taskId: h.taskId, key: holder?.key ?? null, status: holder?.status ?? null, parentId: holder?.parentId ?? null, branch: holder?.branch ?? null, workspace: holder?.workspace ?? null };
  });
  // PLA-254: the phases of one initiative share its integration branch, so the diff from the base also shows the
  // migrations earlier phases added. A number a sibling phase holds is that phase's, already checked when it finished.
  const sibling = (n: number) =>
    t.parentId !== null && held.some((h) => h.value === n && h.taskId !== t.id && h.parentId === t.parentId && h.status !== ST.wontDo);
  // PLA-256: stacked initiatives. A branch that merged another initiative's branch carries that initiative's migrations,
  // held by its phases: a number whose file the holder's own branch (or its initiative's) also has is the holder's.
  const parentIds = [...new Set(held.map((h) => h.parentId).filter((x): x is string => !!x))];
  const parentBranch = new Map(
    parentIds.length ? (await store.find("tasks", { id: parentIds })).map((r) => [r.id, r.branch]) : [],
  );
  const carried = async (m: { file: string; n: number }): Promise<boolean> => {
    for (const h of held) {
      if (h.value !== m.n || h.taskId === t.id || h.status === ST.wontDo) continue;
      const names = [h.branch, (h.workspace as Workspace | null)?.branch, h.parentId ? parentBranch.get(h.parentId) : null]
        .map((b) => b?.trim().replace(/^origin\//, ""))
        .filter((b): b is string => !!b && b !== branch.replace(/^origin\//, ""));
      for (const b of new Set(names)) {
        for (const ref of [`origin/${b}`, b]) {
          const r = await git(["cat-file", "-e", `${ref}:${m.file}`], repo).catch(() => null);
          if (r && r.code === 0) return true;
        }
      }
    }
    return false;
  };
  const migrations: typeof found = [];
  for (const m of found) if (!sibling(m.n) && !(await carried(m))) migrations.push(m);
  if (!migrations.length) return;
  const taken = migrations.flatMap((m) => {
    const other = held.find((h) => h.value === m.n && h.taskId !== t.id && h.status !== ST.wontDo);
    return other && !held.some((h) => h.value === m.n && h.taskId === t.id) ? [{ file: m.file, number: m.n, task_key: other.key }] : [];
  });
  if (taken.length) {
    throw new ToolError("MIGRATION_NUMBER_TAKEN", {
      key: t.key,
      files: taken.map((x) => x.file),
      held_by: taken.map((x) => ({ number: x.number, task_key: x.task_key })),
      hint: "Another ticket holds that migration number. Call reserve_sequence {name: 'migration', task_key} for a new one, rename the file to it, push, then call finish again.",
    });
  }
  const free = migrations.filter((m) => !held.some((h) => h.value === m.n && h.taskId === t.id));
  if (free.length) {
    throw new ToolError("MIGRATION_NOT_RESERVED", {
      key: t.key,
      files: free.map((m) => m.file),
      numbers: free.map((m) => m.n),
      hint: `Reserve each number for this ticket: reserve_sequence {name: 'migration', task_key: '${t.key}', value: <number>}. If it says SEQUENCE_TAKEN, reserve without value, rename the file to the number it gives, push, then call finish again.`,
    });
  }
}

// PLA-I87-16: the checks this finish leaves open are named before anything slow runs. In a real run the first finish ran
// the whole verify list (5 minutes) and only then said CHECKS_OPEN; the second ran it again. The same rule as the move
// to In review (src/mcp/checks.ts assertChecksClosed), counting the checks this finish's own pass result ticks.
async function checksLeftOpen(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput, ctx: Ctx): Promise<void> {
  if (ctx.system) return;
  const t = await requireTask(db, p.id, input.key);
  if (t.kind !== "ticket" || t.status === ST.inReview) return;
  const ticks = new Set(input.result.verdict === "pass" ? (input.result.check_ns ?? []) : []);
  // PLA-I105-3: on a builder's run, a visual item is not what stops a finish: with a muestra it waits for the photo
  // pass (marked in the write below); without one the move to In review still refuses it there.
  const photos = await photoRuleApplies(db, p, ctx);
  const open = (await readerOf(db).find("checks", { taskId: t.id, done: false, waivedAt: null, waitingPhotosAt: null }, { orderBy: [{ column: "n" }] })).map((c) => ({ n: c.n, text: c.text })).filter(
    (c) => !ticks.has(c.n) && !(photos && isVisualCheck(c.text)),
  );
  if (open.length) throw new ToolError("CHECKS_OPEN", { open: open.map((c) => c.n), checks: open, hint: "set_check done (or add_result check_ns), or waive_check with a reason" });
}

// PLA-I109-2: every view of a screen delivery names the part the change is in (scroll, or a #anchor in its path), so
// the owner's photo frames it instead of the page's top. Checked after the muestra's shape, selectors and paths.
function muestraPartCheck(muestra: Muestra | null | undefined): void {
  const partless = (muestra?.vistas ?? []).filter((v) => !v.scroll && !/#[^/!]/.test(v.path));
  if (partless.length)
    throw new ToolError("MUESTRA_PART_REQUIRED", {
      views: partless.map((v) => v.key),
      hint: `give every view scroll: the CSS selector of the section or element the change is in (a new page names its main element, e.g. main), then look again so the photo records it. Views without one: ${partless.map((v) => v.key).join(", ")}`,
    });
}

// PLA-315: a delivery that no longer merges into its PR's base is refused before anything slow runs. Seen in a guided
// initiative: a step went back to Taller because its PR clashed with a step accepted after it; the next run read
// origin without fetching, saw nothing to do and called finish on the same commit, so the owner got the same clashing
// delivery again. The base is fetched in the ticket's own folder and merged in memory (git merge-tree, nothing written);
// a clash names its files. Anything unreadable (no PR row yet, no folder here, a failed fetch) lets the finish through.
async function baseConflictCheck(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput, ctx: Ctx, deps: FinishDeps): Promise<void> {
  if (ctx.system) return;
  const t = await requireTask(db, p.id, input.key);
  if (t.kind !== "ticket" || (t.workType ?? "code") !== "code") return;
  // PLA-I99-11 (ADR 0022): a step of an initiative on one branch meets the start branch once, at the close.
  if (t.parentId && (await oneBranchOf(db, t.id))) return;
  const ws = t.workspace;
  const exists = deps.exists ?? existsSync;
  if (!ws?.worktree_path || (ws.machine && ws.machine !== hostname()) || !exists(ws.worktree_path)) return;
  const pr = await readerOf(db).get("pullRequests", { projectId: p.id, taskId: t.id, state: "open" });
  const base = pr?.baseBranch;
  if (!base) return;
  const git = deps.git ?? defaultGit;
  const cwd = ws.worktree_path;
  const fetched = await git(["fetch", "--quiet", "origin", base], cwd).catch(() => null);
  if (!fetched || fetched.code !== 0) return;
  const merged = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", `origin/${base}`, "HEAD"], cwd).catch(() => null);
  if (!merged || merged.code !== 1) return;
  const files = merged.stdout.split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  if (!files.length) return;
  throw new ToolError("BRANCH_CONFLICTS_BASE", {
    key: t.key,
    base,
    files,
    hint: `Work accepted into ${base} since this branch was made clashes with it. Run git fetch origin ${base}, merge origin/${base} into the branch, resolve ${files.join(", ")} keeping both changes, run the checks, push, then call finish again.`,
  });
}

// PLA-I108-12 (ADR 0024): the deliveries of one initiative's steps built in their own folders go one at a time, so each
// join onto the initiative's branch and the range it gives are recorded in the order they were made.
// PLA-359: the owner's question, checked before anything is written: its shape, and no code in it.
function ownerQuestionCheck(input: FinishInput): OwnerQuestion | null {
  if (input.pregunta == null) return null;
  const parsed = ownerQuestionSchema.safeParse(input.pregunta);
  if (!parsed.success) throw new ToolError("OWNER_QUESTION_INVALID", { fields: parsed.error.issues.map((i) => i.path.join(".") || "pregunta"), hint: "pregunta {cambia, si_falla}: one plain sentence each, at most 200 characters" });
  const code = codeIn(parsed.data);
  if (code.length) throw new ToolError("OWNER_QUESTION_INVALID", { fields: code, hint: "no code, file paths or table names: say what changes for a person using the app, and what goes wrong at worst and how to fix it" });
  return parsed.data;
}

// PLA-359: a delivery that will wait for the owner as one of the four fixed kinds and came without its question gets a
// warning; the box then shows the kind's generic sentence. Never refuses, never throws: a diff git cannot read says nothing.
async function fixedKindWarning(db: Db, p: Awaited<ReturnType<typeof findProject>>, input: FinishInput): Promise<string | null> {
  try {
    const t = await requireTask(db, p.id, input.key);
    if ((t.workType ?? "code") === "research" || t.workType === "decision-needed") return null;
    const branch = input.branch?.trim() || t.branch || t.workspace?.branch || null;
    const c = await classifyTask(db, p, { ...t, branch }, { readSql: true });
    return c.fixed.length && !c.unsure ? say(OWNER_QUESTION_WORDS).missing : null;
  } catch {
    return null;
  }
}

export async function finish(db: Db, input: FinishInput, ctx: Ctx, deps: FinishDeps = {}) {
  const { deliverInTurn } = await import("../runner/integrate-step.js");
  const step = await findProject(db, input.project).then((p) => requireTask(db, p.id, input.key)).catch(() => null);
  return deliverInTurn(db, step, () => deliver(db, input, ctx, deps));
}

async function deliver(db: Db, input: FinishInput, ctx: Ctx, deps: FinishDeps = {}) {
  const p = await findProject(db, input.project);
  await checksLeftOpen(db, p, input, ctx);
  await baseConflictCheck(db, p, input, ctx, deps);
  // PLA-I108-12 (ADR 0024): a step built in a folder of its own is joined onto its initiative's branch here, by Plania
  // (src/runner/integrate-step.ts); a clash is refused with its files (STEP_NOT_INTEGRATED) and the builder resolves it
  // in this same run. From here on the delivery is the joined commit, on the initiative's branch.
  const { joinAtFinish, joinedQueue } = await import("../runner/integrate-step.js");
  const join = ctx.system ? null : await joinAtFinish(db, p, await requireTask(db, p.id, input.key), input.result?.commit, deps);
  if (join) input = { ...input, branch: join.one.branch, result: { ...input.result, commit: join.joined.commit, branch: join.one.branch } };
  const secrets = await secretCheck(db, p, input, deps);
  await migrationCheck(db, p, input, deps);
  const sample = await muestraCheck(db, p, input, deps);
  await muestraPathCheck(p, input.key, input.result?.commit?.trim() || null, sample.muestra, deps);
  // PLA-I108-4: a view behind the login that the test account could not open at the builder's last look is said now.
  // PLA-346: the builder's photos are of its own commit (before the join), as closeWithLooks reads them.
  await muestraAccessCheck(db, p, input, sample.muestra, join?.joined.own ?? input.result?.commit);
  if (p.settings?.capture && sample.seVe !== false) muestraPartCheck(sample.muestra);
  const checked = await verifyCheck(db, p, input, ctx, deps);
  const pregunta = ownerQuestionCheck(input);
  const asksOwner = pregunta || ctx.system ? null : await fixedKindWarning(db, p, input);
  const flaky = (checked.verified ?? []).filter((v) => v.flaky).map((v) => `${v.name} failed twice, differently, with green CI: recorded as flaky`);
  const warnings = [secrets.warning, sample.warning, checked.warning, asksOwner, ...flaky].filter((w): w is string => !!w);
  const done = await writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    if (t.kind !== "ticket") throw new ToolError("INVALID_TRANSITION", { from: t.status, to: "In review", hint: "finish is for tickets; an initiative closes with set_task" });
    const prUrl = input.pr_url?.trim() || t.prUrl;
    const noPr = input.no_pr_reason?.trim();
    if ((t.workType ?? "code") === "code" && !prUrl && !noPr) {
      throw new ToolError("TASK_MISSING_PR_URL", { key: t.key, to: "In review", hint: "pass pr_url (open the PR first, with Plania: KEY in its body), or no_pr_reason when the work has none" });
    }
    const branch = input.branch?.trim() || undefined;
    // PLA-I109-2: «Fotos del cambio». A screen delivery (a muestra, unless the plan marks the step se_ve false) is shown
    // with its builder's own photos of the delivered commit, framed on the part that changed: no pass after finish.
    // They must exist now, at every size, each having found its part; its visual items close with them.
    // PLA-I111-4: where the app map decided, only the views of the screens the diff reaches (sample.muestra) count.
    let photoMuestra = sample.seVe === false ? null : sample.mapped ? sample.muestra : (sample.muestra ?? t.muestra);
    let willPhoto = !!photoMuestra && (await photoRuleApplies(tx, p, ctx));
    const own = join?.joined.own ?? input.result?.commit; // PLA-I108-12: the builder's photos are of its own commit
    if (willPhoto && !ctx.system) await requireChangePhotos(tx, t.id, photoMuestra!, own);
    // PLA-I111-4: every reached screen came back «igual» (the same image as before the change): the change shows
    // nothing, so the step is internal and its photos are dropped (no muestra, no photos for its visual items).
    let internal = false;
    let igual: string[] = [];
    if (sample.mapped && photoMuestra) {
      const same = await igualViews(tx, p.id, t.id, photoMuestra, own);
      igual = same.same;
      if (same.all) {
        internal = true;
        photoMuestra = null;
        willPhoto = false;
      }
    }
    const finalMuestra = internal ? null : sample.muestra;
    const finalCambio = internal && sample.mapped ? behaviourOf(sample.mapped.files) : sample.cambio;
    const added = await addResultInTx(tx, emit, p, { ...input.result, project: p.slug, key: t.key, branch: input.result.branch ?? branch }, ctx, { visualFree: !willPhoto });
    const byLooks = willPhoto ? await closeWithLooks(tx, emit, p, t, photoMuestra, own, ctx) : [];
    const waitingPhotos: number[] = [];
    // add_result does not bump the version, so the one the caller read (or the current one) still holds.
    const moved = await setTaskInTx(
      tx,
      emit,
      p,
      { project: p.slug, key: t.key, status: "In review", version: input.version ?? t.version, ...(branch ? { branch } : {}), ...(input.pr_url?.trim() ? { pr_url: input.pr_url.trim() } : {}) },
      ctx,
    );
    const changed = [...new Set(["results", ...(added.changed.includes("checks") || waitingPhotos.length || byLooks.length ? ["checks"] : []), ...moved.changed])];
    // PLA-I109-2: nothing waits for photos after finish (the card, the automatic accept, the QA lane).
    if (willPhoto) await uowOf(tx).update("tasks", { id: t.id }, { probador: onceState(input.result?.commit?.trim() || null) });
    // PLA-I99-11 (ADR 0022): a step of an initiative on one branch records its own commits on that branch: from where the
    // last delivery on it ended to the commit its result names.
    const one = t.parentId ? await oneBranchOf(tx, t.id) : null;
    const to = input.result?.commit?.trim();
    // The same commit delivered again keeps the range it had.
    const range = one && to ? await nextStepRange(tx, t.id, one, to) : null;
    if (range) {
      await emit(STEP_COMMITS_EVENT, { id: t.id, key: t.key }, range);
      changed.push("commits");
    }
    // PLA-I87-16: how long the local checks took, for the run report (src/api/run-report.ts).
    if (checked.verified?.length) {
      const list = checked.verified;
      // PLA-I92-12: head and commands say which commit passed which list, for the QA lane's reuse (src/runner/qa.ts).
      await emit("verify.local", { id: t.id, key: t.key }, {
        duration_s: list.reduce((a, v) => a + v.duration_s, 0),
        checks: list.map((v) => ({ name: v.name, duration_s: v.duration_s, ...(v.attempts ? { attempts: v.attempts } : {}), ...(v.flaky ? { flaky: true } : {}) })),
        head: checked.head || null,
        clean: checked.clean === true,
        commands: checked.commands ?? [],
      });
    }
    // PLA-200: a flaky local check let the delivery through; the step says so, with the tests that failed.
    for (const v of checked.verified ?? []) {
      if (v.flaky) await emit("note", { id: t.id, key: t.key }, { text: say(SURFACE_WORDS).flaky(v.name, (v.failing ?? []).slice(0, 6).join(", ")), kind: "verify_flaky" });
    }
    if (finalCambio) await uowOf(tx).update("tasks", { id: t.id }, { cambio: finalCambio });
    // PLA-I111-4: a diff that could not be read leaves the kind of change unknown, so the step asks.
    else if (sample.unknown) await uowOf(tx).update("tasks", { id: t.id }, { cambio: null });
    // PLA-I111-6: the idea's route left Design out and this step's code changed a screen: the route missed.
    if (sample.screen && !internal) await recordRouteMismatch(tx, emit, t);
    if (sample.mapped) {
      const m = sample.mapped;
      // The mark the screen reads (seVeOf, El Probador) follows what the diff showed, not the prediction.
      await uowOf(tx).update("tasks", { id: t.id }, { seVe: !internal && finalCambio === "se_ve" });
      const record: ReachRecord = { planned: m.planned, real: finalCambio!, files: m.files, screens: m.screens, igual, internal, dropped_views: m.dropped_views };
      await emit(STEP_REACH, { id: t.id, key: t.key }, record);
      // A step planned to show nothing on a screen that does: the owner sees it, and the miss is recorded.
      if (m.mismatch && !internal) await recordPlanMismatch(tx, emit, t, { planned: m.planned, screens: m.screens });
    }
    if (finalMuestra) {
      await uowOf(tx).update("tasks", { id: t.id }, { muestra: finalMuestra });
      changed.push("muestra");
      await emit("task.muestra", { id: t.id, key: t.key }, { vistas: finalMuestra.vistas.map((v) => v.key) });
    } else if (sample.mapped && t.muestra) {
      // A muestra stored by an earlier finish no longer describes this delivery.
      await uowOf(tx).update("tasks", { id: t.id }, { muestra: null });
      changed.push("muestra");
    }
    if (pregunta) {
      await emit(OWNER_QUESTION_EV, { id: t.id, key: t.key }, { ...pregunta, commit: input.result?.commit?.trim() || null });
      changed.push("pregunta");
    }
    if (noPr && !prUrl) {
      changed.push("no_pr");
      await emit("task.no_pr", { id: t.id, key: t.key }, { reason: noPr, to: "In review" });
    }
    // PLA-109 (guided test PLA-86, F-27): a PO that turns one of the owner's requests into a Taller ticket has nothing to
    // show; the request went to the owner as «Aceptar» with nothing behind it. When this session made a ticket for Taller
    // and the request has no PR, the request closes Done and says where the work went; the delivery the owner sees is
    // Taller's.
    let handedTo: string[] = [];
    if (t.origin === "owner" && noPr && !prUrl && (t.workType ?? "code") !== "code" && t.ownerAgent) {
      const r = readerOf(tx);
      const owner = await r.get("agents", { id: t.ownerAgent });
      if (owner && roleOf(owner) === "product-owner") {
        // The tickets this session created (task.created events), each with the agent that owns it.
        const created = (await r.find("events", { projectId: p.id, type: "task.created" })).filter((e) => e.taskId && e.taskId !== t.id && e.actor.session_id === ctx.actor.session_id);
        const made = created.length ? (await r.find("tasks", { id: [...new Set(created.map((e) => e.taskId!))], kind: "ticket" })).filter((m) => m.ownerAgent) : [];
        const owners = new Map(made.length ? (await r.find("agents", { id: [...new Set(made.map((m) => m.ownerAgent!))] })).map((a) => [a.id, a]) : []);
        const byId = new Map(made.map((m) => [m.id, m]));
        handedTo = created.flatMap((e) => {
          const m = byId.get(e.taskId!);
          const o = m ? owners.get(m.ownerAgent!) : undefined;
          return m && o && roleOf(o) === "taller" ? [m.key] : [];
        });
      }
    }
    let final = moved;
    if (handedTo.length) {
      final = await setTaskInTx(tx, emit, p, { project: p.slug, key: t.key, status: "Done", version: moved.version, note: say(SURFACE_WORDS).handedTo(handedTo.join(", ")) }, ctx);
      changed.push("status");
    } else if (t.origin === "owner" && !prUrl) {
      // PLA-270: a request whose steps all landed before the PO closed it has nothing left for the owner to accept.
      const fresh = await readerOf(tx).get("tasks", { id: t.id });
      if (fresh && (await closeOrderIfLanded(tx, emit, p, fresh))) {
        final = { ...moved, status: ST.done, version: moved.version + 1 };
        changed.push("status");
      }
    }
    let initiative: { key: string; version: number; next_action: string } | undefined;
    if (input.note?.trim() && t.parentId) {
      const parent = await readerOf(tx).get("tasks", { id: t.parentId });
      const r = await setTaskInTx(tx, emit, p, { project: p.slug, key: parent!.key, next_action: input.note.trim(), version: parent!.version }, ctx);
      initiative = { key: r.key, version: r.version, next_action: input.note.trim() };
    }
    const { changed: _c, ...rest } = final;
    return { ...rest, changed, ...(handedTo.length ? { handed_to: handedTo } : {}), result: added.result, ...(initiative ? { initiative } : {}), ...(checked.verified ? { verified: checked.verified } : {}), ...(waitingPhotos.length ? { waiting_photos: waitingPhotos } : {}), ...(warnings.length ? { warnings } : {}) };
  });
  // PLA-I108-8: the delivery is recorded; its checks are asked for now and run outside this turn. The answer says so:
  // verification.state queued (or pass, when this same commit already passed them), and the step comes back with the
  // failing output if one fails.
  // PLA-I108-12: where the list still ran inside finish it ran in the step's folder; a join that made a merge commit
  // is verified by the lane all the same.
  const queue = checked.queue ?? (join ? await joinedQueue(db, p, join, deps).catch(() => null) : null);
  if (!queue) return done;
  const delivered = await requireTask(db, p.id, input.key);
  const { queueAfterFinish } = await import("../runner/verification-lane.js");
  const verification = await queueAfterFinish(db, p, { id: delivered.id, key: delivered.key }, queue).catch(() => null);
  return verification ? { ...done, verification } : done;
}

import { ST } from "../state/status.js";
import type { Db } from "../db/client.js";
import type { Workspace } from "../db/schema.js";
import { roleOf } from "../runner/limits.js";
import { cambioOf, changedFiles, DEFAULT_UI_GLOBS, MUESTRA_HINT, muestraSelectorIssue, parseMuestra, uiFiles, type Cambio, type Muestra } from "../captures/muestra.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { failingTests, runVerifyList, verifyPlan, workspaceEnvExtra, type LoadFn } from "../runner/verify.js";
import type { Exec } from "../captures/run.js";
import { readerOf, uowOf } from "../store/port.js";
import { getContext } from "./context.js";
import { addResultInTx, type AddResultInput } from "./evidence.js";
import { planStepFor } from "./plan-step.js";
import { ToolError, findProject, requireTask } from "./queries.js";
import { MIGRATION_SEQUENCE, migrationNumberOf } from "./sequences.js";
import { writeTx, type Ctx } from "./tx.js";
import { claim, setTaskInTx } from "./writes.js";
import { defineWords, say } from "../words.js";
import { execFile } from "node:child_process";
import { knownSecrets, scanDelivery } from "../lib/scan/delivery.js";
import { appEnvOf, projectOf } from "../maquinas/machines.js";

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

export type StartInput = { project: string; key: string; workspace?: Workspace; ttl_minutes?: number; since_cursor?: number };

// The claim runs first and its errors are the caller's (CLAIM_HELD, NOT_CLAIMABLE, HANDOFF_HELD...).
// The context is then read for the workspace the claim settled on (a phase defaults to its
// initiative's integration branch), so it always finds the ticket just claimed.
export async function start(db: Db, input: StartInput, ctx: Ctx) {
  const claimed = await claim(db, { project: input.project, key: input.key, workspace: input.workspace, ttl_minutes: input.ttl_minutes }, ctx);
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
};

type Verified = { name: string; ok: boolean; duration_s: number; attempts?: number; load?: number; flaky?: boolean; failing?: string[] };

// PLA-200: whether GitHub's checks are green on the commit the workspace stands on (the stored PR row, as the poller
// last read it). Unknown is false.
async function headOf(cwd: string, git: GitFn): Promise<string> {
  const head = await git(["rev-parse", "HEAD"], cwd).catch(() => null);
  return head && head.code === 0 ? head.stdout.trim() : "";
}
async function ciGreenAtHead(db: Db, t: { id: string; prUrl: string | null }, sha: string, prUrl: string | undefined): Promise<boolean> {
  if (!sha) return false;
  const url = prUrl?.trim() || t.prUrl || "";
  const r = readerOf(db);
  const rows = [...(await r.find("pullRequests", { taskId: t.id, state: "open" })), ...(url ? await r.find("pullRequests", { url, state: "open" }) : [])];
  const row = rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  return !!row && row.ciState === "success" && row.headSha === sha;
}

// AUDIT-1: the project's checks, run in the ticket's workspace before the delivery is accepted. A failing one refuses
// the finish with its last lines, so the builder fixes it in the same run. Nothing is written when it refuses.
async function verifyCheck(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  input: FinishInput,
  ctx: Ctx,
  deps: FinishDeps,
): Promise<{ verified?: Verified[]; warning?: string }> {
  const t = await requireTask(db, p.id, input.key);
  const plan = verifyPlan(p, t, ctx.actor.session_id, deps.exists);
  if (!plan.run) return plan.warning ? { warning: plan.warning } : {};
  // PLA-200: the app's env values for what the worktree's own env files do not set (a build needs DATABASE_URL).
  let app: Map<string, string> = new Map();
  try {
    app = deps.appEnv ? deps.appEnv() : appEnvOf(await projectOf(db, p.slug)).env.values;
  } catch {
    // no app folder on this machine
  }
  const env = workspaceEnvExtra(plan.cwd, app);
  const head = await headOf(plan.cwd, deps.git ?? defaultGit);
  const ciGreen = await ciGreenAtHead(db, t, head, input.pr_url);
  const ran = await runVerifyList(plan.cwd, plan.items, deps.exec, { env, ciGreen, load: deps.load });
  const failed = ran.find((v) => !v.ok);
  if (failed) {
    // PLA-201: the refusal is kept on the step (verify.failed, with the commit it ran on), so the screen can say why a
    // step whose PR is ready never became a delivery, and offer to deliver it anyway.
    // Its own write, without the request id: a retried finish must run again, not replay this event.
    await writeTx(db, p, { ...ctx, requestId: undefined }, (_tx, emit) =>
      emit("verify.failed", { id: t.id, key: t.key }, { name: failed.name, command: failed.command, exit_code: failed.exit_code, tail: failed.tail.slice(-1500), head: head || null, attempts: failed.attempts ?? 1, load: failed.load ?? null }),
    ).catch(() => undefined);
    throw new ToolError("VERIFY_FAILED", {
      key: t.key,
      failed: { name: failed.name, command: failed.command, exit_code: failed.exit_code, tail: failed.tail, attempts: failed.attempts ?? 1, load: failed.load ?? null },
      passed: ran.filter((v) => v.ok).map((v) => v.name),
      hint: `\`${failed.command}\` fails in the workspace. Fix it there, run it until it passes, commit, then call finish again`,
    });
  }
  return {
    verified: ran.map((v) => ({
      name: v.name,
      ok: v.ok,
      duration_s: v.duration_s,
      ...(v.attempts ? { attempts: v.attempts, load: v.load } : {}),
      ...(v.flaky ? { flaky: true, failing: [...new Set([...failingTests(v.first_tail ?? ""), ...failingTests(v.tail)])].slice(0, 12) } : {}),
    })),
  };
}

// The muestra check, before the transaction (it reads git). A code delivery on a project Plania photographs
// (settings.capture) that touches the screen needs a muestra, passed now or stored by an earlier finish. When
// Plania cannot read the diff (no repo on this machine, unknown branch) it does not refuse: the warning says so.
async function muestraCheck(
  db: Db,
  p: Awaited<ReturnType<typeof findProject>>,
  input: FinishInput,
  deps: FinishDeps,
): Promise<{ muestra: Muestra | null; cambio?: Cambio; warning?: string }> {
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
  // PLA-I73-3: no muestra passed and none stored: the plan's «Pruébalo» for this step is the muestra.
  if (!muestra && !t.muestra) {
    const planned = (await planStepFor(db, t))?.muestra ?? null;
    if (planned && !muestraSelectorIssue(planned)) muestra = planned;
  }
  const capture = p.settings?.capture;
  if (!capture || t.kind !== "ticket" || (t.workType ?? "code") !== "code") return { muestra };
  const branch = input.branch?.trim() || t.branch || t.workspace?.branch;
  if (!branch) return { muestra, warning: "muestra not checked: no branch on the ticket or in this call" };
  let base = p.settings?.release?.from ?? "main";
  if (t.parentId) {
    const parent = await readerOf(db).get("tasks", { id: t.parentId });
    if (parent?.baseBranch) base = parent.baseBranch;
  }
  const repo = repoPathOf(p.slug, p.settings ?? null);
  const read = deps.changedFiles ?? ((r, b, h) => changedFiles(deps.git ?? defaultGit, r, b, h));
  const files = await read(repo, base, branch).catch(() => null);
  if (!files) return { muestra, warning: `muestra not checked: could not read ${base}...${branch} in ${repo}` };
  const ui = uiFiles(files, capture.ui_globs ?? DEFAULT_UI_GLOBS);
  const cambio = cambioOf(files, capture.ui_globs ?? DEFAULT_UI_GLOBS);
  if (ui.length && !muestra && !t.muestra) throw new ToolError("MUESTRA_REQUIRED", { key: t.key, base, branch, ui_files: ui.slice(0, 12), hint: MUESTRA_HINT });
  return { muestra, cambio };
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
  for (const [b, h] of [
    [`origin/${base}`, `origin/${branch}`],
    [base, branch],
    [`origin/${base}`, branch],
  ] as const) {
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
  const migrations = (added ?? []).map((file) => ({ file, n: migrationNumberOf(file) })).filter((m): m is { file: string; n: number } => m.n !== null);
  if (!migrations.length) return;
  const r = readerOf(db);
  const reservations = await r.find("sequenceReservations", { projectId: p.id, name: MIGRATION_SEQUENCE, value: migrations.map((m) => m.n) });
  const holders = new Map(
    (reservations.some((h) => h.taskId) ? await r.find("tasks", { id: [...new Set(reservations.filter((h) => h.taskId).map((h) => h.taskId!))] }) : []).map((x) => [x.id, x]),
  );
  const held = reservations.map((h) => {
    const holder = h.taskId ? holders.get(h.taskId) : undefined;
    return { value: h.value, taskId: h.taskId, key: holder?.key ?? null, status: holder?.status ?? null };
  });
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

export async function finish(db: Db, input: FinishInput, ctx: Ctx, deps: FinishDeps = {}) {
  const p = await findProject(db, input.project);
  const secrets = await secretCheck(db, p, input, deps);
  await migrationCheck(db, p, input, deps);
  const sample = await muestraCheck(db, p, input, deps);
  const checked = await verifyCheck(db, p, input, ctx, deps);
  const flaky = (checked.verified ?? []).filter((v) => v.flaky).map((v) => `${v.name} failed twice, differently, with green CI: recorded as flaky`);
  const warnings = [secrets.warning, sample.warning, checked.warning, ...flaky].filter((w): w is string => !!w);
  return writeTx(db, p, ctx, async (tx, emit) => {
    const t = await requireTask(tx, p.id, input.key);
    if (t.kind !== "ticket") throw new ToolError("INVALID_TRANSITION", { from: t.status, to: "In review", hint: "finish is for tickets; an initiative closes with set_task" });
    const prUrl = input.pr_url?.trim() || t.prUrl;
    const noPr = input.no_pr_reason?.trim();
    if ((t.workType ?? "code") === "code" && !prUrl && !noPr) {
      throw new ToolError("TASK_MISSING_PR_URL", { key: t.key, to: "In review", hint: "pass pr_url (open the PR first, with Plania: KEY in its body), or no_pr_reason when the work has none" });
    }
    const branch = input.branch?.trim() || undefined;
    const added = await addResultInTx(tx, emit, p, { ...input.result, project: p.slug, key: t.key, branch: input.result.branch ?? branch }, ctx);
    // add_result does not bump the version, so the one the caller read (or the current one) still holds.
    const moved = await setTaskInTx(
      tx,
      emit,
      p,
      { project: p.slug, key: t.key, status: "In review", version: input.version ?? t.version, ...(branch ? { branch } : {}), ...(input.pr_url?.trim() ? { pr_url: input.pr_url.trim() } : {}) },
      ctx,
    );
    const changed = [...new Set(["results", ...(added.changed.includes("checks") ? ["checks"] : []), ...moved.changed])];
    // PLA-200: a flaky local check let the delivery through; the step says so, with the tests that failed.
    for (const v of checked.verified ?? []) {
      if (v.flaky) await emit("note", { id: t.id, key: t.key }, { text: say(SURFACE_WORDS).flaky(v.name, (v.failing ?? []).slice(0, 6).join(", ")), kind: "verify_flaky" });
    }
    if (sample.cambio) await uowOf(tx).update("tasks", { id: t.id }, { cambio: sample.cambio });
    if (sample.muestra) {
      await uowOf(tx).update("tasks", { id: t.id }, { muestra: sample.muestra });
      changed.push("muestra");
      await emit("task.muestra", { id: t.id, key: t.key }, { vistas: sample.muestra.vistas.map((v) => v.key) });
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
    }
    let initiative: { key: string; version: number; next_action: string } | undefined;
    if (input.note?.trim() && t.parentId) {
      const parent = await readerOf(tx).get("tasks", { id: t.parentId });
      const r = await setTaskInTx(tx, emit, p, { project: p.slug, key: parent!.key, next_action: input.note.trim(), version: parent!.version }, ctx);
      initiative = { key: r.key, version: r.version, next_action: input.note.trim() };
    }
    const { changed: _c, ...rest } = final;
    return { ...rest, changed, ...(handedTo.length ? { handed_to: handedTo } : {}), result: added.result, ...(initiative ? { initiative } : {}), ...(checked.verified ? { verified: checked.verified } : {}), ...(warnings.length ? { warnings } : {}) };
  });
}

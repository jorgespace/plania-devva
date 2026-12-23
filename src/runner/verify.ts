// AUDIT-1: the project's checks (settings.qa.verify: test, typecheck, lint) run where the work is, at the moment the
// builder says it is done. finish calls this before it accepts a delivery, so a failing test comes back to the same
// run, with its context still warm, instead of costing a QA pass and a second run. The QA lane still runs the list
// on the delivered commit (src/runner/qa.ts); this is the earlier, cheaper stop.
// Output is kept short on purpose: a passing check says nothing, a failing one returns its last lines.
import { existsSync, readFileSync } from "node:fs";
import { cpus, hostname, loadavg } from "node:os";
import path from "node:path";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import type { Db } from "../db/client.js";
import type { Project, Task } from "../db/schema.js";
import { verifyListOf, verifyScopeOf, type ReadFile } from "./build-step.js";
import { inHeavySlot, type HeavyQueue } from "./heavy.js";
import { knownSecrets, scrubText } from "../lib/scan/delivery.js";
import { ENV_FILES, parseEnv } from "../maquinas/env.js";
import { readerOf } from "../store/port.js";

export const VERIFY_WORK = new Set(["code", "bug", "debt"]);
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const TAIL_LINES = 40;
const TAIL_CHARS = 4000;
// One check may take this long at most inside finish (the QA lane allows the project's own, longer limit).
const MAX_MINUTES = 15;

export type VerifyItem = { name: string; command: string; timeout_minutes?: number };
// PLA-200: attempts is 2 when the step ran again; load is the highest one-minute load average per core seen around it;
// first_tail is what the first attempt said when the second differs; flaky when both failed differently while the
// same commit's CI is green (finish then lets the delivery through and says so on the step).
export type VerifyOutcome = {
  name: string;
  command: string;
  ok: boolean;
  exit_code: number | null;
  duration_s: number;
  tail: string;
  attempts?: number;
  load?: number;
  first_tail?: string;
  flaky?: boolean;
  /** PLA-I92-1: the workspace folder was gone when the step ran (or vanished under it): not a failing check. */
  missing_cwd?: boolean;
};

// PLA-I92-1: what a step reads as when its folder is gone. In a real run «test» failed twice with `spawn /bin/sh ENOENT`
// because the worktree had been deleted mid-run; that is no failing check, and the owner reads it in plain words.
export const MISSING_CWD_TEXT = "la carpeta de trabajo ya no existe";
/** PLA-I92-1: whether a failed step failed because its folder is gone (`spawn /bin/sh ENOENT` from a missing cwd, or any
 *  other failure once the folder is not there): then it is no verdict on the delivery. */
export const cwdGone = (cwd: string, exists: (p: string) => boolean = existsSync): boolean => !exists(cwd);

// PLA-I76-4: a check's output is stored on the ticket and shown on the screen, and its command ran with database
// URLs and keys in its environment: every tail is scrubbed (Plania's own secret values, the ones passed in, token
// shapes, passwords in URLs) before it is kept.
export function tailOf(out: string, known: string[] = []): string {
  const lines = scrubText(out.replace(ANSI, ""), [...known, ...knownSecrets(process.env)]).replace(/\r/g, "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  const tail = keepErrorLines(lines, TAIL_LINES).join("\n");
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail;
}

// PLA-I87-24: a build run through a wrapper script (execSync) ends with the wrapper's own stack ("at execSync …",
// "status: 1", "stdout: null"), and the real error printed above it fell out of the tail: QA's note held only the
// stack. The first real error lines, when they sit above the last lines, are kept in front of them (same line count),
// and the wrapper's stack frames are dropped from the end.
const ERROR_LINE = /(?:^|\s)(?:Error:|error TS\d+|Type error:|Failed to compile|Build error|SyntaxError|TypeError|ReferenceError|Module not found|ERR_[A-Z_]+|ELIFECYCLE|✗|⨯)/;
const STACK_NOISE = /^\s*(?:at\s|status:|signal:|output:|pid:|stdout:|stderr:|[{}]\s*$|Node\.js v\d)/;
const ERROR_KEEP = 8;
export function keepErrorLines(lines: string[], max: number): string[] {
  let end = lines.length;
  while (end > 0 && STACK_NOISE.test(lines[end - 1]!)) end -= 1;
  // Only a stack at the end: drop it, unless nothing else is left.
  const body = end > 0 && end < lines.length ? lines.slice(0, end) : lines;
  if (body.length <= max) return body;
  const last = body.slice(-max);
  if (last.some((l) => ERROR_LINE.test(l) && !/^Error: Command failed/.test(l.trim()))) return last;
  const first = body.slice(0, body.length - max).findIndex((l) => ERROR_LINE.test(l) && !/^Error: Command failed/.test(l.trim()));
  if (first < 0) return last;
  const head = body.slice(first, Math.min(first + ERROR_KEEP, body.length - max));
  return [...head, "…", ...body.slice(-(max - head.length - 1))];
}

// PLA-200: how loaded the machine is, as the one-minute load average per core (tests inject it).
export type LoadFn = () => number;
export const loadPerCore: LoadFn = () => (loadavg()[0] ?? 0) / Math.max(1, cpus().length);
// Over one runnable process per core the machine is overloaded: jsdom tests time out and workers die (load 15–41 on
// eight cores in the incident), so a failure seen then gets one more try.
export const HEAVY_LOAD = 1;

// PLA-200: one heavy lane. A verify list (a whole test suite, a production build) waits while another one runs in this
// server, so two deliveries finishing together do not starve each other into timeouts.
// PLA-I99-8: and then a slot of the machine's heavy-work queue, the one a builder run's own npm and pnpm wait in, so a
// verify list never runs beside a run's build on a machine with one slot.
let lane: Promise<void> = Promise.resolve();
let inLane = 0;
export const verifyLaneBusy = (): boolean => inLane > 0;
export async function inHeavyLane<T>(fn: () => Promise<T>, queue?: HeavyQueue): Promise<T> {
  const before = lane;
  let release!: () => void;
  lane = new Promise<void>((r) => (release = r));
  await before;
  inLane += 1;
  try {
    return await inHeavySlot(fn, queue);
  } finally {
    inLane -= 1;
    release();
  }
}

// PLA-200: the failing tests a tail names (node --test ✖, jest FAIL/●, vitest ×/FAIL), so two runs can be compared.
const FAIL_LINE = /^\s*(?:✖|×|●|FAIL\b|not ok\b)\s*(.+?)\s*(?:\(\d[\d.]*\s*m?s\))?$/;
export function failingTests(tail: string): string[] {
  const out = new Set<string>();
  for (const line of tail.split("\n")) {
    const m = FAIL_LINE.exec(line);
    if (m?.[1] && !/^failing tests:?$/i.test(m[1].trim())) out.add(m[1].trim());
  }
  return [...out].sort();
}
export const sameFailures = (a: string, b: string): boolean => {
  const fa = failingTests(a);
  const fb = failingTests(b);
  return fa.length > 0 && fa.length === fb.length && fa.every((x, i) => x === fb[i]);
};

// PLA-200: the app's own env values for the names the workspace's env files do not set. A fresh worktree has no
// .env.local (it is never committed, and agents may not write one), so a build that needs DATABASE_URL failed there.
// The values go into the command's environment only: nothing is written into the checkout.
export function workspaceEnvExtra(cwd: string, app: Map<string, string>, read: (file: string) => string | null = readIfThere): Record<string, string> {
  const own = new Set<string>();
  for (const f of ENV_FILES) {
    const text = read(path.join(cwd, f));
    if (text) for (const k of parseEnv(text).keys()) own.add(k);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of app) if (v && !own.has(k)) out[k] = v;
  return out;
}
const readIfThere = (file: string): string | null => {
  try {
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
};

export type VerifyOpts = {
  /** PLA-200: extra env (the app's values for names the workspace lacks); scrubbed from every tail. */
  env?: Record<string, string>;
  /** PLA-200: the same commit's CI is green on GitHub: a failure is tried again, and two different ones are flaky. */
  ciGreen?: boolean;
  load?: LoadFn;
  /** PLA-I92-1: whether the workspace folder is still there (tests inject it). */
  exists?: (path: string) => boolean;
  /** PLA-I99-8: the heavy-work queue (the machine's by default). */
  queue?: HeavyQueue;
};

// Runs the list in order and stops at the first failure: the builder fixes one thing at a time.
// PLA-200: inside the heavy lane. A failed step runs once more when the machine was overloaded around it or the CI of
// the same commit is green; a pass the second time counts (attempts 2), and two different failures with green CI are
// flaky: the step counts as passed, flaky set, so the caller can say so.
export async function runVerifyList(cwd: string, items: VerifyItem[], exec: Exec = shellExec, opts: VerifyOpts = {}): Promise<VerifyOutcome[]> {
  const load = opts.load ?? loadPerCore;
  const known = Object.values(opts.env ?? {});
  return inHeavyLane(async () => {
    const out: VerifyOutcome[] = [];
    const exists = opts.exists ?? existsSync;
    const gone = (v: VerifyItem, duration_s = 0): VerifyOutcome => ({ name: v.name, command: v.command, ok: false, exit_code: null, duration_s, tail: MISSING_CWD_TEXT, missing_cwd: true });
    for (const v of items) {
      const step = await retryStep(
        () => exec(v.command, { cwd, timeoutMs: Math.min(v.timeout_minutes ?? 10, MAX_MINUTES) * 60_000, env: checkoutEnv(opts.env ?? {}) }),
        { load, ciGreen: opts.ciGreen, tail: (o, ok) => (ok ? "" : tailOf(o, known)) },
      );
      const { output: _output, ...rest } = step;
      const row: VerifyOutcome = !rest.ok && cwdGone(cwd, exists) ? gone(v, rest.duration_s) : { name: v.name, command: v.command, ...rest };
      out.push(row);
      if (!row.ok) break;
    }
    return out;
  }, opts.queue);
}
const round2 = (n: number) => Math.round(n * 100) / 100;

// PLA-200's one more try, shared by the builder's finish verify and QA's lane (PLA-I87-27): a failed step runs once
// more when the machine was overloaded around it or the same commit's CI is green; a pass the second time counts
// (attempts 2), and two different failures with green CI are flaky (ok, flaky set). output is the last attempt's.
export type StepRun = { code: number | null; stdout: string; stderr: string };
export type StepOutcome = { ok: boolean; exit_code: number | null; duration_s: number; tail: string; load: number; attempts?: number; first_tail?: string; flaky?: boolean; output: string };
export async function retryStep(
  run: () => Promise<StepRun>,
  opts: { load?: LoadFn; ciGreen?: boolean; tail: (output: string, ok: boolean) => string; okOf?: (code: number | null, output: string) => boolean },
): Promise<StepOutcome> {
  const load = opts.load ?? loadPerCore;
  const okOf = opts.okOf ?? ((code: number | null) => code === 0);
  const once = async () => {
    const started = Date.now();
    const l0 = load();
    const r = await run();
    const output = `${r.stdout}\n${r.stderr}`;
    const ok = okOf(r.code, output);
    return { ok, code: r.code, s: Math.round((Date.now() - started) / 1000), load: Math.max(l0, load()), tail: opts.tail(output, ok), output };
  };
  const first = await once();
  const row: StepOutcome = { ok: first.ok, exit_code: first.code, duration_s: first.s, tail: first.tail, load: round2(first.load), output: first.output };
  if (first.ok || !(first.load >= HEAVY_LOAD || opts.ciGreen)) return row;
  const second = await once();
  const flaky = !second.ok && !!opts.ciGreen && !sameFailures(first.tail, second.tail);
  return {
    ...row,
    ok: second.ok || flaky,
    exit_code: second.code,
    duration_s: first.s + second.s,
    tail: second.tail,
    attempts: 2,
    load: round2(Math.max(first.load, second.load)),
    output: second.output,
    ...(second.ok || first.tail === second.tail ? {} : { first_tail: first.tail }),
    ...(flaky ? { flaky: true } : {}),
  };
}

// PLA-200: whether GitHub's CI passed on this exact commit of the ticket's open PR. PLA-I87-27: QA reads it too.
export async function ciGreenAtHead(db: Db, t: { id: string; prUrl: string | null }, sha: string, prUrl?: string): Promise<boolean> {
  if (!sha) return false;
  const url = prUrl?.trim() || t.prUrl || "";
  const open = await readerOf(db).find("pullRequests", { state: "open" }, { orderBy: [{ column: "updatedAt", desc: true }] });
  const row = open.find((pr) => pr.taskId === t.id || pr.url === url);
  return !!row && row.ciState === "success" && row.headSha === sha;
}

// PLA-I92-1: missing is the ticket's own workspace folder, registered on this machine and gone: finish refuses then.
export type VerifyPlan = { run: true; cwd: string; items: VerifyItem[] } | { run: false; warning?: string; missing?: string };

// Whether finish runs the checks for this ticket, and where. It does when the ticket is code-like, the project has a
// verify list and has not turned this off, the caller holds the ticket, and its workspace is a folder on this machine.
// PLA-I74-9: the list includes the host's production build, read from the workspace (src/runner/build-step.ts).
// PLA-I99-2: a step of an initiative runs the entries marked step (its close runs the rest); a standalone ticket runs all.
export function verifyPlan(p: Pick<Project, "settings">, t: Pick<Task, "kind" | "workType" | "workspace" | "owner"> & { parentId?: string | null }, sessionId: string, exists: (path: string) => boolean = existsSync, read?: ReadFile): VerifyPlan {
  const qa = p.settings?.qa;
  const ws0 = t.workspace?.worktree_path && exists(t.workspace.worktree_path) ? t.workspace.worktree_path : null;
  const items = verifyListOf(p, ws0, read, verifyScopeOf(t));
  if (t.kind !== "ticket" || !VERIFY_WORK.has(t.workType ?? "code") || items.length === 0 || qa?.verify_on_finish === false) return { run: false };
  if (!t.owner || t.owner.session_id !== sessionId) return { run: false };
  const ws = t.workspace;
  if (!ws?.worktree_path) return { run: false, warning: "checks not run at finish: the ticket has no workspace folder" };
  if (ws.machine && ws.machine !== hostname()) return { run: false, warning: `checks not run at finish: the workspace is on ${ws.machine}` };
  // PLA-I92-1: the folder is registered on this machine but gone. Accepting the delivery with a warning let a commit
  // whose checks never ran through (the worktree vanished mid-run); finish refuses it now (WORKSPACE_MISSING).
  if (!exists(ws.worktree_path)) return { run: false, missing: ws.worktree_path };
  return { run: true, cwd: ws.worktree_path, items };
}

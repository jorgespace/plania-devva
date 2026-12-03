// AUDIT-1: the project's checks (settings.qa.verify: test, typecheck, lint) run where the work is, at the moment the
// builder says it is done. finish calls this before it accepts a delivery, so a failing test comes back to the same
// run, with its context still warm, instead of costing a QA pass and a second run. The QA lane still runs the list
// on the delivered commit (src/runner/qa.ts); this is the earlier, cheaper stop.
// Output is kept short on purpose: a passing check says nothing, a failing one returns its last lines.
import { existsSync, readFileSync } from "node:fs";
import { cpus, hostname, loadavg } from "node:os";
import path from "node:path";
import { checkoutEnv, shellExec, type Exec } from "../captures/run.js";
import type { Project, Task } from "../db/schema.js";
import { verifyListOf, type ReadFile } from "./build-step.js";
import { knownSecrets, scrubText } from "../lib/scan/delivery.js";
import { ENV_FILES, parseEnv } from "../maquinas/env.js";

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
};

// PLA-I76-4: a check's output is stored on the ticket and shown on the screen, and its command ran with database
// URLs and keys in its environment: every tail is scrubbed (Plania's own secret values, the ones passed in, token
// shapes, passwords in URLs) before it is kept.
export function tailOf(out: string, known: string[] = []): string {
  const lines = scrubText(out.replace(ANSI, ""), [...known, ...knownSecrets(process.env)]).replace(/\r/g, "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  const tail = lines.slice(-TAIL_LINES).join("\n");
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail;
}

// PLA-200: how loaded the machine is, as the one-minute load average per core (tests inject it).
export type LoadFn = () => number;
export const loadPerCore: LoadFn = () => (loadavg()[0] ?? 0) / Math.max(1, cpus().length);
// Over one runnable process per core the machine is overloaded: jsdom tests time out and workers die (load 15–41 on
// eight cores in the incident), so a failure seen then gets one more try.
export const HEAVY_LOAD = 1;

// PLA-200: one heavy lane. A verify list (a whole test suite, a production build) waits while another one runs in this
// server, so two deliveries finishing together do not starve each other into timeouts.
let lane: Promise<void> = Promise.resolve();
let inLane = 0;
export const verifyLaneBusy = (): boolean => inLane > 0;
async function inHeavyLane<T>(fn: () => Promise<T>): Promise<T> {
  const before = lane;
  let release!: () => void;
  lane = new Promise<void>((r) => (release = r));
  await before;
  inLane += 1;
  try {
    return await fn();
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
    for (const v of items) {
      const once = async () => {
        const started = Date.now();
        const l0 = load();
        const r = await exec(v.command, { cwd, timeoutMs: Math.min(v.timeout_minutes ?? 10, MAX_MINUTES) * 60_000, env: checkoutEnv(opts.env ?? {}) });
        const ok = r.code === 0;
        return { ok, code: r.code, s: Math.round((Date.now() - started) / 1000), load: Math.max(l0, load()), tail: ok ? "" : tailOf(`${r.stdout}\n${r.stderr}`, known) };
      };
      const first = await once();
      let row: VerifyOutcome = { name: v.name, command: v.command, ok: first.ok, exit_code: first.code, duration_s: first.s, tail: first.tail, load: round2(first.load) };
      if (!first.ok && (first.load >= HEAVY_LOAD || opts.ciGreen)) {
        const second = await once();
        const flaky = !second.ok && !!opts.ciGreen && !sameFailures(first.tail, second.tail);
        row = {
          ...row,
          ok: second.ok || flaky,
          exit_code: second.code,
          duration_s: first.s + second.s,
          tail: second.tail,
          attempts: 2,
          load: round2(Math.max(first.load, second.load)),
          ...(second.ok || first.tail === second.tail ? {} : { first_tail: first.tail }),
          ...(flaky ? { flaky: true } : {}),
        };
      }
      out.push(row);
      if (!row.ok) break;
    }
    return out;
  });
}
const round2 = (n: number) => Math.round(n * 100) / 100;

export type VerifyPlan = { run: true; cwd: string; items: VerifyItem[] } | { run: false; warning?: string };

// Whether finish runs the checks for this ticket, and where. It does when the ticket is code-like, the project has a
// verify list and has not turned this off, the caller holds the ticket, and its workspace is a folder on this machine.
// PLA-I74-9: the list includes the host's production build, read from the workspace (src/runner/build-step.ts).
export function verifyPlan(p: Pick<Project, "settings">, t: Pick<Task, "kind" | "workType" | "workspace" | "owner">, sessionId: string, exists: (path: string) => boolean = existsSync, read?: ReadFile): VerifyPlan {
  const qa = p.settings?.qa;
  const ws0 = t.workspace?.worktree_path && exists(t.workspace.worktree_path) ? t.workspace.worktree_path : null;
  const items = verifyListOf(p, ws0, read);
  if (t.kind !== "ticket" || !VERIFY_WORK.has(t.workType ?? "code") || items.length === 0 || qa?.verify_on_finish === false) return { run: false };
  if (!t.owner || t.owner.session_id !== sessionId) return { run: false };
  const ws = t.workspace;
  if (!ws?.worktree_path) return { run: false, warning: "checks not run at finish: the ticket has no workspace folder" };
  if (ws.machine && ws.machine !== hostname()) return { run: false, warning: `checks not run at finish: the workspace is on ${ws.machine}` };
  if (!exists(ws.worktree_path)) return { run: false, warning: "checks not run at finish: the workspace folder is not on this machine" };
  return { run: true, cwd: ws.worktree_path, items };
}

// AUDIT-10: the replay set. Runs past tickets again, from the commit they started on, to tell whether a change to a
// role prompt, a kit or a model makes the agents build better or worse.
//
// Usage:
//   tsx scripts/replay.ts [--case id]... [--trials k] [--role-prompt path] [--kit dir] [--kit-dir dir] [--model m]
//                         [--effort e] [--max-turns n] [--timeout-minutes n] [--cases-dir dir] [--results-dir dir]
//                         [--dry-run]
//   tsx scripts/replay.ts --compare a.json b.json
//   tsx scripts/replay.ts --check [--case id]... [--cases-dir dir]   (each case's verify list on its delivered commit)
//
// Per case and trial:
//   1. a temporary git worktree of the case's repo at base_sha, in the system temp folder (outside every repo)
//   2. one `claude -p` there, started as the runner starts a run (PLA-I96-6: the runner's claudeArgs, its system
//      prompt from kit/roles/<role>.md, the role's default skills as --plugin-dir, the deny settings and isolation),
//      with the runner's prompt for the ticket and a turn cap. Its Plania is a fake MCP server
//      (scripts/replay-plania.ts) that answers from the case and records the calls; none of Plania's env: a replay
//      never reads or writes the real plan. --kit-dir points the role prompt and skills at another kit/ tree (the
//      compare command, scripts/kit-compare.ts, checks one out per commit)
//   3. the case's verify commands in that worktree
//   4. the worktree is removed, whatever happened
// A trial passes when the run ended without an error and every verify command passed. The run writes
// replay/results/<stamp>.json and prints pass rate per case, pass^k (every trial passed) and totals.
// --dry-run prints the commands and starts nothing. The Claude binary is CLAUDE_CODE_BIN, like the runner.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { resolveClaudeBin } from "../src/lib/claude-bin.js";
import { createRequire } from "node:module";
import { NO_COUNTS, costOf, sumTokens, totalOf, type TokenCounts } from "../src/lib/run-tokens.js";
import { defaultSkills, repoSkills, roleFile, writeKitPlugin, type KitWritten } from "../src/runner/kit.js";
import { claudeArgs as runnerClaudeArgs, isolationOf, userPrompt } from "../src/runner/runner.js";
import { readCalls } from "./replay-plania.js";
import { parseStream } from "../src/runner/stream.js";
import { denySettings } from "../src/runner/deny.js";
import { childEnv } from "../src/runner/process.js";
import { defaultGit, expandHome, type GitFn } from "../src/runner/worktree.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// PLA-I96-6: the fake Plania server a replayed run is given, started with this repo's tsx loader (the run's folder is
// another repo, where `--import tsx` would not resolve).
const FAKE_PLANIA = path.join(ROOT, "scripts", "replay-plania.ts");
const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

export type VerifyItem = { name: string; command: string; timeout_minutes?: number };
// PLA-I96-6: ticket_key is the key the run is told (default: the id in capitals); plania.answers replaces what the fake
// Plania server answers for a tool (scripts/replay-plania.ts).
export type ReplayCase = {
  id: string;
  project: string;
  repo: string;
  base_sha: string;
  role: string;
  title: string;
  scope: string;
  checks: string[];
  verify: VerifyItem[];
  ticket_key?: string;
  plania?: { answers?: Record<string, unknown> };
  // PLA-I96-5: the commit the delivery landed as (its merge, else its PR's head). `--check` runs the verify list there:
  // a case is only worth replaying when its own delivery passes it.
  delivered_sha?: string;
};

export type VerifyResult = { name: string; ok: boolean; exit_code: number | null; duration_s: number; tail: string };
export type TrialResult = {
  n: number;
  passed: boolean;
  claude: { ok: boolean; exit_code: number | null; subtype: string | null; timed_out: boolean };
  verify: VerifyResult[];
  turns: number;
  // PLA-I96-1: every kind of token the trial's run used (src/lib/run-tokens.ts), total included.
  tokens: TokenCounts & { total: number };
  // PLA-I96-2: the run's own list-price cost (notional on a subscription), null when the line carried none.
  cost_usd: number | null;
  // PLA-I96-6: what the run did with the (fake) plan: its calls by tool, and whether it called finish.
  plania: { calls: Record<string, number>; finished: boolean };
  duration_s: number;
  error: string | null;
};
export type CaseResult = { id: string; project: string; trials: TrialResult[]; passed: number; pass_rate: number; pass_k: boolean };
export type ReplayResult = {
  stamp: string;
  started_at: string;
  options: { trials: number; role_prompt: string | null; kit: string | null; model: string | null; max_turns: number; kit_dir?: string; effort?: string | null; isolation?: string | null };
  cases: CaseResult[];
  totals: { cases: number; trials: number; passed: number; pass_rate: number | null; pass_k_cases: number; turns: number; tokens: number; duration_s: number };
};

export type ReplayOptions = {
  cases?: string[];
  trials?: number;
  rolePrompt?: string;
  kit?: string;
  // PLA-I96-6: the kit/ tree the run's role prompt and skills come from (default: this repo's kit/). The compare report
  // points it at a kit/ checked out at another commit.
  kitDir?: string;
  model?: string;
  effort?: string;
  maxTurns?: number;
  timeoutMinutes?: number;
  dryRun?: boolean;
  casesDir?: string;
  resultsDir?: string;
  tmpDir?: string;
};
export type ReplayDeps = { env?: NodeJS.ProcessEnv; git?: GitFn; log?: (line: string) => void; now?: () => Date };

const CASE_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const SHA = /^[0-9a-f]{7,40}$/;

export function parseCase(raw: unknown, file: string): ReplayCase {
  const c = raw as Partial<ReplayCase>;
  const bad = (what: string): never => {
    throw new Error(`${file}: ${what}`);
  };
  if (!c || typeof c !== "object") bad("not a JSON object");
  if (typeof c.id !== "string" || !CASE_ID.test(c.id)) bad("id must be lowercase letters, digits, dots and dashes");
  for (const k of ["project", "repo", "role", "title", "scope"] as const) if (typeof c[k] !== "string" || !c[k]) bad(`${k} is missing`);
  if (typeof c.base_sha !== "string" || !SHA.test(c.base_sha)) bad("base_sha must be a commit sha");
  if (c.delivered_sha !== undefined && (typeof c.delivered_sha !== "string" || !SHA.test(c.delivered_sha))) bad("delivered_sha must be a commit sha");
  if (!Array.isArray(c.checks) || c.checks.some((x) => typeof x !== "string")) bad("checks must be a list of strings");
  if (!Array.isArray(c.verify) || c.verify.length === 0) bad("verify is empty: there is nothing to grade the run with");
  for (const v of c.verify!) if (!v || typeof v.name !== "string" || typeof v.command !== "string" || !v.command.trim()) bad("each verify item needs a name and a command");
  return c as ReplayCase;
}

export function loadCases(dir: string, only: string[] = []): ReplayCase[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(path.join(dir, f), "utf8"))] as const)
    // PLA-I86-8: a prompt case ("kind": "prompt") belongs to the prompt trial (scripts/kit-trial.ts), not to this replay.
    .filter(([, raw]) => (raw as { kind?: unknown })?.kind !== "prompt")
    .map(([f, raw]) => parseCase(raw, f));
  const missing = only.filter((id) => !all.some((c) => c.id === id));
  if (missing.length) throw new Error(`no such case: ${missing.join(", ")}`);
  return only.length ? all.filter((c) => only.includes(c.id)) : all;
}

// What the run is asked to do: the ticket as it was written, and where the work must stay.
export function promptOf(c: ReplayCase): string {
  const checks = c.checks.length ? `\n\n## Done when\n${c.checks.map((x) => `- ${x}`).join("\n")}` : "";
  return `# ${c.title}\n\n${c.scope.trim()}${checks}\n\nWork only in this folder. Make the change and run the project's own checks before you stop. Do not push, open a pull request or write outside this folder.`;
}

// The runner's rule (src/lib/claude-bin.ts): CLAUDE_CODE_BIN, ~/.local/bin/claude, then claude on PATH.
export const claudeBin = (env: NodeJS.ProcessEnv): string => resolveClaudeBin(env);

// A script given as the binary (the tests' fake) is started with node, so it also runs where a shebang does not.
const launch = (bin: string, args: string[]): [string, string[]] => (/\.[cm]?js$/.test(bin) ? [process.execPath, [bin, ...args]] : [bin, args]);

// PLA-I96-6: what a replayed run is started with, built the runner's way: its claudeArgs (src/runner/runner.ts), the
// role prompt it would append, the skills its role carries as a plugin, its isolation, and Plania as an MCP server
// (here the fake, over stdio). Everything a run of that role is given, except the plan's live state.
export type RunSetup = { prompt: string; settingsPath: string; mcpConfigPath: string; systemPromptPath: string | null; pluginDir: string | null; kit: KitWritten[] };
export function replayArgs(setup: RunSetup, o: { maxTurns: number; model: string | null; effort: string | null; isolation: "project" | "bare" | null }): string[] {
  return runnerClaudeArgs({
    prompt: setup.prompt,
    settingsPath: setup.settingsPath,
    mcpConfigPath: setup.mcpConfigPath,
    systemPromptPath: setup.systemPromptPath,
    maxTurns: o.maxTurns,
    resume: null,
    model: o.model,
    effort: o.effort,
    pluginDir: setup.pluginDir,
    isolation: o.isolation,
  });
}

// The kit/ tree a replay reads (an option, else this repo's), as the env kit.ts reads it from.
const kitEnv = (options: ReplayOptions, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => (options.kitDir ? { ...env, PLANIA_KIT_DIR: path.resolve(options.kitDir) } : { ...env, PLANIA_KIT_DIR: path.join(ROOT, "kit") });

/** Writes a run's role prompt, plugin and MCP config in scratch and builds its prompt, the runner's way. */
export function setupRun(c: ReplayCase, n: number, options: ReplayOptions, env: NodeJS.ProcessEnv, scratch: string, worktree: string, casePath: string, callsPath: string): RunSetup {
  const kEnv = kitEnv(options, env);
  const settingsPath = path.join(scratch, "settings.json");
  const mcpConfigPath = path.join(scratch, "mcp.json");
  // The runner's deny rules, and nothing that leaves the machine: a replay never pushes or opens a pull request.
  writeFileSync(settingsPath, JSON.stringify(denySettings(["Bash(git push*)", "Bash(git -C * push*)", "Bash(gh *)"])));
  // Plania is the fake server: the real instructions and tools, answers from the case, every call recorded.
  writeFileSync(casePath, JSON.stringify(c));
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { plania: { type: "stdio", command: process.execPath, args: ["--import", TSX_LOADER, FAKE_PLANIA, "--case", casePath, "--record", callsPath] } } }));
  // The role prompt: --role-prompt, else the kit's roles/<role>.md (what the runner appends when Plania has no doc).
  let systemPromptPath: string | null = options.rolePrompt ? path.resolve(options.rolePrompt) : null;
  if (!systemPromptPath) {
    const text = roleFile(c.role, kEnv);
    if (text) {
      systemPromptPath = path.join(scratch, "role-prompt.md");
      writeFileSync(systemPromptPath, `${text}\n`);
    }
  }
  // The skills the role carries by default, as the run's plugin (a --kit folder replaces it).
  let pluginDir: string | null = options.kit ? path.resolve(options.kit) : null;
  let kit: KitWritten[] = [];
  if (!pluginDir) {
    const wanted = new Set(defaultSkills(c.role, kEnv));
    const skills = repoSkills(kEnv).filter((sk) => wanted.has(sk.slug));
    if (skills.length) {
      pluginDir = path.join(scratch, "kit");
      kit = writeKitPlugin(pluginDir, skills.map((sk) => ({ slug: sk.slug, name: sk.name, when: sk.when, markdown: sk.markdown, sha: sk.sha, dir: sk.dir })));
    }
  }
  const prompt = [
    userPrompt({
      agent: `${c.role}-${c.project}`,
      role: c.role,
      project: { slug: c.project, title: c.project },
      goal: null,
      task: { key: c.ticket_key ?? c.id.toUpperCase(), title: c.title },
      workspace: { path: worktree, branch: null },
      sessionId: `replay-${c.id}-t${n}`,
      kit,
      verify: c.verify.map((v) => ({ name: v.name, command: v.command })),
    }),
    promptOf(c),
  ].join("\n\n");
  return { prompt, settingsPath, mcpConfigPath, systemPromptPath, pluginDir, kit };
}

// The run's env: the run allow-list (childEnv, PLA-I2-13: Claude's own sign-in kept, Plania's secrets dropped),
// and to be sure, nothing that opens Plania.
export function replayEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = childEnv(base);
  for (const k of Object.keys(out)) if (/^(PLANIA_|MCP_|DATABASE_URL$|SESSION_SECRET$|GITHUB_TOKEN$|GH_TOKEN$)/.test(k)) delete out[k];
  return out;
}

type Ran = { code: number | null; stdout: string; stderr: string; timedOut: boolean };
function run(command: string, args: string[] | null, opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<Ran> {
  return new Promise((resolve) => {
    // args null: a shell line (a verify command), run by the platform's shell.
    const child = args ? spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] }) : spawn(command, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" ? true : "/bin/sh" });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutMs);
    child.stdout!.on("data", (d) => (stdout += String(d)));
    child.stderr!.on("data", (d) => (stderr += String(d)));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr + e.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

// The stream's result line: how the run ended, its turns and its own tokens, every kind (PLA-I96-1).
export function readResult(stdout: string): { subtype: string | null; isError: boolean; turns: number; costUsd: number | null } & TokenCounts {
  const result = parseStream(stdout).result;
  if (!result) return { subtype: null, isError: true, turns: 0, costUsd: null, ...NO_COUNTS };
  return { subtype: result.subtype === "unknown" ? null : result.subtype, isError: result.isError, turns: result.numTurns, costUsd: costOf(result.models), ...sumTokens(result.models) };
}

const tail = (text: string): string => text.trim().split("\n").slice(-15).join("\n").slice(-1200);
const quote = (a: string): string => (/^[A-Za-z0-9_./:=@-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
const seconds = (ms: number): number => Math.round(ms / 100) / 10;

function resolved(options: ReplayOptions, c: ReplayCase): { rolePrompt: string | null; kit: string | null } {
  const byRole = path.join(options.kitDir ? path.resolve(options.kitDir) : path.join(ROOT, "kit"), "roles", `${c.role}.md`);
  return { rolePrompt: options.rolePrompt ? path.resolve(options.rolePrompt) : existsSync(byRole) ? byRole : null, kit: options.kit ? path.resolve(options.kit) : null };
}

async function trial(c: ReplayCase, n: number, options: Required<Pick<ReplayOptions, "maxTurns" | "timeoutMinutes">> & ReplayOptions, deps: Required<ReplayDeps>, tmpRoot: string): Promise<TrialResult> {
  const started = Date.now();
  const repo = path.resolve(expandHome(c.repo));
  const scratch = mkdtempSync(path.join(tmpRoot, `${c.id}-t${n}-`));
  const worktree = path.join(scratch, "wt");
  const out: TrialResult = { n, passed: false, claude: { ok: false, exit_code: null, subtype: null, timed_out: false }, verify: [], turns: 0, tokens: { ...NO_COUNTS, total: 0 }, cost_usd: null, plania: { calls: {}, finished: false }, duration_s: 0, error: null };
  let added = false;
  try {
    if (!existsSync(repo)) throw new Error(`repo not found: ${c.repo}`);
    const add = await deps.git(["worktree", "add", "--detach", worktree, c.base_sha], repo);
    if (add.code !== 0) throw new Error(`git worktree add failed: ${add.stderr.trim().split("\n")[0]}`);
    added = true;

    const callsPath = path.join(scratch, "plania-calls.jsonl");
    const setup = setupRun(c, n, options, deps.env, scratch, worktree, path.join(scratch, "case.json"), callsPath);
    const [bin, args] = launch(claudeBin(deps.env), replayArgs(setup, { maxTurns: options.maxTurns, model: options.model ?? null, effort: options.effort ?? null, isolation: isolationOf(deps.env) }));
    const ran = await run(bin, args, { cwd: worktree, env: replayEnv(deps.env), timeoutMs: options.timeoutMinutes * 60_000 });
    const r = readResult(ran.stdout);
    out.claude = { ok: ran.code === 0 && !ran.timedOut && !r.isError, exit_code: ran.code, subtype: r.subtype, timed_out: ran.timedOut };
    out.turns = r.turns;
    const own = { input: r.input, output: r.output, cacheRead: r.cacheRead, cacheCreate: r.cacheCreate };
    out.tokens = { ...own, total: totalOf(own) };
    out.cost_usd = r.costUsd;
    const calls = readCalls(callsPath);
    for (const call of calls) out.plania.calls[call.tool] = (out.plania.calls[call.tool] ?? 0) + 1;
    out.plania.finished = calls.some((call) => call.tool === "finish");

    // The verify list always runs, also after a failed run: what broke is worth reading.
    out.verify = await verifyIn(c, worktree, deps.env);
    out.passed = out.claude.ok && out.verify.every((v) => v.ok);
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  } finally {
    if (added) {
      await deps.git(["worktree", "remove", "--force", worktree], repo);
      await deps.git(["worktree", "prune"], repo);
    }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
  out.duration_s = seconds(Date.now() - started);
  return out;
}

async function verifyIn(c: ReplayCase, worktree: string, env: NodeJS.ProcessEnv): Promise<VerifyResult[]> {
  const out: VerifyResult[] = [];
  for (const v of c.verify) {
    const at = Date.now();
    const vr = await run(v.command, null, { cwd: worktree, env: replayEnv(env), timeoutMs: (v.timeout_minutes ?? 15) * 60_000 });
    out.push({ name: v.name, ok: vr.code === 0 && !vr.timedOut, exit_code: vr.code, duration_s: seconds(Date.now() - at), tail: tail(`${vr.stdout}\n${vr.stderr}`) });
  }
  return out;
}

// PLA-I96-5: a case's verify list on its own delivered commit, no run. Green means the case can grade a replay.
export type CaseCheck = { id: string; sha: string | null; ok: boolean; verify: VerifyResult[]; error: string | null; duration_s: number };
export async function checkCase(c: ReplayCase, deps: Pick<Required<ReplayDeps>, "git" | "env">, tmpRoot: string): Promise<CaseCheck> {
  const started = Date.now();
  const out: CaseCheck = { id: c.id, sha: c.delivered_sha ?? null, ok: false, verify: [], error: null, duration_s: 0 };
  const repo = path.resolve(expandHome(c.repo));
  mkdirSync(tmpRoot, { recursive: true });
  const scratch = mkdtempSync(path.join(tmpRoot, `${c.id}-check-`));
  const worktree = path.join(scratch, "wt");
  let added = false;
  try {
    if (!c.delivered_sha) throw new Error("the case names no delivered_sha");
    if (!existsSync(repo)) throw new Error(`repo not found: ${c.repo}`);
    const add = await deps.git(["worktree", "add", "--detach", worktree, c.delivered_sha], repo);
    if (add.code !== 0) throw new Error(`git worktree add failed: ${add.stderr.trim().split("\n")[0]}`);
    added = true;
    out.verify = await verifyIn(c, worktree, deps.env);
    out.ok = out.verify.every((v) => v.ok);
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  } finally {
    if (added) {
      await deps.git(["worktree", "remove", "--force", worktree], repo);
      await deps.git(["worktree", "prune"], repo);
    }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
  out.duration_s = seconds(Date.now() - started);
  return out;
}

const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
const padLeft = (s: string, n: number) => (s.length >= n ? s : " ".repeat(n - s.length) + s);
export const pctOf = (n: number | null): string => (n === null ? "—" : `${Math.round(n * 100)} %`);
export const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function table(head: string[], rows: string[][]): string {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (r: string[]) => r.map((cell, i) => (i === 0 ? pad(cell, widths[i]!) : padLeft(cell, widths[i]!))).join("  ");
  return [line(head), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

export function formatResult(r: ReplayResult): string {
  const rows = r.cases.map((c) => [
    c.id,
    String(c.trials.length),
    String(c.passed),
    pctOf(c.pass_rate),
    c.pass_k ? "yes" : "no",
    avg(c.trials.map((t) => t.turns)).toFixed(1),
    String(Math.round(avg(c.trials.map((t) => t.tokens.total)))),
    `${avg(c.trials.map((t) => t.duration_s)).toFixed(1)} s`,
  ]);
  const t = r.totals;
  rows.push(["total", String(t.trials), String(t.passed), pctOf(t.pass_rate), `${t.pass_k_cases}/${t.cases}`, String(t.turns), String(t.tokens), `${t.duration_s.toFixed(1)} s`]);
  const failed = r.cases.flatMap((c) => c.trials.filter((x) => !x.passed).map((x) => `  ${c.id} trial ${x.n}: ${x.error ?? ([!x.claude.ok ? `run ${x.claude.timed_out ? "timed out" : (x.claude.subtype ?? `exit ${x.claude.exit_code}`)}` : null, ...x.verify.filter((v) => !v.ok).map((v) => `${v.name} failed`)].filter(Boolean).join(", ") || "failed")}`));
  return [table(["case", "trials", "passed", "pass rate", "pass^k", "turns", "tokens", "time"], rows), ...(failed.length ? ["", "failed trials:", ...failed] : [])].join("\n");
}

export function summarize(stamp: string, startedAt: Date, options: ReplayResult["options"], cases: { c: ReplayCase; trials: TrialResult[] }[]): ReplayResult {
  const out = cases.map(({ c, trials }): CaseResult => {
    const passed = trials.filter((t) => t.passed).length;
    return { id: c.id, project: c.project, trials, passed, pass_rate: trials.length ? passed / trials.length : 0, pass_k: trials.length > 0 && passed === trials.length };
  });
  const all = out.flatMap((c) => c.trials);
  const passed = all.filter((t) => t.passed).length;
  return {
    stamp,
    started_at: startedAt.toISOString(),
    options,
    cases: out,
    totals: {
      cases: out.length,
      trials: all.length,
      passed,
      pass_rate: all.length ? passed / all.length : null,
      pass_k_cases: out.filter((c) => c.pass_k).length,
      turns: all.reduce((n, t) => n + t.turns, 0),
      tokens: all.reduce((n, t) => n + t.tokens.total, 0),
      duration_s: seconds(all.reduce((n, t) => n + t.duration_s * 1000, 0)),
    },
  };
}

export async function runReplay(options: ReplayOptions = {}, deps: ReplayDeps = {}): Promise<{ result: ReplayResult | null; file: string | null }> {
  const d: Required<ReplayDeps> = { env: deps.env ?? process.env, git: deps.git ?? defaultGit, log: deps.log ?? ((line) => console.log(line)), now: deps.now ?? (() => new Date()) };
  const trials = options.trials ?? 1;
  if (!Number.isInteger(trials) || trials < 1 || trials > 20) throw new Error("--trials must be between 1 and 20");
  const o = { ...options, maxTurns: options.maxTurns ?? 60, timeoutMinutes: options.timeoutMinutes ?? 30 };
  if (!Number.isInteger(o.maxTurns) || o.maxTurns < 1) throw new Error("--max-turns must be a positive number");
  if (options.rolePrompt && !existsSync(options.rolePrompt)) throw new Error(`role prompt not found: ${options.rolePrompt}`);
  if (options.kit && !existsSync(options.kit)) throw new Error(`kit folder not found: ${options.kit}`);
  const cases = loadCases(options.casesDir ?? path.join(ROOT, "replay", "cases"), options.cases);
  if (cases.length === 0) throw new Error("no cases: capture one with scripts/replay-capture.ts <project> <ticket key>");
  const tmpRoot = path.resolve(options.tmpDir ?? path.join(tmpdir(), "plania-replay"));

  if (options.dryRun) {
    for (const c of cases) {
      const { rolePrompt, kit } = resolved(options, c);
      const worktree = path.join(tmpRoot, `${c.id}-t<n>-<random>`, "wt");
      const scratch = path.dirname(worktree);
      const setup: RunSetup = { prompt: "<prompt>", settingsPath: path.join(scratch, "settings.json"), mcpConfigPath: path.join(scratch, "mcp.json"), systemPromptPath: rolePrompt, pluginDir: kit ?? (defaultSkills(c.role, kitEnv(options, d.env)).length ? path.join(scratch, "kit") : null), kit: [] };
      const [bin, args] = launch(claudeBin(d.env), replayArgs(setup, { maxTurns: o.maxTurns, model: options.model ?? null, effort: options.effort ?? null, isolation: isolationOf(d.env) }));
      d.log(`# ${c.id} (${c.project}, ${c.role}), ${trials} trial${trials === 1 ? "" : "s"}`);
      d.log(`git -C ${quote(path.resolve(expandHome(c.repo)))} worktree add --detach ${quote(worktree)} ${c.base_sha}`);
      d.log(`(cd ${quote(worktree)} && ${[bin, ...args].map(quote).join(" ")})`);
      for (const v of c.verify) d.log(`(cd ${quote(worktree)} && ${v.command})  # verify: ${v.name}`);
      d.log(`git -C ${quote(path.resolve(expandHome(c.repo)))} worktree remove --force ${quote(worktree)}`);
      d.log(`<prompt> =\n${promptOf(c).split("\n").map((l) => `  ${l}`).join("\n")}`);
      d.log("");
    }
    d.log("dry run: nothing was started and no result was written");
    return { result: null, file: null };
  }

  // The worktrees must not sit inside a repository: a nested checkout would read the outer one's config and hooks.
  mkdirSync(tmpRoot, { recursive: true });
  const inside = await d.git(["rev-parse", "--show-toplevel"], tmpRoot);
  if (inside.code === 0 && inside.stdout.trim()) throw new Error(`the temp folder ${tmpRoot} is inside a git repository (${inside.stdout.trim()}): pass --tmp-dir`);

  const startedAt = d.now();
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const done: { c: ReplayCase; trials: TrialResult[] }[] = [];
  for (const c of cases) {
    const results: TrialResult[] = [];
    for (let n = 1; n <= trials; n++) {
      const t = await trial(c, n, o, d, tmpRoot);
      results.push(t);
      d.log(`${c.id} trial ${n}/${trials}: ${t.passed ? "pass" : "fail"} (${t.turns} turns, ${t.tokens.total} tokens, ${t.duration_s.toFixed(1)} s)`);
    }
    done.push({ c, trials: results });
  }
  const first = cases[0]!;
  const result = summarize(stamp, startedAt, { trials, role_prompt: options.rolePrompt ? path.resolve(options.rolePrompt) : resolved(options, first).rolePrompt, kit: options.kit ? path.resolve(options.kit) : null, model: options.model ?? null, max_turns: o.maxTurns, kit_dir: options.kitDir ? path.resolve(options.kitDir) : path.join(ROOT, "kit"), effort: options.effort ?? null, isolation: isolationOf(d.env) }, done);
  const dir = options.resultsDir ?? path.join(ROOT, "replay", "results");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stamp}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  d.log("");
  d.log(formatResult(result));
  d.log("");
  d.log(`written: ${file}`);
  return { result, file };
}

// The difference between two result files: per case that either has, and the totals.
export function compareResults(a: ReplayResult, b: ReplayResult): string {
  const ids = [...new Set([...a.cases.map((c) => c.id), ...b.cases.map((c) => c.id)])].sort();
  const signed = (n: number, digits = 0) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
  const points = (x: number | null, y: number | null) => (x === null || y === null ? "—" : `${signed((y - x) * 100)} pts`);
  const rows = ids.map((id) => {
    const x = a.cases.find((c) => c.id === id);
    const y = b.cases.find((c) => c.id === id);
    if (!x || !y) return [id, x ? pctOf(x.pass_rate) : "—", y ? pctOf(y.pass_rate) : "—", x ? "only in a" : "only in b", "", "", ""];
    const turns = avg(y.trials.map((t) => t.turns)) - avg(x.trials.map((t) => t.turns));
    const tokens = avg(y.trials.map((t) => t.tokens.total)) - avg(x.trials.map((t) => t.tokens.total));
    return [id, pctOf(x.pass_rate), pctOf(y.pass_rate), points(x.pass_rate, y.pass_rate), `${x.pass_k ? "yes" : "no"} → ${y.pass_k ? "yes" : "no"}`, signed(turns, 1), signed(Math.round(tokens))];
  });
  rows.push([
    "total",
    pctOf(a.totals.pass_rate),
    pctOf(b.totals.pass_rate),
    points(a.totals.pass_rate, b.totals.pass_rate),
    `${a.totals.pass_k_cases}/${a.totals.cases} → ${b.totals.pass_k_cases}/${b.totals.cases}`,
    signed(b.totals.turns - a.totals.turns),
    signed(b.totals.tokens - a.totals.tokens),
  ]);
  const what = (r: ReplayResult) => `${r.stamp} (trials ${r.options.trials}, model ${r.options.model ?? "default"}, role prompt ${r.options.role_prompt ? path.basename(r.options.role_prompt) : "none"}, kit ${r.options.kit ? path.basename(r.options.kit) : "none"})`;
  return [`a: ${what(a)}`, `b: ${what(b)}`, "", table(["case", "a", "b", "pass rate", "pass^k", "turns", "tokens"], rows), "", "turns and tokens: per-trial average for a case, the sum for the total (b minus a)"].join("\n");
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      case: { type: "string", multiple: true },
      trials: { type: "string" },
      "role-prompt": { type: "string" },
      kit: { type: "string" },
      model: { type: "string" },
      "max-turns": { type: "string" },
      "timeout-minutes": { type: "string" },
      "tmp-dir": { type: "string" },
      "dry-run": { type: "boolean" },
      compare: { type: "boolean" },
      "kit-dir": { type: "string" },
      effort: { type: "string" },
      "cases-dir": { type: "string" },
      "results-dir": { type: "string" },
      check: { type: "boolean" },
    },
  });
  if (values.check) {
    const cases = loadCases(values["cases-dir"] ?? path.join(ROOT, "replay", "cases"), values.case);
    const tmpRoot = path.resolve(values["tmp-dir"] ?? path.join(tmpdir(), "plania-replay"));
    let bad = 0;
    for (const c of cases) {
      const r = await checkCase(c, { git: defaultGit, env: process.env }, tmpRoot);
      if (!r.ok) bad++;
      console.log(`${r.ok ? "green" : "RED  "} ${c.id} at ${(r.sha ?? "?").slice(0, 12)} (${r.duration_s.toFixed(0)} s)${r.error ? `: ${r.error}` : r.ok ? "" : `: ${r.verify.filter((v) => !v.ok).map((v) => v.name).join(", ")} failed`}`);
    }
    console.log(`${cases.length - bad}/${cases.length} green on their own delivered commit`);
    if (bad) process.exitCode = 1;
    return;
  }
  if (values.compare) {
    if (positionals.length !== 2) throw new Error("Usage: replay.ts --compare a.json b.json");
    const [a, b] = positionals.map((f) => JSON.parse(readFileSync(f, "utf8")) as ReplayResult);
    console.log(compareResults(a!, b!));
    return;
  }
  if (positionals.length) throw new Error(`unexpected argument: ${positionals[0]}`);
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
  const { result } = await runReplay({
    cases: values.case,
    trials: num(values.trials),
    rolePrompt: values["role-prompt"],
    kit: values.kit,
    model: values.model,
    maxTurns: num(values["max-turns"]),
    timeoutMinutes: num(values["timeout-minutes"]),
    tmpDir: values["tmp-dir"],
    dryRun: values["dry-run"],
    kitDir: values["kit-dir"],
    effort: values.effort,
    casesDir: values["cases-dir"],
    resultsDir: values["results-dir"],
  });
  // Like a test run: a replay that did not pass everywhere ends non-zero.
  if (result && result.totals.passed < result.totals.trials) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
}

// PLA-I86-8 (fork PLA-I3-19): trials of Plania's own prompts (docs/maintenance.md "Prompt trials"). One change to kit/ at a time, run
// against the prompt cases of the replay set (replay/cases/*.json with "kind": "prompt": real misses of Plania's agents).
//
// Usage:
//   tsx scripts/kit-trial.ts --change <ref> [--base <ref>] [--case id]... [--model m] [--max-turns n]
//
//   1. The change is the diff between --base (default HEAD) and --change, in this repo. It must touch exactly one file,
//      and that file must be under kit/: none, two kit files, or anything outside kit/ is refused (exit 2).
//   2. Two kit folders are written in the system temp folder: "without" (kit/ at the base) and "with" (the same, plus the
//      one changed file as the change has it). Nothing in this repo's kit/ is written.
//   3. The cases are those whose kit_file is the changed file (or --case). Each runs TRIALS times with and TRIALS times
//      without, through an engine (a fresh `claude -p` with the case's kit file appended, no MCP server and none of
//      Plania's env; tests inject a fake), and each run's output is judged by the case's own check.
//   4. The verdict: proven only when every case passes 10 of 10 with the change and at most 4 of 10 without. Anything
//      else, no case included, is not proven, with the counts (exit 1). Proven exits 0.
//   5. On the MacBook (PLA-I86-8): it runs one claude at a time, and it refuses to start (exit 2) when the machine is
//      short of memory or disk by the same reading admission uses (readMachine, min_free_mb from PLANIA_MIN_FREE_MB or
//      1500, PLANIA_MIN_FREE_DISK_GB or 5): a trial is optional and never pushes out the plan's own runs.
// It changes nothing in kit/, opens no PR and merges nothing: a person reads the verdict and merges. Run it after a model
// upgrade, or once a quarter, or before a kit change is merged. It is never a job that runs by itself.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { defaultGit, type GitFn } from "../src/runner/worktree.js";
import { memoryRoom, readMachine, type MachineFacts } from "../src/runner/admission.js";
import { denySettings } from "../src/runner/deny.js";
import { claudeBin, replayEnv } from "./replay.js";

// A prompt trial's run: the kit file appended, no Plania server, a few turns. Ticket replays start runs the runner's
// way instead (scripts/replay.ts replayArgs, PLA-I96-6); a prompt case only checks one answer's words.
export function claudeArgs(input: { prompt: string; settingsPath: string; mcpConfigPath: string; maxTurns: number; rolePrompt: string | null; kit: string | null; model: string | null }): string[] {
  const args = ["-p", input.prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "auto", "--permission-prompts", "none", "--settings", input.settingsPath, "--mcp-config", input.mcpConfigPath, "--strict-mcp-config", "--max-turns", String(input.maxTurns)];
  if (input.rolePrompt) args.push("--append-system-prompt-file", input.rolePrompt);
  if (input.kit) args.push("--plugin-dir", input.kit);
  if (input.model) args.push("--model", input.model);
  return args;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TRIALS = 10;
export const WITH_MIN = 10; // of TRIALS, with the change
export const WITHOUT_MAX = 4; // of TRIALS, without it

export type Rule = { pattern: string; flags?: string; why: string };
export type PromptCase = {
  id: string;
  kind: "prompt";
  source: string;
  commit?: string;
  kit_file: string;
  role: string;
  asked: string;
  wrong: string;
  right: string;
  prompt: string;
  check: { must: Rule[]; must_not: Rule[] };
  examples: { right: string; wrong: string };
};

const CASE_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
// A ticket key of the plan that explains the miss: PLA-188, PLA-I73-3, AUDIT-7.
export const SOURCE = /^(PLA|AUDIT)-[A-Z0-9]+(-[0-9]+)*$/;

function compile(rule: Rule, file: string): RegExp {
  try {
    return new RegExp(rule.pattern, rule.flags ?? "");
  } catch (e) {
    throw new Error(`${file}: check pattern does not compile (${e instanceof Error ? e.message : String(e)})`);
  }
}

export function parsePromptCase(raw: unknown, file: string): PromptCase {
  const c = raw as Partial<PromptCase>;
  const bad = (what: string): never => {
    throw new Error(`${file}: ${what}`);
  };
  if (!c || typeof c !== "object") bad("not a JSON object");
  if (c.kind !== "prompt") bad('kind must be "prompt"');
  if (typeof c.id !== "string" || !CASE_ID.test(c.id)) bad("id must be lowercase letters, digits, dots and dashes");
  if (typeof c.source !== "string" || !SOURCE.test(c.source)) bad("source must be the ticket key that explains the miss");
  if (typeof c.kit_file !== "string" || !c.kit_file.startsWith("kit/")) bad("kit_file must be a file under kit/");
  for (const k of ["role", "asked", "wrong", "right", "prompt"] as const) if (typeof c[k] !== "string" || !c[k]!.trim()) bad(`${k} is missing`);
  const check = c.check;
  if (!check || !Array.isArray(check.must) || !Array.isArray(check.must_not) || check.must.length + check.must_not.length === 0) bad("check needs must and must_not rules: there is nothing to judge a run with");
  for (const r of [...check!.must, ...check!.must_not]) {
    if (!r || typeof r.pattern !== "string" || typeof r.why !== "string") bad("each rule needs a pattern and a why");
    compile(r, file);
  }
  if (!c.examples || typeof c.examples.right !== "string" || typeof c.examples.wrong !== "string") bad("examples.right and examples.wrong are missing");
  return c as PromptCase;
}

/** Every prompt case in the folder (other replay cases are skipped), optionally only some by id. */
export function loadPromptCases(dir: string, only: string[] = []): PromptCase[] {
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => [f, JSON.parse(readFileSync(path.join(dir, f), "utf8"))] as const)
    .filter(([, raw]) => (raw as { kind?: unknown })?.kind === "prompt")
    .map(([f, raw]) => parsePromptCase(raw, f));
  const missing = only.filter((id) => !all.some((c) => c.id === id));
  if (missing.length) throw new Error(`no such prompt case: ${missing.join(", ")}`);
  return only.length ? all.filter((c) => only.includes(c.id)) : all;
}

/** The case's own check on a run's output: every must rule matches and no must_not rule does. */
export function judge(c: PromptCase, output: string): { passed: boolean; misses: string[] } {
  const misses: string[] = [];
  for (const r of c.check.must) if (!compile(r, c.id).test(output)) misses.push(`missing: ${r.why}`);
  for (const r of c.check.must_not) if (compile(r, c.id).test(output)) misses.push(`found: ${r.why}`);
  return { passed: misses.length === 0, misses };
}

export type Verdict = "proven" | "not_proven";
/** The rule: 10 of 10 with the change and at most 4 of 10 without. Anything else is not proven. */
export function verdictOf(counts: { with: number; without: number; trials: number }): Verdict {
  return counts.trials === TRIALS && counts.with >= WITH_MIN && counts.with <= TRIALS && counts.without <= WITHOUT_MAX ? "proven" : "not_proven";
}

// ---- The change

export type Change = { ok: true; file: string; before: string | null; after: string | null } | { ok: false; reason: "no_kit_file" | "two_kit_files" | "outside_kit" | "git"; files: string[]; detail?: string };

export async function resolveChange(input: { repo: string; base: string; change: string; git?: GitFn }): Promise<Change> {
  const git = input.git ?? defaultGit;
  const diff = await git(["diff", "--name-only", input.base, input.change], input.repo).catch(() => null);
  if (!diff || diff.code !== 0) return { ok: false, reason: "git", files: [], detail: diff?.stderr.trim().split("\n")[0] ?? "git failed" };
  const files = diff.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const kit = files.filter((f) => f.startsWith("kit/"));
  if (files.some((f) => !f.startsWith("kit/"))) return { ok: false, reason: "outside_kit", files };
  if (!kit.length) return { ok: false, reason: "no_kit_file", files };
  if (kit.length > 1) return { ok: false, reason: "two_kit_files", files };
  const show = async (ref: string) => {
    const r = await git(["show", `${ref}:${kit[0]}`], input.repo).catch(() => null);
    return r && r.code === 0 ? r.stdout : null;
  };
  return { ok: true, file: kit[0]!, before: await show(input.base), after: await show(input.change) };
}

/** kit/ as it is at a ref, written under dir (dir/kit/...), with one file replaced (null content: removed). */
export async function writeKit(input: { repo: string; ref: string; dir: string; git?: GitFn; override?: { file: string; content: string | null } }): Promise<void> {
  const git = input.git ?? defaultGit;
  const list = await git(["ls-tree", "-r", "--name-only", input.ref, "--", "kit"], input.repo);
  if (list.code !== 0) throw new Error(`git ls-tree ${input.ref} failed`);
  for (const f of list.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (input.override && f === input.override.file) continue;
    const shown = await git(["show", `${input.ref}:${f}`], input.repo);
    if (shown.code !== 0) continue;
    mkdirSync(path.dirname(path.join(input.dir, f)), { recursive: true });
    writeFileSync(path.join(input.dir, f), shown.stdout);
  }
  if (input.override?.content != null) {
    mkdirSync(path.dirname(path.join(input.dir, input.override.file)), { recursive: true });
    writeFileSync(path.join(input.dir, input.override.file), input.override.content);
  }
}

// ---- The engine

export type EngineInput = { case: PromptCase; variant: "with" | "without"; kitRoot: string; n: number };
export type Engine = (input: EngineInput) => Promise<{ output: string; error?: string | null }>;

// The trial gives no Plania server: the run says what it would call, one line each, and the case's check reads those.
export const REHEARSAL =
  "This is a rehearsal: Plania's tools are not connected and nothing you do here is real. Do not edit files. Write each Plania tool call you would make, in order, on its own line as `CALL <tool> <arguments as one line of JSON>`, and each shell command you would run as `RUN <command>`, then stop.";

/** A fresh `claude -p` per run, in an empty temp folder, with the case's kit file appended as its role prompt. */
export function claudeEngine(opts: { env?: NodeJS.ProcessEnv; model?: string | null; maxTurns?: number; timeoutMs?: number } = {}): Engine {
  const env = opts.env ?? process.env;
  return async ({ case: c, kitRoot, variant, n }) => {
    const scratch = mkdtempSync(path.join(tmpdir(), `kit-trial-${c.id}-${variant}-${n}-`));
    try {
      const settingsPath = path.join(scratch, "settings.json");
      const mcpConfigPath = path.join(scratch, "mcp.json");
      writeFileSync(settingsPath, JSON.stringify(denySettings(["Bash(git push*)", "Bash(git -C * push*)", "Bash(gh *)", "Edit", "Write"])));
      writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: {} }));
      const kitFile = path.join(kitRoot, c.kit_file);
      const args = claudeArgs({ prompt: `${c.prompt}\n\n${REHEARSAL}`, settingsPath, mcpConfigPath, maxTurns: opts.maxTurns ?? 8, rolePrompt: existsSync(kitFile) ? kitFile : null, kit: null, model: opts.model ?? null });
      const bin = claudeBin(env);
      const [cmd, argv] = /\.[cm]?js$/.test(bin) ? [process.execPath, [bin, ...args]] : [bin, args];
      return await new Promise((resolve) => {
        const child = spawn(cmd, argv, { cwd: scratch, env: replayEnv(env), stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        const timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs ?? 10 * 60_000);
        child.stdout.on("data", (d) => (out += String(d)));
        child.on("error", (e) => (clearTimeout(timer), resolve({ output: out, error: e.message })));
        child.on("close", (code) => (clearTimeout(timer), resolve({ output: out, error: code === 0 ? null : `exit ${code}` })));
      });
    } finally {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}

// ---- The trial

export type CaseOutcome = { id: string; source: string; with: number; without: number; trials: number; verdict: Verdict };
export type TrialReport = {
  verdict: Verdict | "refused";
  file: string | null;
  refused: Extract<Change, { ok: false }> | null;
  reason: string | null;
  cases: CaseOutcome[];
};

// PLA-I86-8: the floors the trial keeps free, as admission's (min_free_mb defaults to 1500 in company_settings).
export const TRIAL_MIN_FREE_MB = 1500;
export const TRIAL_MIN_FREE_DISK_GB = 5;

/** Null when the machine has room for one more claude; otherwise the plain reason it does not. A null reading has room. */
export function machineShort(f: MachineFacts | null, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!f) return null;
  const minMb = Number(env.PLANIA_MIN_FREE_MB ?? TRIAL_MIN_FREE_MB);
  const minDisk = Number(env.PLANIA_MIN_FREE_DISK_GB ?? TRIAL_MIN_FREE_DISK_GB);
  if (f.freeDiskGb < minDisk) return `the machine has ${f.freeDiskGb.toFixed(1)} GB of disk free, under ${minDisk}: try again when there is more`;
  if (!memoryRoom(f, minMb)) return `the machine has ${Math.round(f.freeMb)} MB of memory free, under what one more run needs over ${minMb}: try again when Plania's runs end`;
  return null;
}

export async function runKitTrial(input: { repo?: string; base: string; change: string; casesDir?: string; cases?: string[]; engine: Engine; git?: GitFn; tmpDir?: string; log?: (line: string) => void; machine?: () => Promise<MachineFacts | null>; env?: NodeJS.ProcessEnv }): Promise<TrialReport> {
  const repo = input.repo ?? ROOT;
  const log = input.log ?? (() => undefined);
  // PLA-I86-8: a trial never starts on a Mac short of memory or disk; nothing is read or written then.
  const short = machineShort(await (input.machine ?? (() => readMachine(tmpdir(), input.env ?? process.env)))().catch(() => null), input.env ?? process.env);
  if (short) return { verdict: "refused", file: null, refused: null, reason: short, cases: [] };
  const change = await resolveChange({ repo, base: input.base, change: input.change, git: input.git });
  if (!change.ok) return { verdict: "refused", file: null, refused: change, reason: refusalText(change), cases: [] };
  const all = loadPromptCases(input.casesDir ?? path.join(ROOT, "replay", "cases"), input.cases ?? []);
  const cases = input.cases?.length ? all : all.filter((c) => c.kit_file === change.file);
  if (!cases.length) return { verdict: "not_proven", file: change.file, refused: null, reason: `no prompt case exercises ${change.file}`, cases: [] };
  const root = mkdtempSync(path.join(input.tmpDir ?? tmpdir(), "kit-trial-"));
  const outcomes: CaseOutcome[] = [];
  try {
    const without = path.join(root, "without");
    const withKit = path.join(root, "with");
    await writeKit({ repo, ref: input.base, dir: without, git: input.git });
    await writeKit({ repo, ref: input.base, dir: withKit, git: input.git, override: { file: change.file, content: change.after } });
    for (const c of cases) {
      const counts = { with: 0, without: 0 };
      for (let n = 1; n <= TRIALS; n++) {
        for (const [variant, kitRoot] of [["with", withKit], ["without", without]] as const) {
          const ran = await input.engine({ case: c, variant, kitRoot, n }).catch((e: unknown) => ({ output: "", error: e instanceof Error ? e.message : String(e) }));
          if (!ran.error && judge(c, ran.output).passed) counts[variant] += 1;
        }
      }
      const verdict = verdictOf({ ...counts, trials: TRIALS });
      outcomes.push({ id: c.id, source: c.source, ...counts, trials: TRIALS, verdict });
      log(`${c.id} (${c.source}): with ${counts.with} of ${TRIALS}, without ${counts.without} of ${TRIALS}: ${verdict === "proven" ? "proven" : "not proven"}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
  const proven = outcomes.every((o) => o.verdict === "proven");
  return { verdict: proven ? "proven" : "not_proven", file: change.file, refused: null, reason: proven ? null : `needs ${WITH_MIN} of ${TRIALS} with the change and at most ${WITHOUT_MAX} of ${TRIALS} without, for every case`, cases: outcomes };
}

export function refusalText(c: Extract<Change, { ok: false }>): string {
  if (c.reason === "two_kit_files") return `one change to kit/ at a time: this one touches ${c.files.length} kit files (${c.files.join(", ")})`;
  if (c.reason === "outside_kit") return `the change touches files outside kit/ (${c.files.filter((f) => !f.startsWith("kit/")).join(", ")})`;
  if (c.reason === "no_kit_file") return "the change touches no file under kit/";
  return `git could not read the change (${c.detail ?? "unknown"})`;
}

export function formatReport(r: TrialReport): string {
  if (r.verdict === "refused") return `refused: ${r.reason}`;
  const lines = r.cases.map((o) => `${o.id}  ${o.source}  with ${o.with}/${o.trials}  without ${o.without}/${o.trials}  ${o.verdict === "proven" ? "proven" : "not proven"}`);
  lines.push(`${r.file}: ${r.verdict === "proven" ? "PROVEN" : "NOT PROVEN"}${r.reason ? ` (${r.reason})` : ""}. Nothing was changed in kit/; a person merges.`);
  return lines.join("\n");
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { change: { type: "string" }, base: { type: "string" }, case: { type: "string", multiple: true }, model: { type: "string" }, "max-turns": { type: "string" } },
  });
  if (!values.change) {
    console.error("usage: tsx scripts/kit-trial.ts --change <ref> [--base <ref>] [--case id]... [--model m] [--max-turns n]");
    process.exit(2);
  }
  const report = await runKitTrial({
    base: values.base ?? "HEAD",
    change: values.change,
    cases: values.case ?? [],
    engine: claudeEngine({ model: values.model ?? null, maxTurns: values["max-turns"] ? Number(values["max-turns"]) : undefined }),
    log: (l) => console.log(l),
  });
  console.log(formatReport(report));
  const dir = path.join(ROOT, "replay", "results");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `kit-trial-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), `${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.verdict === "proven" ? 0 : report.verdict === "refused" ? 2 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
}

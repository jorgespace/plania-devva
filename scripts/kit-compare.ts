// PLA-I96-7: one command that says whether a kit change made the agents better, worse or neither.
//
// Usage:
//   tsx scripts/kit-compare.ts <commit a> <commit b> [--trials 3] [--case id]... [--cases-dir dir] [--model m]
//                              [--effort e] [--max-turns n] [--timeout-minutes n] [--out file.md] [--dry-run]
//   tsx scripts/kit-compare.ts --from a.json b.json [--out file.md]     (two replay results already on disk)
//
// For each commit, this repo's kit/ at that commit is written to a temp folder (git archive), and the replay set runs
// against it (scripts/replay.ts --kit-dir): the same cases, the same model, k trials each (3 by default). The report
// puts the two side by side: pass rate, pass^k, turns, every kind of token, list-price cost and minutes, each a mean
// per trial with its spread (standard deviation over the trials).
//
// The verdict. A pass-rate difference inside the noise floor, 1/√(cases × trials), is no difference seen: with 25
// cases and 3 trials that is about 12 points. Outside it, the higher pass rate wins. On the same score, fewer tokens
// is a win, when the gap is larger than twice its standard error; otherwise no difference seen. The report is
// markdown (written next to the results, or to --out); the session that ran it attaches it to the ticket as a Plania
// doc (attach_doc), so the numbers live in the plan, not on one machine.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { avg, pctOf, runReplay, table, type ReplayOptions, type ReplayResult, type TrialResult } from "./replay.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export type Spread = { mean: number; sd: number; n: number };
export type Side = {
  label: string;
  cases: number;
  trials: number;
  pass_rate: number;
  pass_k: number;
  turns: Spread;
  input: Spread;
  output: Spread;
  cache_read: Spread;
  cache_create: Spread;
  tokens: Spread;
  // Trials whose run recorded no price are left out of the cost (n says how many count).
  cost_usd: Spread;
  minutes: Spread;
};
export type Verdict = { winner: "a" | "b" | null; why: "pass_rate" | "fewer_tokens" | "no_difference"; floor: number; pass_gap: number; token_gap: number; token_se: number };

export function spread(xs: readonly number[]): Spread {
  const n = xs.length;
  if (!n) return { mean: 0, sd: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, sd, n };
}

export function sideOf(label: string, r: ReplayResult): Side {
  const all: TrialResult[] = r.cases.flatMap((c) => c.trials);
  const of = (f: (t: TrialResult) => number) => spread(all.map(f));
  return {
    label,
    cases: r.cases.length,
    trials: all.length,
    pass_rate: all.length ? all.filter((t) => t.passed).length / all.length : 0,
    pass_k: r.cases.filter((c) => c.pass_k).length,
    turns: of((t) => t.turns),
    input: of((t) => t.tokens.input),
    output: of((t) => t.tokens.output),
    cache_read: of((t) => t.tokens.cacheRead),
    cache_create: of((t) => t.tokens.cacheCreate),
    tokens: of((t) => t.tokens.total),
    cost_usd: spread(all.filter((t) => t.cost_usd != null).map((t) => t.cost_usd!)),
    minutes: of((t) => t.duration_s / 60),
  };
}

/** The noise floor of a pass rate measured over this many trials: 1/√(cases × trials). */
export const noiseFloor = (trials: number): number => (trials > 0 ? 1 / Math.sqrt(trials) : 1);

export function verdictOf(a: Side, b: Side): Verdict {
  const floor = noiseFloor(Math.min(a.trials, b.trials));
  const pass_gap = b.pass_rate - a.pass_rate;
  const token_gap = b.tokens.mean - a.tokens.mean;
  const token_se = Math.sqrt((a.tokens.n ? a.tokens.sd ** 2 / a.tokens.n : 0) + (b.tokens.n ? b.tokens.sd ** 2 / b.tokens.n : 0));
  const base = { floor, pass_gap, token_gap, token_se };
  if (Math.abs(pass_gap) > floor) return { ...base, winner: pass_gap > 0 ? "b" : "a", why: "pass_rate" };
  // The same score: fewer tokens wins, when the gap is clear of the spread.
  if (token_gap !== 0 && Math.abs(token_gap) > 2 * token_se) return { ...base, winner: token_gap < 0 ? "b" : "a", why: "fewer_tokens" };
  return { ...base, winner: null, why: "no_difference" };
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const ms = (s: Spread, f: (n: number) => string = whole) => (s.n ? `${f(s.mean)} ± ${f(s.sd)}` : "—");
const money = (n: number) => `$${n.toFixed(2)}`;
const mins = (n: number) => n.toFixed(1);

export function formatCompare(a: Side, b: Side, v: Verdict, extra: string[] = []): string {
  const rows: [string, string, string][] = [
    ["cases × trials", `${a.cases} × ${a.cases ? Math.round(a.trials / a.cases) : 0}`, `${b.cases} × ${b.cases ? Math.round(b.trials / b.cases) : 0}`],
    ["pass rate", pctOf(a.pass_rate), pctOf(b.pass_rate)],
    ["pass^k (cases)", `${a.pass_k}/${a.cases}`, `${b.pass_k}/${b.cases}`],
    ["turns", ms(a.turns, (n) => n.toFixed(1)), ms(b.turns, (n) => n.toFixed(1))],
    ["tokens (all kinds)", ms(a.tokens), ms(b.tokens)],
    ["  input", ms(a.input), ms(b.input)],
    ["  output", ms(a.output), ms(b.output)],
    ["  cache read", ms(a.cache_read), ms(b.cache_read)],
    ["  cache write", ms(a.cache_create), ms(b.cache_create)],
    ["cost (list price)", ms(a.cost_usd, money), ms(b.cost_usd, money)],
    ["minutes", ms(a.minutes, mins), ms(b.minutes, mins)],
  ];
  const said =
    v.why === "pass_rate"
      ? `**${v.winner} wins on pass rate**: ${v.pass_gap > 0 ? "+" : ""}${Math.round(v.pass_gap * 100)} points, outside the noise floor of ±${Math.round(v.floor * 100)}.`
      : v.why === "fewer_tokens"
        ? `**${v.winner} wins: the same score with fewer tokens** (${v.token_gap > 0 ? "+" : ""}${whole(v.token_gap)} per trial, b minus a; twice the standard error is ${whole(2 * v.token_se)}).`
        : `**No difference seen.** Pass rate ${v.pass_gap > 0 ? "+" : ""}${Math.round(v.pass_gap * 100)} points is inside the noise floor of ±${Math.round(v.floor * 100)}, and the token gap (${whole(v.token_gap)}) is inside twice its standard error (${whole(2 * v.token_se)}).`;
  return [
    `# Kit compare: ${a.label} → ${b.label}`,
    "",
    said,
    "",
    "Each figure is a mean per trial ± its standard deviation. Cost is the CLI's list price (notional on a subscription).",
    "",
    "```",
    table(["", `a: ${a.label}`, `b: ${b.label}`], rows),
    "```",
    ...(extra.length ? ["", ...extra] : []),
    "",
  ].join("\n");
}

/** This repo's kit/ at a commit, written to a temp folder; returns the kit folder and a cleanup. */
export function kitAt(commit: string, root = ROOT): { dir: string; sha: string; done: () => void } {
  const sha = execFileSync("git", ["-C", root, "rev-parse", "--verify", `${commit}^{commit}`], { encoding: "utf8" }).trim();
  const tmp = mkdtempSync(path.join(tmpdir(), `plania-kit-${sha.slice(0, 8)}-`));
  const tar = execFileSync("git", ["-C", root, "archive", "--format=tar", sha, "kit"], { maxBuffer: 256 * 1024 * 1024 });
  execFileSync("tar", ["-x", "-C", tmp], { input: tar });
  return { dir: path.join(tmp, "kit"), sha, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "boolean" },
      trials: { type: "string" },
      case: { type: "string", multiple: true },
      "cases-dir": { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      "max-turns": { type: "string" },
      "timeout-minutes": { type: "string" },
      "results-dir": { type: "string" },
      out: { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });
  if (positionals.length !== 2) throw new Error("Usage: kit-compare.ts <commit a> <commit b> [options] | --from a.json b.json");
  let a: ReplayResult;
  let b: ReplayResult;
  let labels: [string, string];
  const resultsDir = values["results-dir"] ?? path.join(ROOT, "replay", "results");
  if (values.from) {
    [a, b] = positionals.map((f) => JSON.parse(readFileSync(f, "utf8")) as ReplayResult) as [ReplayResult, ReplayResult];
    labels = [path.basename(positionals[0]!, ".json"), path.basename(positionals[1]!, ".json")];
  } else {
    const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
    const base: ReplayOptions = {
      cases: values.case,
      trials: num(values.trials) ?? 3,
      casesDir: values["cases-dir"],
      model: values.model,
      effort: values.effort,
      maxTurns: num(values["max-turns"]),
      timeoutMinutes: num(values["timeout-minutes"]),
      dryRun: values["dry-run"],
      resultsDir,
    };
    const out: ReplayResult[] = [];
    const shas: string[] = [];
    for (const commit of positionals) {
      const kit = kitAt(commit);
      shas.push(kit.sha.slice(0, 8));
      try {
        console.log(`# kit at ${commit} (${kit.sha.slice(0, 8)})`);
        const { result } = await runReplay({ ...base, kitDir: kit.dir });
        if (result) out.push(result);
      } finally {
        kit.done();
      }
    }
    if (values["dry-run"]) return;
    [a, b] = out as [ReplayResult, ReplayResult];
    labels = [shas[0]!, shas[1]!];
  }
  const sa = sideOf(labels[0], a);
  const sb = sideOf(labels[1], b);
  const report = formatCompare(sa, sb, verdictOf(sa, sb), [`model: ${a.options.model ?? "default"} · effort: ${a.options.effort ?? "default"} · results: ${a.stamp}, ${b.stamp}`]);
  const file = values.out ?? path.join(resultsDir, `compare-${labels[0]}-${labels[1]}.md`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, report);
  console.log(report);
  console.log(`written: ${file}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  });
}

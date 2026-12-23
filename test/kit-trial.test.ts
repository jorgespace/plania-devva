// PLA-I86-8 (fork PLA-I3-19): trials of Plania's own prompts (scripts/kit-trial.ts, docs/maintenance.md) and the replay set's prompt
// cases (replay/cases). No store, no network, no real claude: the engine and git are fakes.
//   - check 3: the verdict is proven only at 10 of 10 with the change and at most 4 of 10 without, for every case; any
//     other count is reported not proven with the counts; a change that touches two kit files (or a file outside kit/, or
//     none) is refused; the runner writes nothing in kit/;
//   - check 4: replay/cases holds at least five real cases, each with its source ticket and a check a script runs: the
//     check passes the case's own right output and fails its wrong one.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// PLA-I86-8: no real machine reading here (readMachine answers null); the memory refusal is tested with injected facts.
process.env.PLANIA_MACHINE_CHECK = "0";
const ROOT = path.resolve(import.meta.dirname, "..");
const kt = await import("../scripts/kit-trial.js");
const replay = await import("../scripts/replay.js");
type PromptCase = import("../scripts/kit-trial.js").PromptCase;
type Engine = import("../scripts/kit-trial.js").Engine;

const CASES = path.join(ROOT, "replay", "cases");
const scratch = mkdtempSync(path.join(tmpdir(), "plania-kit-trial-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// ---- Check 4: the replay set

test("check 4: replay/cases holds at least five real prompt cases, each with its source and a check that runs", () => {
  const cases = kt.loadPromptCases(CASES);
  assert.ok(cases.length >= 5, `at least five prompt cases (${cases.length})`);
  const sources = new Set<string>();
  for (const c of cases) {
    assert.match(c.source, kt.SOURCE, `${c.id}: its source is the ticket that explains the miss`);
    sources.add(c.source);
    assert.ok(c.asked.trim() && c.wrong.trim() && c.right.trim(), `${c.id}: what it was asked, what it did wrong, what right looks like`);
    assert.ok(statSync(path.join(ROOT, c.kit_file)).isFile(), `${c.id}: ${c.kit_file} is a kit file`);
    // The check is runnable: it passes the right output and fails the wrong one.
    assert.equal(kt.judge(c, c.examples.right).passed, true, `${c.id}: the right output passes (${kt.judge(c, c.examples.right).misses.join("; ")})`);
    assert.equal(kt.judge(c, c.examples.wrong).passed, false, `${c.id}: the wrong output fails`);
    assert.equal(kt.judge(c, "").passed, false, `${c.id}: an empty run fails`);
  }
  assert.equal(sources.size, cases.length, "five different misses, not one told five ways");
});

test("check 4: no case carries a secret, a token, an env value, a person's address or a product's private path", () => {
  for (const f of readdirSync(CASES)) {
    const text = readFileSync(path.join(CASES, f), "utf8");
    assert.doesNotMatch(text, /(sk-[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,}|xox[abp]-|AKIA[0-9A-Z]{12,}|-----BEGIN|password\s*[:=]\s*\S{4,}|[A-Z_]{3,}=\S+)/i, `${f}: nothing secret`);
    for (const [, email] of text.matchAll(/[\w.+-]+@([\w-]+\.[\w.]+)/g)) assert.equal(email, "example.com", `${f}: only example.com addresses`);
    assert.doesNotMatch(text, /(C:\\\\Users|\/Users\/|\/home\/|~\/Developer)/, `${f}: no path from a machine`);
  }
});

test("the replay runner still reads only its own cases: prompt cases are left to the prompt trial", () => {
  assert.deepEqual(replay.loadCases(CASES), [], "no code case is in the set yet, and prompt cases are skipped");
});

test("a malformed prompt case is refused: no source, no check, a pattern that does not compile, a file outside kit/", () => {
  const good = kt.loadPromptCases(CASES)[0]!;
  const bad = (patch: Record<string, unknown>) => () => kt.parsePromptCase({ ...good, ...patch }, "x.json");
  assert.throws(bad({ source: "" }), /source/);
  assert.throws(bad({ source: "a miss I remember" }), /source/);
  assert.throws(bad({ check: { must: [], must_not: [] } }), /nothing to judge/);
  assert.throws(bad({ check: { must: [{ pattern: "(", why: "x" }], must_not: [] } }), /does not compile/);
  assert.throws(bad({ kit_file: "src/x.ts" }), /kit_file/);
  assert.throws(bad({ examples: undefined }), /examples/);
});

// ---- Check 3: the verdict

test("check 3: proven only at 10 of 10 with and at most 4 of 10 without; every other count is not proven", () => {
  assert.equal(kt.verdictOf({ with: 10, without: 4, trials: 10 }), "proven");
  assert.equal(kt.verdictOf({ with: 10, without: 0, trials: 10 }), "proven");
  assert.equal(kt.verdictOf({ with: 9, without: 0, trials: 10 }), "not_proven", "9 of 10 with is not enough");
  assert.equal(kt.verdictOf({ with: 10, without: 5, trials: 10 }), "not_proven", "5 of 10 without: the change is not what fixes it");
  assert.equal(kt.verdictOf({ with: 10, without: 10, trials: 10 }), "not_proven");
  assert.equal(kt.verdictOf({ with: 3, without: 3, trials: 3 }), "not_proven", "fewer than ten runs proves nothing");
  for (let w = 0; w <= 10; w++) for (let o = 0; o <= 10; o++) assert.equal(kt.verdictOf({ with: w, without: o, trials: 10 }) === "proven", w === 10 && o <= 4);
});

// ---- Check 3: the runner, with a fake git and fake engines

const KIT_BASE: Record<string, string> = {
  "kit/roles/taller.md": "# Prompt: Taller\nBuild the ticket.\n",
  "kit/roles/product-owner.md": "# Prompt: Product owner\nPlan.\n",
  "kit/skills/tdd/SKILL.md": "---\nname: tdd\n---\nTests first.\n",
};
const FIX = "Stuck on something only the owner has? Ask, never hand it back.";
type Refs = Record<string, Record<string, string>>;
function fakeGit(refs: Refs) {
  const calls: string[][] = [];
  const git = async (args: string[]) => {
    calls.push(args);
    const [cmd] = args;
    if (cmd === "diff") {
      const a = refs[args[2]!];
      const b = refs[args[3]!];
      if (!a || !b) return { code: 128, stdout: "", stderr: "fatal: bad revision" };
      const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]).sort();
      return { code: 0, stdout: names.join("\n"), stderr: "" };
    }
    if (cmd === "ls-tree") {
      const r = refs[args[3]!];
      return r ? { code: 0, stdout: Object.keys(r).filter((f) => f.startsWith("kit/")).join("\n"), stderr: "" } : { code: 128, stdout: "", stderr: "bad" };
    }
    if (cmd === "show") {
      const [ref, file] = args[1]!.split(/:(.*)/s);
      const content = refs[ref!]?.[file!];
      return content == null ? { code: 128, stdout: "", stderr: "missing" } : { code: 0, stdout: content, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: `unexpected git ${args.join(" ")}` };
  };
  return { git, calls };
}
const taller = (): PromptCase => kt.loadPromptCases(CASES).find((c) => c.source === "PLA-188")!;

// An engine that answers right in `right` of every ten runs of each variant, wrong otherwise, and checks what it is given.
function engine(rightWith: number, rightWithout: number, seen: { variant: string; hasFix: boolean }[] = []): Engine {
  return async ({ case: c, variant, kitRoot, n }) => {
    const prompt = readFileSync(path.join(kitRoot, c.kit_file), "utf8");
    seen.push({ variant, hasFix: prompt.includes(FIX) });
    const right = n <= (variant === "with" ? rightWith : rightWithout);
    return { output: right ? c.examples.right : c.examples.wrong };
  };
}
const refsWith = (changed: Record<string, string>): Refs => ({ base: { ...KIT_BASE, "src/app.ts": "x" }, change: { ...KIT_BASE, "src/app.ts": "x", ...changed } });

test("check 3: a change to one kit file that fixes the miss every time and seldom without is proven; the run gets each variant's kit", async () => {
  const { git } = fakeGit(refsWith({ "kit/roles/taller.md": `${KIT_BASE["kit/roles/taller.md"]}${FIX}\n` }));
  const seen: { variant: string; hasFix: boolean }[] = [];
  const lines: string[] = [];
  const r = await kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, cases: [taller().id], engine: engine(10, 3, seen), git: git as never, tmpDir: scratch, log: (l) => lines.push(l) });
  assert.equal(r.verdict, "proven", JSON.stringify(r));
  assert.deepEqual(r.cases.map((c) => [c.id, c.with, c.without, c.trials, c.verdict]), [[taller().id, 10, 3, 10, "proven"]]);
  assert.equal(seen.length, 20, "ten runs with and ten without");
  assert.ok(seen.filter((s) => s.variant === "with").every((s) => s.hasFix), "the change's runs get the changed file");
  assert.ok(seen.filter((s) => s.variant === "without").every((s) => !s.hasFix), "the others get the base");
  assert.match(kt.formatReport(r), /PROVEN/);
  assert.match(lines.join("\n"), /with 10 of 10, without 3 of 10: proven/);
  // Its temp kits are gone.
  assert.deepEqual(readdirSync(scratch).filter((f) => f.startsWith("kit-trial-")), []);
});

test("check 3: 9 of 10 with, or 5 of 10 without, or a run that errors, is reported not proven with the counts", async () => {
  const { git } = fakeGit(refsWith({ "kit/roles/taller.md": `${KIT_BASE["kit/roles/taller.md"]}${FIX}\n` }));
  const run = (e: Engine) => kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, cases: [taller().id], engine: e, git: git as never, tmpDir: scratch });
  const nine = await run(engine(9, 0));
  assert.equal(nine.verdict, "not_proven");
  assert.deepEqual([nine.cases[0]!.with, nine.cases[0]!.without], [9, 0]);
  assert.match(kt.formatReport(nine), /with 9\/10 {2}without 0\/10 {2}not proven/);
  assert.match(kt.formatReport(nine), /NOT PROVEN/);
  const five = await run(engine(10, 5));
  assert.equal(five.verdict, "not_proven");
  assert.deepEqual([five.cases[0]!.with, five.cases[0]!.without], [10, 5]);
  // A run that ends in an error never counts as a pass, whatever it printed.
  const erring: Engine = async ({ case: c, variant, n }) => ({ output: c.examples.right, error: variant === "with" && n === 4 ? "exit 1" : null });
  const err = await run(erring);
  assert.equal(err.verdict, "not_proven");
  assert.equal(err.cases[0]!.with, 9);
  // An engine that throws is a failed run too.
  const throwing = await run(async () => {
    throw new Error("boom");
  });
  assert.deepEqual([throwing.verdict, throwing.cases[0]!.with, throwing.cases[0]!.without], ["not_proven", 0, 0]);
});

test("check 3: every case of the changed file must be proven: one that is not makes the change not proven", async () => {
  const { git } = fakeGit(refsWith({ "kit/roles/taller.md": `${KIT_BASE["kit/roles/taller.md"]}${FIX}\n` }));
  const forTaller = kt.loadPromptCases(CASES).filter((c) => c.kit_file === "kit/roles/taller.md");
  assert.ok(forTaller.length >= 2, "the set has more than one Taller case");
  // Right always with the change; without it, the PLA-188 case fails, the others pass every time.
  const e: Engine = async ({ case: c, variant }) => ({ output: variant === "with" || c.source !== "PLA-188" ? c.examples.right : c.examples.wrong });
  const r = await kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, engine: e, git: git as never, tmpDir: scratch });
  assert.deepEqual(r.cases.map((c) => c.id).sort(), forTaller.map((c) => c.id).sort(), "the cases are those of the changed file");
  assert.equal(r.verdict, "not_proven");
  assert.equal(r.cases.find((c) => c.source === "PLA-188")!.verdict, "proven");
  assert.ok(r.cases.filter((c) => c.source !== "PLA-188").every((c) => c.verdict === "not_proven" && c.without === 10));
});

test("check 3: a change that touches two kit files is refused, and so is one outside kit/ or with no kit file; nothing runs", async () => {
  let ran = 0;
  const counting: Engine = async ({ case: c }) => (ran++, { output: c.examples.right });
  const trial = (refs: Refs) => kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, engine: counting, git: fakeGit(refs).git as never, tmpDir: scratch });
  const two = await trial(refsWith({ "kit/roles/taller.md": "changed", "kit/skills/tdd/SKILL.md": "changed too" }));
  assert.equal(two.verdict, "refused");
  assert.equal(two.refused?.reason, "two_kit_files");
  assert.match(kt.formatReport(two), /one change to kit\/ at a time: this one touches 2 kit files/);
  const outside = await trial(refsWith({ "kit/roles/taller.md": "changed", "src/app.ts": "y" }));
  assert.deepEqual([outside.verdict, outside.refused?.reason], ["refused", "outside_kit"]);
  const none = await trial(refsWith({}));
  assert.deepEqual([none.verdict, none.refused?.reason], ["refused", "no_kit_file"]);
  const badRef = await kt.runKitTrial({ repo: scratch, base: "base", change: "nope", casesDir: CASES, engine: counting, git: fakeGit(refsWith({})).git as never, tmpDir: scratch });
  assert.deepEqual([badRef.verdict, badRef.refused?.reason], ["refused", "git"]);
  assert.equal(ran, 0, "a refused change runs nothing");
});

test("check 3: a change no case exercises is not proven; a new kit file is trialled against its absence", async () => {
  const { git } = fakeGit(refsWith({ "kit/roles/copy.md": "# Prompt: Copy\n" }));
  const r = await kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, engine: engine(10, 0), git: git as never, tmpDir: scratch });
  assert.equal(r.verdict, "not_proven");
  assert.match(r.reason!, /no prompt case exercises kit\/roles\/copy\.md/);
  const ch = await kt.resolveChange({ repo: scratch, base: "base", change: "change", git: git as never });
  assert.deepEqual(ch, { ok: true, file: "kit/roles/copy.md", before: null, after: "# Prompt: Copy\n" });
});

test("check 3: the runner writes nothing in kit/, opens no PR, merges nothing, and is started by a person, never by a job", () => {
  const src = readFileSync(path.join(ROOT, "scripts", "kit-trial.ts"), "utf8");
  for (const word of ["gh pr ", "git merge", "open_pr", "writeFileSync(path.join(ROOT, \"kit\""]) assert.ok(!src.includes(word), `kit-trial does not ${word}`);
  // Git is only asked to read: diff, ls-tree and show.
  for (const [, cmd] of src.matchAll(/git\(\["([a-z-]+)"/g)) assert.ok(["diff", "ls-tree", "show"].includes(cmd!), `git ${cmd}`);
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["kit-trial"], "tsx scripts/kit-trial.ts");
  for (const dir of ["src/jobs", "src/runner"]) {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(path.join(ROOT, dir))) assert.ok(!readFileSync(f, "utf8").includes("kit-trial"), `${f} starts no prompt trial`);
  }
});

// ---- PLA-I86-8: on the MacBook

test("PLA-I86-8: a trial refuses to start when the machine is short of memory or disk, and runs nothing", async () => {
  let ran = 0;
  const counting: Engine = async ({ case: c }) => (ran++, { output: c.examples.right });
  const { git, calls } = fakeGit(refsWith({ "kit/roles/taller.md": `${KIT_BASE["kit/roles/taller.md"]}${FIX}\n` }));
  const trial = (facts: { freeMb: number; freeDiskGb: number }) =>
    kt.runKitTrial({ repo: scratch, base: "base", change: "change", casesDir: CASES, cases: [taller().id], engine: counting, git: git as never, tmpDir: scratch, machine: async () => facts, env: {} });
  const short = await trial({ freeMb: 1200, freeDiskGb: 50 });
  assert.equal(short.verdict, "refused");
  assert.match(short.reason!, /MB of memory free/);
  assert.match(kt.formatReport(short), /^refused: /);
  const noDisk = await trial({ freeMb: 8000, freeDiskGb: 2 });
  assert.deepEqual([noDisk.verdict, /disk/.test(noDisk.reason!)], ["refused", true]);
  assert.equal(ran, 0, "nothing ran");
  assert.equal(calls.length, 0, "not even git was read");
  // With room it runs, one engine call at a time (the loops are sequential): 20 runs.
  const roomy = await trial({ freeMb: 8000, freeDiskGb: 50 });
  assert.equal(roomy.verdict, "not_proven");
  assert.equal(ran, 20);
  assert.equal(kt.machineShort(null), null, "no reading (the check turned off): a person's command may run");
});

test("PLA-I86-8: the prompt cases name a neutral stand-in project, never a real product", () => {
  for (const c of kt.loadPromptCases(CASES)) {
    for (const [, name] of `${c.prompt} ${c.examples.right} ${c.examples.wrong}`.matchAll(/\bproject (\w+)/g)) assert.equal(name, "tienda", `${c.id}: project ${name}`);
    for (const [key] of `${c.prompt} ${c.examples.right}`.matchAll(/\b[A-Z]{2,5}-\d+\b/g)) assert.match(key, /^TND-/, `${c.id}: ${key}`);
  }
});

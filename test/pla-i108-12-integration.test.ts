// PLA-I108-12 (ADR 0024): the steps of an initiative that do not depend on each other are built at the same time, each
// in a folder and on a branch of its own, and finish joins each onto the initiative's one branch.
// The git repository is REAL: a bare «origin» and the project's checkout, both in a scratch folder; the builders'
// folders are real worktrees made by ensureWorktree. The commands of the checks are fake; gh is a fake; throwaway DB.
//   #2  each delivered step ends joined on the initiative's branch (here and on origin), and there is one pull request;
//   #3  a clash at the join is refused inside the builder's own finish, with the files; the builder merges the
//       initiative's branch into its own, delivers again, and the quick checks run on the joined commit;
//   and a step's range still names only its own commits, whatever its siblings joined in between.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb, inTx } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { openPr } = await import("../src/mcp/open-pr.js");
const { ToolError } = await import("../src/mcp/errors.js");
const lane = await import("../src/runner/verification-lane.js");
const one = await import("../src/runner/one-branch.js");
const par = await import("../src/runner/parallel-steps.js");
const { builderRoom } = await import("../src/runner/admission.js");
const { integrateCommit } = await import("../src/runner/integrate-step.js");
const { ensureWorktree, defaultGit } = await import("../src/runner/worktree.js");
const { photosOnce } = await import("../src/captures/once.js");
const { stepStartOf, changedFiles } = await import("../src/runner/touched.js");

type Json = Record<string, any>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i108-12-"));
const ORIGIN = path.join(scratch, "origin.git");
const REPO = path.join(scratch, "projects", "tienda");
const ROOT = path.join(scratch, "worktrees");
const PR = "https://github.com/o/tienda/pull/41";
const seatActor = (n: number) => ({ actor: { agent: "taller-tienda", session_id: `s-i108-12-${n}`, machine: hostname() } });
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let ini: Json;
let INI = "";
let skeleton = "";
const steps: Record<string, { key: string; id: string; dir: string; branch: string; me: ReturnType<typeof seatActor> }> = {};

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();
const ran: { command: string; cwd: string }[] = [];
const exec = async (command: string, opts: { cwd: string }) => (ran.push({ command, cwd: opts.cwd }), { code: 0, stdout: "", stderr: "" });
const finishDeps = () => ({ exec: exec as never, appEnv: () => new Map<string, string>(), load: () => 0 });
const laneDeps = () =>
  ({ exec, env: { HOME: scratch, PATH: process.env.PATH, PLANIA_PROJECTS_ROOT: path.join(scratch, "projects"), PLANIA_HEAVY_QUEUE: "0" }, worktreeRoot: ROOT, appEnv: () => new Map<string, string>(), load: () => 0, workflows: () => null, clone: async () => false, heavyQueue: { acquire: async () => () => undefined }, wait: true }) as never;

function write(dir: string, file: string, text: string, message: string): string {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}
const tipHere = () => git(REPO, "rev-parse", `refs/heads/${INI}`);
const tipOrigin = () => git(ORIGIN, "rev-parse", `refs/heads/${INI}`);
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const rowOf = async (key: string) => (await raw.query(`select status, branch, pr_url, owner from tasks where key = $1`, [key])).rows[0] as Json;
const finishInput = (key: string, commit: string, branch: string) => ({ project: "tienda", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1], commit }, pr_url: PR, branch });

/** Files a step of the initiative, Ready, waiting on `after`. */
async function filed(name: string, n: number, after: string[]): Promise<void> {
  const me = seatActor(n);
  const t = (await writes.createTask(db, { project: "tienda", title: `Paso ${name}`, parent_key: ini.key, phase: n, scope: "s", checks: ["c"], status: "Ready", work_type: "code", blocked_by: after } as never, me as never)) as Json;
  const id = (await raw.query(`select id from tasks where key = $1`, [t.key])).rows[0].id as string;
  steps[name] = { key: t.key, id, dir: "", branch: "", me };
}
/** Admits it the way admission does (decideStepPlace, markStepPlace), makes the folder ensureWorktree makes for the
 *  place it was given, and claims it with its own builder session. */
async function admitted(name: string): Promise<Awaited<ReturnType<typeof par.decideStepPlace>>> {
  const s = steps[name]!;
  const o = (await one.oneBranchOf(db, s.id))!;
  const [agent] = (await raw.query(`select max_parallel, project_id from agents where slug = 'taller-tienda'`)).rows;
  const [p] = (await raw.query(`select settings from projects where id = $1`, [pid])).rows;
  const placing = await inTx(async (tx) => {
    const d = await par.decideStepPlace(tx as never, { id: s.id, key: s.key }, o, { settings: p.settings, room: builderRoom(p.settings, { maxParallel: agent.max_parallel, projectId: agent.project_id }, 3), repoHere: true });
    await par.markStepPlace(tx as never, pid, { id: s.id, key: s.key }, o, d);
    return d;
  });
  assert.ok(placing.place, `${name} was given the initiative's folder: ${JSON.stringify(placing.decision)}`);
  const made = await ensureWorktree({ repo: REPO, root: ROOT, project: "tienda", key: placing.place.folderKey, branch: placing.place.branch, base: "sandbox", from: placing.place.from ?? undefined, fromLocal: true }, defaultGit);
  assert.equal(made.ok, true, JSON.stringify(made));
  s.dir = (made as { path: string }).path;
  s.branch = placing.place.branch;
  await surface.start(db, { project: "tienda", key: s.key, workspace: { worktree_path: s.dir, branch: s.branch } } as never, s.me as never);
  return placing;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(ORIGIN, { recursive: true });
  git(ORIGIN, "init", "-q", "--bare", "-b", "sandbox");
  mkdirSync(REPO, { recursive: true });
  git(REPO, "init", "-q", "-b", "sandbox");
  write(REPO, "README.md", "tienda\n", "first");
  git(REPO, "remote", "add", "origin", ORIGIN);
  git(REPO, "push", "-q", "origin", "sandbox");
  git(REPO, "fetch", "-q", "origin");
  pid = (
    await raw.query(`insert into projects (slug, title, key_prefix, settings) values ('tienda', 'Tienda', 'TND', $1) returning id`, [
      JSON.stringify({ qa: { verify: [{ name: "lint", command: "pnpm lint", step_command: "pnpm exec eslint {files}" }] }, local: { repo_path: REPO }, github: { repo: "o/tienda" }, runner: { max_concurrent: 3, max_per_agent: 3 } }),
    ])
  ).rows[0].id;
  await raw.query(`insert into agents (slug, name, role, kind, capabilities, project_id, role_template, adapter) values ('taller-tienda', 'Taller', 'taller', 'bot', '{engineering}', $1, 'taller', 'claude_code')`, [pid]);
  const me = seatActor(0);
  ini = (await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Carrito nuevo", scope: "s" } as never, me as never)) as Json;
  INI = `plania/${String(ini.key).toLowerCase()}`;
  // The skeleton, delivered as step 1 on the initiative's branch, with one file (one seam) per later step.
  const tmp = path.join(scratch, "skeleton");
  git(REPO, "worktree", "add", "-q", "-b", INI, tmp, "sandbox");
  write(tmp, "src/a.ts", "export const a = 0;\n", "skeleton: a");
  write(tmp, "src/b.ts", "export const b = 0;\n", "skeleton: b");
  skeleton = write(tmp, "src/shared.ts", "export const total = 0;\n", "skeleton: shared");
  git(tmp, "push", "-q", "origin", INI);
  git(REPO, "worktree", "remove", "--force", tmp);
  await raw.query(`update tasks set branch = $2, pr_url = $3, status = 'Active' where key = $1`, [ini.key, INI, PR]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"runner"}', $3 from tasks where key = $1`, [ini.key, one.ONE_BRANCH_EVENT, JSON.stringify({ branch: INI })]);
  const s1 = (await writes.createTask(db, { project: "tienda", title: "Esqueleto", parent_key: ini.key, phase: 1, scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me as never)) as Json;
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [s1.key]);
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3 where key = $1`, [s1.key, PR, INI]);
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"taller-tienda","session_id":"s"}', $3 from tasks where key = $1`, [s1.key, one.STEP_COMMITS_EVENT, JSON.stringify({ from: null, to: skeleton, branch: INI })]);
  steps.skeleton = { key: s1.key, id: "", dir: "", branch: INI, me };
});
after(async () => {
  await lane.waitForVerifications();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-I108-12 #1 #2: two steps that do not depend on each other each get a real folder and branch of their own, cut from the skeleton; each delivery is joined onto the initiative's branch, here and on origin, and there is one pull request", async () => {
  await filed("A", 2, [steps.skeleton!.key]);
  await filed("B", 3, [steps.skeleton!.key]);
  const a = await admitted("A");
  const b = await admitted("B");
  assert.equal(a.decision.why, "parallel");
  assert.equal(b.decision.why, "parallel");
  const A = steps.A!;
  const B = steps.B!;
  // Two real folders, beside the initiative's, each on its own branch at the skeleton's commit.
  assert.equal(A.dir, path.join(ROOT, "tienda", `${ini.key}--${A.key}`));
  assert.equal(B.dir, path.join(ROOT, "tienda", `${ini.key}--${B.key}`));
  assert.notEqual(A.dir, B.dir);
  assert.equal(git(A.dir, "rev-parse", "--abbrev-ref", "HEAD"), `${INI}--${A.key.toLowerCase()}`);
  assert.equal(git(B.dir, "rev-parse", "--abbrev-ref", "HEAD"), `${INI}--${B.key.toLowerCase()}`);
  assert.deepEqual([git(A.dir, "rev-parse", "HEAD"), git(B.dir, "rev-parse", "HEAD")], [skeleton, skeleton], "both start from the commit they wait on");
  // Both are being built now: each is claimed by its own builder session.
  assert.deepEqual([(await rowOf(A.key)).status, (await rowOf(B.key)).status], ["In progress", "In progress"]);
  // Still steps of an initiative on one branch for everyone who asks (the one photo pass, the close).
  assert.equal((await photosOnce(db, { id: A.id, parentId: "x" } as never))?.branch, INI);

  const headA = write(A.dir, "src/a.ts", "export const a = 1;\n", "A: a");
  const headB1 = write(B.dir, "src/b.ts", "export const b = 1;\n", "B: b");
  const headB = write(B.dir, "src/b2.ts", "export const b2 = 2;\n", "B: b2");
  // While it is built, a step's own changes are read against where it was cut, in its own folder.
  assert.deepEqual(await changedFiles(B.dir, defaultGit, "sandbox", await stepStartOf(db, B.id)), ["src/b.ts", "src/b2.ts"]);

  // A delivers first: nothing was joined since it was cut, so the branch simply moves forward to its commit.
  const outA = (await surface.finish(db, finishInput(A.key, headA, A.branch) as never, A.me as never, finishDeps())) as Json;
  assert.equal(outA.status, "In review");
  assert.equal(tipHere(), headA);
  assert.equal(tipOrigin(), headA, "the initiative's branch on origin has the step (the pull request's head)");
  assert.deepEqual(await eventsOf(A.key, one.STEP_COMMITS_EVENT), [{ from: skeleton, to: headA, branch: INI }]);
  assert.deepEqual((await eventsOf(A.key, one.STEP_INTEGRATED_EVENT)).map((e) => [e.mode, e.own, e.commit, e.onto]), [["forward", headA, headA, skeleton]]);

  // B delivers second: a real merge commit, first parent the branch's tip (A), second parent B's own commit.
  const outB = (await surface.finish(db, finishInput(B.key, headB, B.branch) as never, B.me as never, finishDeps())) as Json;
  assert.equal(outB.status, "In review");
  const merged = tipHere();
  assert.notEqual(merged, headB);
  assert.deepEqual(git(REPO, "rev-list", "--parents", "-n", "1", merged).split(" "), [merged, headA, headB]);
  assert.equal(tipOrigin(), merged);
  assert.equal(git(REPO, "show", `${merged}:src/a.ts`), "export const a = 1;", "A's work is on the branch");
  assert.equal(git(REPO, "show", `${merged}:src/b2.ts`), "export const b2 = 2;", "and B's");
  // B's range is its own commits: from the tip its join found to the merge commit.
  const rangeB = (await one.stepRangeOf(db, B.id))!;
  assert.deepEqual(rangeB, { from: headA, to: merged, branch: INI });
  assert.deepEqual(git(REPO, "diff", "--name-only", `${rangeB.from}..${rangeB.to}`).split("\n"), ["src/b.ts", "src/b2.ts"], "the range's diff is what B changed, not what A did");
  assert.deepEqual(git(REPO, "log", "--format=%s", `${rangeB.from}..${rangeB.to}`).split("\n"), [`Merge ${B.key} into ${INI}`, "B: b2", "B: b"]);
  assert.deepEqual(git(REPO, "log", "--no-merges", "--format=%H", `${rangeB.from}..${rangeB.to}`).split("\n"), [headB, headB1]);
  // The branch's end as Plania records it is the branch's real tip, and the delivery's evidence names the joined commit.
  assert.equal(await one.branchEndOf(db, (await one.oneBranchOf(db, B.id))!.initiativeId), merged);
  assert.equal((await raw.query(`select commit from results where task_id = $1 order by created_at desc limit 1`, [B.id])).rows[0].commit, merged);
  // The quick checks are asked for the joined commit, on the files B's own commits changed.
  const asked = (await raw.query(`select commit, status, items, branch from verifications where task_key = $1`, [B.key])).rows as Json[];
  assert.deepEqual(asked.map((v) => [v.commit, v.branch, v.items.map((i: Json) => i.command)]), [[merged, INI, ["pnpm exec eslint 'src/b.ts' 'src/b2.ts'"]]]);
  // Both steps record the initiative's branch and its one pull request; open_pr from a step's own folder hands that one back.
  for (const s of [A, B]) assert.deepEqual([(await rowOf(s.key)).branch, (await rowOf(s.key)).pr_url], [INI, PR]);
  const calls: string[][] = [];
  const gh = async (args: string[]) => (calls.push(args), args[1] === "list" ? { ok: true, stdout: JSON.stringify([{ url: PR, number: 41, baseRefName: "sandbox" }]), stderr: "" } : { ok: false, stdout: "", stderr: "unexpected" });
  await raw.query(`update tasks set owner = $2::jsonb, lease_until = now() + interval '10 minutes' where key = $1`, [B.key, JSON.stringify(B.me.actor)]);
  const pr = await openPr(db, { project: "tienda", key: B.key, title: "paso B" }, B.me as never, { gh });
  assert.deepEqual([pr.url, pr.head, pr.created], [PR, INI, false]);
  assert.equal(calls.some((c) => c[1] === "create"), false, "no second pull request");
  assert.equal((await rowOf(ini.key)).pr_url, PR);

  // The same commit delivered again is not joined a second time.
  const again = await integrateCommit(defaultGit, { repo: REPO, branch: INI, stepBranch: B.branch, stepKey: B.key, commit: headB });
  assert.deepEqual([again.ok && again.mode, again.ok && again.commit, again.ok && again.onto], ["already", merged, headA]);
  assert.equal(tipHere(), merged);
});

test("PLA-I108-12 #3: a clash at the join is refused inside the builder's finish with the files; the builder merges the initiative's branch into its own, delivers again, and the quick checks run on the joined commit", async () => {
  // The initiative's own folder exists now (a step was built there before): the join must move it too.
  const iniDir = path.join(ROOT, "tienda", ini.key);
  git(REPO, "worktree", "add", "-q", iniDir, INI);
  const base = tipHere();
  await filed("E", 6, [steps.A!.key]);
  await filed("F", 7, [steps.skeleton!.key]);
  const e = await admitted("E");
  const f = await admitted("F");
  assert.deepEqual([e.decision.own, f.decision.own], [true, true]);
  const E = steps.E!;
  const F = steps.F!;
  assert.deepEqual([git(E.dir, "rev-parse", "HEAD"), git(F.dir, "rev-parse", "HEAD")], [base, base], "cut from the initiative's branch as it stands, with A and B in it");
  assert.equal(readFileSync(path.join(E.dir, "src/b2.ts"), "utf8"), "export const b2 = 2;\n");
  // Both change the same line of the same file.
  const headE = write(E.dir, "src/shared.ts", "export const total = 1; // E\n", "E: total");
  const headF = write(F.dir, "src/shared.ts", "export const total = 2; // F\n", "F: total");
  await surface.finish(db, finishInput(E.key, headE, E.branch) as never, E.me as never, finishDeps());
  assert.equal(tipHere(), headE);
  assert.equal(git(iniDir, "rev-parse", "HEAD"), headE, "the initiative's folder moved with its branch");
  assert.equal(readFileSync(path.join(iniDir, "src/shared.ts"), "utf8"), "export const total = 1; // E\n");

  // F's finish is refused: nothing moved, nothing recorded, the step stays with its builder (same session, same run).
  await assert.rejects(
    () => surface.finish(db, finishInput(F.key, headF, F.branch) as never, F.me as never, finishDeps()),
    (err: unknown) => {
      assert.ok(err instanceof ToolError);
      assert.equal(err.code, "STEP_NOT_INTEGRATED");
      const d = err.detail as Json;
      assert.deepEqual([d.reason, d.files, d.branch, d.step_branch], ["conflict", ["src/shared.ts"], INI, F.branch]);
      assert.match(d.hint, new RegExp(`git merge ${INI.replace("/", "\\/")}`));
      return true;
    },
  );
  assert.equal(tipHere(), headE);
  assert.equal(tipOrigin(), headE);
  const held = await rowOf(F.key);
  assert.equal(held.status, "In progress");
  assert.equal(held.owner.session_id, F.me.actor.session_id, "still claimed by the same builder session");
  assert.deepEqual(await eventsOf(F.key, one.STEP_COMMITS_EVENT), []);
  assert.deepEqual(await eventsOf(F.key, one.STEP_INTEGRATED_EVENT), []);
  assert.equal((await raw.query(`select count(*)::int as n from verifications where task_key = $1`, [F.key])).rows[0].n, 0);

  // The builder resolves it in its own folder: merges the initiative's branch in, keeps both, commits.
  assert.throws(() => git(F.dir, "merge", "--no-edit", INI));
  assert.equal(git(F.dir, "diff", "--name-only", "--diff-filter=U"), "src/shared.ts", "git stops on the same file finish named");
  const fixed = write(F.dir, "src/shared.ts", "export const total = 3; // E + F\n", "F: merge the initiative's branch");
  ran.length = 0;
  const out = (await surface.finish(db, finishInput(F.key, fixed, F.branch) as never, F.me as never, finishDeps())) as Json;
  assert.equal(out.status, "In review");
  assert.equal(tipHere(), fixed, "the branch moves forward to the builder's merge");
  assert.equal(tipOrigin(), fixed);
  assert.equal(git(iniDir, "rev-parse", "HEAD"), fixed);
  assert.equal(readFileSync(path.join(iniDir, "src/shared.ts"), "utf8"), "export const total = 3; // E + F\n");
  assert.deepEqual(await one.stepRangeOf(db, F.id), { from: headE, to: fixed, branch: INI });
  // The quick checks run on the result: the lane verifies exactly the joined commit, on a clean checkout of it.
  assert.equal(out.verification?.commit, fixed);
  const sweep = await lane.sweepVerifications(db, new Date(), laneDeps());
  await lane.waitForVerifications();
  assert.ok(sweep.started >= 1, JSON.stringify(sweep));
  const mine = ran.filter((r) => r.command.includes("eslint"));
  assert.ok(mine.some((r) => r.command === "pnpm exec eslint 'src/shared.ts'"), JSON.stringify(ran));
  const where = mine.find((r) => r.command === "pnpm exec eslint 'src/shared.ts'")!.cwd;
  assert.notEqual(where, F.dir, "not in the builder's folder");
  assert.equal(readFileSync(path.join(where, "src/shared.ts"), "utf8"), "export const total = 3; // E + F\n", "the checks saw the joined result");
  const v = (await raw.query(`select status, commit from verifications where task_key = $1 order by created_at desc limit 1`, [F.key])).rows[0];
  assert.deepEqual([v.status, v.commit], ["pass", fixed]);
  assert.ok(existsSync(E.dir) && existsSync(F.dir));
});

test("PLA-I108-12: a join puts aside what is uncommitted in the initiative's folder instead of failing or deleting it, and a branch that cannot be read is said plainly", async () => {
  const iniDir = path.join(ROOT, "tienda", ini.key);
  const tip = tipHere();
  const side = path.join(scratch, "side");
  git(REPO, "worktree", "add", "-q", "-b", `${INI}--side`, side, INI);
  const own = write(side, "src/a.ts", "export const a = 9;\n", "side: a");
  writeFileSync(path.join(iniDir, "src/a.ts"), "left behind\n");
  const joined = await integrateCommit(defaultGit, { repo: REPO, branch: INI, stepBranch: `${INI}--side`, stepKey: "TND-9", commit: own });
  assert.deepEqual([joined.ok && joined.mode, joined.ok && joined.stashed, joined.ok && joined.onto], ["forward", true, tip]);
  assert.equal(readFileSync(path.join(iniDir, "src/a.ts"), "utf8"), "export const a = 9;\n");
  assert.match(git(iniDir, "stash", "list"), /put aside to join TND-9/);
  const none = await integrateCommit(defaultGit, { repo: REPO, branch: "plania/nope", stepBranch: `${INI}--side`, stepKey: "TND-9", commit: own });
  assert.deepEqual([none.ok, !none.ok && none.reason], [false, "no_branch"]);
  const lost = await integrateCommit(defaultGit, { repo: REPO, branch: INI, stepBranch: "plania/never", stepKey: "TND-9", commit: "f".repeat(40) });
  assert.deepEqual([lost.ok, !lost.ok && lost.reason], [false, "no_commit"]);
});

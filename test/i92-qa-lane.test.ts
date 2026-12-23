// PLA-I92-2: the QA lane never ends silently. On a project with no QA seat (checks only) a lane wrote verify.started and
// then nothing; the screen said «QA no pudo terminar». A lane that ends in error now writes qa.error with its reason and
// the step, the card shows that reason, and the server log has a [qa] line at each lane start and end.
// PLA-I92-1: a step that fails because the checkout vanished (`spawn /bin/sh ENOENT`) ends the lane as a missing folder.
// PLA-I92-12: one run of the checks per commit: when finish recorded a full passing verify.local on the lane's commit,
// the lane does not run the list again; a moved head, a skipped, failed or flaky finish verify runs it as before.
// PLA-I99-5: no lane that cannot decide anything. A delivery whose PR landed gets no lane and a lane whose delivery left
// In review is closed without a word on the step; with no QA seat, finish's passing run on the same clean commit is
// recorded and no lane opens; a lane with no working copy is the machine's failure and tries again later.
// Every process is fake (git, the verify commands); throwaway DB; nothing reaches a real repo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const qa = await import("../src/runner/qa.js");
const { worktreePathFor } = await import("../src/runner/worktree.js");
const { projectEtapas, etapaOf } = await import("../src/api/etapa.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i92-qa-"));
const ROOT = path.join(scratch, "worktrees");
const REPO = path.join(scratch, "repo");
const A = { actor: { agent: "test-agent", session_id: "s-i92-qa" } };
const SHA1 = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHA0 = "0f0e0d0c0b0a09080706050403020100ffeeddcc";

const repo = { head: SHA1, branch: "plania/zig-1" };
const git = async (args: string[]) => {
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: `${repo.branch}\n`, stderr: "" };
  if (args[0] === "rev-parse" && args[1] === "HEAD") return { code: 0, stdout: `${repo.head}\n`, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let onExec: (command: string, cwd: string) => { code: number | null; stdout: string; stderr: string } = () => ({ code: 0, stdout: "", stderr: "" });
const execCalls: string[] = [];
const exec = async (command: string, opts: { cwd: string }) => (execCalls.push(command), onExec(command, opts.cwd));
const qaDeps = () => ({ exec, git, env: { HOME: scratch, PATH: "/usr/bin:/bin" }, appEnv: () => new Map<string, string>(), load: () => 0, worktreeRoot: ROOT, freePort: async () => 4455 }) as never;
const zid = async () => (await raw.query(`select id from projects where slug = 'zigzag'`)).rows[0].id as string;
const lane = async (key: string) => (await raw.query(`select * from qa_lanes where task_key = $1 order by created_at desc limit 1`, [key])).rows[0];
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
// minutes: how far ahead of now the sweep's clock is (PLA-I99-5: a lane the machine failed waits before its next try).
async function tick(minutes = 0) {
  await qa.sweepQa(db, new Date(Date.now() + minutes * 60_000), qaDeps());
  await qa.waitForQa();
}

let prNumber = 40;
// A delivery: the ticket In review with its PR at head; its checkout folder exists.
async function deliver(title: string, head: string): Promise<string> {
  const key = ((await writes.createTask(db, { project: "zigzag", title, scope: "s", checks: ["c"], work_type: "code", status: "Ready" } as never, A)) as Json).key as string;
  const url = `https://github.com/o/zigzag/pull/${++prNumber}`;
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), pr_url = $2, branch = $3 where key = $1`, [key, url, `plania/${key.toLowerCase()}`]);
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, task_id, state, head_sha, head_branch, base_branch, ci_state)
     values ($1, 'o/zigzag', $2, $3, (select id from tasks where key = $4), 'open', $5, $6, 'sandbox', 'none')`,
    [await zid(), prNumber, url, key, head, `plania/${key.toLowerCase()}`],
  );
  repo.head = head;
  repo.branch = `plania/${key.toLowerCase()}`;
  mkdirSync(worktreePathFor(ROOT, "zigzag", key), { recursive: true });
  return key;
}
// What finish writes after a full passing run of the list (src/mcp/agent-surface.ts).
async function finishVerified(key: string, type: "verify.local" | "verify.failed", payload: Json): Promise<void> {
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, (select id from tasks where key = $2), $2, $3, $4, $5)`, [
    await zid(),
    key,
    type,
    JSON.stringify({ agent: "taller", session_id: "s" }),
    JSON.stringify(payload),
  ]);
}
const passed = (head: string, extra: Json = {}) => ({ duration_s: 300, checks: [{ name: "types", duration_s: 40 }, { name: "test", duration_s: 260 }], head, clean: true, commands: ["tsc", "pnpm test"], ...extra });

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  mkdirSync(REPO, { recursive: true });
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { qa: { verify: [{ name: "types", command: "tsc" }, { name: "test", command: "pnpm test" }] } } } as never, A);
  await raw.query(`update projects set settings = settings || $2::jsonb where slug = $1`, ["zigzag", JSON.stringify({ local: { repo_path: REPO } })]);
  await raw.query(`update projects set runs_paused = false where slug = 'zigzag'`);
  await raw.query(`update runner_settings set company_paused = false`);
  assert.equal(await qa.qaAgentOf(db, await findProject(db, "zigzag")), null, "no QA seat: a checks-only lane");
});
beforeEach(async () => {
  await qa.waitForQa();
  qa.resetQaForTests();
  await raw.query(`update qa_lanes set status = 'error', hold = 'closed between tests', ended_at = now() where status in ('queued', 'checking', 'reviewing')`);
  execCalls.length = 0;
  onExec = () => ({ code: 0, stdout: "", stderr: "" });
});
after(async () => {
  await qa.waitForQa();
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("PLA-I92-2 #1 #3: a lane that ends in error writes qa.error with its reason and step, the card shows the reason, and the log has [qa] start and end lines", async () => {
  const key = await deliver("Entrega cuya carpeta desaparece", SHA1);
  const wt = worktreePathFor(ROOT, "zigzag", key);
  // PLA-I92-1: «test» starts after the folder was removed under it.
  onExec = (command) => {
    if (command !== "pnpm test") return { code: 0, stdout: "", stderr: "" };
    rmSync(wt, { recursive: true, force: true });
    return { code: null, stdout: "", stderr: "spawn /bin/sh ENOENT" };
  };
  const logged: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  let l: Json;
  try {
    await tick();
    // PLA-I99-5: a folder that vanished is the machine's failure: the lane waits to try again and the step hears nothing.
    l = await lane(key);
    assert.deepEqual([l.status, l.hold], ["queued", "La carpeta de trabajo ya no existe"]);
    assert.deepEqual(await eventsOf(key, "qa.error"), []);
    // Three more tries, 2, 10 and 30 minutes after each failure; one that comes too early does not start.
    await tick(1);
    assert.equal((await eventsOf(key, "qa.retry")).length, 1, "not yet");
    for (const minutes of [3, 15, 50]) await tick(minutes);
  } finally {
    console.log = log;
  }
  assert.deepEqual((await eventsOf(key, "qa.retry")).map((e) => [e.n, e.step, e.machine]), [[1, "verify", true], [2, "verify", true], [3, "verify", true]]);
  l = await lane(key);
  assert.equal(l.status, "error");
  assert.equal(l.hold, "La carpeta de trabajo ya no existe", "a missing folder, not a failing check");
  assert.equal(l.returned, false, "not sent back to Taller");
  const errors = await eventsOf(key, "qa.error");
  assert.equal(errors.length, 1, "said once, after the last try");
  const ev = errors[0];
  assert.deepEqual([ev!.step, ev!.reason, ev!.lane_id, ev!.commit, ev!.machine, ev!.tries], ["verify", "La carpeta de trabajo ya no existe", l.id, SHA1, true, 4]);
  assert.ok(logged.some((x) => x.startsWith(`[qa] lane start ${key}`) && x.includes("(checks only)")), logged.join("\n"));
  assert.ok(logged.some((x) => x.startsWith(`[qa] lane end ${key} error at verify: La carpeta de trabajo ya no existe`)), logged.join("\n"));

  // The delivery card (the board's stage line) says why, in plain Spanish.
  const card = (await projectEtapas(db, await findProject(db, "zigzag"))).byTicket.get(key)!;
  assert.equal(card.etapa.etapa, "te_toca");
  assert.equal(card.etapa.reason, "QA no pudo terminar (La carpeta de trabajo ya no existe): revísala tú.");
  assert.doesNotMatch(card.etapa.reason!, /ENOENT|[A-Z]{2,}-\d/);
});

test("PLA-I99-5 #3: a missing working copy is the machine's failure: the lane tries again later and writes no qa.error on the step", async () => {
  const key = await deliver("Entrega sin copia", SHA1);
  rmSync(worktreePathFor(ROOT, "zigzag", key), { recursive: true, force: true });
  rmSync(REPO, { recursive: true, force: true });
  try {
    await tick();
    const [retry] = await eventsOf(key, "qa.retry");
    assert.deepEqual([retry!.step, retry!.reason, retry!.n, retry!.machine], ["worktree", "Sin copia de trabajo (no repo)", 1, true]);
    const l = await lane(key);
    assert.deepEqual([l.status, l.hold, l.ended_at], ["queued", "Sin copia de trabajo (no repo)", null]);
    // The step is not the owner's to review by hand: the lane is still coming.
    const card = (await projectEtapas(db, await findProject(db, "zigzag"))).byTicket.get(key)!;
    assert.doesNotMatch(card.etapa.reason ?? "", /QA no pudo terminar/);
    // Too early: nothing starts. Two minutes later it tries again, fails again, and waits ten.
    await tick(1);
    assert.equal((await eventsOf(key, "qa.retry")).length, 1);
    await tick(3);
    assert.deepEqual((await eventsOf(key, "qa.retry")).map((e) => e.n), [1, 2]);
    await tick(5);
    assert.equal((await eventsOf(key, "qa.retry")).length, 2, "ten minutes, not two, after the second failure");
  } finally {
    mkdirSync(REPO, { recursive: true });
  }
  // The repo is back: the next try runs the list and the lane concludes like any other.
  mkdirSync(worktreePathFor(ROOT, "zigzag", key), { recursive: true });
  await tick(15);
  assert.deepEqual(execCalls, ["tsc", "pnpm test"]);
  assert.equal((await lane(key)).hold, null);
  await tick(15);
  assert.equal((await lane(key)).status, "pass");
  assert.deepEqual(await eventsOf(key, "qa.error"), [], "never a qa.error on the step");
});

test("PLA-I99-5 #3: a working copy that cannot reach the PR's commit is tried again too, never a qa.error at once", async () => {
  const key = await deliver("Entrega con la copia atrasada", SHA1);
  // The checkout stays on an older commit than the PR's head (the fetch did not land).
  repo.head = SHA0;
  await tick();
  const [retry] = await eventsOf(key, "qa.retry");
  assert.deepEqual([retry!.step, retry!.reason], ["commit", "La copia de trabajo no llega al commit del PR (a1b2c3d)"]);
  assert.equal((await lane(key)).status, "queued");
  assert.deepEqual(await eventsOf(key, "qa.error"), []);
  repo.head = SHA1;
  await tick(3);
  assert.deepEqual(execCalls, ["tsc", "pnpm test"]);
  assert.deepEqual(await eventsOf(key, "qa.error"), []);
  await tick(3);
});

test("PLA-I99-5 #1: no lane opens for a delivery whose PR already merged, and a lane whose delivery left In review before its turn closes without a qa.error", async () => {
  // Accepted: the PR merged and the poller has not moved the ticket yet.
  const merged = await deliver("Entrega ya aceptada", SHA1);
  await raw.query(`update pull_requests set state = 'merged', merged_at = now() where task_id = (select id from tasks where key = $1)`, [merged]);
  await tick();
  assert.equal(await lane(merged), undefined, "no lane");
  assert.deepEqual(execCalls, []);

  // A lane waits its turn (the project is paused); meanwhile the delivery is accepted and merged.
  await raw.query(`update projects set runs_paused = true where slug = 'zigzag'`);
  const left = await deliver("Entrega que se integra mientras espera", SHA1);
  const landed = await deliver("Entrega con el PR integrado mientras espera", SHA1);
  await tick();
  assert.deepEqual([(await lane(left)).status, (await lane(landed)).status], ["queued", "queued"]);
  await raw.query(`update tasks set status = 'Merged', status_changed_at = now() where key = $1`, [left]);
  await raw.query(`update pull_requests set state = 'merged', merged_at = now() where task_id = (select id from tasks where key = $1)`, [landed]);
  await raw.query(`update projects set runs_paused = false where slug = 'zigzag'`);
  await tick();
  const [a, b] = [await lane(left), await lane(landed)];
  assert.deepEqual([a.status, a.hold], ["error", "La entrega ya no está en revisión (Merged)"]);
  assert.deepEqual([b.status, b.hold], ["error", "El PR de la entrega ya se integró o se cerró"]);
  assert.ok(a.ended_at && b.ended_at);
  for (const key of [left, landed]) {
    assert.deepEqual(await eventsOf(key, "qa.error"), [], `${key}: nothing on the step`);
    assert.deepEqual(await eventsOf(key, "verify.started"), [], `${key}: never started`);
  }
  assert.deepEqual(execCalls, [], "no check ran");
  // And no new lane on the next tick for the one still In review.
  await tick();
  assert.equal((await raw.query(`select count(*)::int as n from qa_lanes where task_key = $1`, [landed])).rows[0].n, 1);
});

test("PLA-I92-2: the pure card says why a lane in error stopped, and keeps the old line when there is no reason", async () => {
  const now = new Date();
  const facts = (hold: string | null) =>
    ({
      status: "In review",
      statusChangedAt: now,
      owner: null,
      lease: null,
      run: null,
      qa: { applies: true, lane: { status: "error", returned: false, attempt: 1, commit: SHA1, createdAt: now, startedAt: now, endedAt: now, hold } },
      pr: { state: "open", ci: "success", head: SHA1, mergedAt: null },
      waitsOn: [],
      held: null,
      blockedNote: null,
      delivery: null,
    }) as never;
  assert.equal(etapaOf(facts(null), now)!.reason, "QA no pudo terminar: revísala tú.");
  assert.equal(etapaOf(facts("Sin copia de trabajo (no repo)"), now)!.reason, "QA no pudo terminar (Sin copia de trabajo (no repo)): revísala tú.");
});

test("PLA-I99-5 #2: with no QA seat and finish passed on the same clean commit, the reuse is recorded on the step and no lane starts", async () => {
  const key = await deliver("Entrega ya comprobada, sin carril", SHA1);
  await finishVerified(key, "verify.local", passed(SHA1));
  await tick();
  assert.equal(await lane(key), undefined, "no lane row");
  assert.deepEqual(execCalls, [], "nothing ran: no install, no list");
  assert.deepEqual(await eventsOf(key, "verify.started"), []);
  const reused = await eventsOf(key, "verify.reused");
  assert.equal(reused.length, 1);
  assert.deepEqual([reused[0]!.text, reused[0]!.commit, reused[0]!.lane_id], ["comprobaciones de la entrega reutilizadas (commit a1b2c3d)", SHA1, null]);
  assert.deepEqual((await eventsOf(key, "verify.done")).map((e) => [e.pass, e.checks_only, e.reused]), [[true, true, true]]);
  // Recorded once, however many sweeps pass.
  await tick();
  await tick();
  assert.equal((await eventsOf(key, "verify.reused")).length, 1);
  assert.equal(await lane(key), undefined);
  // A new commit that finish did not check gets its lane.
  await raw.query(`update pull_requests set head_sha = $2 where task_id = (select id from tasks where key = $1)`, [key, SHA0]);
  repo.head = SHA0;
  await tick();
  assert.deepEqual(execCalls, ["tsc", "pnpm test"]);
  assert.equal((await lane(key)).commit, SHA0);
  await tick();
});

test("PLA-I92-12 #1: a lane on a commit whose finish ran the full list and passed skips the list and records the reuse", async () => {
  const key = await deliver("Entrega ya comprobada", SHA1);
  await finishVerified(key, "verify.local", passed(SHA1));
  // PLA-I99-5: the PR's head is not known yet (the poller has not seen the push), so the lane opens and finds the
  // commit in its own checkout; with the head known and no QA seat no lane opens at all (the test above).
  await raw.query(`update pull_requests set head_sha = null where task_id = (select id from tasks where key = $1)`, [key]);
  await tick();
  assert.deepEqual(execCalls, [], "the list did not run a third time");
  let l = await lane(key);
  assert.equal(l.status, "reviewing");
  assert.deepEqual(
    l.verify.map((v: Json) => [v.name, v.ok, v.reused]),
    [
      ["types", true, true],
      ["test", true, true],
    ],
  );
  const [reused] = await eventsOf(key, "verify.reused");
  assert.equal(reused!.text, "comprobaciones de la entrega reutilizadas (commit a1b2c3d)");
  assert.equal(reused!.commit, SHA1);
  // Checks only: the next tick decides on the reused checks.
  await tick();
  l = await lane(key);
  assert.equal(l.status, "pass");
  const cite = (await raw.query(`select cite from results where task_id = (select id from tasks where key = $1) and kind = 'test' order by created_at desc limit 1`, [key])).rows[0].cite as string;
  assert.match(cite, /^QA · comprobaciones de la entrega reutilizadas \(commit a1b2c3d\) · types ok · test ok$/);
  assert.equal((await eventsOf(key, "verify.done"))[0]!.reused, true);
});

test("PLA-I92-12 #2: a moved head, a skipped, failed or flaky finish verify, a list that grew, or a run on a dirty worktree makes the lane run the list", async () => {
  const cases: { title: string; setup: (key: string) => Promise<void> }[] = [
    { title: "Cabeza movida", setup: (k) => finishVerified(k, "verify.local", passed(SHA0)) },
    { title: "Sin verify en finish", setup: async () => undefined },
    { title: "Finish falló después", setup: async (k) => (await finishVerified(k, "verify.local", passed(SHA1)), await finishVerified(k, "verify.failed", { name: "test", command: "pnpm test", head: SHA1 })) },
    { title: "Pasó inestable", setup: (k) => finishVerified(k, "verify.local", passed(SHA1, { checks: [{ name: "types", duration_s: 1 }, { name: "test", duration_s: 9, flaky: true }] })) },
    { title: "Lista parcial", setup: (k) => finishVerified(k, "verify.local", passed(SHA1, { commands: ["tsc"] })) },
    { title: "Verify de antes de I92", setup: (k) => finishVerified(k, "verify.local", { duration_s: 3, checks: [{ name: "types", duration_s: 1 }] }) },
    // PLA-I92-12 (review): checks that ran on uncommitted edits, or an event from before the clean flag, are not reused.
    { title: "Árbol con cambios", setup: (k) => finishVerified(k, "verify.local", passed(SHA1, { clean: false })) },
    { title: "Sin bandera de limpio", setup: (k) => finishVerified(k, "verify.local", { duration_s: 300, checks: [{ name: "types", duration_s: 40 }, { name: "test", duration_s: 260 }], head: SHA1, commands: ["tsc", "pnpm test"] }) },
  ];
  for (const c of cases) {
    execCalls.length = 0;
    const key = await deliver(c.title, SHA1);
    await c.setup(key);
    await tick();
    assert.deepEqual(execCalls, ["tsc", "pnpm test"], c.title);
    assert.deepEqual(await eventsOf(key, "verify.reused"), [], c.title);
    assert.ok((await lane(key)).verify.every((v: Json) => !v.reused), c.title);
    await tick();
  }
});

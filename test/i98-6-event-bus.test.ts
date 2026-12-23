// PLA-I98-6: three events were written with a bare insert, so the bus (live screens) and the loop never heard them until
// some other write came by: a refused finish's verify.failed (the «Entregar así» card reads it), «Hacerlo ya»'s
// order.now, and the module review marker. They now go through writeTx (recordEvent).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { bus } = await import("../src/events.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { markOrderNow, ORDER_NOW_EVENT } = await import("../src/mcp/proposals.js");
const { sweepModuleReviews, MODULE_REVIEW } = await import("../src/api/module-review.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-i98-6-"));
const me = { actor: { agent: "taller", session_id: "s-i98-6" } };
const REPO = "o/micasa";
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true`);
  pid = (await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'micasa' returning id`, [JSON.stringify({ github: { repo: REPO }, qa: { verify: [{ name: "test", command: "jest" }], verify_on_finish: true } })])).rows[0].id;
  // tienda keeps the default review mode (por_modulo).
  await raw.query(`insert into projects (slug, title, key_prefix, runs_paused, settings) values ('tienda','Tienda','TND', true, '{}')`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

// Every bus message for this ticket while fn runs, each with what `look` read at the moment it arrived.
async function heard<T>(key: string, look: () => Promise<T>, fn: () => Promise<unknown>): Promise<T[]> {
  const seen: Promise<T>[] = [];
  const off = bus.subscribe((e) => {
    if (e.type === "task" && e.key === key) seen.push(look());
  });
  try {
    await fn();
  } finally {
    off();
  }
  return Promise.all(seen);
}
const countOf = async (key: string, type: string) => (await raw.query(`select count(*)::int as n from events where task_key = $1 and type = $2`, [key, type])).rows[0].n as number;

test("a refused finish's verify.failed reaches the bus, and the «Entregar así» card is there when the screen hears it", async () => {
  const dir = path.join(scratch, "ws");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "README.md"), "x");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
  const head = git("rev-parse", "HEAD");

  const key = ((await writes.createTask(db, { project: "micasa", title: "Quitar el flujo viejo", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me)) as { key: string }).key;
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: dir, branch: "plania/x" } }, me as never);
  const tid = (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id;
  const url = `https://github.com/${REPO}/pull/41`;
  // A green PR at this commit: the card needs only the refusal. Green CI on GitHub would read a local failure as flaky
  // and retry (PLA-200); the exec below fails every attempt, so it still refuses.
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, head_sha, head_branch, base_branch, ci_state, gh_updated_at) values ($1, $2, 41, $3, 'pr', $4, 'open', $5, 'plania/x', 'sandbox', 'success', now())`,
    [pid, REPO, url, tid, head],
  );
  const p = await findProject(db, "micasa");
  assert.equal((await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota, undefined, "no refusal yet: no card");

  const failing = async (command: string) => (command === "jest" ? { code: 1, stdout: "● Agenda › muestra la cita\n1 failing", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  const input = { project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: url, branch: "plania/x" };
  const cards = await heard(
    key,
    async () => (await projectEtapas(db, p)).byTicket.get(key)?.entrega_rota,
    () => assert.rejects(surface.finish(db, input as never, me as never, { exec: failing, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/),
  );
  assert.equal(await countOf(key, "verify.failed"), 1, "the record persists though the finish was refused");
  assert.equal(cards.length, 1, "the refusal is the one write the bus carried");
  assert.deepEqual([cards[0]?.check, cards[0]?.line, cards[0]?.pr], ["test", "1 failing", url], "the card's data is there when the screen hears it, with no other write");
});

test("«Hacerlo ya»'s order.now reaches the bus", async () => {
  const key = ((await writes.createTask(db, { project: "micasa", title: "Pedido urgente", scope: "s", checks: ["c"] } as never, me)) as { key: string }).key;
  const marks = await heard(key, () => countOf(key, ORDER_NOW_EVENT), () => markOrderNow(db, "micasa", key));
  assert.deepEqual(marks, [1], "one bus message, after the mark committed");
});

test("the module review marker reaches the bus", async () => {
  const po = { actor: { agent: "po-tienda", session_id: "po-1" } };
  const i = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Agenda" } as never, po)) as { key: string }).key;
  const s = ((await writes.createTask(db, { project: "tienda", title: "Agenda paso 1", parent_key: i, phase: 1, scope: "s", checks: ["c"] } as never, po)) as { key: string }).key;
  await raw.query("update tasks set status = 'Active' where key = $1", [i]);
  await raw.query("update tasks set status = 'Merged', status_changed_at = now() where key = $1", [s]);
  const [t] = (await raw.query(`select id, project_id from tasks where key = $1`, [s])).rows;
  await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, 'pr.merged', $4, '{"by":"auto","number":1}')`, [t.project_id, t.id, s, JSON.stringify(po.actor)]);

  const marks = await heard(i, () => countOf(i, MODULE_REVIEW), async () => assert.deepEqual(await sweepModuleReviews(db), [i]));
  // The question goes first (its own write), then the marker: the last message for the initiative comes after the marker.
  assert.ok(marks.length >= 2, `the question and the marker both reach the bus (heard ${marks.length})`);
  assert.equal(marks.at(-1), 1, "the last message for the initiative came once the marker was committed");
});

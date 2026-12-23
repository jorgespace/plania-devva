// PLA-201: a refused finish is kept on the step (verify.failed, with its commit); a step whose PR is open and green at
// that commit reads entrega_rota on the board, and «Entregar así» turns it into a delivery with a merge action.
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
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { entregarPr, entregaRotaOf, lineOf } = await import("../src/api/entrega-rota.js");
const { actionsFor } = await import("../src/runner/threads.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-201-"));
const me = { actor: { agent: "taller", session_id: "s-201" } };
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
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("the rule: open step, open green PR, refused finish on that PR's head", () => {
  const at = new Date("2026-11-30T01:05:00Z");
  const pr = { state: "open", ci: "success", head: "abc", url: "https://github.com/o/a/pull/3" };
  const failed = { name: "test", tail: "x\nFAIL src/a.test.ts (MIC-12)\n2 failing", head: "abc", at };
  assert.deepEqual(entregaRotaOf({ status: "In progress" }, pr, failed), { check: "test", line: "2 failing", at: at.toISOString(), pr: pr.url });
  assert.ok(entregaRotaOf({ status: "Needs owner" }, pr, failed));
  assert.equal(entregaRotaOf({ status: "In review" }, pr, failed), null, "a delivered step has its own card");
  assert.equal(entregaRotaOf({ status: "In progress" }, { ...pr, ci: "failure" }, failed), null);
  assert.equal(entregaRotaOf({ status: "In progress" }, { ...pr, head: "newer" }, failed), null, "a refusal on an older commit says nothing now");
  assert.equal(lineOf("FAIL src/a.test.ts (MIC-12)"), "FAIL src/a.test.ts ()", "no ticket keys");
});

test("a refused finish marks the step; «Entregar así» makes it a delivery the owner can merge", async () => {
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
  // CI red on GitHub too, so the local failure is not taken for flaky (PLA-200): a plain refusal.
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, head_sha, head_branch, base_branch, ci_state, gh_updated_at) values ($1, $2, 41, $3, 'pr', $4, 'open', $5, 'plania/x', 'sandbox', 'failure', now())`,
    [pid, REPO, url, tid, head],
  );
  const failing = async (command: string) => (command === "jest" ? { code: 1, stdout: "● Agenda › muestra la cita\n1 failing", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  const input = { project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: url, branch: "plania/x" };
  await assert.rejects(surface.finish(db, input as never, me as never, { exec: failing, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/);
  const ev = (await raw.query(`select payload from events where task_id = $1 and type = 'verify.failed'`, [tid])).rows;
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].payload.name, ev[0].payload.head], ["test", head]);

  const p = await findProject(db, "micasa");
  assert.equal((await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota, undefined, "CI red: nothing to offer");
  await raw.query(`update pull_requests set ci_state = 'success' where number = 41`);
  const rota = (await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota!;
  assert.deepEqual([rota.check, rota.line, rota.pr], ["test", "1 failing", url]);

  // The run asked the owner what to do; delivering answers it.
  await raw.query(`insert into questions (project_id, task_id, question, asked_by, status_before) values ($1, $2, '¿La cierro a mano?', '{"agent":"taller","session_id":"s-201"}', 'In progress')`, [pid, tid]);
  await raw.query(`update tasks set status = 'Needs owner' where id = $1`, [tid]);
  const out = await entregarPr(db, "micasa", key);
  assert.deepEqual(out, { delivered: true, key });
  const t = (await raw.query(`select status, owner, pr_url from tasks where id = $1`, [tid])).rows[0];
  assert.deepEqual([t.status, t.owner, t.pr_url], ["In review", null, url]);
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1 and answered_at is null`, [tid])).rows[0].n, 0);
  const waived = (await raw.query(`select waive_reason from checks where task_id = $1`, [tid])).rows;
  assert.ok(waived.length > 0 && waived.every((c: { waive_reason: string | null }) => /revisión local «test» en rojo/.test(c.waive_reason ?? "")), "open checks waived with the owner's reason, so Aceptar is not held");
  const msg = (await raw.query(`select * from thread_messages where links::text like $1 order by at desc limit 1`, [`%${key}%`])).rows[0];
  assert.match(msg.body, /la revisión local «test» no pasó/);
  assert.doesNotMatch(msg.body, new RegExp(key), "no ticket key in the words");
  const actions = await actionsFor(db, { id: msg.id, authorAgent: msg.author_agent, links: msg.links, questionId: null, actionState: null } as never, pid);
  assert.deepEqual(actions, ["fusionar", "cambios"], "the usual merge path");
  assert.equal((await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota, undefined, "delivered: the card is the delivery's now");

  // Twice is refused: nothing left to deliver.
  assert.equal(((await entregarPr(db, "micasa", key)) as { error: string }).error, "ENTREGA_NO_APLICA");
});

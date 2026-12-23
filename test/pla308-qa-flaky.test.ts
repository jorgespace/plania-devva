// PLA-308: QA failed a delivery twice on the same commit, on something different each time (the build once, one test
// that timed out the next), while the builder's own run and CI passed it, and the card locked Aceptar with «La última
// prueba falló». Failures that differ across attempts on one commit are the machine's: counted as flaky (passed), said
// so on the card, and they do not hold Aceptar. Test DB only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const qa = await import("../src/runner/qa.js");
const { evidenceRow, failuresHold } = await import("../src/api/company-decisions.js");
// The screen's pure part, loaded by URL so the server's type-check does not take in the screen's files.
type Item = import("../src/db/schema.js").QaVerifyItem;

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
});
after(async () => {
  await raw.end();
});

const step = (name: string, ok: boolean, over: Partial<Item> = {}): Item => ({ name, command: name, exit_code: ok ? 0 : 1, ok, pass: null, fail: null, duration_s: 1, tail: "", ...over });
const JEST_A = "  ● LoginForm › returns to a safe path\n\nTests: 1 failed, 2788 passed";
const JEST_B = "  ● ClientList › result count › reads «1 resultado»\n\nTests: 1 failed, 2788 passed";

test("PLA-308: failures differ when other steps failed or the same step failed on other tests; the same failure twice does not", () => {
  const buildFailed = [step("test", true, { pass: 2789, fail: 0 }), step("build", false)];
  const testFailed = [step("test", false, { pass: 2788, fail: 1, tail: JEST_A }), step("build", true)];
  assert.equal(qa.failuresDiffer(buildFailed, testFailed), true, "the build once, a test the next time");
  assert.equal(qa.failuresDiffer(testFailed, [step("test", false, { pass: 2788, fail: 1, tail: JEST_B }), step("build", true)]), true, "another test");
  assert.equal(qa.failuresDiffer(testFailed, testFailed), false, "the same test failing twice points at the change");
  assert.equal(qa.failuresDiffer(testFailed, [step("test", true)]), false, "a lane that passed is no comparison");
});

test("PLA-308: a flaky step counts as passed in QA's numbers and the summary says it was the machine", () => {
  const verify = [step("test", true, { pass: 2788, fail: 1, flaky: true, across: true, tail: JEST_A }), step("build", true)];
  assert.deepEqual(qa.testsOf(verify), { pass: 2789, total: 2789 });
  const cite = qa.qaSummary({ pass: true, attempt: 2, verify, review: null, checksOnly: true, checklist: { ok: 0, total: 0 }, captures: 14 }, "es");
  assert.match(cite, /^QA pasa \(intento 2\) · pruebas 2789 de 2789 · fue la máquina, no el cambio/);
  // The verify row QA writes from those numbers no longer holds Aceptar; a real failure still does.
  const rows = [
    { verdict: "pass", kind: "verify", commit: "57c7fae", counts: { pass: 2789, fail: 0 } },
    { verdict: "pass", kind: "test", commit: "57c7fae", counts: { pass: 2789, fail: 0 } },
  ];
  assert.equal(failuresHold(rows, evidenceRow(rows)), false);
  const red = [{ verdict: "fail", kind: "verify", commit: "57c7fae", counts: { pass: 2788, fail: 1 } }];
  assert.equal(failuresHold(red, evidenceRow(red)), true);
});

test("PLA-308: flaky across lanes needs CI green, the builder's own pass on the commit, and an earlier lane that failed differently", async () => {
  const actor = { agent: "t", session_id: "pla308", machine: "ci" };
  const t = await writes.createTask(db, { project: "zigzag", title: "Conteos en Equipo", scope: "s", checks: ["ok"] } as never, { actor } as never);
  const [row] = (await raw.query(`select * from tasks where key = $1`, [t.key])).rows;
  const HEAD = "57c7fae9c2e97d03c2a0c057c365b13127afbd5d";
  const now = [step("test", false, { pass: 2788, fail: 1, tail: JEST_A }), step("build", true)];
  const lane = async (verify: Item[], commit = HEAD, status = "fail") =>
    (await raw.query(`insert into qa_lanes (project_id, task_id, task_key, commit, status, verify, attempt) values ($1, $2, $3, $4, $5, $6::jsonb, 1) returning *`, [row.project_id, row.id, t.key, commit, status, JSON.stringify(verify)])).rows[0];
  const result = (verdict: string, kind: string, commit: string, agent: string) =>
    raw.query(`insert into results (task_id, kind, verdict, cite, commit, actor) values ($1, $2, $3, 'x', $4, $5::jsonb)`, [row.id, kind, verdict, commit, JSON.stringify({ agent, session_id: "x" })]);
  const current = { ...(await lane([], HEAD, "checking")), commit: HEAD } as never;
  const flaky = (ci = true) => qa.flakyAcrossLanes(db, current, row, HEAD, now, ci);

  await lane([step("test", true, { pass: 2789, fail: 0 }), step("build", false)]);
  assert.equal(await flaky(), false, "no pass of the builder's on this commit yet");
  await result("pass", "test", HEAD.slice(0, 7), "qa");
  assert.equal(await flaky(), false, "QA's own pass is not the builder's");
  await result("pass", "test", HEAD.slice(0, 7), "plania-runner");
  assert.equal(await flaky(false), false, "CI not green");
  assert.equal(await flaky(), true, "the build once, a test now, with the builder and CI green: the machine");

  const other = await writes.createTask(db, { project: "zigzag", title: "Mismo fallo dos veces", scope: "s", checks: ["ok"] } as never, { actor } as never);
  const [row2] = (await raw.query(`select * from tasks where key = $1`, [other.key])).rows;
  await raw.query(`insert into results (task_id, kind, verdict, cite, commit, actor) values ($1, 'test', 'pass', 'x', $2, '{"agent":"plania-runner","session_id":"x"}'::jsonb)`, [row2.id, HEAD]);
  await raw.query(`insert into qa_lanes (project_id, task_id, task_key, commit, status, verify, attempt) values ($1, $2, $3, $4, 'fail', $5::jsonb, 1)`, [row2.project_id, row2.id, other.key, HEAD, JSON.stringify(now)]);
  const cur2 = (await raw.query(`insert into qa_lanes (project_id, task_id, task_key, commit, status, verify, attempt) values ($1, $2, $3, $4, 'checking', '[]'::jsonb, 2) returning *`, [row2.project_id, row2.id, other.key, HEAD])).rows[0];
  assert.equal(await qa.flakyAcrossLanes(db, cur2, row2, HEAD, now, true), false, "the same failure twice is the change's");
  await raw.query(`insert into qa_lanes (project_id, task_id, task_key, commit, status, verify, attempt) values ($1, $2, $3, $4, 'fail', $5::jsonb, 1)`, [row2.project_id, row2.id, other.key, "0".repeat(40), JSON.stringify([step("build", false)])]);
  assert.equal(await qa.flakyAcrossLanes(db, cur2, row2, HEAD, now, true), false, "a different failure on another commit does not count");
});


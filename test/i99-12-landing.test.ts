// PLA-I99-12 (ADR 0022): the one pull request of an initiative built on one branch lands after its close. gh and
// GitHub's API are fakes (releaseGh.run, the poller's fetch); no real GitHub, no real git.
//   1. one merge moves every step to Merged, and the release moves them to Released (the poller, injected fetch);
//   2. nothing lands above the project's level: under one review per module the owner's «Se ve bien» lands it; where
//      every step is reviewed by itself Plania lands it on the accepts already given, never while runs are paused;
//   3. a clash with the start branch sends the newest delivered step back once, and no other step;
//   4. a red check or a review on the initiative's pull request goes to the newest delivered step;
//   5. the QA lane's copy and finish's own diffs read a step's own range; the default and its control on the screen.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { inTx, resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { answer } = await import("../src/mcp/questions.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { findProject } = await import("../src/mcp/queries.js");
const one = await import("../src/runner/one-branch.js");
const { velocidadOf } = await import("../src/runner/velocidad.js");
const { ensureWorktree } = await import("../src/runner/worktree.js");
const { landingDecision, sweepLandings, LANDING_EV, LANDING_WORDS, landingConflictWake } = await import("../src/api/landing.js");
const { MODULE_REVIEW_WORDS, sweepModuleReviews, withdrawStaleModuleReviews } = await import("../src/api/module-review.js");
const { pollGithubProject, releaseMerged } = await import("../src/jobs/github.js");
const av = await import("../ui/src/lib/ajustes-avanzado.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const po = { actor: { agent: "po", session_id: "po-i99-12" } };
const sha = (c: string) => c.repeat(40);

before(async () => {
  raw = await resetTestDb();
  // tienda keeps the default, one review per module; the others review every step. cierre has a photo set, so a close.
  await raw.query(
    `insert into projects (slug, title, key_prefix, runs_paused, settings) values
      ('tienda','Tienda','TND', false, '{"github":{"repo":"acme/tienda"},"qa":{"enabled":false}}'),
      ('libre','Libre','LIB', false, '{"github":{"repo":"acme/libre"},"qa":{"enabled":false},"velocidad":{"revision":"por_paso"}}'),
      ('pausa','Pausa','PAU', true, '{"github":{"repo":"acme/pausa"},"qa":{"enabled":false},"velocidad":{"revision":"por_paso"}}'),
      ('sondeo','Sondeo','SON', false, '{"github":{"repo":"acme/sondeo"},"qa":{"enabled":false},"velocidad":{"revision":"por_paso"},"release_target":"prod"}'),
      ('cierre','Cierre','CIE', false, '{"github":{"repo":"acme/cierre"},"qa":{"enabled":false},"velocidad":{"revision":"por_paso"},"capture":{"start_command":"x","port":4000,"pages":[{"key":"inicio","path":"/","label":"Inicio"}]}}'),
      ('suelto','Suelto','SUE', false, '{"qa":{"enabled":false}}')`,
  );
  ({ db, close: closeDb } = makeDb());
});
after(async () => {
  releaseGh.run = realGh;
  await closeDb?.();
  await raw?.end();
});

const ev = (key: string, type: string, payload: Json, agent = "plania") =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, $4::jsonb, $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload), JSON.stringify({ agent, session_id: "s" })]);
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);

/** An initiative on one branch with n steps and its one pull request (what admission and open_pr write). */
async function initiative(project: string, title: string, n: number, pr: number) {
  const url = `https://github.com/acme/${project}/pull/${pr}`;
  const branch = `plania/${project}-${pr}`;
  const i = ((await writes.createTask(db, { project, kind: "initiative", title } as never, po)) as Json).key as string;
  const steps: string[] = [];
  for (let k = 1; k <= n; k++) steps.push(((await writes.createTask(db, { project, title: `${title} paso ${k}`, parent_key: i, phase: k, scope: "s", checks: ["c"] } as never, po)) as Json).key as string);
  await raw.query(`update tasks set status = 'Active', branch = $2, pr_url = $3 where key = $1`, [i, branch, url]);
  await ev(i, one.ONE_BRANCH_EVENT, { branch, from: null, step_id: null });
  return { i, steps, url, branch, pr };
}
/** What finish writes for a step on one branch: its range, and In review. */
async function deliver(ini: { i: string; url: string; branch: string }, key: string, to: string) {
  const id = await idOf(key);
  const range = await one.nextStepRange(db, id, { initiativeId: await idOf(ini.i), branch: ini.branch }, to);
  if (range) await ev(key, one.STEP_COMMITS_EVENT, range, "taller");
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), pr_url = $2, branch = $3, owner = null, lease_until = null where key = $1`, [key, ini.url, ini.branch]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = $1`, [id]);
}
/** What Aceptar and the automatic accept write (PLA-I99-11): the step accepted at its last commit, nothing merged. */
const accept = async (key: string, by: "screen" | "auto") => ev(key, one.STEP_ACCEPTED_EVENT, { commit: (await one.stepRangeOf(db, await idOf(key)))?.to ?? null, by });

/** A fake gh for the merge: records every call; `mergeable` is what GitHub says about the pull request. */
function mergeGh(o: { mergeable?: string; mergeSha?: string } = {}) {
  const calls: string[][] = [];
  const state = { mergeable: o.mergeable ?? "MERGEABLE", merged: false };
  const mergeSha = o.mergeSha ?? sha("f");
  releaseGh.run = async (args: string[]) => {
    calls.push(args);
    const json = args[args.indexOf("--json") + 1] ?? "";
    const url = `https://github.com/${args[args.indexOf("--repo") + 1]}/pull/${args[2]}`;
    if (args[1] === "view" && json.startsWith("baseRefName")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: state.merged ? "MERGED" : "OPEN", headRefOid: sha("9"), url }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: state.mergeable, state: "OPEN" }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeCommit")) return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: mergeSha }, url }), stderr: "" };
    if (args[1] === "merge") {
      state.merged = true;
      return { ok: true, stdout: "", stderr: "" };
    }
    return { ok: false, stdout: "", stderr: `unexpected gh ${args.join(" ")}` };
  };
  return { calls, state, merges: () => calls.filter((c) => c[1] === "merge") };
}
const outcomeOf = (out: { key: string; outcome: string; detail?: string }[], key: string) => out.find((o) => o.key === key);

test("the decision: who lands an initiative on one branch, and what it waits for", () => {
  const s = (status: string, by: string | null) => ({ status, accepted: by ? { commit: sha("1"), by } : null });
  const base = { steps: [s("In review", "auto"), s("In review", "screen")], closeCleared: true, pr: true, ci: "success", revision: "por_modulo" as const, review: "none" as const, paused: false };
  // One review per module: the owner is asked once, and only his «Se ve bien» lands it.
  assert.deepEqual(landingDecision(base), { do: "ask" });
  assert.deepEqual(landingDecision({ ...base, review: "open" }), { do: "wait", why: "review_open" });
  assert.deepEqual(landingDecision({ ...base, review: "other" }), { do: "wait", why: "review_changes" });
  assert.deepEqual(landingDecision({ ...base, review: "ok" }), { do: "land", by: "screen" });
  assert.deepEqual(landingDecision({ ...base, review: "ok", paused: true }), { do: "land", by: "screen" }, "the owner's own review lands it even with runs paused");
  // A review per step: the accepts already given land it. Plania's own never while paused; the owner's always.
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso" }), { do: "land", by: "auto" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", paused: true }), { do: "wait", why: "paused" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", paused: true, steps: [s("In review", "screen"), s("Done", null)] }), { do: "land", by: "screen" });
  // Never before every step is accepted, the close passed, the pull request is known and its checks are not red or running.
  assert.deepEqual(landingDecision({ ...base, review: "ok", steps: [s("In review", "auto"), s("In review", null)] }), { do: "wait", why: "steps" });
  assert.deepEqual(landingDecision({ ...base, review: "ok", steps: [s("In review", "auto"), s("Ready", null)] }), { do: "wait", why: "steps" });
  assert.deepEqual(landingDecision({ ...base, review: "ok", steps: [s("Merged", null)] }), { do: "wait", why: "steps" }, "nothing left to land");
  assert.deepEqual(landingDecision({ ...base, review: "ok", closeCleared: false }), { do: "wait", why: "close" });
  assert.deepEqual(landingDecision({ ...base, review: "ok", pr: false }), { do: "wait", why: "no_pr" });
  for (const ci of ["failure", "pending"]) assert.deepEqual(landingDecision({ ...base, review: "ok", ci }), { do: "wait", why: "ci" });
  for (const ci of ["none", null]) assert.deepEqual(landingDecision({ ...base, review: "ok", ci }), { do: "land", by: "screen" });
});

test("check 2: under one review per module the owner is asked once every step is accepted, and his «Se ve bien» lands the one pull request", async () => {
  const ini = await initiative("tienda", "Carrito nuevo", 3, 90);
  const gh = mergeGh();
  for (const [k, key] of ini.steps.entries()) await deliver(ini, key, sha(String(k + 1)));
  await accept(ini.steps[0]!, "auto");
  await accept(ini.steps[1]!, "auto");

  // Step 3 is not accepted yet: nobody is asked, nothing is read from GitHub.
  assert.equal(outcomeOf(await sweepLandings(db), ini.i), undefined);
  assert.deepEqual(gh.calls, []);
  // The old review (asked once steps are Merged) never fires for it either.
  assert.deepEqual(await sweepModuleReviews(db), []);

  await accept(ini.steps[2]!, "screen");
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.outcome, "asked");
  const qs = (await raw.query(`select id, question, options, human_only, answered_at from questions where task_id = $1`, [await idOf(ini.i)])).rows;
  assert.equal(qs.length, 1);
  assert.equal(qs[0].human_only, true);
  assert.equal(qs[0].question, "«Carrito nuevo» está completo: sus 3 pasos están aprobados (2 con sus fotos, sin pedirte el visto bueno). Revisa el módulo entero: con «Se ve bien» entra completo a la copia de prueba.");
  assert.deepEqual(qs[0].options, ["Se ve bien", "Quiero cambios"]);
  assert.deepEqual(gh.merges(), [], "asking merges nothing");
  assert.equal(gh.calls.length, 1, "one read: does the branch clash with the start branch");

  // While he has not answered: no second card, no merge, and the review is not withdrawn as stale.
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.detail, "review_open");
  assert.deepEqual(await withdrawStaleModuleReviews(db), []);
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [await idOf(ini.i)])).rows[0].n, 1);
  assert.deepEqual(gh.merges(), []);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "In review"]);

  await answer(db, { project: "tienda", question_id: qs[0].id, answer: MODULE_REVIEW_WORDS.es.ok }, { ...webCtx, tool: "screen.answer" });
  const landed = outcomeOf(await sweepLandings(db), ini.i);
  assert.deepEqual([landed?.outcome, landed?.detail], ["landed", sha("f")]);
  assert.equal(gh.merges().length, 1, "one merge for the whole initiative");
  assert.deepEqual(gh.merges()[0]!.slice(0, 5), ["pr", "merge", "90", "--repo", "acme/tienda"]);
  assert.ok(gh.merges()[0]!.includes("--match-head-commit"));
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Merged", "Merged", "Merged"]);
  const [merged] = await eventsOf(ini.i, "pr.merged");
  assert.equal(merged!.by, "screen");
  assert.equal(merged!.question_id, qs[0].id);
  assert.equal(merged!.merge_sha, sha("f"));
  assert.deepEqual(merged!.steps.map((x: Json) => [x.key, x.by]), [[ini.steps[0], "auto"], [ini.steps[1], "auto"], [ini.steps[2], "screen"]]);
  for (const key of ini.steps) assert.deepEqual(await eventsOf(key, "pr.merged"), [], "no step has a merge of its own");

  // Landed: the next passes do nothing, and no second review is asked on the landed module.
  const before = gh.calls.length;
  assert.equal(outcomeOf(await sweepLandings(db), ini.i), undefined);
  assert.deepEqual(await sweepModuleReviews(db), []);
  assert.equal(gh.calls.length, before);
});

test("check 2: «Quiero cambios» lands nothing; the step that comes back brings a new review, and the old one is withdrawn", async () => {
  const ini = await initiative("tienda", "Buscador", 2, 91);
  const gh = mergeGh();
  for (const [k, key] of ini.steps.entries()) {
    await deliver(ini, key, sha(String(k + 3)));
    await accept(key, "auto");
  }
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.outcome, "asked");
  const iniId = await idOf(ini.i);
  const [q1] = (await raw.query(`select id from questions where task_id = $1`, [iniId])).rows;
  await answer(db, { project: "tienda", question_id: q1.id, answer: MODULE_REVIEW_WORDS.es.changes }, { ...webCtx, tool: "screen.answer" });
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.detail, "review_changes");
  assert.deepEqual(gh.merges(), []);

  // A second round with the first still open: a later delivery makes an open review stale.
  await raw.query(`update questions set answer = null, answered_at = null, answered_by = null where id = $1`, [q1.id]);
  await raw.query(`update tasks set status = 'Ready' where key = $1`, [ini.steps[1]]);
  assert.equal(outcomeOf(await sweepLandings(db), ini.i), undefined, "a step is back with its builder: nothing to decide");
  await new Promise((r) => setTimeout(r, 15));
  await deliver(ini, ini.steps[1]!, sha("a"));
  await sweepLandings(db);
  const [old] = (await raw.query(`select answer, answered_at from questions where id = $1`, [q1.id])).rows;
  assert.equal(old.answer, LANDING_WORDS.es.stale);
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [iniId])).rows[0].n, 1, "its new commits are not accepted yet: no new review");
  await accept(ini.steps[1]!, "auto");
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.outcome, "asked");
  const open = (await raw.query(`select id from questions where task_id = $1 and answered_at is null`, [iniId])).rows;
  assert.equal(open.length, 1);
  assert.notEqual(open[0].id, q1.id);
  await answer(db, { project: "tienda", question_id: open[0].id, answer: MODULE_REVIEW_WORDS.es.ok }, { ...webCtx, tool: "screen.answer" });
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.outcome, "landed");
  assert.equal(gh.merges().length, 1);
});

test("check 2: where every step is reviewed by itself Plania lands it on the accepts given, never while runs are paused", async () => {
  const gh = mergeGh({ mergeSha: sha("e") });
  const paused = await initiative("pausa", "Reportes", 2, 70);
  for (const [k, key] of paused.steps.entries()) {
    await deliver(paused, key, sha(String(k + 5)));
    await accept(key, "auto");
  }
  assert.equal(outcomeOf(await sweepLandings(db), paused.i)?.detail, "paused");
  assert.deepEqual(gh.calls, []);
  await raw.query(`update projects set runs_paused = false where slug = 'pausa'`);
  assert.equal(outcomeOf(await sweepLandings(db), paused.i)?.outcome, "landed");
  assert.equal((await eventsOf(paused.i, "pr.merged"))[0]!.by, "auto");
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [await idOf(paused.i)])).rows[0].n, 0, "no module review where every step is reviewed");
  assert.deepEqual(await Promise.all(paused.steps.map(statusOf)), ["Merged", "Merged"]);
});

test("check 2: the pull request does not land before the initiative's close passed after the last delivery", async () => {
  const gh = mergeGh({ mergeSha: sha("d") });
  const ini = await initiative("cierre", "Perfil", 2, 60);
  for (const [k, key] of ini.steps.entries()) {
    await deliver(ini, key, sha(String(k + 7)));
    await accept(key, "screen");
  }
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.detail, "close");
  assert.deepEqual(gh.calls, []);
  await ev(ini.i, "close.passed", { branch: ini.branch });
  const out = outcomeOf(await sweepLandings(db), ini.i);
  assert.equal(out?.outcome, "landed");
  assert.equal((await eventsOf(ini.i, "pr.merged"))[0]!.by, "screen", "the owner accepted every step himself");
});

test("check 3: a clash with the start branch sends the newest delivered step back once, and no other step", async () => {
  const gh = mergeGh({ mergeable: "CONFLICTING" });
  const ini = await initiative("libre", "Pagos a plazos", 3, 80);
  for (const [k, key] of ini.steps.entries()) {
    await deliver(ini, key, `${k + 1}b`.repeat(20));
    await accept(key, "screen");
  }
  const out = outcomeOf(await sweepLandings(db), ini.i);
  assert.deepEqual([out?.outcome, out?.detail], ["conflict", ini.steps[2]]);
  assert.deepEqual(gh.merges(), [], "GitHub said it clashes: no merge is tried");
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "Ready"], "only the step whose range ends the branch goes back");
  const notes = (await raw.query(`select payload from events where task_key = $1 and type = 'note' and payload->>'kind' = 'merge_conflict'`, [ini.steps[2]])).rows;
  assert.equal(notes.length, 1);
  assert.equal(notes[0].payload.text, LANDING_WORDS.es.conflictNote("Pagos a plazos", "sandbox"));
  assert.deepEqual((await eventsOf(ini.i, LANDING_EV.conflict)).map((e) => e.step), [ini.steps[2]]);
  for (const key of ini.steps.slice(0, 2)) assert.equal((await raw.query(`select count(*)::int as n from events where task_key = $1 and type = 'note'`, [key])).rows[0].n, 0);
  assert.match(landingConflictWake("sandbox", ini.i), /merge origin\/sandbox into the initiative's branch/);

  // Once: with that step back, the next passes read nothing from GitHub and move nothing.
  const calls = gh.calls.length;
  for (let n = 0; n < 3; n++) assert.equal(outcomeOf(await sweepLandings(db), ini.i), undefined);
  assert.equal(gh.calls.length, calls);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "Ready"]);
  assert.equal((await eventsOf(ini.i, LANDING_EV.conflict)).length, 1);

  // Its builder merged the start branch in with one commit on top: accepted again, the whole initiative lands.
  gh.state.mergeable = "MERGEABLE";
  await deliver(ini, ini.steps[2]!, sha("c"));
  assert.equal(outcomeOf(await sweepLandings(db), ini.i), undefined, "its new commits wait for their accept");
  await accept(ini.steps[2]!, "screen");
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.outcome, "landed");
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Merged", "Merged", "Merged"]);
});

test("check 3: under one review per module the clash is found before the owner is asked", async () => {
  const gh = mergeGh({ mergeable: "CONFLICTING" });
  const ini = await initiative("tienda", "Cupones", 2, 92);
  for (const [k, key] of ini.steps.entries()) {
    await deliver(ini, key, `${k + 1}c`.repeat(20));
    await accept(key, "auto");
  }
  assert.deepEqual([outcomeOf(await sweepLandings(db), ini.i)?.outcome, await statusOf(ini.steps[0]!), await statusOf(ini.steps[1]!)], ["conflict", "In review", "Ready"]);
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [await idOf(ini.i)])).rows[0].n, 0, "no review card for a module that cannot go in yet");
  assert.deepEqual(gh.merges(), []);
});

// ---- The poller (injected fetch)

function fakeFetch(routes: [string, unknown][]) {
  const calls: string[] = [];
  const f = async (url: string) => {
    const p = url.replace(/^https:\/\/api\.github\.com/, "");
    calls.push(p);
    const hit = routes.find(([prefix]) => p.startsWith(prefix));
    if (!hit) return { status: 404, headers: { get: () => null }, json: async () => ({}) };
    return { status: 200, headers: { get: (h: string) => (h === "etag" ? `W/"${calls.length}"` : null) }, json: async () => hit[1] };
  };
  return { fetch: f, calls };
}
const ghPr = (ini: { i: string; url: string; branch: string; pr: number }, head: string, o: { merged?: string; at: string }) => ({
  number: ini.pr,
  html_url: ini.url,
  title: "La iniciativa",
  state: o.merged ? "closed" : "open",
  body: `Todo junto.\n\nPlania: ${ini.i}`,
  merged_at: o.merged ? o.at : null,
  merge_commit_sha: o.merged ?? null,
  updated_at: o.at,
  head: { sha: head, ref: ini.branch },
  base: { ref: "sandbox" },
});

test("check 4: a red check and a review on the initiative's pull request go to the newest delivered step, not to the initiative", async () => {
  const ini = await initiative("sondeo", "Avisos", 3, 50);
  const p = await findProject(db, "sondeo");
  const tos = [sha("1"), sha("2"), sha("3")];
  for (const [k, key] of ini.steps.entries()) await deliver(ini, key, tos[k]!);

  // Whose it is: the step whose range ends at the head; a head past every delivery is the step being built now.
  const iniRow = { id: await idOf(ini.i), kind: "initiative", parentId: null };
  assert.equal(await one.feedbackStepOf(db, iniRow, tos[2]!), await idOf(ini.steps[2]!));
  assert.equal(await one.feedbackStepOf(db, { id: await idOf(ini.steps[0]!), kind: "ticket", parentId: iniRow.id }, tos[2]!), await idOf(ini.steps[2]!), "the pull request linked to step 1 answers the same");
  await raw.query(`update tasks set status = 'In progress' where key = $1`, [ini.steps[1]]);
  assert.equal(await one.feedbackStepOf(db, iniRow, sha("8")), await idOf(ini.steps[1]!));
  await raw.query(`update tasks set status = 'In review' where key = $1`, [ini.steps[1]]);
  assert.equal(await one.feedbackStepOf(db, iniRow, sha("8")), await idOf(ini.steps[2]!));
  const loose = ((await writes.createTask(db, { project: "sondeo", title: "Suelto", scope: "s", checks: ["c"] } as never, po)) as Json).key as string;
  assert.equal(await one.feedbackStepOf(db, { id: await idOf(loose), kind: "ticket", parentId: null }, tos[2]!), await idOf(loose), "a standalone ticket answers for itself");

  const { fetch } = fakeFetch([
    ["/repos/acme/sondeo/pulls?", [ghPr(ini, tos[2]!, { at: "2026-12-11T10:00:00Z" })]],
    ["/repos/acme/sondeo/pulls/50/reviews", [{ id: 7001, state: "CHANGES_REQUESTED", submitted_at: "2026-12-11T09:59:00Z" }]],
    ["/repos/acme/sondeo/pulls/50", { changed_files: 4 }],
    [`/repos/acme/sondeo/commits/${tos[2]}/check-runs`, { check_runs: [{ name: "test", status: "completed", conclusion: "failure", html_url: "https://github.com/acme/sondeo/runs/1", head_sha: tos[2] }] }],
    [`/repos/acme/sondeo/commits/${tos[2]}/status`, { statuses: [] }],
    ["/repos/acme/sondeo/branches", []],
  ]);
  await pollGithubProject(db, p, { fetch, env: { GITHUB_TOKEN: "ghp_test" } } as never);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "Ready"], "only the newest step goes back from review");
  assert.equal((await eventsOf(ini.steps[2]!, "pr.ci_failed")).length, 1);
  assert.equal((await eventsOf(ini.steps[2]!, "pr.reviewed")).length, 1);
  for (const key of [ini.i, ini.steps[0]!, ini.steps[1]!]) {
    assert.deepEqual(await eventsOf(key, "pr.ci_failed"), []);
    assert.deepEqual(await eventsOf(key, "pr.reviewed"), []);
  }
  const ci = (await raw.query(`select t.key from results r join tasks t on t.id = r.task_id where t.project_id = $1 and r.kind = 'ci'`, [p.id])).rows.map((r) => r.key);
  assert.deepEqual(ci, [ini.steps[2]], "the red result is on that step");
  // A red pull request never lands, whoever accepted what.
  await raw.query(`update tasks set status = 'In review' where key = $1`, [ini.steps[2]]);
  for (const key of ini.steps) await accept(key, "screen");
  const gh = mergeGh();
  assert.equal(outcomeOf(await sweepLandings(db), ini.i)?.detail, "ci");
  assert.deepEqual(gh.calls, []);
});

test("check 1: one merge moves every step of the initiative to Merged, and the release moves them to Released", async () => {
  const ini = await initiative("sondeo", "Historial", 3, 51);
  const p = await findProject(db, "sondeo");
  const tos = [sha("4"), sha("5"), sha("6")];
  for (const [k, key] of ini.steps.entries()) await deliver(ini, key, tos[k]!);
  const merge = "ab12".repeat(10);

  // Open first (linked to the initiative by its Plania: line), then merged on GitHub: the one merge.
  const open = fakeFetch([
    ["/repos/acme/sondeo/pulls?", [ghPr(ini, tos[2]!, { at: "2026-12-11T11:00:00Z" })]],
    ["/repos/acme/sondeo/pulls/51/reviews", []],
    ["/repos/acme/sondeo/pulls/51", { changed_files: 9 }],
    [`/repos/acme/sondeo/commits/${tos[2]}/check-runs`, { check_runs: [{ name: "test", status: "completed", conclusion: "success", html_url: "https://github.com/acme/sondeo/runs/2", head_sha: tos[2] }] }],
    [`/repos/acme/sondeo/commits/${tos[2]}/status`, { statuses: [] }],
    ["/repos/acme/sondeo/branches", []],
  ]);
  await pollGithubProject(db, p, { fetch: open.fetch, env: { GITHUB_TOKEN: "ghp_test" } } as never);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "In review"]);
  const linked = (await raw.query(`select t.key from pull_requests pr join tasks t on t.id = pr.task_id where pr.url = $1`, [ini.url])).rows[0].key;
  assert.ok([ini.i, ...ini.steps].includes(linked));

  const merged = fakeFetch([
    ["/repos/acme/sondeo/pulls?", [ghPr(ini, tos[2]!, { merged: merge, at: "2026-12-11T12:00:00Z" })]],
    ["/repos/acme/sondeo/branches", []],
  ]);
  const summary = await pollGithubProject(db, p, { fetch: merged.fetch, env: { GITHUB_TOKEN: "ghp_test" } } as never);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Merged", "Merged", "Merged"]);
  assert.equal(summary.merged, 3);
  assert.equal(await statusOf(ini.i), "Active", "the initiative itself is not a step");
  assert.equal((await eventsOf(ini.i, "pr.merged")).length + (await eventsOf(linked, "pr.merged")).length >= 1, true);
  // A second pass over the same merge adds nothing.
  const again = await pollGithubProject(db, p, { fetch: merged.fetch, env: { GITHUB_TOKEN: "ghp_test" } } as never);
  assert.equal(again.merged, 0);

  // The release target comes to contain the merge commit: every step is Released.
  await raw.query(`insert into env_states (project_id, env, commit, by) values ($1, 'prod', $2, '{"agent":"deploy","session_id":"s"}'::jsonb) on conflict (project_id, env) do update set commit = excluded.commit`, [p.id, "cd34".repeat(10)]);
  const asked: string[] = [];
  const released = await releaseMerged(db, await findProject(db, "sondeo"), async (m) => (asked.push(m), true));
  assert.equal(released, 3);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Released", "Released", "Released"]);
  assert.deepEqual([...new Set(asked)], [merge], "each step is released by the initiative's one merge commit");
});

// ---- A step's own range, the default, the screen

test("a step's own range: what finish's diffs read, and the QA lane's copy at the step's last commit", async () => {
  const ini = await initiative("libre", "Rangos", 2, 81);
  const o = { initiativeId: await idOf(ini.i), branch: ini.branch };
  const [a, b] = [await idOf(ini.steps[0]!), await idOf(ini.steps[1]!)];
  // Before anything is recorded: the first step answers from the branch's start, the range a finish would write.
  assert.deepEqual(await one.pendingRange(db, a, o, sha("1")), { from: null, to: sha("1"), branch: ini.branch });
  await deliver(ini, ini.steps[0]!, sha("1"));
  assert.deepEqual(await one.pendingRange(db, b, o, sha("2")), { from: sha("1"), to: sha("2"), branch: ini.branch }, "step 2 answers for its own commits, not for step 1's");
  await deliver(ini, ini.steps[1]!, sha("2"));
  assert.deepEqual(await one.pendingRange(db, a, o, sha("1")), { from: null, to: sha("1"), branch: ini.branch }, "the same commit delivered again keeps its range");
  assert.deepEqual(await one.pendingRange(db, a, o, sha("3")), { from: sha("2"), to: sha("3"), branch: ini.branch }, "a fix starts where the branch ends");
  assert.deepEqual((await one.landStepsOf(db, o.initiativeId)).map((s) => [s.key, s.to, s.accepted]), [[ini.steps[0], sha("1"), null], [ini.steps[1], sha("2"), null]]);
  // An accept holds for the commits it was given on: new commits need a new one.
  await accept(ini.steps[0]!, "screen");
  assert.equal((await one.landStepsOf(db, o.initiativeId))[0]!.accepted?.by, "screen");
  await deliver(ini, ini.steps[0]!, sha("3"));
  assert.equal((await one.landStepsOf(db, o.initiativeId))[0]!.accepted, null);

  // The QA lane's copy: a folder of the step's own at its last commit, no branch checked out (the branch stays in the
  // builder's folder).
  const repo = mkdtempSync(path.join(os.tmpdir(), "i99-12-repo-"));
  const root = mkdtempSync(path.join(os.tmpdir(), "i99-12-root-"));
  const calls: string[][] = [];
  const git = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "HEAD\n", stderr: "" };
    if (args[0] === "rev-parse") return { code: 1, stdout: "", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const made = await ensureWorktree({ repo, root, project: "libre", key: ini.steps[1]!, branch: ini.branch, base: "sandbox", at: sha("2") }, git as never);
  assert.equal(made.ok, true, JSON.stringify(made));
  const add = calls.find((c) => c[0] === "worktree" && c[1] === "add")!;
  assert.deepEqual([add[2], add[4]], ["--detach", sha("2")]);
  assert.ok(!add.includes("-b") && !add.includes(ini.branch), "the initiative's branch is never checked out a second time");
  assert.equal(made.ok && made.branch, ini.branch);
});

test("una_rama is on by default, only for a project with a repository on GitHub; its control on the screen", async () => {
  assert.equal(velocidadOf({}).una_rama, true);
  assert.equal(velocidadOf({ velocidad: { una_rama: false } }).una_rama, false);
  // No repository: nothing could land a pull request, so the initiative keeps a branch per step.
  const mk = async (project: string) => {
    const i = ((await writes.createTask(db, { project, kind: "initiative", title: "Por decidir" } as never, po)) as Json).key as string;
    const s = ((await writes.createTask(db, { project, title: "Paso", parent_key: i, phase: 1, scope: "s", checks: ["c"] } as never, po)) as Json).key as string;
    await raw.query(`update tasks set status = 'Active' where key = $1`, [i]);
    return { i, s };
  };
  const none = await mk("suelto");
  const noneId = await idOf(none.s);
  assert.equal(await inTx(async (tx) => one.decideOneBranch(tx, noneId, null)), null);
  assert.deepEqual(await eventsOf(none.i, one.ONE_BRANCH_EVENT), []);
  const some = await mk("libre");
  const someId = await idOf(some.s);
  assert.equal((await inTx(async (tx) => one.decideOneBranch(tx, someId, null)))?.key, some.i);
  assert.equal((await eventsOf(some.i, one.ONE_BRANCH_EVENT)).length, 1);

  // The screen: one select in plain Spanish; it changes only its own part of the setting.
  assert.equal(av.entradaDe(null), "");
  assert.equal(av.entradaDe({ una_rama: true }), "completa");
  assert.equal(av.entradaDe({ una_rama: false, carriles: 3 }), "por_paso");
  assert.deepEqual(av.conEntrada({ carriles: 3 }, "por_paso"), { carriles: 3, una_rama: false });
  assert.deepEqual(av.conEntrada({ carriles: 3, una_rama: false }, "completa"), { carriles: 3, una_rama: true });
  assert.deepEqual(av.conEntrada({ carriles: 3, una_rama: false }, ""), { carriles: 3 });
  assert.equal(av.conEntrada({ una_rama: true }, ""), null, "nothing left: the defaults come back");
  assert.deepEqual([...av.ENTRADAS], ["", "completa", "por_paso"]);
  for (const lang of ["es", "en"] as const) {
    const w = av.avanzadoWords(lang).entrada;
    for (const o of av.ENTRADAS) assert.ok(w.opciones[o], `${lang}: ${o}`);
    const all = [w.label, w.texto, w.experto, ...Object.values(w.opciones)].join(" ");
    assert.doesNotMatch(all, /sandbox|\bPR\b|pull request|\brama\b|\bbranch\b|una_rama|merge|[A-Z]{2,5}-I?\d/i, "no technical words on the screen");
  }
  assert.equal(av.avanzadoWords("es").entrada.label, "Cómo entra una iniciativa a la copia de prueba");
});

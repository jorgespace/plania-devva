// PLA-I99-11 (ADR 0022): a step of an initiative built on one branch is delivered, accepted and sent back without a
// pull request of its own. gh is a fake (open_pr's deps, releaseGh.run for Aceptar); no real GitHub, no real git.
//   1. three steps share the initiative's one PR, and each records its own commits (step.commits from..to);
//   2. accepting step 2 merges nothing (no gh pr merge), sends no other step back, and step 2 waits on its initiative;
//   3. a change asked on step 2 after step 3 was delivered gives step 2 a new range on top of step 3's; step 3 stays;
//   4. El Probador photographs a step at its own last commit, and the card's words say it lands with its initiative.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import type { StepRange } from "../src/runner/one-branch.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { openPr } = await import("../src/mcp/open-pr.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { threadAction } = await import("../src/api/thread-actions.js");
const { postMessage, resolveThread, actionsFor } = await import("../src/runner/threads.js");
const one = await import("../src/runner/one-branch.js");
const { etapaOf, projectEtapas } = await import("../src/api/etapa.js");
const { turnOf } = await import("../src/state/turn.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const builder = { actor: { agent: "taller", session_id: "run-i99d000000000001" } };
const BRANCH = "plania/una-rama-prueba";
const PR_URL = "https://github.com/acme/tienda/pull/90";
const C = { c1: "1".repeat(40), c2: "2".repeat(40), c3: "3".repeat(40), c2b: "4".repeat(40) };
let ini: Json;
const steps: Json[] = [];

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = true, settings = coalesce(settings, '{}'::jsonb) || '{"github":{"repo":"acme/tienda"}}'::jsonb where slug = 'micasa'`);
  ini = (await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Una rama de prueba", scope: "s" } as never, builder)) as Json;
  for (const i of [1, 2, 3]) steps.push((await writes.createTask(db, { project: "micasa", title: `Paso ${i}`, parent_key: ini.key, phase: i, scope: "s", checks: ["c"], status: "Ready" } as never, builder)) as Json);
  // What admission writes when it decides (src/runner/one-branch.ts decideOneBranch), tested in i99-one-branch.
  await raw.query(`update tasks set branch = $2 where key = $1`, [ini.key, BRANCH]);
  await raw.query(
    `insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"runner"}'::jsonb, $3::jsonb from tasks where key = $1`,
    [ini.key, one.ONE_BRANCH_EVENT, JSON.stringify({ branch: BRANCH, from: null, step_id: null })],
  );
});
after(async () => {
  releaseGh.run = realGh;
  await closeDb?.();
  await raw?.end();
});

const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const row = async (key: string) => (await raw.query(`select status, pr_url, branch from tasks where key = $1`, [key])).rows[0] as { status: string; pr_url: string | null; branch: string | null };

// What finish writes (src/mcp/agent-surface.ts): the range nextStepRange gives, as the step.commits event.
async function deliver(key: string, to: string): Promise<StepRange | null> {
  const id = await idOf(key);
  const o = (await one.oneBranchOf(db, id))!;
  const range = await one.nextStepRange(db, id, o, to);
  if (range) await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"taller","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [key, one.STEP_COMMITS_EVENT, JSON.stringify(range)]);
  await raw.query(`update tasks set status = 'In review', owner = null, lease_until = null where key = $1`, [key]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = $1`, [id]);
  return range;
}

// A fake gh for open_pr: the first call opens the PR, every later one finds it open from the initiative's branch.
function prGh() {
  const calls: string[][] = [];
  let opened = false;
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "list") return { ok: true, stdout: JSON.stringify(opened ? [{ url: PR_URL, number: 90, baseRefName: "sandbox" }] : []), stderr: "" };
    if (args[0] === "api") return { ok: true, stdout: "3", stderr: "" };
    if (args[0] === "pr" && args[1] === "create") {
      opened = true;
      return { ok: true, stdout: `Creating pull request\n${PR_URL}`, stderr: "" };
    }
    return { ok: false, stdout: "", stderr: `unexpected gh ${args.join(" ")}` };
  };
  return { calls, run };
}

async function card(key: string): Promise<string> {
  const ref = await resolveThread(db, "micasa");
  const m = await postMessage(db, ref, { author: { agent: "taller-micasa", role: "taller" }, body: `${key} listo`, links: [{ kind: "ticket", ref: key, title: key }, { kind: "pr", ref: PR_URL, title: "PR" }] }, builder as never);
  return m.id;
}

test("PLA-I99-11 #1: three steps share the initiative's one PR, and each result names its own commits", async () => {
  const gh = prGh();
  const ranges: (StepRange | null)[] = [];
  for (const [i, to] of [C.c1, C.c2, C.c3].entries()) {
    const key = steps[i]!.key as string;
    await writes.claim(db, { project: "micasa", key } as never, builder);
    const out = await openPr(db, { project: "micasa", key, title: `${key}: paso` }, builder as never, { gh: gh.run });
    assert.equal(out.url, PR_URL);
    assert.equal(out.head, BRANCH);
    assert.equal(out.created, i === 0, "only the first step opens it; the others get it back");
    ranges.push(await deliver(key, to));
  }
  assert.equal(gh.calls.filter((c) => c[1] === "create").length, 1);
  const create = gh.calls.find((c) => c[1] === "create")!;
  assert.equal(create[create.indexOf("--title") + 1], "Una rama de prueba", "the PR carries the initiative's title");
  assert.match(create[create.indexOf("--body") + 1]!, new RegExp(`Plania: ${ini.key}$`));
  assert.deepEqual(ranges, [
    { from: null, to: C.c1, branch: BRANCH },
    { from: C.c1, to: C.c2, branch: BRANCH },
    { from: C.c2, to: C.c3, branch: BRANCH },
  ]);
  for (const s of steps) assert.deepEqual([(await row(s.key)).pr_url, (await row(s.key)).branch], [PR_URL, BRANCH]);
  assert.equal((await row(ini.key)).pr_url, PR_URL, "the initiative records its one PR");
  // The same commit delivered again keeps the range it had.
  assert.equal(await one.nextStepRange(db, await idOf(steps[2]!.key), { initiativeId: await idOf(ini.key), branch: BRANCH }, C.c3), null);
});

test("PLA-I99-11 #2: accepting step 2 merges nothing, sends no step back, and step 2 waits on its initiative", async () => {
  const calls: string[][] = [];
  releaseGh.run = async (args) => {
    calls.push(args);
    return { ok: false, stdout: "", stderr: "no gh in this test" };
  };
  const key = steps[1]!.key as string;
  const id = await card(key);
  const ref = await resolveThread(db, "micasa");
  const [msg] = (await raw.query(`select * from thread_messages where id = $1`, [id])).rows;
  // The card offers «Aprobar», never «pasar a prueba»: nothing merges into the test copy.
  assert.deepEqual(await actionsFor(db, { ...msg, links: msg.links } as never, ref.project!.id), ["aceptar", "cambios"]);
  const out = (await threadAction(db, ref, { message_id: id, action: "aceptar" })) as Json;
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(calls, [], "no gh call: no view, no merge");
  assert.equal(out.action_state.result.merged, false);
  assert.equal(out.action_state.result.commit, C.c2);
  assert.equal(out.action_state.result.lands_with, "Una rama de prueba");
  assert.deepEqual(await Promise.all(steps.map(async (s) => (await row(s.key)).status)), ["In review", "In review", "In review"]);
  const ev = (await raw.query(`select payload from events where task_key = $1 and type = $2`, [key, one.STEP_ACCEPTED_EVENT])).rows;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].payload.commit, C.c2);

  // The board: «Aceptado: llega con su iniciativa», and its turn waits on the initiative, never «overdue».
  const p = ref.project!;
  const board = await projectEtapas(db, p);
  const t = [...board.byTicket.values()].find((x) => x.key === key)!;
  assert.equal(t.etapa.etapa, "en_revision");
  assert.equal(t.etapa.reason, "Aceptado: llega con su iniciativa.");
  assert.equal(t.etapa.lands_with, "Una rama de prueba");
  // PLA-341: the ficha's read marks that step accepted, and only that one.
  const { ideaDetail } = await import("../src/api/company-idea.js");
  const detail = (await ideaDetail(db, "micasa", ini.key)) as { built?: { steps: { key: string; accepted: boolean }[] } };
  assert.deepEqual(detail.built?.steps.map((s) => [s.key, s.accepted]), steps.map((s) => [s.key, s.key === key]));
  // PLA-343: while QA runs the step's tests its stage is en_qa, and the read still says accepted.
  const [{ id: taskId, project_id: projectId }] = (await raw.query(`select id, project_id from tasks where key = $1`, [key])).rows;
  const lane = (await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, attempt, started_at) values ($1, $2, $3, 'checking', 1, now()) returning id`, [projectId, taskId, key])).rows[0].id;
  const during = [...(await projectEtapas(db, p)).byTicket.values()].find((x) => x.key === key)!;
  assert.deepEqual([during.etapa.etapa, during.accepted], ["en_qa", true]);
  const withQa = (await ideaDetail(db, "micasa", ini.key)) as typeof detail;
  assert.deepEqual(withQa.built?.steps.map((s) => [s.key, s.accepted]), steps.map((s) => [s.key, s.key === key]));
  await raw.query(`delete from qa_lanes where id = $1`, [lane]);
  const turn = turnOf({ key, status: "In review", statusChangedAt: new Date(Date.now() - 24 * 3600_000), paused: false, liveRun: null, queuedRun: null, lease: null, question: false, couldNotStart: null, onHold: false, personOwned: false, workable: true, waitsOnStep: null, typed: null, etapa: "en_revision", qa: null, ci: null, worker: "taller", workerBusy: false, landsWith: "Una rama de prueba" }, new Date());
  assert.deepEqual(turn, { turn: "agent_queued", agent: "taller", reason: "waits_step", detail: "Una rama de prueba" });
});

test("PLA-I99-11 #3: a change asked on step 2 after step 3 was delivered gives a new range on top; step 3 stays In review", async () => {
  const key = steps[1]!.key as string;
  const id = await card(key);
  const ref = await resolveThread(db, "micasa");
  const out = (await threadAction(db, ref, { message_id: id, action: "cambios", text: "El botón dice otra cosa" })) as Json;
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal((await row(key)).status, "Ready");
  assert.equal((await row(steps[2]!.key)).status, "In review", "step 3 is not sent back: it shares the branch");
  assert.equal((await row(steps[0]!.key)).status, "In review");
  const range = await deliver(key, C.c2b);
  assert.deepEqual(range, { from: C.c3, to: C.c2b, branch: BRANCH }, "the fix starts where the branch ends, after step 3");
  assert.deepEqual(await one.stepRangeOf(db, await idOf(steps[2]!.key)), { from: C.c2, to: C.c3, branch: BRANCH });
  assert.equal(await one.branchEndOf(db, await idOf(ini.key)), C.c2b);
});


test("PLA-I99-11 #4: the board rule and the screen's words for an accepted step", async () => {
  const facts = {
    status: "In review", statusChangedAt: new Date(), owner: { agent: "taller", role: "taller" }, lease: null, run: null,
    qa: { applies: false, lane: null }, pr: { state: "open", ci: "success", head: C.c3 }, waitsOn: [], held: null, blockedNote: null, postponed: false,
  };
  const accepted = etapaOf({ ...facts, delivery: { returned: false, open: false, at: new Date(), landsWith: "Una rama de prueba" } } as never, new Date())!;
  assert.deepEqual([accepted.etapa, accepted.reason, accepted.lands_with], ["en_revision", "Aceptado: llega con su iniciativa.", "Una rama de prueba"]);
  // An old-shape accept (merged, no lands_with) is unchanged.
  const old = etapaOf({ ...facts, delivery: { returned: false, open: false, at: new Date(), landsWith: null } } as never, new Date())!;
  assert.equal(old.reason, null);
  const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
  const v2 = await load("lib/v2.ts");
  const state = { action: "aceptar", at: "x", result: { accepted: true, merged: false, lands_with: "Una rama de prueba" } };
  assert.equal(v2.stateText(state, "es"), "Aprobado · llega con «Una rama de prueba»");
  assert.equal(v2.stateText(state, "en"), "Approved · lands with “Una rama de prueba”");
  assert.equal(v2.stateText({ action: "aceptar", at: "x", result: { status: "Done" } }, "es"), "Aprobado · cerrado");
});

test("PLA-I99-11: the line under «Aprobar» on a step that lands with its initiative says so, not «pasa a Hecho»", async () => {
  const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
  const ev = await load("lib/evidencia.ts");
  const pr = { kind: "pr", ref: PR_URL, title: "PR" };
  const w = ev.acceptWords({ kind: "pr", links: [pr], preview_url: "x", title: "Paso 2", lands_with: "Una rama de prueba" }, {}, "es");
  assert.deepEqual([w.label, w.hint, w.aria], ["Aprobar", "Queda aprobado; llega a la copia de prueba con «Una rama de prueba», cuando se integre la iniciativa completa.", "Aprobar «Paso 2»: llega con su iniciativa"]);
  assert.equal(ev.acceptWords({ kind: "pr", links: [pr], preview_url: "x", title: "Paso 2" }, {}, "es").label, "Aprobar y pasar a prueba");

  // The server says it on the thread message and on the floor's card.
  const ref = await resolveThread(db, "micasa");
  const id = await card(steps[2]!.key);
  const { readThread } = await import("../src/runner/threads.js");
  const view = (await readThread(db, ref)).messages.find((x: { id: string }) => x.id === id)!;
  assert.equal(view.lands_with, "Una rama de prueba");
  const { decisionsRead } = await import("../src/api/company-decisions.js");
  const d = (await decisionsRead(db)).find((x: { id: string }) => x.id === `m-${id}`);
  assert.ok(d, "the delivery is a card on the floor");
  assert.equal(d!.lands_with, "Una rama de prueba");
});

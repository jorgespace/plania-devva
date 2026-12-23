// PLA-I108, the join of its lanes: what one lane decides is read by the others.
//   b  «Al final»: the product owner approves a step on the verification of its delivered commit (PLA-I108-8), never on
//      what was on record: still running waits, failed or missing never approves, a pass approves; and nobody accepts a
//      step whose commit is still being checked;
//   c  the owner's final card of an initiative on one branch carries its single before and after (PLA-I108-3) with its
//      state (none, tomando, lista, stale), and the screen draws it;
//   d  a step of an initiative on one branch records no photo hold: its pictures come with the initiative.
// Throwaway database; gh and git are fakes. No real GitHub, no real git, no browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";
import { seedLooks } from "./look-photos.js";
import * as fotosCambio from "../ui/src/lib/fotos-cambio.js";
import { setLanguageForTests as setLanguage } from "../ui/src/lib/i18n.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const one = await import("../src/runner/one-branch.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { setAskingDeps } = await import("../src/asking/facts.js");
const atEnd = await import("../src/asking/at-end.js");
const { AUTO_ACCEPT_WORDS, sweepAutoAccept, kickAutoAccept, autoAcceptSettled, markAlone, clearAloneCacheForTests } = await import("../src/api/auto-accept.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const { threadAction } = await import("../src/api/thread-actions.js");
const { sweepLandings } = await import("../src/api/landing.js");
const { finalFotos } = await import("../src/api/module-review.js");
const { recordVerification, requestVerification, setVerification, verificationOf } = await import("../src/runner/verification.js");
const { commitChecks, VERIFICATION_WORDS } = await import("../src/runner/verification-hold.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const sha = (c: string) => c.repeat(40);
const AT_END = { screen: "at_end", behaviour: "at_end", internal: "at_end", research: "at_end" } as const;
const LIST = [{ name: "test", command: "pnpm test" }];
const ROOT = path.resolve(import.meta.dirname, "..");
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

const diffs = new Map<string, string[]>();
const fakeGit = async (args: string[]) => {
  if (args[0] === "fetch") return { code: 0, stdout: "", stderr: "" };
  if (args[0] === "diff") {
    const spec = args.slice(args.findIndex((a) => !a.startsWith("-") && a !== "diff"));
    const key = spec.length === 2 ? `${spec[0]}..${spec[1]}` : spec[0]!.replace(/^origin\/sandbox\.\.\./, "base...");
    const files = diffs.get(key);
    if (!files) return { code: 1, stdout: "", stderr: `no diff for ${key}` };
    return { code: 0, stdout: args.includes("--name-only") ? files.join("\n") : "", stderr: "" };
  }
  return { code: 1, stdout: "", stderr: "not faked" };
};

before(async () => {
  raw = await resetTestDb();
  // verde: every free kind at «Al final», a review per step, and a verify list the verification lane runs.
  // fotos: the same without a list, on a project Plania photographs.
  await raw.query(
    `insert into projects (slug, title, key_prefix, runs_paused, settings) values ('verde','Verde','VRD', false, $1::jsonb), ('fotos','Fotos','FOT', false, $2::jsonb)`,
    [
      JSON.stringify({ github: { repo: "acme/verde" }, qa: { enabled: false, verify: LIST }, velocidad: { revision: "por_paso" }, asking: { levels: AT_END } }),
      JSON.stringify({ github: { repo: "acme/fotos" }, qa: { enabled: false }, velocidad: { revision: "por_paso" }, asking: { levels: AT_END }, capture: { base_url: "http://localhost:3000", pages: [] } }),
    ],
  );
  await raw.query(
    `insert into agents (slug, name, role, kind, adapter, project_id, role_template)
     select 'po-' || slug, 'PO', 'product-owner', 'bot', 'claude_code', id, 'product-owner' from projects
     union all select 'taller-' || slug, 'Taller', 'taller', 'coder', 'claude_code', id, 'taller' from projects`,
  );
  ({ db, close: closeDb } = makeDb());
  for (const slug of ["verde", "fotos"]) await resolveThread(db, slug);
  setAskingDeps({ git: fakeGit as never });
  releaseGh.run = async (args: string[]) => {
    const json = args[args.indexOf("--json") + 1] ?? "";
    const url = `https://github.com/${args[args.indexOf("--repo") + 1]}/pull/${args[2]}`;
    if (args[1] === "view" && json.startsWith("baseRefName")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: sha("9"), url }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: "MERGEABLE", state: "OPEN" }), stderr: "" };
    if (args[1] === "view" && json.startsWith("mergeCommit")) return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: sha("f") }, url }), stderr: "" };
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    return { ok: false, stdout: "", stderr: `unexpected gh ${args.join(" ")}` };
  };
});
after(async () => {
  releaseGh.run = realGh;
  setAskingDeps(null);
  await closeDb?.();
  await raw?.end();
});

const ev = (key: string, type: string, payload: Json, agent = "plania") =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, $4::jsonb, $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload), JSON.stringify({ agent, session_id: "s" })]);
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const pidOf = async (slug: string) => (await raw.query(`select id from projects where slug = $1`, [slug])).rows[0].id as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const acceptedBy = async (key: string) => (await eventsOf(key, one.STEP_ACCEPTED_EVENT)).map((e) => e.by as string);

async function initiative(project: string, title: string, n: number, pr: number) {
  const url = `https://github.com/acme/${project}/pull/${pr}`;
  const branch = `plania/${project}-${pr}`;
  const actor = { actor: { agent: `po-${project}`, session_id: "po-join" } };
  const i = ((await writes.createTask(db, { project, kind: "initiative", title } as never, actor)) as Json).key as string;
  const steps: string[] = [];
  for (let k = 1; k <= n; k++) steps.push(((await writes.createTask(db, { project, title: `${title} paso ${k}`, parent_key: i, phase: k, scope: "s", checks: ["c"], work_type: "code" } as never, actor)) as Json).key as string);
  await raw.query(`update tasks set status = 'Active', branch = $2, pr_url = $3 where key = $1`, [i, branch, url]);
  await ev(i, one.ONE_BRANCH_EVENT, { branch, from: null, step_id: null });
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, $2, $3, $4, 'pr', id, 'open', 'none', $5, $6, 'sandbox', 3 from tasks where key = $1`,
    [i, `acme/${project}`, pr, url, sha("9"), branch],
  );
  return { i, steps, url, branch, pr, project };
}
type Ini = Awaited<ReturnType<typeof initiative>>;

/** What finish writes for a step on one branch, Taller's delivery in the project thread, and a passing result of the
 *  builder's own on `resultAt` (the delivered commit unless said). Returns the delivery message's id. */
async function deliver(ini: Ini, key: string, to: string, files: string[], resultAt: string | null = to): Promise<string> {
  const id = await idOf(key);
  const range = await one.nextStepRange(db, id, { initiativeId: await idOf(ini.i), branch: ini.branch }, to);
  if (range) await ev(key, one.STEP_COMMITS_EVENT, range, `taller-${ini.project}`);
  diffs.set(range?.from ? `${range.from}..${to}` : `base...${to}`, files);
  diffs.set(`base...origin/${ini.branch}`, [...new Set([...(diffs.get(`base...origin/${ini.branch}`) ?? []), ...files])]);
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), pr_url = $2, branch = $3, owner = null, lease_until = null, cambio = 'se_ve' where key = $1`, [key, ini.url, ini.branch]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = $1`, [id]);
  if (resultAt)
    await raw.query(
      `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass":12,"fail":0}'::jsonb, $2, $3, $4::jsonb from tasks where key = $1`,
      [key, resultAt, ini.branch, JSON.stringify({ agent: `taller-${ini.project}` })],
    );
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = $1)`, [ini.project])).rows[0].id;
  const title = (await raw.query(`select title from tasks where key = $1`, [key])).rows[0].title;
  return (await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, $2, 'taller', 'Listo para revisar.', $3::jsonb) returning id`, [thread, `taller-${ini.project}`, JSON.stringify([{ kind: "ticket", ref: key, title }, { kind: "pr", ref: ini.url, title: "PR" }])])).rows[0].id as string;
}

async function cards(project: string): Promise<Json[]> {
  clearAloneCacheForTests();
  const all = await decisionsRead(db);
  await markAlone(db, all, { git: fakeGit as never });
  return all.filter((d) => d.project === project && d.state === null) as Json[];
}
const laneCheck = (ok: boolean) => [{ name: "test", command: "pnpm test", ok, exit_code: ok ? 0 : 1, duration_s: 3, tail: ok ? "" : "1 failing" }];

test("b: the product owner approves a step on the verification of its delivered commit: missing never approves, running waits, failed never approves, a pass approves", async () => {
  const w = AUTO_ACCEPT_WORDS.es;
  const pid = await pidOf("verde");
  const ini = await initiative("verde", "Carrito", 2, 80);
  const step = ini.steps[0]!;
  const t = (await sqlDb().query.tasks.findFirst({ where: (x, { eq }) => eq(x.key, step) }))!;
  const p = (await sqlDb().query.projects.findFirst({ where: (x, { eq }) => eq(x.slug, "verde") }))!;
  // The builder's own passing result is on the delivered commit: what «green» used to be read from.
  const msg = await deliver(ini, step, sha("1"), ["src/app/carrito/page.tsx"]);

  // No verification of that commit although the delivery has a list the lane runs: never approved on the record.
  assert.equal(await commitChecks(db, p, t, sha("1"), { git: fakeGit as never }), "missing");
  let pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  assert.deepEqual(pass.held.map((h) => h.reason), [w.checksMissing]);
  assert.deepEqual(await acceptedBy(step), []);

  // Queued, then running: it waits. No card for the owner, nothing approved, and the accept itself refuses the commit.
  const asked = await requestVerification(db, { projectId: pid, commit: sha("1"), scope: "step", items: LIST, task: { id: t.id, key: step }, branch: ini.branch });
  assert.equal(asked.state, "queued");
  for (const status of ["queued", "running"] as const) {
    await setVerification(db, asked.id!, { status });
    assert.equal(await commitChecks(db, p, t, sha("1")), "running");
    pass = await sweepAutoAccept(db);
    assert.deepEqual([pass.accepted, pass.held], [[], []], `${status}: not offered to anyone`);
    assert.deepEqual((await cards("verde")).filter((d) => d.ref === step), [], "no card while its checks run");
    const direct = (await threadAction(db, await resolveThread(db, "verde"), { message_id: msg, action: "aceptar" }, "po")) as Json;
    assert.deepEqual([direct.error, direct.hint], ["CHECKS_NOT_PASSED", VERIFICATION_WORDS.es.running]);
  }
  assert.deepEqual(await acceptedBy(step), []);

  // Failed and still In review (the lane could not send it back): the card holds, nobody approves it.
  await setVerification(db, asked.id!, { status: "fail", source: "lane", checks: laneCheck(false), output: "1 failing", endedAt: new Date() });
  assert.equal(await commitChecks(db, p, t, sha("1")), "failed");
  assert.equal(await atEnd.stepChecks({ evidence: { verdict: "pass", kind: "test", cite: "x", pass: 12, fail: 0, at: "" }, verify: null, checks: null } as never, async () => true, async () => "failed"), "failed", "the builder's own pass does not outvote the lane");
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  assert.deepEqual(pass.held.map((h) => h.reason), [VERIFICATION_WORDS.es.failed("test")]);
  assert.equal(((await threadAction(db, await resolveThread(db, "verde"), { message_id: msg, action: "aceptar" }, "po")) as Json).error, "CHECKS_NOT_PASSED");
  assert.deepEqual(await acceptedBy(step), []);

  // The machine could not run them: an error is not green either.
  await setVerification(db, asked.id!, { status: "error", hold: "no pude preparar una copia limpia", checks: [] });
  assert.equal(await commitChecks(db, p, t, sha("1")), "failed");
  assert.deepEqual((await sweepAutoAccept(db)).accepted, []);

  // The commit passes: approved, in the product owner's name.
  await recordVerification(db, { projectId: pid, commit: sha("1"), scope: "step", source: "lane", ok: true, items: LIST, checks: laneCheck(true), task: { id: t.id, key: step }, branch: ini.branch });
  assert.equal((await verificationOf(db, pid, sha("1"))).state, "pass");
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, [step]);
  assert.deepEqual(await acceptedBy(step), ["po"]);

  // Step 2: the builder's result on record is of an older commit; the lane's pass on the delivered commit is the pass
  // on the last commit.
  const second = ini.steps[1]!;
  const t2 = (await sqlDb().query.tasks.findFirst({ where: (x, { eq }) => eq(x.key, second) }))!;
  await deliver(ini, second, sha("2"), ["src/app/carrito/total.tsx"], sha("0"));
  await recordVerification(db, { projectId: pid, commit: sha("2"), scope: "step", source: "lane", ok: true, items: LIST, checks: laneCheck(true), task: { id: t2.id, key: second }, branch: ini.branch });
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, [second]);
  assert.deepEqual(await acceptedBy(second), ["po"]);
});

test("PLA-348: a step on one branch whose own commit passed is approved while the pull request's checks run again for a sibling; a failed run of theirs still holds", async () => {
  const pid = await pidOf("verde");
  const ini = await initiative("verde", "Lista de deseos", 3, 84);
  const [a, b, c] = ini.steps as [string, string, string];
  const task = async (key: string) => (await sqlDb().query.tasks.findFirst({ where: (x, { eq }) => eq(x.key, key) }))!;
  const lanePass = async (key: string, commit: string) => recordVerification(db, { projectId: pid, commit, scope: "step", source: "lane", ok: true, items: LIST, checks: laneCheck(true), task: { id: (await task(key)).id, key }, branch: ini.branch });
  // The pull request is checked at the branch's newest commit (a sibling's), and that run is still going.
  await raw.query(`update pull_requests set ci_state = 'pending' where number = $1 and repo = 'acme/verde'`, [ini.pr]);

  // Its own commit has not passed yet: it waits, as before.
  await deliver(ini, a, sha("c"), ["src/app/deseos/page.tsx"]);
  let pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  const holdsBefore = (await eventsOf(a, atEnd.AT_END_EV.held)).length;
  // Its own commit passed in the lane: approved now, not when the sibling's run ends.
  await lanePass(a, sha("c"));
  pass = await sweepAutoAccept(db);
  assert.deepEqual([pass.accepted, pass.held], [[a], []]);
  assert.deepEqual(await acceptedBy(a), ["po"]);
  assert.equal((await eventsOf(a, atEnd.AT_END_EV.held)).length, holdsBefore, "no hold was written for a wait that was not its own");

  // The rule, alone: only a step on one branch with a pass of its own skips the wait.
  const ticket = { evidence: { verdict: "pass", kind: "test", cite: "x", pass: 3, fail: 0, at: "" }, verify: null, checks: { ci: "pending" } } as never;
  assert.equal(await atEnd.stepChecks(ticket, async () => false, async () => "pass", { oneBranch: true }), "green");
  assert.equal(await atEnd.stepChecks(ticket, async () => false, async () => "pass"), "running", "a pull request of its own waits for its checks");
  assert.equal(await atEnd.stepChecks(ticket, async () => true, async () => "running", { oneBranch: true }), "running");
  assert.equal(await atEnd.stepChecks(ticket, async () => true, async () => "unasked", { oneBranch: true }), "running", "no lane result: the pull request's checks are the only ones");

  // Two sweeps asked for at once (the heartbeat's and the one a passed verification asks for) approve it once.
  await deliver(ini, b, sha("d"), ["src/app/deseos/total.tsx"]);
  await lanePass(b, sha("d"));
  kickAutoAccept(db);
  const both = await Promise.all([sweepAutoAccept(db), sweepAutoAccept(db)]);
  await autoAcceptSettled();
  assert.deepEqual(await acceptedBy(b), ["po"], JSON.stringify(both));

  // The pull request's checks failed: that still holds a step, whatever the lane said of its commit.
  await raw.query(`update pull_requests set ci_state = 'failure' where number = $1 and repo = 'acme/verde'`, [ini.pr]);
  await deliver(ini, c, sha("e"), ["src/app/deseos/vacio.tsx"]);
  await lanePass(c, sha("e"));
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  assert.equal(pass.held.length, 1);
  assert.deepEqual(await acceptedBy(c), []);
});

test("b: where the lane is not asked (no list, or the project keeps its checks inside finish) the read is the one it was", async () => {
  const p = (await sqlDb().query.projects.findFirst({ where: (x, { eq }) => eq(x.slug, "fotos") }))!;
  const ini = await initiative("fotos", "Sin lista", 1, 81);
  const t = (await sqlDb().query.tasks.findFirst({ where: (x, { eq }) => eq(x.key, ini.steps[0]!) }))!;
  assert.equal(await commitChecks(db, p, t, sha("7"), { git: fakeGit as never }), "unasked");
  const inFinish = { ...p, settings: { ...p.settings, qa: { verify: LIST, verify_on_finish: true } } };
  assert.equal(await commitChecks(db, inFinish as never, t, sha("7"), { git: fakeGit as never }), "unasked");
  const ticket = { evidence: { verdict: "pass", kind: "test", cite: "x", pass: 3, fail: 0, at: "" }, verify: null, checks: null } as never;
  assert.equal(await atEnd.stepChecks(ticket, async () => true, async () => "unasked"), "green");
  assert.equal(await atEnd.stepChecks(ticket, async () => false, async () => "unasked"), "missing");
  assert.equal(await atEnd.stepChecks(ticket, async () => false, async () => "pass"), "green");
  assert.equal(await atEnd.stepChecks(ticket, async () => true, async () => "running"), "running");
  assert.equal(await atEnd.stepChecks(ticket, async () => true, async () => "missing"), "missing");
});

test("d: a step of an initiative on one branch records no photo hold, with or without its marker, and with a photo check on", async () => {
  const pid = await pidOf("fotos");
  const ini = await initiative("fotos", "Galería", 1, 82);
  const step = ini.steps[0]!;
  await deliver(ini, step, sha("3"), ["src/app/galeria/page.tsx"]);
  // It shows a screen (a muestra) on a project Plania photographs, and its marker is not written yet (probador null):
  // read as any delivery it would wait for pictures of its own.
  await raw.query(`update tasks set muestra = $2::jsonb, probador = null where key = $1`, [step, JSON.stringify({ frase: "La galería", vistas: [{ key: "galeria", label: "Galería", path: "/galeria" }], pasos: [] })]);
  // And the owner has a photo check on: for any other delivery it holds the automatic accept.
  await raw.query(`insert into review_checks (project_id, name, what, runs_on, message, state, approved_at) values ($1, 'Mira el botón', 'El botón se ve entero.', 'photo', 'Mira el botón', 'active', now())`, [pid]);
  const [card] = (await cards("fotos")).filter((d) => d.ref === step);
  assert.ok(card, "the delivery is read");
  assert.deepEqual([card.photos_note ?? null, card.photos_pending ?? false], [null, false]);
  const pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, [step], JSON.stringify(pass.held));
  assert.deepEqual(await eventsOf(step, atEnd.AT_END_EV.held), [], "no hold was recorded on the step");
  assert.deepEqual(await acceptedBy(step), ["po"]);
  await raw.query(`delete from review_checks where project_id = $1`, [pid]);
});

// PLA-I109-2: the final card carries «Fotos del cambio»: each step's own photos, framed on the part that changed, and
// one line for a step that changes no screen. No pass, no states, no reel of step pictures.
test("c: the owner's final card of an initiative carries each step's photos of the change and names the steps with no screen", async () => {
  const ini = await initiative("fotos", "Portada nueva", 2, 83);
  await deliver(ini, ini.steps[0]!, sha("a"), ["src/app/page.tsx"]);
  await deliver(ini, ini.steps[1]!, sha("b"), ["src/app/hero.tsx"]);
  assert.equal((await sweepAutoAccept(db)).accepted.length, 2);
  assert.equal((await sweepLandings(db)).find((o) => o.key === ini.i)?.outcome, "asked");
  const card = async () => (await cards("fotos")).find((d) => d.ref === ini.i && d.kind === "question")!;
  const first = await card();
  assert.ok(first?.final, "the owner's one card");
  const qid = String(first.id).replace(/^q-/, "");
  await raw.query("update tasks set se_ve = false where key = $1", [ini.steps[1]]);
  await seedLooks(db, "fotos", ini.steps[0]!, [{ key: "portada", label: "Portada", path: "/" }], sha("a"));
  const f = (await card()).fotos as Json;
  assert.equal(f.key, ini.i);
  assert.deepEqual(
    f.pasos.map((p: Json) => [p.key, p.se_ve, p.fotos.map((x: Json) => [x.key, x.viewport, !!x.part])]),
    [
      [ini.steps[0], true, [["portada", "desktop", true], ["portada", "phone", true]]],
      [ini.steps[1], false, []],
    ],
  );
  assert.equal("reel" in first, false, "no reel of step pictures");
  assert.ok((await finalFotos(db, [qid])).fotos.has(qid), "the photos of the change instead");
});

// PLA-I109-3: the card draws «Fotos del cambio» (one gallery) before the answer; a step with no screen is one line.
test("c: the screen draws the initiative's photos of the change as one gallery, and one line per step with no screen", () => {
  setLanguage("es");
  const f = { key: "X-I1", pasos: [
    { key: "X-I1-1", title: "Portada", frase: "La portada muestra la saga.", se_ve: true, fotos: [{ id: "a", key: "portada", label: "Portada", path: "/", viewport: "desktop", image_url: "/a.png", width: 1440, height: 2000, part: { x: 0, y: 1200, w: 1440, h: 300 } }] },
    { key: "X-I1-2", title: "Reglas del cobro", frase: null, se_ve: false, fotos: [] },
  ] };
  const view = fotosCambio.fotosDeIniciativa(f)!;
  assert.deepEqual(view.fotos.map((x) => [x.id, x.step?.key, x.current]), [["a", "X-I1-1", true]]);
  assert.deepEqual(view.sinPantalla, [{ key: "X-I1-2", title: "Reglas del cobro" }]);
  assert.equal(fotosCambio.fotosDeIniciativa({ key: "X", pasos: [] }), null, "nothing to show: no section");
  assert.equal(fotosCambio.fotosCambioWords("es").sinPantallaPaso("Reglas del cobro"), "«Reglas del cobro» no cambia ninguna pantalla: no hay foto que mirar.");
  const card = src("ui/src/components/corriente/pendiente.tsx");
  assert.match(card, /\{d\.kind === "question" && d\.fotos && <FotosFinal f=\{d\.fotos\} \/>\}/);
  assert.ok(card.indexOf("<FotosFinal") < card.indexOf("<Options d={d}"), "the pictures come before the answer");
  const fotos = src("ui/src/components/corriente/fotos-final.tsx");
  assert.match(fotos, /<FotosCambio fotos=\{view\.fotos\} compact \/>/);
  assert.doesNotMatch(fotos, /Frame/);
});

// PLA-I121-1: after «Quiero cambios», the card opens on what is new; what he already saw is apart and labeled.
test("c: the photos from before the owner's last request for changes are marked old; a withdrawn review or an approval marks none", async () => {
  const ini = await initiative("fotos", "Ficha nueva", 2, 84);
  await deliver(ini, ini.steps[0]!, sha("a"), ["src/app/ficha.tsx"]);
  await seedLooks(db, "fotos", ini.steps[0]!, [{ key: "ficha", label: "Ficha", path: "/ficha" }], sha("a"));
  await deliver(ini, ini.steps[1]!, sha("b"), ["src/app/fondo.tsx"]);
  await seedLooks(db, "fotos", ini.steps[1]!, [{ key: "fondo", label: "Fondo", path: "/fondo" }], sha("b"));
  const taskId = await idOf(ini.i);
  await raw.query(`update capture_stills set taken_at = now() - interval '3 hours' where task_id = $1`, [await idOf(ini.steps[0]!)]);
  // A review asked this many minutes ago, answered (or withdrawn by Plania) ten minutes later.
  const review = async (askedAgo: number, answer: string | null, by = "owner") => {
    const id = (await raw.query(
      `insert into questions (project_id, task_id, question, asked_by, asked_at, answer, answered_by, answered_at, human_only)
       select project_id, id, 'Revisa', '{"agent":"po-fotos","session_id":"s"}'::jsonb, now() - make_interval(mins => $2), $3::text,
         case when $3::text is null then null else $4::jsonb end, case when $3::text is null then null else now() - make_interval(mins => $2 - 10) end, true
       from tasks where id = $1 returning id`,
      [taskId, askedAgo, answer, JSON.stringify({ agent: by, session_id: "s" })],
    )).rows[0].id as string;
    await ev(ini.i, "modulo.revision", { question_id: id, steps: ini.steps });
    return id;
  };
  const olds = async (qid: string) => (await finalFotos(db, [qid])).fotos.get(qid)!.pasos.map((p) => p.fotos.map((x) => x.old));
  const first = await review(170, "Se ve horrible");
  assert.deepEqual(await olds(first), [[false, false], [false, false]], "a first review: its own answer marks nothing");
  const now = await review(1, null);
  assert.deepEqual(await olds(now), [[true, true], [false, false]], "the step photographed since is the new one");
  // The same past, had Plania withdrawn the review or the owner approved it.
  await raw.query(`update questions set answered_by = '{"agent":"plania","session_id":"system"}'::jsonb where id = $1`, [first]);
  assert.deepEqual(await olds(now), [[false, false], [false, false]], "withdrawn by Plania");
  await raw.query(`update questions set answered_by = '{"agent":"owner","session_id":"web"}'::jsonb, answer = 'Se ve bien' where id = $1`, [first]);
  assert.deepEqual(await olds(now), [[false, false], [false, false]], "approved");
});

test("c: the final card's gallery holds the new photos, the old ones go apart, and it is never empty", () => {
  setLanguage("es");
  const foto = (id: string, old: boolean) => ({ id, key: id, label: id, path: "/", viewport: "desktop", image_url: `/${id}.png`, width: 1440, height: 2000, part: null, old });
  const paso = (k: string, ...fotos: ReturnType<typeof foto>[]) => ({ key: k, title: k, frase: null, se_ve: true, fotos });
  const ids = (v: ReturnType<typeof fotosCambio.fotosDeIniciativa>) => [v!.fotos.map((x) => x.id), v!.antes.map((x) => x.id)];
  const mixed = fotosCambio.fotosDeIniciativa({ key: "X", pasos: [paso("1", foto("naranja", true)), paso("2", foto("neutro", false))] });
  assert.deepEqual(ids(mixed), [["neutro"], ["naranja"]]);
  assert.equal(fotosCambio.staleOf(mixed!.antes[0]!), "de antes del último cambio");
  assert.equal(fotosCambio.staleOf(mixed!.fotos[0]!), null);
  const none = fotosCambio.fotosDeIniciativa({ key: "X", pasos: [paso("1", foto("naranja", true))] });
  assert.deepEqual(ids(none), [["naranja"], []], "nothing newer: shown, with its label");
  assert.equal(fotosCambio.staleOf(none!.fotos[0]!), "de antes del último cambio");
  assert.match(src("ui/src/components/corriente/fotos-final.tsx"), /<details className="cor-fotos-antes"/);
});

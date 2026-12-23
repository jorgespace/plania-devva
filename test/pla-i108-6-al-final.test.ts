// PLA-I108-6: «Al final» for real. The product owner approves each step on green checks, the owner gets one card when
// the initiative is finished, a step of a fixed kind waits for him while the others go on, and with «Siempre» he is
// never asked twice. Throwaway database; gh is a fake (releaseGh.run) and git is a fake (setAskingDeps): no real
// GitHub, no real git.
//   check 1   the product owner approves each step on green checks; nothing reaches the owner before the end
//   check 2   one card at the end: the before/after read, what was assumed, approve or changes; it lands at once
//   check 3   a step that touches sign-in waits for the owner; the other steps are approved
//   check 4   a risky file in one step does not hold the later steps that do not touch it (the step's own commits)
//   check 5   with «Siempre», never the accepts of every step and the module review on top
//   check 6   the prediction when the plan is delivered
//   check 7   every hold of the automatic accept is kept with its reason and read on the step
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const writes = await import("../src/mcp/writes.js");
const { answer } = await import("../src/mcp/questions.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const one = await import("../src/runner/one-branch.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { changedFiles, stepStartOf } = await import("../src/runner/touched.js");
const { setAskingDeps } = await import("../src/asking/facts.js");
const atEnd = await import("../src/asking/at-end.js");
const duties = await import("../src/asking/po-duties.js");
const { assumedOf } = await import("../src/asking/assumed.js");
const { passOnHead } = await import("../src/api/company-decisions.js");
const { sweepAutoAccept, markAlone, clearAloneCacheForTests, stepAsking } = await import("../src/api/auto-accept.js");
const { decisionsRead, actOnDecision } = await import("../src/api/company-decisions.js");
const { landingDecision, sweepLandings } = await import("../src/api/landing.js");
const { MODULE_REVIEW_WORDS, sweepModuleReviews, finalFotos } = await import("../src/api/module-review.js");
const { ideaDetail } = await import("../src/api/company-idea.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const po = { actor: { agent: "po-tienda", session_id: "po-i108-6" } };
const sha = (c: string) => c.repeat(40);
const AT_END = { screen: "at_end", behaviour: "at_end", internal: "at_end", research: "at_end" } as const;

// What each commit range changes, for the fake git: "<from>..<to>" (a step's own commits) or "base...<ref>" (everything
// a branch adds over the start branch).
const diffs = new Map<string, string[]>();
const gitCalls: string[][] = [];
const fakeGit = async (args: string[]) => {
  gitCalls.push(args);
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
  // tienda: every free kind at «Al final», and a review per step with no switch on, so nothing but the level lets a
  // step in. siempre: nothing set (one review per module, the default). paso: a review per step, nothing set.
  await raw.query(
    `insert into projects (slug, title, key_prefix, runs_paused, settings) values
      ('tienda','Tienda','TND', false, $1::jsonb),
      ('siempre','Siempre','SIE', false, '{"github":{"repo":"acme/siempre"},"qa":{"enabled":false}}'),
      ('paso','Paso','PAS', false, '{"github":{"repo":"acme/paso"},"qa":{"enabled":false},"velocidad":{"revision":"por_paso"}}')`,
    [JSON.stringify({ github: { repo: "acme/tienda" }, qa: { enabled: false }, velocidad: { revision: "por_paso" }, asking: { levels: AT_END } })],
  );
  await raw.query(
    `insert into agents (slug, name, role, kind, adapter, project_id, role_template)
     select 'po-' || slug, 'PO', 'product-owner', 'bot', 'claude_code', id, 'product-owner' from projects
     union all select 'taller-' || slug, 'Taller', 'taller', 'coder', 'claude_code', id, 'taller' from projects`,
  );
  ({ db, close: closeDb } = makeDb());
  for (const slug of ["tienda", "siempre", "paso"]) await resolveThread(db, slug);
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
const statusOf = async (key: string) => (await raw.query(`select status from tasks where key = $1`, [key])).rows[0].status as string;
const idOf = async (key: string) => (await raw.query(`select id from tasks where key = $1`, [key])).rows[0].id as string;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });

/** An initiative on one branch with n steps and its one open pull request into the start branch. */
async function initiative(project: string, title: string, n: number, pr: number) {
  const url = `https://github.com/acme/${project}/pull/${pr}`;
  const branch = `plania/${project}-${pr}`;
  const actor = { actor: { agent: `po-${project}`, session_id: "po-i108-6" } };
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

/** What finish writes for a step on one branch (its range, In review, its Done-when checked), Taller's delivery in the
 *  project thread, and the step's own files for the fake git. result: the newest result on its last commit. */
async function deliver(ini: Ini, key: string, to: string, files: string[], o: { result?: "pass" | "fail" | null } = {}) {
  const id = await idOf(key);
  const range = await one.nextStepRange(db, id, { initiativeId: await idOf(ini.i), branch: ini.branch }, to);
  if (range) await ev(key, one.STEP_COMMITS_EVENT, range, `taller-${ini.project}`);
  diffs.set(range?.from ? `${range.from}..${to}` : `base...${to}`, files);
  diffs.set(`base...origin/${ini.branch}`, [...new Set([...(diffs.get(`base...origin/${ini.branch}`) ?? []), ...files])]);
  await raw.query(`update tasks set status = 'In review', status_changed_at = now(), pr_url = $2, branch = $3, owner = null, lease_until = null, cambio = 'se_ve' where key = $1`, [key, ini.url, ini.branch]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = $1`, [id]);
  if (o.result !== null) await result(ini, key, to, o.result ?? "pass");
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = $1)`, [ini.project])).rows[0].id;
  const title = (await raw.query(`select title from tasks where key = $1`, [key])).rows[0].title;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, $2, 'taller', 'Listo para revisar.', $3::jsonb)`, [thread, `taller-${ini.project}`, JSON.stringify([{ kind: "ticket", ref: key, title }, { kind: "pr", ref: ini.url, title: "PR" }])]);
}
const result = (ini: Ini, key: string, commit: string, verdict: "pass" | "fail") =>
  raw.query(
    `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', $2, 'pnpm test', $3::jsonb, $4, $5, $6::jsonb from tasks where key = $1`,
    [key, verdict, JSON.stringify(verdict === "pass" ? { pass: 12, fail: 0 } : { pass: 10, fail: 2 }), commit, ini.branch, JSON.stringify({ agent: `taller-${ini.project}` })],
  );
const acceptedBy = async (key: string) => (await eventsOf(key, one.STEP_ACCEPTED_EVENT)).map((e) => e.by as string);

/** What waits on the owner in a project, as the screen reads it: open decisions that still carry an action. */
async function ownerCards(project: string): Promise<Json[]> {
  clearAloneCacheForTests();
  const all = await decisionsRead(db);
  await markAlone(db, all, { git: fakeGit as never });
  return all.filter((d) => d.project === project && d.state === null && d.actions.length > 0) as Json[];
}

test("check 1: with «Al final» the product owner approves each step on green checks, and the owner gets nothing until the initiative is finished", async () => {
  const ini = await initiative("tienda", "Carrito nuevo", 3, 90);
  await deliver(ini, ini.steps[0]!, sha("1"), ["src/app/carrito/page.tsx"]);
  await deliver(ini, ini.steps[1]!, sha("2"), ["src/app/carrito/total.tsx"]);

  // The project reviews every step and no switch is on: only the level lets these in, in the product owner's name.
  const first = await sweepAutoAccept(db);
  assert.deepEqual(new Set(first.accepted), new Set([ini.steps[0], ini.steps[1]]));
  assert.deepEqual(first.held, []);
  assert.deepEqual(await acceptedBy(ini.steps[0]!), ["po"]);
  assert.deepEqual(await acceptedBy(ini.steps[1]!), ["po"]);
  const accepted = (await raw.query(`select payload from domain_events where type = 'change.accepted' and task_key = $1`, [ini.steps[0]])).rows[0]?.payload as Json | undefined;
  if (accepted) assert.equal(accepted.by, "po", "the accept is a domain fact in the product owner's name, never the owner's");

  // Two of three steps are in and the third is being built: nothing is on the owner's side.
  assert.deepEqual(await ownerCards("tienda"), []);
  assert.deepEqual((await sweepLandings(db)).filter((o) => o.key === ini.i), [], "not ready: no card, no merge");
  assert.equal((await raw.query(`select count(*)::int as n from questions where project_id = (select id from projects where slug = 'tienda')`)).rows[0].n, 0);

  // The third step's checks have not run yet (no result) while a run of them is on its way (CI pending): it waits. It
  // is never approved on a missing result, and it is not handed to the owner either.
  await deliver(ini, ini.steps[2]!, sha("3"), ["src/app/carrito/vacio.tsx"], { result: null });
  await raw.query(`update pull_requests set ci_state = 'pending' where url = $1`, [ini.url]);
  let pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  assert.equal(pass.held.length, 1);
  assert.deepEqual(await acceptedBy(ini.steps[2]!), []);
  assert.deepEqual(await ownerCards("tienda"), [], "a step whose checks are still running is not the owner's");

  // The checks ended red: never approved.
  await raw.query(`update pull_requests set ci_state = 'none' where url = $1`, [ini.url]);
  await result(ini, ini.steps[2]!, sha("3"), "fail");
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, []);
  assert.deepEqual(await acceptedBy(ini.steps[2]!), []);

  // Green on its last commit: approved.
  await result(ini, ini.steps[2]!, sha("3"), "pass");
  pass = await sweepAutoAccept(db);
  assert.deepEqual(pass.accepted, [ini.steps[2]]);
  assert.deepEqual(await acceptedBy(ini.steps[2]!), ["po"]);
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "In review"], "nothing is merged step by step");

  // Finished: one card, the owner's, and nothing lands before he answers it.
  assert.equal((await sweepLandings(db)).find((o) => o.key === ini.i)?.outcome, "asked");
  const cards = await ownerCards("tienda");
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.kind, "question");
  assert.equal(cards[0]!.body, "«Carrito nuevo» está terminada: PO aprobó sus 3 pasos con las comprobaciones en verde, sin pedirte nada. Mira las fotos del cambio y lo que se asumió. Con «Se ve bien» entra completa a la copia de prueba; publicar sigue siendo tuyo.");
  assert.equal((await sweepLandings(db)).find((o) => o.key === ini.i)?.detail, "review_open");
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["In review", "In review", "In review"]);
});

test("check 2: the one card carries what was assumed and the two answers; «Se ve bien» lands the whole initiative at once, and publishing is not done for him", async () => {
  const ini = await initiative("tienda", "Lista de deseos", 2, 91);
  // The team asked something that is not human-only while building, and the product owner answered it.
  const q = (await raw.query(
    `insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by) select project_id, id, '¿La lista se guarda por persona o por dispositivo?', '{}', '{}', false, '{"agent":"taller-tienda","session_id":"run-1"}'::jsonb from tasks where key = $1 returning id`,
    [ini.steps[0]],
  )).rows[0].id as string;
  await answer(db, { project: "tienda", question_id: q, answer: "Por persona: así la ve en todos sus dispositivos." }, po);
  // And one the owner answered himself: it is not an assumption.
  const mine = (await raw.query(
    `insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by) select project_id, id, '¿Cuántos productos caben?', '{}', '{}', false, '{"agent":"taller-tienda","session_id":"run-1"}'::jsonb from tasks where key = $1 returning id`,
    [ini.steps[1]],
  )).rows[0].id as string;
  await answer(db, { project: "tienda", question_id: mine, answer: "Cincuenta." }, { ...webCtx, tool: "screen.answer" });

  await deliver(ini, ini.steps[0]!, sha("a"), ["src/app/deseos/page.tsx"]);
  await deliver(ini, ini.steps[1]!, sha("b"), ["src/app/deseos/boton.tsx"]);
  assert.equal((await sweepAutoAccept(db)).accepted.length, 2);
  assert.equal((await sweepLandings(db)).find((o) => o.key === ini.i)?.outcome, "asked");

  const [card] = (await ownerCards("tienda")).filter((d) => d.ref === ini.i);
  assert.ok(card, "one card for the initiative");
  assert.deepEqual(card.options.map((o: Json) => o.label), [MODULE_REVIEW_WORDS.es.ok, MODULE_REVIEW_WORDS.es.changes]);
  assert.deepEqual(card.final, {
    assumed: [{ question: "¿La lista se guarda por persona o por dispositivo?", answer: "Por persona: así la ve en todos sus dispositivos.", step: "Lista de deseos paso 1", from: "build" }],
    by_po: 2,
    steps: 2,
  });
  // The photos of the change and the close go through the one read (no close ran in this test).
  const qid = String(card.id).replace(/^q-/, "");
  assert.equal((await finalFotos(db, [qid])).closes.get(qid) ?? null, null);

  // His «Se ve bien» on the card lands it in the same request: the steps are in the test copy when the card answers.
  const done = (await actOnDecision(db, card.id, { action: "elegir", option: [1] } as never)) as Json;
  assert.equal(done.error, undefined, JSON.stringify(done));
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Merged", "Merged"]);
  const [merged] = await eventsOf(ini.i, "pr.merged");
  assert.deepEqual([merged!.by, merged!.steps.map((s: Json) => s.by)], ["screen", ["po", "po"]]);
  // Publishing stays his: nothing was released by the approval.
  assert.deepEqual(await eventsOf(ini.i, "release.shipped"), []);
  assert.equal((await raw.query(`select count(*)::int as n from tasks where parent_id = $1 and status = 'Released'`, [await idOf(ini.i)])).rows[0].n, 0);
});

test("checks 3, 4 and 7: a step that touches sign-in waits for the owner with its reason kept; the later steps, which do not touch that file, are approved", async () => {
  const ini = await initiative("tienda", "Cuenta de cliente", 3, 92);
  // Step 1 adds a sign-in file. Steps 2 and 3 build on the same branch and never touch it.
  await deliver(ini, ini.steps[0]!, sha("4"), ["src/auth/login.ts", "src/app/cuenta/page.tsx"]);
  await deliver(ini, ini.steps[1]!, sha("5"), ["src/app/cuenta/pedidos.tsx"]);
  await deliver(ini, ini.steps[2]!, sha("6"), ["src/app/cuenta/direcciones.tsx"]);
  // The branch as a whole carries the sign-in file: read that way, every step would be held (the old read).
  assert.ok(diffs.get(`base...origin/${ini.branch}`)!.includes("src/auth/login.ts"));
  const whole = await stepAsking(db, (await raw.query(`select slug, settings from projects where slug = 'tienda'`)).rows[0], (await sqlDb().query.tasks.findFirst({ where: (t, { eq }) => eq(t.key, ini.steps[1]!) }))!, null);
  assert.deepEqual(whole.c.fixed, ["sign_in"], "without the step's own range the branch's sum is read");

  gitCalls.length = 0;
  const out = await sweepAutoAccept(db);
  assert.deepEqual(new Set(out.accepted), new Set([ini.steps[1], ini.steps[2]]), "the other steps go on");
  assert.deepEqual(out.held, [{ ref: ini.steps[0], reason: "Toca el inicio de sesión: siempre te pregunta, la decides tú. Por src/auth/login.ts." }]);
  assert.deepEqual(await acceptedBy(ini.steps[0]!), []);
  // Each step was read from its own commits.
  const specs = gitCalls.filter((a) => a[0] === "diff" && a.includes("--name-only")).map((a) => a.slice(2).join(" "));
  assert.deepEqual(new Set(specs), new Set([`${sha("4")} ${sha("5")}`, `${sha("5")} ${sha("6")}`, `origin/sandbox...${sha("4")}`]));

  // Check 3: the held step is the owner's, and says why; the initiative does not land without it.
  const cards = (await ownerCards("tienda")).filter((d) => d.ref === ini.steps[0]);
  assert.equal(cards.length, 1);
  // PLA-359: the hold now carries the owner's question too: the kind's sentence, with the rule behind «Ver el código».
  const motivo = "Toca el inicio de sesión: siempre te pregunta, la decides tú. Por src/auth/login.ts.";
  assert.deepEqual(cards[0]!.sola, { entra: false, motivo, pregunta: { pregunta: "Este cambio toca cómo se entra a la app. Revisa que nadie quede fuera ni entre quien no debe antes de aceptar.", si_falla: null, detalle: motivo, propia: false } });
  assert.ok(cards[0]!.actions.includes("aceptar"));
  assert.deepEqual((await sweepLandings(db)).filter((o) => o.key === ini.i), []);

  // Check 7: the reason is kept on the step, once however many sweeps pass, and the step's read carries it.
  await sweepAutoAccept(db);
  await sweepAutoAccept(db);
  const held = await eventsOf(ini.steps[0]!, atEnd.AT_END_EV.held);
  assert.deepEqual(held, [{ reason: "Toca el inicio de sesión: siempre te pregunta, la decides tú. Por src/auth/login.ts.", waits: false }]);
  assert.deepEqual(await eventsOf(ini.steps[1]!, atEnd.AT_END_EV.held), []);
  const read = (await (await app.request(`/api/projects/tienda/tasks/${ini.steps[0]}`, { headers: owner() })).json()) as Json;
  assert.equal(read.accept_holds.length, 1);
  assert.deepEqual([read.accept_holds[0].reason, read.accept_holds[0].waits], [held[0]!.reason, false]);
  assert.match(read.accept_holds[0].at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(((await (await app.request(`/api/projects/tienda/tasks/${ini.steps[1]}`, { headers: owner() })).json()) as Json).accept_holds, []);

  // While the shared pull request's checks run again (a later step was pushed) the held step still waits for the owner:
  // its record keeps his reason, and the wait's words are not written over it as a hold that never ends.
  await raw.query(`update pull_requests set ci_state = 'pending' where url = $1`, [ini.url]);
  assert.deepEqual((await sweepAutoAccept(db)).held.map((h) => h.ref), [ini.steps[0]]);
  await raw.query(`update pull_requests set ci_state = 'none' where url = $1`, [ini.url]);
  await sweepAutoAccept(db);
  assert.deepEqual(await eventsOf(ini.steps[0]!, atEnd.AT_END_EV.held), held, "one hold on record, with the owner's reason");

  // The owner accepts the held step himself; then the one card comes, for the two the product owner approved.
  const acted = (await actOnDecision(db, cards[0]!.id, { action: "aceptar" } as never)) as Json;
  assert.equal(acted.error, undefined, JSON.stringify(acted));
  assert.deepEqual(await acceptedBy(ini.steps[0]!), ["screen"]);
  assert.equal((await sweepLandings(db)).find((o) => o.key === ini.i)?.outcome, "asked");
  const q = (await raw.query(`select question from questions where task_id = $1`, [await idOf(ini.i)])).rows[0].question as string;
  assert.match(q, /PO aprobó 2 de sus 3 pasos/);
});

test("check 4: a live step's own files on the initiative's branch start where the step started, not at the start branch", async () => {
  const ini = await initiative("tienda", "Buscador", 2, 93);
  assert.equal(await stepStartOf(db, await idOf(ini.steps[0]!)), null, "the first step starts at the start branch");
  await deliver(ini, ini.steps[0]!, sha("7"), ["src/payments/stripe.ts"]);
  // Step 2 is being built on the same worktree: its own commits start at step 1's last one.
  assert.equal(await stepStartOf(db, await idOf(ini.steps[1]!)), sha("7"));
  // A step delivered again starts where it started the first time.
  await deliver(ini, ini.steps[1]!, sha("8"), ["src/app/buscar/page.tsx"]);
  assert.equal(await stepStartOf(db, await idOf(ini.steps[1]!)), sha("7"));

  const seen: string[][] = [];
  const git = async (args: string[]) => (seen.push(args), { code: 0, stdout: args[0] === "log" ? "src/app/buscar/page.tsx\n" : "", stderr: "" });
  // process.cwd() is a git checkout, which is all changedFiles asks of the folder; every git call is the fake's.
  assert.deepEqual(await changedFiles(process.cwd(), git as never, "sandbox", sha("7")), ["src/app/buscar/page.tsx"]);
  assert.equal(seen[0]!.at(-1), `${sha("7")}..HEAD`, "only the commits since the step started");
  seen.length = 0;
  await changedFiles(process.cwd(), git as never, "sandbox");
  assert.equal(seen[0]!.at(-1), "origin/sandbox..HEAD", "an old-shape step is read as before");
});

test("check 5: with «Siempre» the owner approves once: his own accepts of every step land it with no module review on top", async () => {
  const s = (status: string, by: string | null) => ({ status, accepted: by ? { commit: sha("1"), by } : null });
  const base = { steps: [s("In review", "screen"), s("In review", "screen")], closeCleared: true, pr: true, ci: "success", revision: "por_modulo" as const, review: "none" as const, paused: false };
  // He accepted every step: the landing is his and nothing more is asked, under either way of reviewing.
  assert.deepEqual(landingDecision(base), { do: "land", by: "screen" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso" }), { do: "land", by: "screen" });
  // The steps were accepted for him (on their photos, or by the product owner): only the review is asked.
  assert.deepEqual(landingDecision({ ...base, steps: [s("In review", "auto"), s("In review", "auto")] }), { do: "ask" });
  assert.deepEqual(landingDecision({ ...base, steps: [s("In review", "screen"), s("In review", "auto")] }), { do: "ask" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", steps: [s("In review", "po"), s("In review", "po")] }), { do: "ask" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", steps: [s("In review", "po"), s("In review", "po")], review: "ok" }), { do: "land", by: "screen" });
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", steps: [s("In review", "po"), s("In review", "po")], review: "other" }), { do: "wait", why: "review_changes" });
  // A review per step with a switch on stays Plania's landing, as before.
  assert.deepEqual(landingDecision({ ...base, revision: "por_paso", steps: [s("In review", "auto"), s("In review", "screen")] }), { do: "land", by: "auto" });

  // On the store: one review per module (the default), an initiative on one branch, both steps accepted on the screen.
  const ini = await initiative("siempre", "Reseñas", 2, 94);
  await deliver(ini, ini.steps[0]!, sha("c"), ["src/app/resenas/page.tsx"]);
  await deliver(ini, ini.steps[1]!, sha("d"), ["src/app/resenas/form.tsx"]);
  for (const key of ini.steps) await ev(key, one.STEP_ACCEPTED_EVENT, { commit: (await one.stepRangeOf(db, await idOf(key)))?.to ?? null, by: "screen" });
  const landed = (await sweepLandings(db)).find((o) => o.key === ini.i);
  assert.equal(landed?.outcome, "landed");
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [await idOf(ini.i)])).rows[0].n, 0, "no module review after four accepts");
  assert.deepEqual(await Promise.all(ini.steps.map(statusOf)), ["Merged", "Merged"]);
  assert.equal((await eventsOf(ini.i, "pr.merged"))[0]!.by, "screen");

  // The old shape (each step merged by itself): accepted by him one by one, the review is not asked; when one went in
  // without him, it is asked once.
  const old = async (title: string, by: string[]) => {
    const actor = { actor: { agent: "po-siempre", session_id: "po-i108-6" } };
    const i = ((await writes.createTask(db, { project: "siempre", kind: "initiative", title } as never, actor)) as Json).key as string;
    await raw.query(`update tasks set status = 'Active' where key = $1`, [i]);
    for (const [k, b] of by.entries()) {
      const key = ((await writes.createTask(db, { project: "siempre", title: `${title} paso ${k + 1}`, parent_key: i, phase: k + 1, scope: "s", checks: ["c"], work_type: "code" } as never, actor)) as Json).key as string;
      await raw.query(`update tasks set status = 'Merged' where key = $1`, [key]);
      await ev(key, "pr.merged", { number: 200 + k, by: b });
    }
    return i;
  };
  const mine = await old("Cupones", ["screen", "screen"]);
  const mixed = await old("Envíos", ["screen", "auto"]);
  assert.deepEqual(await sweepModuleReviews(db), [mixed]);
  assert.equal((await raw.query(`select count(*)::int as n from questions where task_id = $1`, [await idOf(mine)])).rows[0].n, 0);
});

test("check 6: when the plan is delivered the ficha's read says whether the initiative will need the owner before the end, and at which step", async () => {
  const levels = { asking: { levels: AT_END }, velocidad: { revision: "por_paso" as const } };
  const step = (title: string, files: string[] | null, workType = "code") => ({ title, workType, files });
  // Every kind at «Al final» and nothing fixed in the plan: not before the end.
  assert.deepEqual(atEnd.predictAsks(levels, [step("Página del carrito", ["src/app/carrito/**"]), step("Total con envío", ["src/app/carrito/total.tsx"])]), { kind: "al_final", po: true });
  // One step says it touches sign-in: that step will ask, and why; the rest go on without him.
  assert.deepEqual(atEnd.predictAsks(levels, [step("Página de la cuenta", ["src/app/cuenta/**"]), step("Entrar con correo", ["src/auth/**"]), step("Cobro", ["src/payments/stripe.ts"])]), {
    kind: "pasos",
    pasos: [
      { title: "Entrar con correo", n: 2, motivo: "fijo", kinds: ["sign_in"] },
      { title: "Cobro", n: 3, motivo: "fijo", kinds: ["payments"] },
    ],
    resto: 1,
  });
  // A step that names no files is read by its words.
  assert.deepEqual(atEnd.predictAsks(levels, [step("Borrar las cuentas viejas", null)]), { kind: "pasos", pasos: [{ title: "Borrar las cuentas viejas", n: 1, motivo: "fijo", kinds: ["deleting_data"] }], resto: 0 });
  // «Siempre» where every step is reviewed and no switch accepts for him: each step asks.
  // PLA-I111-3: a screen step asks him to look (mira).
  assert.deepEqual(atEnd.predictAsks({ velocidad: { revision: "por_paso" } }, [step("Página", ["src/app/x.tsx"])]), { kind: "pasos", pasos: [{ title: "Página", n: 1, motivo: "siempre", kinds: [], mira: true }], resto: 0 });
  // «Siempre» under one review per module (the default): the steps go in under the project's switch, one review at the end.
  assert.deepEqual(atEnd.predictAsks({}, [step("Página", ["src/app/x.tsx"])]), { kind: "al_final", po: false });
  assert.equal(atEnd.predictAsks(levels, []), null);

  // On the store: the initiative's own steps that are not delivered yet, read with the ficha.
  const actor = { actor: { agent: "po-tienda", session_id: "po-i108-6" } };
  const i = ((await writes.createTask(db, { project: "tienda", kind: "initiative", title: "Regalos" } as never, actor)) as Json).key as string;
  const a = ((await writes.createTask(db, { project: "tienda", title: "Envolver para regalo", parent_key: i, phase: 1, scope: "s", checks: ["c"], work_type: "code", areas: ["src/app/regalo/**"] } as never, actor)) as Json).key as string;
  let d = (await ideaDetail(db, "tienda", i)) as Json;
  assert.deepEqual(d.prevision, { kind: "al_final", po: true });
  const b = ((await writes.createTask(db, { project: "tienda", title: "Tarjeta de regalo con saldo", parent_key: i, phase: 2, scope: "s", checks: ["c"], work_type: "code", areas: ["src/billing/saldo.ts"] } as never, actor)) as Json).key as string;
  d = (await ideaDetail(db, "tienda", i)) as Json;
  assert.deepEqual(d.prevision, { kind: "pasos", pasos: [{ title: "Tarjeta de regalo con saldo", n: 2, motivo: "fijo", kinds: ["payments"] }], resto: 1 });
  // It is a prediction about what is left: once nothing is left to build there is none.
  await raw.query(`update tasks set status = 'Merged' where key = any($1)`, [[a, b]]);
  assert.equal(((await ideaDetail(db, "tienda", i)) as Json).prevision, null);
});

test("the product owner's other duties: the team's questions that are not human-only go to them, not to the owner; a step that failed twice goes to them once", async () => {
  const ini = await initiative("tienda", "Favoritos", 2, 95);
  const ask = async (key: string, question: string, humanOnly: boolean, agent = "taller-tienda") => {
    const id = (await raw.query(
      `insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by, status_before) select project_id, id, $2, '{}', '{}', $3, $4::jsonb, 'In progress' from tasks where key = $1 returning id`,
      [key, question, humanOnly, JSON.stringify({ agent, session_id: "run-2" })],
    )).rows[0].id as string;
    await raw.query(`update tasks set status = 'Needs owner' where key = $1`, [key]);
    return id;
  };
  const team = await ask(ini.steps[0]!, "¿Los favoritos se ordenan por fecha o por nombre?", false);
  const his = await ask(ini.steps[1]!, "¿Pagamos el plan de correos?", true);

  assert.deepEqual(await duties.routeQuestionsToPo(db), [team]);
  assert.deepEqual(await duties.routeQuestionsToPo(db), [], "once per question");
  const run = (await raw.query(`select r.task_key, a.slug, r.status from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1`, [ini.steps[0]])).rows;
  assert.deepEqual(run.map((r) => [r.slug, r.status]), [["po-tienda", "queued"]]);
  assert.deepEqual((await eventsOf(ini.steps[0]!, atEnd.AT_END_EV.question)).map((e) => e.question_id), [team]);
  // The owner's list has his own question and not the team's.
  const cards = await ownerCards("tienda");
  assert.deepEqual(cards.filter((d) => d.kind === "question" && [ini.steps[0], ini.steps[1]].includes(d.ref)).map((d) => d.id), [`q-${his}`]);
  assert.deepEqual([...(await atEnd.stepsWithPo(db))], [`tienda/${ini.steps[0]}`]);
  // Answered by the product owner, it is «Lo que asumí» at the end.
  await answer(db, { project: "tienda", question_id: team, answer: "Por fecha, lo más nuevo arriba." }, po);
  assert.deepEqual(await assumedOf(db, (await raw.query(`select id from projects where slug = 'tienda'`)).rows[0].id, { id: await idOf(ini.i), key: ini.i }), [
    { question: "¿Los favoritos se ordenan por fecha o por nombre?", answer: "Por fecha, lo más nuevo arriba.", step: "Favoritos paso 1", from: "build" },
  ]);
  // A project with nothing at «Al final» keeps its questions with the owner.
  const other = await initiative("paso", "Avisos", 1, 96);
  await ask(other.steps[0]!, "¿Con sonido?", false, "taller-paso");
  assert.deepEqual(await duties.routeQuestionsToPo(db), []);

  // A step that failed twice: the product owner's once, then the owner's.
  const tienda = (await sqlDb().query.projects.findFirst({ where: (p, { eq }) => eq(p.slug, "tienda") }))!;
  const paso = (await sqlDb().query.projects.findFirst({ where: (p, { eq }) => eq(p.slug, "paso") }))!;
  const stepOf = async (key: string) => ({ id: await idOf(key), key, workType: "code", cambio: null });
  assert.equal(await duties.rescueByPo(db, tienda, await stepOf(ini.steps[1]!), "exit 1"), true);
  assert.equal(await duties.rescueByPo(db, tienda, await stepOf(ini.steps[1]!), "exit 1"), false, "the second time it is the owner's");
  assert.equal(await duties.rescueByPo(db, paso, await stepOf(other.steps[0]!), "exit 1"), false, "not at «Al final»: the owner's, as before");
  const rescue = (await raw.query(`select r.reason, a.slug from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1`, [ini.steps[1]])).rows;
  assert.deepEqual(rescue.map((r) => r.slug), ["po-tienda"]);
  assert.match(rescue[0].reason, /failed twice in a row \(exit 1\)/);
});

test("the read of a step's checks: running waits, failed and missing never approve, green approves", async () => {
  const ini = await initiative("tienda", "Comparador", 1, 97);
  await deliver(ini, ini.steps[0]!, sha("e"), ["src/app/comparar/page.tsx"], { result: null });
  const t = (await sqlDb().query.tasks.findFirst({ where: (x, { eq }) => eq(x.key, ini.steps[0]!) }))!;
  const onHead = () => passOnHead(db, t, sha("e"), ini.branch);
  const none = { evidence: null, verify: null, checks: { open: 0, ci: null } } as never;
  assert.equal(await atEnd.stepChecks(none, onHead), "missing");
  assert.equal(await atEnd.stepChecks({ evidence: null, verify: null, checks: { open: 0, ci: "pending" } } as never, onHead), "running");
  assert.equal(await atEnd.stepChecks({ evidence: null, verify: { role: "taller", state: "queued" }, checks: null } as never, onHead), "running");
  const ev = (verdict: string, fail = 0) => ({ evidence: { verdict, kind: "test", cite: "x", pass: 3, fail, at: "" }, verify: null, checks: null }) as never;
  assert.equal(await atEnd.stepChecks(ev("fail", 1), onHead), "failed");
  assert.equal(await atEnd.stepChecks(ev("pass", 1), onHead), "failed");
  assert.equal(await atEnd.stepChecks(ev("pass"), onHead), "missing", "a pass that is not on the step's last commit");
  await result(ini, ini.steps[0]!, sha("e"), "pass");
  assert.equal(await atEnd.stepChecks(ev("pass"), onHead), "green");
});

// PLA-362: what a real project showed. Taller's question blocks its step and goes to the product owner, which hides
// it from the owner; the product owner's run ends without answering it. Both steps sat in Needs owner with nothing on
// the owner's screen.
const { ask: askQuestion } = await import("../src/mcp/questions.js");
const { runSession } = await import("../src/runner/run-session.js");
const teamAsks = async (key: string, question: string) => {
  const id = (await raw.query(
    `insert into questions (project_id, task_id, question, options, blocks, human_only, asked_by, status_before) select project_id, id, $2, '{}', array[key], false, $3::jsonb, 'In progress' from tasks where key = $1 returning id`,
    [key, question, JSON.stringify({ agent: "plania-runner", session_id: "run-0123456789abcdef" })],
  )).rows[0].id as string;
  await raw.query(`update tasks set status = 'Needs owner' where key = $1`, [key]);
  return id;
};
/** The product owner's run the routing queued for a step, ended (status ok). */
const poRunEnds = async (key: string) => {
  const run = (await raw.query(`select r.id from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1 and a.slug = 'po-tienda' order by r.queued_at desc limit 1`, [key])).rows[0].id as string;
  await raw.query(`update agent_runs set status = 'ok', started_at = now() - interval '1 minute', ended_at = now() where id = $1`, [run]);
  return run;
};

test("PLA-362 checks 1 and 3: a team question the product owner's run ended without answering goes back to the owner, once, with an event saying why", async () => {
  const ini = await initiative("tienda", "Borrador de listas", 1, 120);
  const step = ini.steps[0]!;
  const q = await teamAsks(step, "La copia de prueba responde error en todas las pantallas. ¿Puedes reiniciarla?");
  assert.ok((await duties.routeQuestionsToPo(db)).includes(q));
  assert.ok(!(await ownerCards("tienda")).some((d) => d.id === `q-${q}`), "with the product owner: hidden from the owner");
  assert.ok((await atEnd.stepsWithPo(db)).has(`tienda/${step}`));

  // Its run is still queued: it may yet answer.
  assert.ok(!(await duties.returnUnansweredToOwner(db)).includes(q));

  // The run ends with no answer: the question is the owner's again.
  const run = await poRunEnds(step);
  assert.ok((await duties.returnUnansweredToOwner(db)).includes(q));
  assert.deepEqual(await duties.returnUnansweredToOwner(db), [], "once per question");
  assert.deepEqual(await eventsOf(step, atEnd.AT_END_EV.back), [{ question_id: q, agent: "po-tienda", run_id: run, why: "the product owner's run ended without answering it" }]);
  assert.ok((await ownerCards("tienda")).some((d) => d.id === `q-${q}`), "in the owner's list again");
  assert.ok(!(await atEnd.stepsWithPo(db)).has(`tienda/${step}`), "the step is «te toca» again, not «en espera»");
  assert.ok(!(await duties.routeQuestionsToPo(db)).includes(q), "never routed to the product owner again");
  assert.equal(await statusOf(step), "Needs owner");

  // The owner answers it on the screen: the step goes on.
  await answer(db, { project: "tienda", question_id: q, answer: "Ya la reinicié." }, webCtx);
  assert.equal(await statusOf(step), "Ready");
});

test("PLA-362 check 2: the owner's answer to the product owner's own question also answers the team's question it stood in for, and the step leaves Needs owner", async () => {
  const ini = await initiative("tienda", "Recién llegó", 1, 121);
  const step = ini.steps[0]!;
  const team = await teamAsks(step, "La revisión final falla por la base de pruebas compartida. ¿Autorizas borrarla y recrearla?");
  assert.ok((await duties.routeQuestionsToPo(db)).includes(team));
  const run = (await raw.query(`select r.id from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1 and a.slug = 'po-tienda'`, [step])).rows[0].id as string;

  // The product owner's run asks the owner instead of answering (human-only, blocking nothing), as the real one did.
  const poCtx = { actor: { agent: "plania-runner", session_id: runSession(run) } };
  await raw.query(`update agent_runs set status = 'running', started_at = now() where id = $1`, [run]);
  const his = ((await askQuestion(db, { project: "tienda", key: step, question: "¿Autorizas borrar la base de pruebas local y crearla de nuevo?", options: ["Sí", "No"], human_only: true }, poCtx)) as Json).question_id as string;
  assert.equal(await statusOf(step), "Needs owner");

  // The owner answers the product owner's question: the team's question is answered with his words, and the step moves.
  await answer(db, { project: "tienda", question_id: his, answer: "Continúa sin esas pruebas de base de datos." }, webCtx);
  const row = (await raw.query(`select answer, answered_by from questions where id = $1`, [team])).rows[0];
  assert.match(row.answer, /^Continúa sin esas pruebas de base de datos\./);
  assert.match(row.answer, /pregunta del PO/);
  assert.equal(row.answered_by.agent, webCtx.actor.agent, "the owner's answer");
  assert.deepEqual((await eventsOf(step, "question.answered")).map((e) => [e.question_id, e.via_question_id ?? null]), [[his, null], [team, his]]);
  assert.notEqual(await statusOf(step), "Needs owner");
  assert.ok(!(await atEnd.stepsWithPo(db)).has(`tienda/${step}`));
});

test("PLA-362 check 2: an answer to a question that is not the product owner's leaves the team's routed question alone", async () => {
  const ini = await initiative("tienda", "Avisos por correo", 1, 122);
  const step = ini.steps[0]!;
  const team = await teamAsks(step, "¿Los avisos salen a las nueve o al mediodía?");
  assert.ok((await duties.routeQuestionsToPo(db)).includes(team));
  // Taller asks the owner something else on the same step (human-only).
  const other = ((await askQuestion(db, { project: "tienda", key: step, question: "¿Pagamos el plan de correos?", human_only: true }, { actor: { agent: "plania-runner", session_id: "run-0123456789abcdef" } })) as Json).question_id as string;
  await answer(db, { project: "tienda", question_id: other, answer: "No, el gratuito." }, webCtx);
  assert.equal((await raw.query(`select answered_at from questions where id = $1`, [team])).rows[0].answered_at, null);
  assert.equal(await statusOf(step), "Needs owner");
});

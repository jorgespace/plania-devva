// PLA-I89-5: Flujos. An agent fills the step meanings nobody wrote, once, on the owner's ask (askMeanings queues the PO,
// injected here; explain_steps writes them by: "agent", never over the owner's), and the read shows them with the
// source «escrito por un agente». The unpinned-actions warning links to Actualizaciones' github-actions switch while it
// is off (pure screen logic, no browser).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv } from "./helpers.js";

useTestEnv();
const M = await import("../src/camino/meanings.js");
const { caminoRead } = await import("../src/camino/store.js");
const { makeDb } = await import("../src/db/client.js");
const { ensureMember } = await import("../src/runner/team.js");
const FL = (await import(new URL("../ui/src/lib/camino-flujos.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-flujos.js");
const CI = (await import(new URL("../ui/src/lib/camino-ci.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-ci.js");
const W = (await import(new URL("../ui/src/lib/camino-pruebas-words.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-pruebas-words.js");

const PATH = ".github/workflows/ci.yml";
const YML = [
  "name: CI",
  "on: pull_request",
  "permissions:",
  "  contents: read",
  "jobs:",
  "  verify:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "      - run: npm ci",
  "      - name: Seed the fixtures",
  "        run: node scripts/fixtures.mjs",
  "      - name: Smoke",
  "        run: ./smoke.sh",
  "",
].join("\n");
const wf = CI.readWorkflow(PATH, YML);
const steps = wf.jobs[0]!.steps;
const SEED = FL.stepId(PATH, "verify", steps[2]!);
const SMOKE = FL.stepId(PATH, "verify", steps[3]!);
const RUN_ID = "0123abcd-0000-4000-8000-000000000000";
const RUN = { agent: "plania-runner", session_id: "run-0123abcd00004000" };

const discovery = (dependabot: string | null = null) => ({
  github: { ok: true, repo: { default_branch: "main", private: true }, workflow_files: [{ path: PATH, text: YML }], workflows: [], dependabot: dependabot ? { text: dependabot } : null, rules: { list: [] }, commits: [] },
  mac: { pm: "npm", scripts: [], script_notes: {}, script_cmds: {} },
});

describe("PLA-I89-5: an agent explains the steps nobody explained", () => {
  let raw: Awaited<ReturnType<typeof resetTestDb>>;
  let db: ReturnType<typeof makeDb>["db"];
  let project: import("../src/db/schema.js").Project;
  let po: string;
  const woke: { reason: string; agent: string | null }[] = [];
  const wake: import("../src/camino/meanings.js").MeaningsWake = async (_db, input) => {
    woke.push({ reason: input.reason, agent: input.agent?.slug ?? null });
    return { runId: RUN_ID };
  };

  before(async () => {
    raw = await resetTestDb();
    db = makeDb().db;
  });
  after(async () => {
    await raw.end();
  });
  beforeEach(async () => {
    await raw.query("delete from agents where project_id in (select id from projects where slug = 'tienda')");
    await raw.query("delete from projects where slug = 'tienda'");
    await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND')");
    project = (await raw.query("select * from projects where slug = 'tienda'")).rows[0];
    project.settings ??= {};
    await ensureMember(db, project as never, "product-owner", { note: "test" } as never);
    po = (await raw.query("select slug from agents where project_id = $1 and role_template = 'product-owner'", [project.id])).rows[0].slug;
    await raw.query("insert into camino (project_id, config, version, discovery) values ($1, $2, 3, $3)", [project.id, JSON.stringify({}), JSON.stringify(discovery())]);
    woke.length = 0;
  });

  test("the row lists the steps with no meaning; asking queues the PO once with the file's marker", async () => {
    const before = await caminoRead(db, "tienda");
    assert.deepEqual(FL.gapsOf(before as never, PATH, wf), [SEED, SMOKE]);
    const ask = await M.askMeanings(db, project, { path: PATH, ids: [SEED, SMOKE, ".github/workflows/other.yml#x#y"] }, { wake });
    assert.deepEqual(ask.ids, [SEED, SMOKE]);
    assert.equal(ask.agent, po);
    assert.equal(woke.length, 1);
    assert.equal(woke[0]!.agent, po);
    assert.ok(woke[0]!.reason.startsWith(`[pasos ${PATH}]`) && woke[0]!.reason.includes("explain_steps"));
    // A second press while the agent writes queues nothing, and the row says it is being written.
    await M.askMeanings(db, project, { path: PATH, ids: [SEED, SMOKE] }, { wake });
    assert.equal(woke.length, 1);
    const read = await caminoRead(db, "tienda");
    assert.equal(FL.askOf(read as never, PATH, new Date()), "asking");
    assert.equal(FL.meaningsAsking(read as never, new Date()), true);
    assert.equal(read.version, 4);
  });

  test("a file Camino did not read, or no PO, is refused with its code", async () => {
    await assert.rejects(M.askMeanings(db, project, { path: ".github/workflows/nope.yml", ids: [".github/workflows/nope.yml#a#b"] }, { wake }), { code: "CAMINO_CHANGE_INVALID" });
    await raw.query("delete from agents where project_id = $1", [project.id]);
    await assert.rejects(M.askMeanings(db, project, { path: PATH, ids: [SEED] }, { wake }), { code: "CAMINO_NO_AGENT" });
    assert.equal(woke.length, 0);
  });

  test("explain_steps: only the run the ask woke, only the steps asked, stored by agent, shown «escrito por un agente», once", async () => {
    await assert.rejects(M.explainSteps(db, { project: "tienda", path: PATH }, RUN), { code: "CAMINO_MEANINGS_FORBIDDEN" }); // nothing asked yet
    await M.askMeanings(db, project, { path: PATH, ids: [SEED, SMOKE] }, { wake });
    await assert.rejects(M.explainSteps(db, { project: "tienda", path: PATH }, { agent: "someone-else", session_id: "run-ffffffffffffffff" }), { code: "CAMINO_MEANINGS_FORBIDDEN" });
    const list = await M.explainSteps(db, { project: "tienda", path: PATH }, RUN);
    assert.ok("to_explain" in list);
    assert.deepEqual(list.to_explain.map((x) => [x.job, x.step]), [["verify", "Seed the fixtures"], ["verify", "Smoke"]]);
    await assert.rejects(M.explainSteps(db, { project: "tienda", path: PATH, steps: [{ id: PATH + "#verify#Other", text: "x" }] }, RUN), { code: "CAMINO_CHANGE_INVALID" });
    const out = await M.explainSteps(db, { project: "tienda", path: PATH, steps: [{ id: SEED, text: "Carga los datos de prueba\n en la base" }, { id: SMOKE, text: "Abre la app y revisa que responda" }] }, RUN);
    assert.deepEqual(out, { path: PATH, written: 2 });
    const read = await caminoRead(db, "tienda");
    assert.deepEqual(read.config.meanings[SEED], { text: "Carga los datos de prueba en la base", by: "agent" });
    const m = FL.meaningOf({ ...read, discovery: discovery() } as never, PATH, "verify", steps[2]!, "es");
    assert.deepEqual(m, { text: "Carga los datos de prueba en la base", source: "agent" });
    assert.equal(W.pruebasWords("es").ficha.src[m.source], "escrito por un agente");
    assert.deepEqual(FL.gapsOf(read as never, PATH, wf), []);
    assert.equal(FL.askOf(read as never, PATH, new Date()), "none");
    assert.ok(read.history.some((h) => h.label.includes("Un agente explicó 2 pasos")));
    // Once: the ask is answered, a second call is refused.
    await assert.rejects(M.explainSteps(db, { project: "tienda", path: PATH, steps: [{ id: SEED, text: "otra" }] }, RUN), { code: "CAMINO_MEANINGS_FORBIDDEN" });
  });

  test("a step the owner explained is never overwritten: the whole call is refused and nothing is saved", async () => {
    await M.askMeanings(db, project, { path: PATH, ids: [SEED, SMOKE] }, { wake });
    // The owner explains one while the agent works (Camino's apply writes the whole meanings map).
    await raw.query("update camino set config = jsonb_set(config, '{meanings}', $2::jsonb) where project_id = $1", [project.id, JSON.stringify({ [SMOKE]: { text: "Lo mío", by: "owner" } })]);
    await assert.rejects(M.explainSteps(db, { project: "tienda", path: PATH, steps: [{ id: SEED, text: "a" }, { id: SMOKE, text: "b" }] }, { agent: po }), (e: { code: string; detail: { ids: string[] } }) => e.code === "CAMINO_MEANING_OWNER" && e.detail.ids[0] === SMOKE);
    const read = await caminoRead(db, "tienda");
    assert.deepEqual(read.config.meanings, { [SMOKE]: { text: "Lo mío", by: "owner" } });
    // Without that step it goes through (by the PO's own name), and the owner's stays.
    await M.explainSteps(db, { project: "tienda", path: PATH, steps: [{ id: SEED, text: "a" }] }, { agent: po });
    const after = await caminoRead(db, "tienda");
    assert.equal(after.config.meanings[SMOKE]!.by, "owner");
    assert.equal(after.config.meanings[SEED]!.by, "agent");
  });
});

describe("PLA-I89-5: the unpinned-actions warning links to Actualizaciones", () => {
  const read = (dependabot: string | null) => ({ slug: "tienda", config: { branches: { published: "main" }, required_checks: {}, meanings: {} }, discovery: discovery(dependabot) }) as never;
  const unpinned = { id: "unpinned" as const };
  const NPM_ONLY = 'version: 2\nupdates:\n  - package-ecosystem: "npm"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n';
  const WITH_ACTIONS = NPM_ONLY + '  - package-ecosystem: "github-actions"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n';

  test("links to the switch while the bot does not watch the actions (no file, or a file without github-actions)", () => {
    assert.ok(CI.warnings(wf, { required: [], publicRepo: false, quietDays: 0 }).some((x) => x.id === "unpinned"));
    assert.equal(FL.pinLinkOf(read(null), unpinned), "#ci-deps.actions");
    assert.equal(FL.pinLinkOf(read(NPM_ONLY), unpinned), "#ci-deps.actions");
  });
  test("no link once the switch is on, for other warnings, or with no GitHub read", () => {
    assert.equal(FL.pinLinkOf(read(WITH_ACTIONS), unpinned), null);
    assert.equal(FL.pinLinkOf(read(null), { id: "timeout" }), null);
    assert.equal(FL.pinLinkOf({ slug: "tienda", config: {}, discovery: null } as never, unpinned), null);
  });
});

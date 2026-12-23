// PLA-258: a project with no goal. Pedir says the PO waits for the goal instead of «arranca ahora», and once the owner
// sets the goal, the request the PO skipped for want of one wakes it again (a skip before the goal is not its turn).
// Throwaway DB, fake names only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { ensureMember } = await import("../src/runner/team.js");
const { waitForAskWakes } = await import("../src/api/company-actions.js");
const { desired } = await import("../src/runner/loop/model.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const edificio = (await import(new URL("../ui/src/lib/edificio.ts", import.meta.url).href)) as Record<string, any>;
const v2 = (await import(new URL("../ui/src/lib/v2.ts", import.meta.url).href)) as Record<string, any>;

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let projectId = "";
let poId = "";
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (url: string, body: unknown = {}) => app.request(url, { method: "POST", headers: jorge(), body: JSON.stringify(body) });
const poWants = async (key: string) => desired(await loadLoopState(db, new Date())).filter((w) => w.agentId === poId && w.taskKey === key);

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`update projects set runs_paused = false where slug = 'workia'`);
  await raw.query(`update runner_settings set max_concurrent = 0`);
  const p = (await raw.query(`select id, slug, title from projects where slug = 'workia'`)).rows[0] as { id: string; slug: string; title: string };
  projectId = p.id;
  await ensureMember(db, p, "product-owner", { reportsTo: "ceo", note: "test" });
  poId = (await raw.query(`select id from agents where project_id = $1 and role_template = 'product-owner'`, [p.id])).rows[0].id;
  await raw.query(`delete from goals where project_id = $1`, [p.id]);
});

after(async () => {
  await closeDb?.();
  await raw?.end();
});

test("PLA-258: Hacerlo ya on a project with no goal says the PO waits for the goal, never «arranca ahora»", async () => {
  const res = await post("/api/company/projects/workia/ask", { text: "Pon el horario en la portada", mode: "ya" });
  assert.equal(res.status, 201, await res.clone().text());
  const out = (await res.json()) as Json;
  await waitForAskWakes();
  assert.equal(out.hold, "no_goal");
  assert.equal(out.woke.reason, "no_goal");
  const line = edificio.askedLine(out, "Workia", "es") as string;
  assert.ok(line.includes("espera la meta del proyecto") && !line.includes("arranca ahora"), line);
  assert.ok((v2.askText(out, "es") as string).includes("espera la meta del proyecto"));
  assert.ok((edificio.askedLine(out, "Workia", "en") as string).includes("waits for the project's goal"));

  const forma = (await (await post("/api/company/projects/workia/ask", { text: "Una idea para el pie", mode: "forma" })).json()) as Json;
  assert.equal(forma.hold, "no_goal");
  assert.ok((edificio.askedLine(forma, "Workia", "es") as string).includes("espera la meta del proyecto"));
});

test("PLA-258: a PO run skipped for want of a goal stops counting once the goal is set, so the request wakes the PO once", async () => {
  const key = ((await (await post("/api/company/projects/workia/ask", { text: "Agrega un mapa", now: false })).json()) as Json).key as string;
  await waitForAskWakes();
  await raw.query(`delete from agent_runs where task_key = $1`, [key]);
  // The run the runner skipped: «skipped: no goal», on this request.
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, work_key, role, trigger, status, summary, lane, queued_at)
     values ($1, $2, $3, $4, 'product-owner', 'event', 'skipped', 'skipped: no goal', 'work', now())`,
    [poId, projectId, key, `task:${key}`],
  );
  assert.deepEqual(await poWants(key), [], "without a goal the skip is its turn: no loop of skipped runs");
  await raw.query(`insert into goals (project_id, title, status, updated_at) values ($1, 'Portada lista', 'active', now() + interval '1 second')`, [projectId]);
  assert.equal((await poWants(key)).length, 1, "the goal is newer than the skip: the PO is wanted on the request");
  // Its next run, ended after the goal, answers it as before.
  await raw.query(
    `insert into agent_runs (agent_id, project_id, task_key, work_key, role, trigger, status, summary, lane, queued_at)
     values ($1, $2, $3, $4, 'product-owner', 'event', 'ok', 'ok', 'work', now() + interval '2 seconds')`,
    [poId, projectId, key, `task:${key}`],
  );
  assert.deepEqual(await poWants(key), []);
});

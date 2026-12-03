// PLA-I82-19 (guided test 4): the Panel said «nadie trabaja» while the PO ran and «1 agente trabaja» while three builds
// ran (two adopted after a restart). Its count is now the project's live runs (agent_runs starting or running), every
// seat and every run of one seat included. Throwaway DB, fictional data.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useOwnerCode, useTestEnv } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { runnerView } = await import("../src/api/company-runner.js");
const load = async (rel: string) => (await import(new URL(`../ui/src/${rel}`, import.meta.url).href)) as Record<string, any>;
const cir = await load("lib/circuito.ts");

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
before(async () => {
  raw = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
});
after(async () => {
  await closeDb?.();
});

const run = async (agentId: string, key: string, role: string, status: string, worker: string) => {
  const projectId = await raw.projectId("micasa");
  return raw.fix((u) => u.insert("agentRuns", { agentId, projectId, taskKey: key, role, status, workKey: `task:${key}`, startedAt: u.now, workerId: worker }));
};

test("PLA-I82-19: the Panel's count is the project's live runs, adopted ones and a company seat's included", async () => {
  const taller = (await raw.find("agents", { roleTemplate: "taller", projectId: await raw.projectId("micasa") }))[0]!;
  assert.ok(taller, "the seed has a Taller on the project's team");
  // A company-level seat (no team project) working on this project.
  const shared = await raw.fix((u) => u.insert("agents", { slug: "po-compartido", name: "PO", kind: "bot", role: "product-owner", adapter: "claude_code", roleTemplate: "product-owner", capabilities: [] }));
  await run(taller.id, "MIC-1", "taller", "running", "mac:main");
  // Two builds adopted after a restart: still running, under the worker that came back.
  await run(taller.id, "MIC-2", "taller", "running", "mac:main");
  await run(taller.id, "MIC-3", "taller", "starting", "mac:main");
  await run(shared.id, "MIC-4", "product-owner", "running", "mac:main");
  await run(taller.id, "MIC-5", "taller", "queued", "mac:main");
  await run(taller.id, "MIC-6", "taller", "ok", "mac:main");

  const p = (await raw.get("projects", { slug: "micasa" }))!;
  const v = await runnerView(db, p);
  const live = await raw.count("agentRuns", { projectId: p.id, status: ["starting", "running"] });
  assert.equal(live, 4);
  assert.equal(v.live.total, live);

  // One seat «running» on the team, four runs live: the sentence says four.
  const c = { fichas: [], counts: { total: 4 } };
  const f = cir.fraseOf({ team: [{ agent: "taller-micasa", role: "taller", state: "running" }], paused: false, runner: v }, c);
  assert.equal(f.working, 4);
  assert.equal(f.main, "moving");
  // An older server (no runner read) falls back to the seats.
  assert.equal(cir.fraseOf({ team: [{ agent: "taller-micasa", role: "taller", state: "running" }], paused: false }, c).working, 1);
  // Nothing live: «nadie trabaja».
  await raw.fix((u) => u.update("agentRuns", { status: ["starting", "running"] }, { status: "ok" }));
  const quiet = cir.fraseOf({ team: [], paused: false, runner: await runnerView(db, p) }, c);
  assert.deepEqual([quiet.working, quiet.main], [0, "still"]);
});

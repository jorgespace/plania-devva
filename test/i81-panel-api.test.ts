// PLA-I81-4, PLA-203: the Panel's read (src/api/company-panel.ts): how long each seat usually takes on one thing, from
// that seat's own finished runs in this project (the runs on one ticket add up). Throwaway database, fictional
// project only.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { USUAL_MIN, USUAL_SAMPLE } = await import("../src/api/company-panel.js");

let raw: TestStore;
const get = (path: string) => app.request(path, { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } });
/** A run of `agent` that started `ago` minutes ago and lasted `mins` (null: still running), on a thing of `project`
 *  (the agent's own unless given) unless `o.task` is null; `o.lane` consulta is an answer to «Preguntar». */
const run = (agent: string, ago: number, mins: number | null, status = "ok", o: { lane?: string; task?: string | null; project?: string } = {}) =>
  raw.fix(async (u) => {
    const a = (await u.get("agents", { slug: agent }))!;
    const projectId = o.project ? (await u.get("projects", { slug: o.project }))!.id : a.projectId;
    const start = new Date(u.now.getTime() - ago * 60_000);
    await u.insert("agentRuns", {
      agentId: a.id,
      projectId: projectId!,
      role: a.role,
      status,
      summary: "x",
      queuedAt: start,
      startedAt: start,
      endedAt: mins === null ? null : new Date(start.getTime() + mins * 60_000),
      lane: (o.lane ?? "work") as "work",
      // Each run is on a thing of its own unless the test names one.
      taskKey: o.task === undefined ? `TLU-${++thing}` : o.task,
    });
  });
const project = (slug: string, title: string, keyPrefix: string) => raw.fix((u) => u.insert("projects", { slug, title, keyPrefix }));
const seat = (slug: string, name: string, role: string, project: string, roleTemplate?: string) =>
  raw.fix(async (u) => {
    const p = (await u.get("projects", { slug: project }))!;
    await u.insert("agents", { slug, name, role, kind: "bot", projectId: p.id, ...(roleTemplate ? { roleTemplate } : {}) });
  });
let thing = 100;

before(async () => {
  raw = await resetTestStore();
  await project("tienda", "Tienda Luna", "TLU");
  await project("otra", "Otra", "OTR");
  for (const [slug, role, project] of [["taller-tienda", "taller", "tienda"], ["research-tienda", "research", "tienda"], ["po-tienda", "product-owner", "tienda"], ["taller-otra", "taller", "otra"]] as const)
    await seat(slug, slug, role, project, role);
  // Taller: five finished runs of 10, 20, 30, 40 and 200 minutes: the median is 30 (one long run does not move it).
  for (const [i, m] of [10, 20, 30, 40, 200].entries()) await run("taller-tienda", 1000 + i * 300, m);
  // A failed run, a stopped one and one still running are not counted.
  await run("taller-tienda", 50, 500, "fail");
  await run("taller-tienda", 40, 500, "stopped");
  await run("taller-tienda", 5, null, "running");
  // Research: two finished runs, fewer than the least needed: no duration is claimed.
  await run("research-tienda", 300, 12);
  await run("research-tienda", 200, 14);
  // Another project's runs never leak in: neither its own agent's, nor this project's agent lent to it.
  for (let i = 0; i < 4; i++) await run("taller-otra", 400 + i * 10, 1);
  for (let i = 0; i < 4; i++) await run("taller-tienda", 600 + i * 10, 1, "ok", { project: "otra" });
  // The PO: three real runs of 4, 6 and 8 minutes; ten one-minute answers to «Preguntar» and five wake-ups with no
  // ticket must not make it look fast.
  for (const [i, m] of [4, 6, 8].entries()) await run("po-tienda", 2000 + i * 100, m);
  for (let i = 0; i < 10; i++) await run("po-tienda", 30 + i, 1, "ok", { lane: "consulta" });
  for (let i = 0; i < 5; i++) await run("po-tienda", 60 + i, 1, "ok", { task: null });
  // A seat with no template whose role is not the team's word: the read names it as the team does (Taller).
  await seat("ingeniera-tienda", "Ingeniera", "engineer", "tienda");
});

test("I81-4: the usual duration of a seat is the median of its finished runs here; too few runs claim nothing", async () => {
  const res = await get("/api/company/projects/tienda/panel");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { usual: { role: string; seconds: number | null; runs: number }[] };
  const by = Object.fromEntries(body.usual.map((u) => [u.role, u]));
  assert.deepEqual(by.taller, { role: "taller", seconds: 30 * 60, runs: 5 });
  assert.equal(USUAL_MIN, 3);
  assert.deepEqual(by.research, { role: "research", seconds: null, runs: 2 });
  assert.deepEqual(by["product-owner"], { role: "product-owner", seconds: 6 * 60, runs: 3 }, "answers to «Preguntar» and runs with no ticket do not count");
  assert.equal(by.artist, undefined, "a seat with no finished run is not listed");
});

test("I81-4: a seat is named as the team names it, whatever its own role says", async () => {
  for (const m of [50, 50, 50]) await run("ingeniera-tienda", 3000, m);
  const body = (await (await get("/api/company/projects/tienda/panel")).json()) as { usual: { role: string; seconds: number | null; runs: number }[] };
  assert.equal(body.usual.find((u) => u.role === "engineer"), undefined);
  // Its three runs join Taller's five: 10, 20, 30, 40, 50, 50, 50, 200 → the median is 45.
  assert.deepEqual(body.usual.find((u) => u.role === "taller"), { role: "taller", seconds: 45 * 60, runs: 8 });
});

test("I81-4: only the newest runs count, and a project with no runs answers an empty list", async () => {
  // Twenty newer one-minute runs push the old ones out of the sample.
  for (let i = 0; i < USUAL_SAMPLE; i++) await run("taller-tienda", 100 + i, 1);
  const body = (await (await get("/api/company/projects/tienda/panel")).json()) as { usual: { role: string; seconds: number | null; runs: number }[] };
  assert.deepEqual(body.usual.find((u) => u.role === "taller"), { role: "taller", seconds: 60, runs: USUAL_SAMPLE });
  await project("vacia", "Vacía", "VAC");
  assert.deepEqual(await (await get("/api/company/projects/vacia/panel")).json(), { usual: [] });
  const missing = await get("/api/company/projects/no-existe/panel");
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { error: string }).error, "PROJECT_NOT_FOUND");
  assert.equal((await app.request("/api/company/projects/tienda/panel")).status, 401, "the screen's session only");
});

test("PLA-203: the usual time is per thing: a build and its brief wake-ups on one ticket add up", async () => {
  await project("obra", "Obra", "OBR");
  await seat("taller-obra", "Taller", "taller", "obra", "taller");
  // Three things, each built in one long run (20, 30 and 40 minutes) with four one-minute wake-ups around it:
  // twelve runs of a minute and three long ones. By run the median would be one minute.
  for (const [i, long] of [20, 30, 40].entries()) {
    await run("taller-obra", 5000 - i * 1000, long, "ok", { task: `OBR-${i + 1}` });
    for (let k = 0; k < 4; k++) await run("taller-obra", 4900 - i * 1000 - k * 5, 1, "ok", { task: `OBR-${i + 1}` });
  }
  const read = async () => ((await (await get("/api/company/projects/obra/panel")).json()) as { usual: { role: string; seconds: number | null; runs: number }[] }).usual;
  assert.deepEqual(await read(), [{ role: "taller", seconds: 34 * 60, runs: 3 }], "24, 34 and 44 minutes a thing: the median is 34");
  // Two things only: nothing is claimed, however many runs they took.
  await raw.fix((u) => u.delete("agentRuns", { taskKey: "OBR-3" }));
  assert.deepEqual(await read(), [{ role: "taller", seconds: null, runs: 2 }]);
});

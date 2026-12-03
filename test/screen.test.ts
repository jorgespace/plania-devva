// PLA-I3-17: the owner's new screen. The setting (who may switch it), «Parar todo» (every live and queued run of every
// lane, night missions, El motor's runs and containers, the company paused, the list in plain words), Te toca's cards
// as the server sends them, Borrar's name-and-code check, and the automatic accept that never takes a fixed kind while
// the setting is on. Throwaway store; the runner's stop, the engine and gh are fakes: nothing real is ever stopped.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { Actor, ActionState } from "../src/db/schema.js";
import { resetTestStore, useOwnerCode, useTestEnv, TEST_BEARER, type TestStore } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { sweepAutoAccept } = await import("../src/api/auto-accept.js");
const { setStopAllDeps } = await import("../src/api/screen.js");
const { setLastTurnPassForTests } = await import("../src/jobs/turns.js");
const { deleteCode } = await import("../ui/src/lib/pantalla.js");

type Json = Record<string, any>;
let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const HEAD = "f".repeat(40);
let n = 400;
let merges: string[][] = [];
const KEYISH = /\b[A-Z][A-Z0-9]{1,9}-(?:IDEA|I)?\d+/;
const BRANCHISH = /\bjl\/|\bplania2\b|\bsandbox\b|borrador\//;

const get = async (path: string) => (await app.request(path, { headers: jorge() })).json() as Promise<Json>;
const post = (path: string, body: unknown = {}, headers: Record<string, string> = jorge()) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
const setting = (screen: string) => app.request("/api/screen/setting", { method: "PUT", headers: jorge(), body: JSON.stringify({ screen }) });

// A code ticket In review with a passing result on its PR's head and Taller's delivery message: what the automatic
// accept would take (the same shape test/i40-auto-accept.test.ts builds).
async function delivery(title: string) {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  const micasa = await store.projectId("micasa");
  await store.fix(async (uow) => {
    const [task] = await uow.update("tasks", { key: t.key }, { status: "In review", prUrl: url, branch: `jl/b-${num}`, cambio: "no_se_ve" });
    await uow.update("checks", { taskId: task!.id }, { done: true, doneAt: uow.now });
    await uow.insert("results", { taskId: task!.id, kind: "test", verdict: "pass", cite: "pnpm test", counts: { pass: 3, fail: 0 }, commit: HEAD, branch: `jl/b-${num}`, actor: { agent: "taller-micasa" } as Actor });
    await uow.insert("pullRequests", { projectId: task!.projectId, repo: "example/micasa", number: num, url, title: "pr", taskId: task!.id, state: "open", ciState: "none", headSha: HEAD, headBranch: `jl/b-${num}`, baseBranch: "sandbox", changedFiles: 2 });
    await uow.insert("events", { projectId: task!.projectId, taskId: task!.id, taskKey: t.key, type: "task.areas_touched", actor: { agent: "taller-micasa" } as Actor, payload: { files: ["src/app.ts"] } });
    const thread = (await uow.get("threads", { kind: "project", projectId: micasa }))!;
    await uow.insert("threadMessages", { threadId: thread.id, authorAgent: "taller-micasa", authorRole: "taller", body: "Listo para revisar.", links: [{ kind: "ticket", ref: t.key, title }, { kind: "pr", ref: url, title: "PR" }] });
  });
  return t.key as string;
}
const status = async (key: string) => (await store.get("tasks", { key }))!.status;
const ANSWERED = { action: "aceptar", at: "2026-01-01T00:00:00Z", result: {} } as ActionState;

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: jorge() }); // makes each project's thread
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") {
      merges.push(args);
      return { ok: true, stdout: "", stderr: "" };
    }
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
});

beforeEach(async () => {
  merges = [];
  setStopAllDeps(null);
  await store.fix(async (uow) => {
    for (const p of await uow.find("projects")) {
      const { auto_accept: _off, ...settings } = p.settings ?? {};
      await uow.update("projects", { id: p.id }, { runsPaused: p.slug !== "micasa", settings: { ...settings, auto_accept: p.slug === "micasa", velocidad: { revision: "por_paso" } } as typeof p.settings });
    }
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false, companyPausedAt: null });
    await uow.update("tasks", { kind: "ticket", status: "In review" }, { status: "Done" });
    await uow.update("threadMessages", { actionState: null }, { actionState: ANSWERED });
  });
  await setting("compania");
});

after(async () => {
  releaseGh.run = realGh;
  setStopAllDeps(null);
  await closeDb?.();
  await store?.end();
});

test("PLA-I3-17: the setting is Compañía by default; only the owner's screen reads or switches it", async () => {
  await store.fix((uow) => uow.update("ownerProfile", { id: 1 }, { screen: null }));
  assert.deepEqual(await get("/api/screen/setting"), { screen: "compania" });
  assert.equal((await setting("nueva")).status, 200);
  assert.deepEqual(await get("/api/screen/setting"), { screen: "nueva" });
  assert.equal((await setting("otra")).status, 400);
  // A Bearer is an agent: refused even with the cookie. No cookie: refused.
  const bearer = await app.request("/api/screen/setting", { method: "PUT", headers: { ...jorge(), Authorization: `Bearer ${TEST_BEARER}` }, body: JSON.stringify({ screen: "compania" }) });
  assert.equal(bearer.status, 403);
  assert.equal((await app.request("/api/screen/setting")).status, 401);
  assert.equal((await post("/api/screen/stop", {}, { Authorization: `Bearer ${TEST_BEARER}`, ...jorge() })).status, 403);
  assert.deepEqual(await get("/api/screen/setting"), { screen: "nueva" });
});

test("PLA-I3-17 check 1: «Parar todo» stops every live and queued run, night missions and the engine's containers, pauses the company and lists them", async () => {
  const micasa = await store.projectId("micasa");
  const t = (await writes.createTask(db, { project: "micasa", title: "Agenda por semana (PLA-I3-17)", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  const t2 = (await writes.createTask(db, { project: "micasa", title: "Avisos por correo", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  const taller = (await store.get("agents", { slug: "taller-micasa" }))!;
  const po = (await store.get("agents", { slug: "po-micasa" }))!;
  const ids: Record<string, string> = {};
  await store.fix(async (uow) => {
    ids.work = (await uow.insert("agentRuns", { agentId: taller.id, projectId: micasa, taskKey: t.key, role: "taller", status: "running", lane: "work", workKey: "w1", branch: "jl/pla-i3-17", startedAt: uow.now })).id;
    ids.consulta = (await uow.insert("agentRuns", { agentId: po.id, projectId: micasa, taskKey: null, role: "product-owner", status: "running", lane: "consulta", workKey: "c1", trigger: "consulta", startedAt: uow.now })).id;
    ids.sketch = (await uow.insert("agentRuns", { agentId: taller.id, projectId: micasa, taskKey: t2.key, role: "taller", status: "starting", lane: "sketch", workKey: "s1", branch: "borrador/x-1" })).id;
    ids.queued = (await uow.insert("agentRuns", { agentId: po.id, projectId: micasa, taskKey: t2.key, role: "product-owner", status: "queued", lane: "work", workKey: "q1" })).id;
    const task = (await uow.get("tasks", { key: t2.key }))!;
    ids.mission = (await uow.insert("nightMissions", { projectId: micasa, taskId: task.id, taskKey: t2.key, state: "working" })).id;
  });
  const stoppedRuns: string[] = [];
  const engineStops: string[] = [];
  let swept = 0;
  setStopAllDeps({
    stopRun: (id) => (stoppedRuns.push(id), true),
    stopLive: () => (swept++, 0),
    engine: {
      list: async () => [
        { run_id: ids.work!, pid: 1, state: "running", started_at: "", code: null, signal: null, stopped_by: null, turns: 0, plan_tokens: 0, log_path: "", container: "plania-run-abc" },
        { run_id: "old", pid: 2, state: "exited", started_at: "", code: 0, signal: null, stopped_by: null, turns: 0, plan_tokens: 0, log_path: "", container: "plania-run-old" },
      ],
      stop: async (id) => engineStops.push(id),
    },
  });

  const res = await post("/api/screen/stop");
  assert.equal(res.status, 200);
  const out = (await res.json()) as Json;
  assert.equal(out.paused, true);
  assert.equal(out.already, false);
  assert.equal(out.engine, "asked");
  // Every live run of every lane went through the runner's stop path; nothing else was signalled.
  assert.deepEqual(stoppedRuns.sort(), [ids.work, ids.consulta, ids.sketch].sort());
  assert.equal(swept, 1);
  // The engine was asked to stop what it still holds; an exited container is left alone.
  assert.deepEqual(engineStops, [ids.work]);
  assert.equal((await store.get("agentRuns", { id: ids.queued! }))!.status, "stopped");
  assert.equal((await store.get("nightMissions", { id: ids.mission! }))!.state, "stopped");
  assert.equal((await store.get("nightMissions", { id: ids.mission! }))!.endReason, "owner");
  assert.equal((await store.get("runnerSettings", { id: 1 }))!.companyPaused, true);
  assert.deepEqual(out.stopped.map((x: Json) => x.kind).sort(), ["container", "mission", "queued", "run", "run", "run"]);
  const text = out.lines.join("\n");
  assert.match(out.lines[0], /^Paré 6 cosas:/);
  assert.match(text, /Taller .* dejó «Agenda por semana» en/);
  assert.match(text, /ya no empezará «Avisos por correo»/);
  assert.match(text, /turno de noche de «Avisos por correo»/);
  assert.match(text, /copia encerrada/);
  assert.doesNotMatch(text, KEYISH);
  assert.doesNotMatch(text, BRANCHISH);

  // Nothing lands while stopped: the automatic accept skips a paused company.
  const key = await delivery("Agenda compartida");
  assert.deepEqual((await sweepAutoAccept(db)).accepted, []);
  assert.equal(await status(key), "In review");

  // A second press with nothing live says so.
  await store.fix((uow) => uow.update("agentRuns", { status: ["running", "starting"] }, { status: "stopped" }));
  setStopAllDeps({ stopRun: () => true, stopLive: () => 0, engine: { list: async () => [], stop: async () => undefined } });
  const again = (await (await post("/api/screen/stop")).json()) as Json;
  assert.equal(again.already, true);
  assert.deepEqual(again.lines, ["Nada estaba trabajando. Quedó todo parado: no empieza nada nuevo hasta que reanudes."]);
});

test("PLA-I3-17: «Parar todo» with no engine says so and still pauses", async () => {
  setStopAllDeps({ stopRun: () => true, stopLive: () => 0, engine: null });
  const out = (await (await post("/api/screen/stop")).json()) as Json;
  assert.equal(out.engine, "absent");
  assert.equal((await store.get("runnerSettings", { id: 1 }))!.companyPaused, true);
});

test("PLA-I3-17: with the setting off, the automatic accept takes a fixed-kind change exactly as before", async () => {
  const key = await delivery("Cobrar con tarjeta en la agenda");
  const out = await sweepAutoAccept(db);
  assert.ok(out.accepted.includes(key), JSON.stringify(out));
  assert.equal(merges.length, 1);
});

test("PLA-I3-17: with the setting on, a fixed-kind change is never accepted by itself and waits in «Siempre me pregunta»", async () => {
  await setting("nueva");
  const fixedKey = await delivery("Cobrar con tarjeta en la agenda");
  const plainKey = await delivery("Ordenar la agenda por hora");
  const out = await sweepAutoAccept(db);
  assert.ok(!out.accepted.includes(fixedKey));
  assert.ok(out.accepted.includes(plainKey), JSON.stringify(out));
  assert.match(out.held.find((h) => h.ref === fixedKey)!.reason, /siempre te pregunta/);
  assert.equal(await status(fixedKey), "In review");
  const read = await get("/api/screen");
  const card = read.cards.find((c: Json) => c.kind === "siempre" && c.key === fixedKey);
  assert.ok(card, JSON.stringify(read.cards.map((c: Json) => [c.kind, c.key])));
  assert.deepEqual(card.fixed, ["payments"]);
});

test("PLA-I3-17: Te toca's read caps behaviours at three per card and counts the rest; listo and siempre split by kind", async () => {
  const micasa = await store.projectId("micasa");
  const t = (await writes.createTask(db, { project: "micasa", title: "Recordatorios", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  await store.fix(async (uow) => {
    const p = (await uow.get("projects", { id: micasa }))!;
    await uow.update("projects", { id: micasa }, { settings: { ...p.settings, world: { on: true } } as typeof p.settings });
    const task = (await uow.get("tasks", { key: t.key }))!;
    for (let i = 1; i <= 5; i++) await uow.insert("behaviours", { projectId: micasa, taskId: task.id, text: `Cuando abro la agenda veo el aviso ${i}`, state: "proposed", recordedBy: { agent: "po-micasa" } as Actor });
  });
  const plain = await delivery("Ordenar la agenda por hora");
  const read = await get("/api/screen");
  const antes = read.cards.find((c: Json) => c.kind === "antes" && c.key === t.key);
  assert.equal(antes.behaviours.length, 3);
  assert.equal(antes.more, 2);
  // Once the three shown are approved, the card shows the two that were counted, not three approved ones again.
  for (const b of antes.behaviours) assert.equal((await post(`/api/projects/micasa/world/${t.key}/behaviours/${b.id}`, { state: "approved" })).status, 200);
  const next = (await get("/api/screen")).cards.find((c: Json) => c.kind === "antes" && c.key === t.key);
  assert.deepEqual(next.behaviours.map((b: Json) => [b.text, b.state]), [["Cuando abro la agenda veo el aviso 4", "proposed"], ["Cuando abro la agenda veo el aviso 5", "proposed"]]);
  assert.equal(next.more, 0);
  assert.ok(read.cards.some((c: Json) => c.kind === "listo" && c.key === plain));
  assert.equal(typeof read.watch, "object");
  assert.equal(read.stopped.paused, false);
});

test("PLA-I3-17: the header's «Nada atascado» comes from the watchdog's last pass, with who each idle step waits on", async () => {
  const micasa = await store.projectId("micasa");
  setLastTurnPassForTests({ at: new Date(Date.now() - 30_000), nobody: [{ projectId: micasa, title: "Agenda", agent: "taller-micasa" }, { projectId: micasa, title: "Correo", agent: null }] });
  const read = await get("/api/screen");
  assert.ok(read.watch.checked_at);
  assert.equal(read.watch.nobody.length, 2);
  assert.match(read.watch.nobody[0].who, /Taller/);
  assert.equal(read.watch.nobody[1].who, null);
  setLastTurnPassForTests(null);
});

test("PLA-I3-17: Borrar needs the thing's name and the code the screen shows, then lands through Aceptar's own action", async () => {
  await setting("nueva");
  const key = await delivery("Borrar cuentas viejas");
  const read = await get("/api/screen");
  const card = read.cards.find((c: Json) => c.key === key);
  assert.equal(card.kind, "siempre");
  assert.ok(card.fixed.includes("deleting_data"));
  assert.equal((await post(`/api/screen/delete/${card.id}`, { name: "Borrar cuentas viejas", code: "ZZZZ" })).status, 409);
  assert.equal((await post(`/api/screen/delete/${card.id}`, { name: "otra cosa", code: deleteCode(card.id) })).status, 409);
  assert.equal(merges.length, 0);
  const ok = await post(`/api/screen/delete/${card.id}`, { name: "borrar cuentas VIEJAS", code: deleteCode(card.id).toLowerCase() });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal(merges.length, 1);
  // A delivery that deletes nothing is not reached through this route.
  const plain = await delivery("Ordenar la agenda por hora");
  const other = (await get("/api/screen")).cards.find((c: Json) => c.key === plain);
  assert.equal((await post(`/api/screen/delete/${other.id}`, { name: "Ordenar la agenda por hora", code: deleteCode(other.id) })).status, 404);
});

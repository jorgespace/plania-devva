// PLA-I3-15 «Cuándo me pregunta», on a throwaway store: who may set a level, the four fixed kinds on every path, the
// offer that needs the owner's switch, Plania's own landing under «Solo si falla» with its proof, the sample and the
// day's reel, and the plan used per accepted change per check layer. gh is faked through releaseGh.run, git and the
// random source through setAskingDeps: no real gh, git or claude runs.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Actor, ActionState } from "../src/db/schema.js";
import { TEST_BEARER, resetTestStore, useOwnerCode, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { threadAction } = await import("../src/api/thread-actions.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { emitDomainEvent } = await import("../src/store/domain-events.js");
const { setAskingDeps } = await import("../src/asking/facts.js");
const { sweepLevels, LEVEL_IGNORED, LEVEL_LANDED } = await import("../src/asking/land.js");
const { landingCheck } = await import("../src/asking/landing-check.js");
const { offersOf } = await import("../src/asking/offers.js");
const { priceOf } = await import("../src/asking/price.js");
const { askingRead, reelRead } = await import("../src/asking/read.js");
const { FIXED_KINDS, OFFER_AFTER } = await import("../src/asking/levels.js");
const { SCENARIOS_REASON } = await import("../src/world/admission.js");

type Json = Record<string, any>;
let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
const realGh = releaseGh.run;
const HEAD = "f".repeat(40);
const OLD = "a".repeat(40);
let n = 500;
let merges: string[][] = [];
let draws: number[] = [];
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown, headers: Record<string, string> = jorge()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { text };
  }
  return { status: res.status, json };
};
const project = async () => (await store.get("projects", { slug: "micasa" }))!;
const setSettings = async (patch: Json) => {
  const p = await project();
  await store.fix((uow) => uow.update("projects", { id: p.id }, { settings: { ...p.settings, ...patch } as never }));
};
const agentCtx = { actor: { agent: "taller-micasa", session_id: "s", machine: "m" }, tool: "set_project" } as never;
const screenCtx = { actor: { agent: "owner", session_id: "web", machine: "screen" }, human: true, tool: "screen.settings" } as never;
const status = async (key: string) => (await store.get("tasks", { key }))!.status;

// A code ticket In review: its check done, a passing result on the PR's head, an open PR into the start branch, the
// files it touched, and Taller's delivery message in the project thread. proven adds an approved behaviour with a
// scenario that failed on old and passed on new; clip adds the verifier's clip citing that proof.
async function delivery(title: string, opt: { files?: string[]; cambio?: string; proven?: boolean; clip?: boolean } = {}) {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  const taskId = await store.fix(async (uow) => {
    const [task] = await uow.update("tasks", { key: t.key }, { status: "In review", prUrl: url, branch: `jl/b-${num}`, cambio: opt.cambio ?? "se_ve" });
    await uow.update("checks", { taskId: task!.id }, { done: true, doneAt: uow.now });
    await uow.insert("results", { taskId: task!.id, kind: "test", verdict: "pass", cite: "pnpm test", counts: { pass: 42, fail: 0 }, commit: HEAD, branch: `jl/b-${num}`, actor: { agent: "taller-micasa" } as Actor });
    await uow.insert("pullRequests", { projectId: pid, repo: "example/micasa", number: num, url, title: "pr", taskId: task!.id, state: "open", ciState: "none", headSha: HEAD, headBranch: `jl/b-${num}`, baseBranch: "sandbox", changedFiles: 3 });
    await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: t.key, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as Actor, payload: { files: opt.files ?? ["src/components/HouseList.tsx"] } });
    if (opt.proven !== false) {
      const b = await uow.insert("behaviours", { projectId: pid, taskId: task!.id, text: `Veo ${title}`, state: "approved", recordedBy: { agent: "owner", session_id: "web" } as Actor, approvedAt: uow.now });
      const s = await uow.insert("scenarios", { projectId: pid, taskId: task!.id, behaviourId: b.id, steps: ["abrir"], check: "node check.js" });
      const o = await uow.insert("scenarioResults", { projectId: pid, taskId: task!.id, scenarioId: s.id, version: "old", commit: OLD, passed: false });
      const nw = await uow.insert("scenarioResults", { projectId: pid, taskId: task!.id, scenarioId: s.id, version: "new", commit: HEAD, passed: true });
      if (opt.clip !== false) {
        await uow.insert("scenarioClips", { projectId: pid, taskId: task!.id, behaviourId: b.id, scenarioId: s.id, oldResultId: o.id, newResultId: nw.id, runId: "00000000-0000-4000-8000-000000000099", durationMs: 4000, frames: [] });
      }
    }
    const thread = (await uow.get("threads", { kind: "project", projectId: pid }))!;
    const msg = await uow.insert("threadMessages", {
      threadId: thread.id,
      authorAgent: "taller-micasa",
      authorRole: "taller",
      body: "Listo para revisar.",
      links: [
        { kind: "ticket", ref: t.key, title },
        { kind: "pr", ref: url, title: "PR" },
      ],
    });
    return { task: task!.id, msg: msg.id };
  });
  return { key: t.key as string, num, url, taskId: taskId.task, msgId: taskId.msg };
}

const ANSWERED = { action: "aceptar", at: "2026-01-01T00:00:00Z", result: {} } as ActionState;
const settleEarlier = () =>
  store.fix(async (uow) => {
    await uow.update("tasks", { kind: "ticket", status: "In review" }, { status: "Done" });
    await uow.update("threadMessages", { actionState: null }, { actionState: ANSWERED });
  });

async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = { tokenId: "00000000-0000-4000-8000-00000000000c", agent: "taller-micasa", machine: "test-mac", scopes: ["read", "write"] as never, ...(runId ? { runId } : {}) };
  await createMcpServer(db, { identity, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  return c;
}

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: jorge() }); // the first read makes each project's thread
  pid = (await project()).id;
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") {
      merges.push(args);
      return { ok: true, stdout: "", stderr: "" };
    }
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "c".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  // git show of a SQL file answers nothing (unread); the random source is the test's.
  setAskingDeps({ git: async () => ({ code: 1, stdout: "", stderr: "no git here" }), random: () => draws.shift() ?? 0.99 });
});

beforeEach(async () => {
  merges = [];
  draws = [];
  await store.fix(async (uow) => {
    for (const p of await uow.find("projects")) {
      const { asking: _a, world: _w, ...settings } = p.settings ?? {};
      // The existing automatic accept is not what these tests are about: one review per step, switches off.
      await uow.update("projects", { id: p.id }, { runsPaused: p.slug !== "micasa", settings: { ...settings, auto_accept: false, velocidad: { revision: "por_paso" } } as typeof p.settings });
    }
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false });
  });
  await settleEarlier();
});

after(async () => {
  releaseGh.run = realGh;
  setAskingDeps(null);
  await closeDb?.();
  await store?.end();
});

// ---- Defaults

test("I3-15: with nothing set every kind is «Siempre», the sweep lands nothing and the data says so", async () => {
  const d = await delivery("Lista de casas");
  assert.deepEqual(await sweepLevels(db), { landed: [], sampled: [], held: [], ignored: [] });
  assert.equal(merges.length, 0);
  assert.equal(await status(d.key), "In review");
  const r = await http("GET", "/api/projects/micasa/asking");
  assert.equal(r.status, 200);
  assert.ok((r.json.kinds as Json[]).every((k) => k.level === "always" && k.stored === "always" && k.ignored === null));
  assert.equal(r.json.world_on, false);
  assert.deepEqual((r.json.kinds as Json[]).find((k) => k.kind === "screen")!.choices, ["always", "at_end"], "on_failure is not offered without the world");
});

// ---- Check 1: an agent cannot set a level

test("I3-15 #1: an agent's attempt to set a level is refused with the owner-only error, from set_project and the MCP tool", async () => {
  const before = await project();
  await assert.rejects(setProject(db, { project: "micasa", version: before.version, settings: { asking: { levels: { screen: "at_end" } } } }, agentCtx), (e: Json) => e.code === "INVALID_FILTER" && e.detail.field === "settings.asking");
  await assert.rejects(setProject(db, { project: "micasa", version: before.version, settings: { asking: null } }, agentCtx), /INVALID_FILTER/, "clearing it is refused too");
  for (const runId of [null, "00000000-0000-4000-8000-0000000000aa"]) {
    const c = await mcpAs(runId);
    const res = (await c.callTool({ name: "set_project", arguments: { project: "micasa", version: before.version, settings: { asking: { levels: { screen: "on_failure" } } }, actor: { agent: "taller-micasa", session_id: "s" } } })) as { isError?: boolean; content: { text: string }[] };
    assert.equal(res.isError, true);
    const body = JSON.parse(res.content[0]!.text);
    assert.equal(body.error, "INVALID_FILTER", runId ? "run token" : "agent token");
    assert.equal(body.field, "settings.asking");
    await c.close();
  }
  const after = await project();
  assert.equal(after.version, before.version, "nothing written");
  assert.equal(after.settings.asking, undefined);
  // The owner's screen may.
  const out = await setProject(db, { project: "micasa", version: after.version, settings: { asking: { levels: { screen: "at_end" } } } }, screenCtx);
  assert.deepEqual((out.settings as Json).asking, { levels: { screen: "at_end" } });
});

// ---- Check 2: the four fixed kinds stay «Siempre» from every path

test("I3-15 #2: the four fixed kinds cannot be set below «Siempre»: set_project from the screen or an agent, the route, «Avanzado»", async () => {
  await setSettings({ world: { on: true } });
  for (const k of FIXED_KINDS) {
    for (const level of ["at_end", "on_failure"]) {
      const p0 = await project();
      await assert.rejects(setProject(db, { project: "micasa", version: p0.version, settings: { asking: { levels: { [k]: level } } } }, screenCtx), (e: Json) => e.code === "INVALID_FILTER" && e.detail.field === `settings.asking.levels.${k}`, `screen ${k} ${level}`);
      await assert.rejects(setProject(db, { project: "micasa", version: p0.version, settings: { asking: { levels: { [k]: level } } } }, agentCtx), /INVALID_FILTER/, `agent ${k} ${level}`);
      const r = await http("PUT", `/api/projects/micasa/asking/${k}`, { level });
      assert.equal(r.status, 409, `route ${k} ${level}`);
      assert.equal(r.json.error, "FIXED_KIND");
    }
    // «Siempre» itself is fine.
    assert.equal((await http("PUT", `/api/projects/micasa/asking/${k}`, { level: "always" })).status, 200);
  }
  const s = (await (await app.request("/api/company/projects/micasa/settings", { headers: jorge() })).json()) as Json;
  assert.equal((await http("PUT", "/api/company/projects/micasa/settings/advanced", { version: s.version, field: "asking", value: { levels: { payments: "on_failure" } } })).status, 400, "«Avanzado» has no such field");
  for (const k of FIXED_KINDS) assert.equal((await project()).settings.asking?.levels?.[k] ?? "always", "always");
});

test("I3-15 #2: a fixed kind stored below «Siempre» past every parser is ignored at the moment of landing, and reported once", async () => {
  await setSettings({ world: { on: true } });
  // Written straight into the store, as no path allows: payments and the screen at on_failure.
  await setSettings({ asking: { levels: { payments: "on_failure", screen: "on_failure" } } });
  const d = await delivery("Cobro con tarjeta en la lista", { files: ["src/components/HouseList.tsx", "src/checkout/PaymentForm.tsx"] });
  const check = await landingCheck(db, await project(), (await store.get("tasks", { key: d.key }))!);
  assert.equal(check.ok, false);
  assert.deepEqual([!check.ok && check.hold, check.c?.kind, check.effective], ["level", "payments", { level: "always", stored: "on_failure", ignored: "fixed_kind" }]);
  const out = await sweepLevels(db);
  assert.deepEqual(out.landed, []);
  assert.deepEqual(out.ignored, [d.key]);
  assert.equal((await sweepLevels(db)).ignored.length, 0, "reported once per ticket and stored value");
  const events = await store.find("events", { taskKey: d.key, type: LEVEL_IGNORED });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0]!.payload, { kind: "payments", stored: "on_failure", why: "fixed_kind" });
  // Aceptar's own path with by "level" checks the check again and refuses.
  const res = (await threadAction(db, await resolveThread(db, "micasa"), { message_id: d.msgId, action: "fusionar" }, "level")) as Json;
  assert.equal(res.error, "LEVEL_HOLDS");
  assert.equal(res.ignored, "fixed_kind");
  assert.equal(merges.length, 0);
  assert.equal(await status(d.key), "In review");
  const read = await askingRead(db, "micasa");
  assert.deepEqual(read.kinds.find((k) => k.kind === "payments")!, { ...read.kinds.find((k) => k.kind === "payments")!, level: "always", stored: "on_failure", ignored: "fixed_kind", choices: [] });
  // The owner's own Aceptar still merges it.
  const mine = (await threadAction(db, await resolveThread(db, "micasa"), { message_id: d.msgId, action: "fusionar" })) as Json;
  assert.equal(mine.ok, true);
  assert.equal(merges.length, 1);
});

// ---- Check 3: a level never changes by itself

async function acceptedOnScreen(count: number, title: string, files = ["src/components/HouseList.tsx"]): Promise<string[]> {
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = (await writes.createTask(db, { project: "micasa", title: `${title} ${i}`, scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
    await store.fix(async (uow) => {
      const [task] = await uow.update("tasks", { key: t.key }, { status: "Merged", cambio: "se_ve" });
      await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: t.key, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as Actor, payload: { files } });
      await emitDomainEvent(uow, { type: "change.accepted", projectId: pid, taskKey: t.key, payload: { by: "screen", pr: 1, url: "u", merge_sha: "x" } });
    });
    keys.push(t.key as string);
  }
  return keys;
}
const screenOffer = async () => (await offersOf(db, await project())).find((o) => o.kind === "screen")!;

test("I3-15 #3: the offer comes after N clean accepts and needs the owner's switch; nothing else changes the level; a send-back withdraws it", async () => {
  await setSettings({ world: { on: true } });
  const first = await acceptedOnScreen(OFFER_AFTER - 1, "Pantalla");
  assert.equal((await screenOffer()).offer, null, "N-1 is not enough");
  // Accepts by the automatic switch or by a level are not the owner watching: they do not count.
  await store.fix((uow) => emitDomainEvent(uow, { type: "change.accepted", projectId: pid, taskKey: first[0]!, payload: { by: "auto" } }));
  await acceptedOnScreen(1, "Pantalla final");
  const offer = await screenOffer();
  assert.equal(offer.offer, "at_end");
  assert.equal(offer.streak, OFFER_AFTER);
  const r = await http("GET", "/api/projects/micasa/asking");
  assert.equal((r.json.kinds as Json[]).find((k) => k.kind === "screen")!.offer, "at_end", "the screen's data carries the offer");
  // Nothing but the owner's switch changes the level: not reading, not the sweeps, not time, not an agent.
  const version = (await project()).version;
  await sweepLevels(db);
  await sweepLevels(db, new Date(Date.now() + 90 * 24 * 3600_000));
  await assert.rejects(setProject(db, { project: "micasa", version, settings: { asking: { levels: { screen: "at_end" } } } }, agentCtx), /INVALID_FILTER/);
  // The route without the cookie, or with an MCP Bearer, is refused before anything is read.
  assert.equal((await http("PUT", "/api/projects/micasa/asking/screen", { level: "at_end" }, { "Content-Type": "application/json" })).status, 401);
  assert.equal((await http("PUT", "/api/projects/micasa/asking/screen", { level: "at_end" }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 401);
  assert.equal((await project()).version, version, "nothing was written");
  assert.equal((await project()).settings.asking, undefined);
  // A send-back of a screen delivery withdraws the offer and counts from zero.
  const sent = (await writes.createTask(db, { project: "micasa", title: "Pantalla devuelta", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  await store.fix(async (uow) => {
    const [task] = await uow.update("tasks", { key: sent.key }, { cambio: "se_ve" });
    await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: sent.key, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as Actor, payload: { files: ["src/components/Menu.tsx"] } });
    await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: sent.key, type: "note", actor: { agent: "owner", session_id: "web" } as Actor, payload: { text: "cambios", owner_changes: "más grande" } });
  });
  assert.deepEqual([(await screenOffer()).offer, (await screenOffer()).streak], [null, 0]);
  // N more clean ones bring it back; the owner accepts it on the screen, and only then does the level change.
  await acceptedOnScreen(OFFER_AFTER, "Otra vez");
  assert.equal((await screenOffer()).offer, "at_end");
  const ok = await http("PUT", "/api/projects/micasa/asking/screen", { level: "at_end" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal((await project()).settings.asking?.levels?.screen, "at_end");
  const after = (ok.json.kinds as Json[]).find((k) => k.kind === "screen")!;
  assert.deepEqual([after.level, after.offer, after.streak], ["at_end", null, 0], "a switch counts from zero again");
  assert.equal((await http("PUT", "/api/projects/micasa/asking/screen", { level: "nunca" })).json.error, "INVALID_LEVEL");
  assert.equal((await http("PUT", "/api/projects/micasa/asking/recetas", { level: "always" })).json.error, "UNKNOWN_KIND");
});

test("I3-15: «Solo si falla» is not offered without the world, and a stored one behaves as «Al final»", async () => {
  const r = await http("PUT", "/api/projects/micasa/asking/screen", { level: "on_failure" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "NEEDS_WORLD");
  await setSettings({ asking: { levels: { screen: "on_failure" } } });
  const d = await delivery("Lista sin mundo");
  const read = await askingRead(db, "micasa");
  assert.deepEqual(read.kinds.find((k) => k.kind === "screen")!.level, "at_end");
  assert.equal(read.kinds.find((k) => k.kind === "screen")!.ignored, "world_off");
  const out = await sweepLevels(db);
  assert.deepEqual(out.landed, []);
  assert.deepEqual(out.held, [{ ref: d.key, hold: "world_off" }]);
  assert.equal(merges.length, 0);
});

// ---- Landing under «Solo si falla»

test("I3-15: under «Solo si falla» with the world on, Plania lands only a proven delivery with its clip, as the system, and draws the sample", async () => {
  await setSettings({ world: { on: true }, asking: { levels: { screen: "on_failure", internal: "on_failure" } } });
  const good = await delivery("Lista de casas con fotos");
  const noClip = await delivery("Lista sin video", { clip: false });
  const unproven = await delivery("Lista sin pruebas", { proven: false });
  const unsure = await delivery("Lista sin archivos", { files: [] });
  const internal = await delivery("Formato de fechas", { cambio: "no_se_ve", files: ["src/lib/fechas.ts"] });
  draws = [0.1, 0.9]; // the first landing is drawn for the sample, the second goes to the reel
  const out = await sweepLevels(db);
  assert.deepEqual(out.landed.sort(), [good.key, internal.key].sort());
  assert.equal(out.sampled.length, 1);
  const held = Object.fromEntries(out.held.map((h) => [h.ref, h.hold]));
  assert.equal(held[noClip.key], "no_clip");
  assert.equal(held[unproven.key], "no_behaviours");
  assert.equal(held[unsure.key], undefined, "an unsure change keeps «Siempre»: it waits as always");
  assert.equal(merges.length, 2);
  for (const k of [good.key, internal.key]) {
    assert.equal(await status(k), "Merged");
    const [ev] = await store.find("events", { taskKey: k, type: "pr.merged" });
    assert.equal(ev!.payload.by, "level");
    assert.deepEqual(ev!.actor, { agent: "plania", session_id: "system" }, "the server's write, not a run's");
    const [acc] = await store.find("domainEvents", { taskKey: k, type: "change.accepted" });
    assert.equal(acc!.payload.by, "level");
    assert.equal((await store.find("events", { taskKey: k, type: LEVEL_LANDED })).length, 1);
  }
  for (const k of [noClip.key, unproven.key, unsure.key]) assert.equal(await status(k), "In review");
  const rows = await store.find("levelLandings", { projectId: pid });
  assert.equal(rows.length, 2);
  const sampledKey = out.sampled[0]!;
  // The sample reaches the owner one by one; the rest are in today's reel with their clips.
  const sample = await http("GET", "/api/projects/micasa/asking/sample");
  assert.deepEqual((sample.json.changes as Json[]).map((c) => c.key), [sampledKey]);
  const reel = await http("GET", "/api/projects/micasa/asking/reel");
  const reelKeys = (reel.json.changes as Json[]).map((c) => c.key);
  assert.deepEqual(reelKeys, [[good.key, internal.key].find((k) => k !== sampledKey)]);
  assert.equal((reel.json.changes as Json[])[0]!.clips.length, 1, "the reel carries the change's clip");
  assert.equal((await reelRead(db, "micasa", "2001-01-01"))!.changes.length, 0);
  assert.equal((await http("GET", "/api/projects/micasa/asking/reel?day=ayer")).status, 400);
  const id = (sample.json.changes as Json[])[0]!.id;
  assert.equal((await http("POST", `/api/projects/micasa/asking/sample/${id}/seen`)).status, 200);
  assert.deepEqual((await http("GET", "/api/projects/micasa/asking/sample")).json.changes, []);
  assert.equal((await http("POST", `/api/projects/micasa/asking/sample/00000000-0000-4000-8000-000000000000/seen`)).status, 404);
  // A second sweep lands nothing more.
  assert.deepEqual((await sweepLevels(db)).landed, []);
});

test("I3-15: a failing result, CI running or a waived check keeps a proven delivery for the owner", async () => {
  await setSettings({ world: { on: true }, asking: { levels: { screen: "on_failure" } } });
  const failing = await delivery("Falla al final");
  const ci = await delivery("CI corriendo");
  const waived = await delivery("Con exento");
  await store.fix(async (uow) => {
    const t = (await uow.get("tasks", { key: failing.key }))!;
    await uow.insert("results", { taskId: t.id, kind: "test", verdict: "fail", cite: "pnpm test", counts: { pass: 40, fail: 2 }, commit: HEAD, branch: t.branch, actor: { agent: "qa" } as Actor });
    await uow.update("pullRequests", { url: ci.url }, { ciState: "pending" });
    await uow.update("checks", { taskId: (await uow.get("tasks", { key: waived.key }))!.id }, { waivedAt: uow.now });
  });
  const out = await sweepLevels(db);
  assert.deepEqual(out.landed, []);
  assert.equal(merges.length, 0);
});

// ---- Check 5: plan used per accepted change, per check layer

test("I3-15 #5: plan used per accepted change is recorded per check layer, from the runs; unknown is counted, never guessed", async () => {
  const t = (await writes.createTask(db, { project: "micasa", title: "Mapa de casas", scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  const taller = (await store.get("agents", { slug: "taller-micasa" }))!.id;
  const qa = (await store.find("agents", { projectId: pid })).find((a) => a.slug.startsWith("qa"))?.id ?? taller;
  const t0 = Date.now() - 3600_000;
  const run = (agentId: string, role: string, at: number, tokens: number, patch: Json = {}) =>
    store.fix((uow) => uow.insert("agentRuns", { agentId, projectId: pid, role, status: "ok", startedAt: new Date(at), endedAt: new Date(at + 1000), queuedAt: new Date(at), summary: "r", taskKey: t.key, workKey: `task:${t.key}:${role}:${at}`, trigger: role === "qa" ? "qa" : "event", lane: "work", tokensTotal: tokens, ...patch }));
  await store.fix(async (uow) => {
    const [task] = await uow.update("tasks", { key: t.key }, { cambio: "se_ve" });
    await uow.insert("events", { projectId: pid, taskId: task!.id, taskKey: t.key, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as Actor, payload: { files: ["src/components/Map.tsx"] } });
  });
  await run(qa, "qa", t0, 200, { reason: SCENARIOS_REASON });
  await run(taller, "taller", t0 + 1000, 1000);
  await run(taller, "taller", t0 + 2000, 0, { usageKnown: false });
  // The first delivery (change.delivered, now), then a redo and the verifier's replays and clip.
  await store.fix((uow) => emitDomainEvent(uow, { type: "change.delivered", projectId: pid, taskKey: t.key, payload: {} }));
  const later = Date.now() + 5;
  await new Promise((r) => setTimeout(r, 20));
  await run(taller, "taller", later, 400);
  await run(qa, "qa", later + 1, 300, { reason: "review" });
  await store.fix((uow) => uow.insert("tokenUsage", { projectId: pid, agent: "claude-code", taskKey: t.key, runId: "outside-1", model: "m", input: 10, output: 20, cacheRead: 0, cacheCreate: 0, at: new Date(t0) }));
  await new Promise((r) => setTimeout(r, 20));
  await store.fix((uow) => emitDomainEvent(uow, { type: "change.accepted", projectId: pid, taskKey: t.key, payload: { by: "screen" } }));
  // A run after the accept is not this change's price.
  await run(taller, "taller", Date.now() + 60_000, 9999);
  const price = await priceOf(db, await project());
  const mine = price.changes.find((c) => c.key === t.key)!;
  assert.deepEqual(mine.layers, {
    build: { tokens: 1030, runs: 3, unknown: 1 },
    scenarios: { tokens: 200, runs: 1, unknown: 0 },
    verify: { tokens: 300, runs: 1, unknown: 0 },
    redo: { tokens: 400, runs: 1, unknown: 0 },
  });
  assert.equal(mine.kind, "screen");
  const screen = price.kinds.find((k) => k.kind === "screen")!;
  assert.ok(screen.accepted >= 1);
  assert.ok(screen.unknown_runs >= 1);
  const r = await http("GET", "/api/projects/micasa/asking");
  const k = (r.json.kinds as Json[]).find((x) => x.kind === "screen")!;
  assert.deepEqual(Object.keys(k.price.per_accepted), ["build", "scenarios", "verify", "redo"]);
  assert.ok(r.json.unknown_runs >= 1, "the unknown runs are counted for the screen");
});

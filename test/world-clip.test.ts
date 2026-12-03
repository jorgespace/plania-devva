// PLA-I3-10 (Video de prueba): the verifier's clip per behaviour. Throwaway store, frames built from bytes in the test
// (no browser), fake versions, no real claude. Checks: only a verifier run, never the run working the ticket, records
// a clip, citing the behaviour's proof; the clip is old beside new and under 30 seconds (checked by the server from the
// manifest); the owner's route serves it with the behaviour's own words; a worker reads nothing about it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const scratch = mkdtempSync(path.join(tmpdir(), "plania-clip-"));
process.env.PLANIA_CAPTURES_DIR = path.join(scratch, "captures");
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { webCtx } = await import("../src/mcp/tx.js");
const world = await import("../src/world/world.js");
const records = await import("../src/world/records.js");
const clips = await import("../src/world/clips.js");
const { checkClip, clipFolder, CLIP_MAX_MS } = await import("../src/captures/clip.js");
const { prune } = await import("../src/captures/store.js");
const { runSession } = await import("../src/runner/run-session.js");

type Json = Record<string, any>;
const KEY = "TND-1";
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const MARKER = "ZQX-CLIP-4417"; // in the scenario's steps, check, note and inside every frame's bytes
const BEHAVIOUR = "Cuando yo pago un pedido, veo el recibo con mi nombre";
const OTHER = "Cuando yo abro mis pedidos, veo los de este mes";
const AGENT = { agent: "taller-tienda", session_id: "run-clip-test", machine: "test-mac" };

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let workerRun: string;
let verifierRun: string;
let otherTicketVerifier: string;
const clients: Client[] = [];
const env = { PLANIA_WORKTREES_ROOT: path.join(scratch, "worktrees") } as NodeJS.ProcessEnv;
const folder = () => clipFolder("tienda", KEY, env);

// ---- PNGs from bytes: a solid colour, with a text chunk (the marker) so a leak of frame bytes would show.
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return (b: Buffer) => {
    let c = -1;
    for (const x of b) c = t[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
})();
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(td));
  return Buffer.concat([len, td, crc]);
};
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from(rgb)))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("tEXt", Buffer.from(`Comment\0${MARKER}`)), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const RED = png(64, 40, [220, 40, 40]);
const GREEN = png(64, 40, [40, 200, 90]);
const GREY = png(64, 40, [120, 120, 120]);
function putFrames(files: Record<string, Buffer>) {
  mkdirSync(folder(), { recursive: true });
  for (const [n, b] of Object.entries(files)) writeFileSync(path.join(folder(), n), b);
}

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, text: await res.text() };
};
const httpBytes = async (url: string) => {
  const res = await app.request(url, { headers: owner() });
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") };
};
async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000b", agent: "taller-tienda", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
  await createMcpServer(db, { identity, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  clients.push(c);
  return c;
}
async function call(c: Client, name: string, args: Json): Promise<Json & { __raw: string }> {
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const raw = r.content.map((x) => x.text).join("\n");
  try {
    const data = JSON.parse(r.content[0]!.text);
    return { ...(r.isError ? { __error: data.error } : {}), ...data, __raw: raw };
  } catch {
    return { __error: "INVALID_INPUT", __raw: raw };
  }
}

const settingsOf = (world: Json = { on: true }) => ({ world, local: { repo_path: path.join(scratch, "repo") } });
const setSettings = (s: Json) => store.fix((uow) => uow.update("projects", { id: pid }, { settings: s as never }));
const agentId = async (slug: string) => (await store.get("agents", { slug }))!.id;

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  pid = await store.fix(async (uow) => {
    await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    const p = await uow.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND", runsPaused: false });
    return p.id;
  });
  const proj = { id: pid, slug: "tienda", title: "Tienda" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  mkdirSync(path.join(scratch, "repo"), { recursive: true });
  await setSettings(settingsOf());
  for (const k of [KEY, "TND-2"]) await writes.createTask(db, { project: "tienda", key: k, title: `Ticket ${k}`, scope: "s", checks: ["c"] }, webCtx);
  await store.fix((uow) => uow.update("tasks", { projectId: pid, key: KEY }, { branch: "plania/tnd-1", status: "Ready" }));
  clips.setClipEnv(env);
  const taller = await agentId("taller-tienda");
  const qa = (await store.find("agents", { projectId: pid })).find((a) => a.roleTemplate === "qa" || a.role === "qa" || a.slug.startsWith("qa"))!.id;
  const run = (agentId: string, role: string, taskKey: string) =>
    store.fix(async (uow) => (await uow.insert("agentRuns", { agentId, projectId: pid, role, status: "running", startedAt: uow.now, summary: "r", taskKey, workKey: `task:${taskKey}`, trigger: role === "qa" ? "qa" : "event", lane: "work" })).id);
  workerRun = await run(taller, "taller", KEY);
  verifierRun = await run(qa, "qa", KEY);
  otherTicketVerifier = await run(qa, "qa", "TND-2");
});
after(async () => {
  clips.setClipEnv(null);
  for (const c of clients) await c.close().catch(() => undefined);
  await closeDb();
  await store.end();
  rmSync(scratch, { recursive: true, force: true });
});

// The behaviour, a scenario and a proof (old fails, new passes), written by the verifier as PLA-I3-8 lets it.
const versions = async () => ({ old: OLD, new: NEW });
async function proven(text: string): Promise<{ behaviour: string; scenario: string; old: string; new: string }> {
  const added = JSON.parse((await http("POST", `/api/projects/tienda/world/${KEY}/behaviours`, { text })).text);
  const b = added.behaviour.id as string;
  const vctx = { actor: AGENT };
  const caller = await records.callerOf(db, { identity: { runId: verifierRun } });
  const s = (await records.writeScenario(db, { project: "tienda", key: KEY, behaviour_id: b, steps: [`Pagar ${MARKER}`], check: `node check.js ${MARKER}` }, caller, vctx)).scenario.id;
  const o = await records.recordScenarioResult(db, { project: "tienda", scenario_id: s, version: "old", commit: OLD, passed: false, note: `printed ${MARKER}` }, caller, vctx, versions);
  const n = await records.recordScenarioResult(db, { project: "tienda", scenario_id: s, version: "new", commit: NEW, passed: true, note: `printed ${MARKER}` }, caller, vctx, versions);
  assert.equal(n.proof, "proven");
  return { behaviour: b, scenario: s, old: o.result.id, new: n.result.id };
}
let main: Awaited<ReturnType<typeof proven>>;
const clipArgs = (frames: Json[], patch: Json = {}) => ({ project: "tienda", key: KEY, behaviour_id: main.behaviour, old_result_id: main.old, new_result_id: main.new, frames, actor: AGENT, ...patch });
const GOOD = [
  { old: "01-antes.png", new: "01-nuevo.png", ms: 1500 },
  { old: "02-antes.png", new: "02-nuevo.png", ms: 2500 },
];

// ---- Check 2: old beside new, under 30 seconds, from the manifest

test("I3-10 #2: checkClip takes paired frames under 30 s and refuses a longer, one-sided or malformed clip", () => {
  const pair = (ms: number, o: Buffer | null = RED, n: Buffer | null = GREEN) => ({ old: o, new: n, ms });
  assert.deepEqual(checkClip([pair(1000), pair(2000)]), { ok: true, durationMs: 3000 });
  assert.deepEqual(checkClip(Array.from({ length: 3 }, () => pair(9_999))), { ok: true, durationMs: 29_997 });
  const no = (frames: Parameters<typeof checkClip>[0]) => {
    const r = checkClip(frames);
    return r.ok ? "ok" : r.reason;
  };
  assert.equal(no([pair(10_000), pair(10_000), pair(10_000)]), "too_long", "30 s exactly is not under 30 s");
  assert.equal(CLIP_MAX_MS, 30_000);
  assert.equal(no([]), "no_frames");
  assert.equal(no([pair(1000, RED, null)]), "one_sided");
  assert.equal(no([pair(1000, null, GREEN)]), "one_sided");
  assert.equal(no([pair(1000, GREY, GREY), pair(1000, RED, RED)]), "one_sided", "the same picture on both sides throughout shows one side");
  assert.equal(no([pair(1000, GREY, GREY), pair(1000, RED, GREEN)]), "ok", "a frame where nothing differs yet is fine");
  assert.equal(no([pair(1000, Buffer.from("not a png at all"), GREEN)]), "not_png");
  assert.equal(no([pair(50)]), "timing");
  assert.equal(no([pair(1.5)]), "timing");
  assert.equal(no(Array.from({ length: 61 }, () => pair(100))), "too_many");
});

// ---- Check 1: recorded by a verifier run, never the worker's

test("I3-10 #1: only a verifier run records a clip; a worker, an agent token, another ticket's verifier and the run holding the ticket are refused", async () => {
  main = await proven(BEHAVIOUR);
  putFrames({ "01-antes.png": RED, "01-nuevo.png": GREEN, "02-antes.png": GREY, "02-nuevo.png": GREEN });
  const args = clipArgs(GOOD);
  for (const [who, c] of [
    ["worker run", await mcpAs(workerRun)],
    ["agent token", await mcpAs(null)],
    ["verifier of another ticket", await mcpAs(otherTicketVerifier)],
  ] as const) {
    const r = await call(c, "record_clip", args);
    assert.equal(r.__error, "VERIFIER_ONLY", `${who}: ${r.__raw}`);
  }
  // The run that holds the ticket (the one building it) never records its clip, even when it is a qa run.
  const t = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  await store.fix((uow) => uow.update("tasks", { id: t.id }, { owner: { agent: "qa-tienda", session_id: runSession(verifierRun) } }));
  const self = await call(await mcpAs(verifierRun), "record_clip", args);
  assert.equal(self.__error, "VERIFIER_ONLY", self.__raw);
  assert.equal(self.reason, "built_by_this_run");
  await store.fix((uow) => uow.update("tasks", { id: t.id }, { owner: AGENT }));
  assert.equal((await store.find("scenarioClips", { projectId: pid })).length, 0, "nothing was recorded");

  const ok = await call(await mcpAs(verifierRun), "record_clip", args);
  assert.equal(ok.__error, undefined, ok.__raw);
  assert.deepEqual([ok.clip.frames, ok.clip.duration_ms, ok.clip.behaviour_id], [2, 4000, main.behaviour]);
  const [row] = await store.find("scenarioClips", { projectId: pid });
  assert.equal(row!.runId, verifierRun, "the clip names the verifier run that recorded it");
  assert.notEqual(row!.runId, workerRun);
  assert.deepEqual([row!.oldResultId, row!.newResultId, row!.scenarioId], [main.old, main.new, main.scenario]);
  // Stored like stills: content-addressed PNGs in the capture folder, in clips/ (old and new of each frame).
  const files = readdirSync(path.join(scratch, "captures", "tienda", "clips")).filter((f) => f.endsWith(".png"));
  assert.equal(files.length, 3, "RED, GREY and GREEN, each once");
  assert.deepEqual(row!.frames.map((f) => [f.ms, f.old.width, f.new.height]), [
    [1500, 64, 40],
    [2500, 64, 40],
  ]);
});

test("I3-10 #1: the clip must cite the behaviour's proof: one old failing and one new passing, each the latest", async () => {
  const v = await mcpAs(verifierRun);
  const reason = async (patch: Json) => {
    const r = await call(v, "record_clip", clipArgs(GOOD, patch));
    assert.equal(r.__error, "CLIP_NOT_PROOF", r.__raw);
    return r.reason;
  };
  assert.equal(await reason({ old_result_id: main.new, new_result_id: main.old }), "old_not_failing");
  assert.equal(await reason({ new_result_id: main.old }), "new_not_passing");
  assert.equal(await reason({ old_result_id: "00000000-0000-4000-8000-000000000000" }), "result_not_found");
  const other = await proven(OTHER);
  assert.equal(await reason({ old_result_id: other.old }), "different_scenarios");
  assert.equal(await reason({ old_result_id: other.old, new_result_id: other.new }), "other_behaviour");
  // A newer old result makes the cited one no longer the proof.
  const caller = await records.callerOf(db, { identity: { runId: verifierRun } });
  await store.fix((uow) => uow.update("scenarioResults", { scenarioId: main.scenario }, { at: new Date(Date.now() - 60_000) }));
  const again = await records.recordScenarioResult(db, { project: "tienda", scenario_id: main.scenario, version: "old", commit: OLD, passed: false }, caller, { actor: AGENT }, versions);
  assert.equal(await reason({}), "not_latest");
  main.old = again.result.id;
  assert.equal((await call(v, "record_clip", clipArgs(GOOD, { behaviour_id: other.behaviour, old_result_id: other.old, new_result_id: other.new }))).__error, undefined);
});

test("I3-10 #2: the server refuses a clip of 30 s or more, a one-sided one, a frame outside the video folder, and one on real data", async () => {
  const v = await mcpAs(verifierRun);
  const refused = async (frames: Json[]) => {
    const r = await call(v, "record_clip", clipArgs(frames));
    assert.equal(r.__error, "CLIP_INVALID", r.__raw);
    return r.reason;
  };
  assert.equal(await refused([{ old: "01-antes.png", new: "01-nuevo.png", ms: 10_000 }, { old: "02-antes.png", new: "02-nuevo.png", ms: 10_000 }, { old: "01-antes.png", new: "01-nuevo.png", ms: 10_000 }]), "too_long");
  assert.equal(await refused([{ old: "01-antes.png", new: "falta.png", ms: 1000 }]), "one_sided");
  assert.equal(await refused([{ old: "02-antes.png", new: "02-antes.png", ms: 1000 }]), "one_sided");
  writeFileSync(path.join(scratch, "fuera.png"), GREEN);
  assert.equal(await refused([{ old: "01-antes.png", new: "../../../fuera.png", ms: 1000 }]), "one_sided", "a file outside the folder is not read");
  await setSettings(settingsOf({ on: true, real_data: true }));
  assert.equal(await refused(GOOD), "real_data");
  await setSettings(settingsOf({ on: false }));
  assert.equal((await call(v, "record_clip", clipArgs(GOOD))).__error, "WORLD_OFF");
  await setSettings(settingsOf());
});

// ---- The owner's read and the card's data

test("I3-10: the owner's route gives each behaviour's clip with his own words, the frames' PNGs, and «Nada más cambió» from the other proven scenarios", async () => {
  const r = await http("GET", `/api/projects/tienda/world/${KEY}/clips`);
  assert.equal(r.status, 200, r.text);
  const read = JSON.parse(r.text) as Json;
  assert.equal(read.on, true);
  const mine = read.clips.find((c: Json) => c.behaviour_id === main.behaviour);
  // A clip recorded before the newer old result no longer cites the proof: it is not current.
  assert.equal(mine.caption, BEHAVIOUR, "the caption is the behaviour's text, as the owner wrote it");
  assert.equal(mine.current, false);
  assert.equal(mine.by_verifier, true);
  // Record it again on the current proof.
  assert.equal((await call(await mcpAs(verifierRun), "record_clip", clipArgs(GOOD))).__error, undefined);
  const read2 = JSON.parse((await http("GET", `/api/projects/tienda/world/${KEY}/clips`)).text) as Json;
  const now = read2.clips.find((c: Json) => c.behaviour_id === main.behaviour);
  assert.equal(now.current, true);
  assert.equal(now.duration_ms, 4000);
  assert.deepEqual(now.others, { ok: 1, total: 1 }, "the other behaviour's scenario is proven on the new version");
  const img = await httpBytes(now.frames[0].old.url);
  assert.equal(img.status, 200);
  assert.equal(img.type, "image/png");
  assert.ok(img.bytes.equals(RED), "frame 0's left side is the old version's PNG");
  assert.ok((await httpBytes(now.frames[0].new.url)).bytes.equals(GREEN));
  assert.equal((await httpBytes(now.frames[0].new.url.replace("/0/new", "/9/new"))).status, 404);
  assert.equal((await httpBytes(now.frames[0].new.url.replace("/0/new", "/0/side"))).status, 404);
  // When the other behaviour's scenario fails on the new version, the line says so; with none, there is no line.
  const other = (await store.find("scenarioClips", { projectId: pid })).find((c) => c.behaviourId !== main.behaviour)!;
  const caller = await records.callerOf(db, { identity: { runId: verifierRun } });
  await store.fix((uow) => uow.update("scenarioResults", { scenarioId: other.scenarioId, version: "new" }, { at: new Date(Date.now() - 30_000) }));
  await records.recordScenarioResult(db, { project: "tienda", scenario_id: other.scenarioId, version: "new", commit: NEW, passed: false }, caller, { actor: AGENT }, versions);
  const read3 = JSON.parse((await http("GET", `/api/projects/tienda/world/${KEY}/clips`)).text) as Json;
  assert.deepEqual(read3.clips.find((c: Json) => c.behaviour_id === main.behaviour).others, { ok: 0, total: 1 });
  assert.equal(clips.othersHolding(main.behaviour, new Set([main.behaviour]), [{ id: main.scenario, behaviourId: main.behaviour }], []), null);
  // Without the world: nothing to show, nothing refused.
  await setSettings(settingsOf({ on: false }));
  assert.deepEqual(JSON.parse((await http("GET", `/api/projects/tienda/world/${KEY}/clips`)).text), { key: KEY, on: false, clips: [] });
  await setSettings(settingsOf());
});

test("I3-10: the stills' prune never removes a clip's frames", async () => {
  const before = readdirSync(path.join(scratch, "captures", "tienda", "clips")).length;
  await prune(db, pid, "tienda");
  assert.equal(readdirSync(path.join(scratch, "captures", "tienda", "clips")).length, before);
});

// ---- Hiding: a worker learns that a clip exists, nothing more

test("I3-10 hiding: nothing a worker token can read holds a clip's frames, timings, a step, a check or a note", async () => {
  const worker = await mcpAs(workerRun);
  const anon = await mcpAs(null);
  const frameFiles = readdirSync(path.join(scratch, "captures", "tienda", "clips")).map((f) => f.replace(/\.png$/, ""));
  const leaks: string[] = [];
  const seen: string[] = [];
  const look = (where: string, text: string) => {
    seen.push(where);
    if (text.includes(MARKER) || frameFiles.some((f) => text.includes(f)) || text.includes("/clips/") || text.includes("duration_ms")) leaks.push(where);
  };
  const { tools } = await worker.listTools();
  const reads = tools.filter((t) => t.annotations?.readOnlyHint);
  assert.ok(reads.length > 10);
  const known: Json = { project: "tienda", key: KEY, keys: [KEY], query: "recibo", actor: AGENT, limit: 50 };
  for (const c of [worker, anon]) {
    for (const t of reads) {
      const schema = t.inputSchema as { properties?: Record<string, Json>; required?: string[] };
      const args: Json = {};
      for (const [name, prop] of Object.entries(schema.properties ?? {})) {
        if (name in known) args[name] = known[name];
        else if ((schema.required ?? []).includes(name)) args[name] = prop.type === "number" || prop.type === "integer" ? 1 : prop.type === "boolean" ? false : prop.type === "array" ? [] : prop.type === "object" ? {} : "x";
      }
      look(`tool ${t.name}`, JSON.stringify(await c.callTool({ name: t.name, arguments: args }).catch((e: unknown) => String(e))));
    }
    for (const [name, args] of [
      ["start", { project: "tienda", key: KEY, actor: AGENT }],
      ["get_context", { project: "tienda", key: KEY }],
      ["list_events", { project: "tienda", limit: 500 }],
      ["get_digest", {}],
    ] as const) {
      look(`tool ${name}`, JSON.stringify(await c.callTool({ name, arguments: args as Json }).catch((e: unknown) => String(e))));
    }
  }
  look("worker prompt block", String(await records.worldBlock(db, { project: (await store.get("projects", { id: pid }))!, taskKey: KEY, role: "taller" })));
  const events = await store.find("events", { projectId: pid });
  look("events", JSON.stringify(events));
  look("domain events", JSON.stringify(await store.find("domainEvents", { projectId: pid })));
  // The worker may learn that a clip exists for the behaviour: the event says so, with ids only.
  const recorded = events.filter((e) => e.type === clips.CLIP_RECORDED);
  assert.ok(recorded.length >= 3);
  assert.deepEqual(Object.keys(recorded[0]!.payload).sort(), ["behaviour_id", "clip_id"]);
  const bearer = { Authorization: `Bearer ${TEST_BEARER}` };
  const read = JSON.parse((await http("GET", `/api/projects/tienda/world/${KEY}/clips`)).text) as Json;
  const frameUrl = read.clips[0].frames[0].old.url as string;
  for (const url of ["/bot/v1/digest", "/bot/v1/projects", "/bot/v1/events?project=tienda", "/api/export/tienda.json", "/api/export-all", `/api/projects/tienda/world/${KEY}/clips`, frameUrl]) {
    const r = await http("GET", url, undefined, bearer);
    // The owner's routes refuse a Bearer outright; the others hold nothing of a clip.
    if (url.includes("/world/")) assert.equal(r.status, 401, url);
    else look(`GET ${url} (${r.status})`, r.text);
  }
  assert.deepEqual(leaks, [], `leaked at: ${leaks.join(", ")}`);
  assert.ok(seen.length > 40, `places scanned: ${seen.length}`);
  // Sanity: the marker is inside the stored frames, so the scan could have found them.
  assert.ok(RED.includes(Buffer.from(MARKER)));
});

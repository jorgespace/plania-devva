// PLA-I3-3: domain events on the devva store. An event and the rows it explains are one commit, the store derives the
// facts row changes already say, and readers resume from a seq. It needs a running devva engine.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { DevvaStore } from "../src/store/devva.js";
import { DOMAIN_EVENT_TYPES, deriveDomainEvents, emitDomainEvent, readDomainEvents } from "../src/store/domain-events.js";
import type { Committed } from "../src/store/types.js";

// Lobes of this file's own, as test/helpers.ts names them.
const prefix = `t_${createHash("sha1").update(`${import.meta.dirname}|${process.argv[1] ?? ""}|domain`).digest("hex").slice(0, 10)}`;
const writer = path.resolve(import.meta.dirname, "fixtures", "devva-domain-writer.ts");
const P = "00000000-0000-4000-8000-0000000000d1";
const RUN = "00000000-0000-4000-8000-0000000000a1";
const open = () => DevvaStore.open({ prefix, snapshotEvery: 0 });

function run(args: string[], env: Record<string, string> = {}): Promise<{ exit: number | null; out: string }> {
  const p = spawn(process.execPath, ["--import", "tsx", writer, prefix, ...args], { env: { ...process.env, ...env } });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  return new Promise((resolve) => p.on("close", (exit) => resolve({ exit, out })));
}

let store: DevvaStore;

describe("domain events", () => {
  before(async () => {
    store = await open();
    await store.purge();
    await store.write(P, {}, async (uow) => {
      await uow.insert("projects", { id: P, slug: "dominio", title: "Dominio", keyPrefix: "DOM" });
      await uow.insert("agentRuns", { id: RUN, agentId: randomUUID(), projectId: P, role: "taller", status: "queued" });
    });
  });
  after(async () => {
    await store.purge();
    store.close();
  });

  test("the type list is the one the ticket names", () => {
    assert.deepEqual([...DOMAIN_EVENT_TYPES], ["change.approved", "run.wanted", "run.started", "run.ended", "scenario.passed", "scenario.failed", "change.delivered", "change.accepted", "change.landed"]);
  });

  test("an event and its rows go out in one commit, and a reader resumes from its seq", async () => {
    const seen: Committed[] = [];
    const off = store.onCommit((c) => seen.push(c));
    const before = (await store.read((r) => readDomainEvents(r))).at(-1)?.seq ?? 0;
    await store.write(P, {}, async (uow) => {
      await uow.insert("machineState", { key: "approved.1", value: {} });
      await emitDomainEvent(uow, { type: "change.approved", projectId: P, taskKey: "DOM-1", payload: { by: "owner" } });
    });
    await store.write(P, {}, (uow) => emitDomainEvent(uow, { type: "scenario.passed", projectId: P, taskKey: "DOM-1" }));
    off();
    assert.deepEqual(seen[0]!.changes.map((c) => c.table), ["machineState", "domainEvents"]);
    const events = await store.read((r) => readDomainEvents(r, { after: before }));
    assert.deepEqual(events.map((e) => [e.type, e.taskKey]), [["change.approved", "DOM-1"], ["scenario.passed", "DOM-1"]]);
    assert.ok(events[1]!.seq > events[0]!.seq);
    assert.deepEqual((await store.read((r) => readDomainEvents(r, { after: events[0]!.seq }))).map((e) => e.type), ["scenario.passed"]);
    assert.deepEqual((await store.read((r) => readDomainEvents(r, { types: ["change.approved"], projectId: P }))).length, 1);
    assert.deepEqual(events[0]!.payload, { by: "owner" });
    assert.ok(events[0]!.at instanceof Date);
  });

  test("a write that fails after emitting commits neither the event nor its rows; an unknown type is refused", async () => {
    const count = await store.read((r) => r.count("domainEvents"));
    await assert.rejects(
      store.write(P, {}, async (uow) => {
        await emitDomainEvent(uow, { type: "change.approved", projectId: P });
        await uow.insert("machineState", { key: "never", value: {} });
        throw new Error("boom");
      }),
      /boom/,
    );
    await assert.rejects(store.write(P, {}, (uow) => emitDomainEvent(uow, { type: "run.flew" as never, projectId: P })), /unknown domain event run.flew/);
    assert.equal(await store.read((r) => r.count("domainEvents")), count);
    assert.equal(await store.read((r) => r.get("machineState", { key: "never" })), undefined);
  });

  test("the store derives run.started, run.ended, change.delivered and change.landed from row changes", async () => {
    const T = randomUUID();
    const R2 = randomUUID();
    await store.write(P, {}, (uow) => uow.insert("tasks", { id: T, projectId: P, key: "DOM-2", kind: "ticket", title: "t", status: "In progress" } as never));
    const from = (await store.read((r) => readDomainEvents(r))).at(-1)?.seq ?? 0;
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: RUN }, { status: "starting", startedAt: uow.now }));
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: RUN }, { status: "running" }));
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: RUN }, { status: "ok", endedAt: uow.now }));
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: RUN }, { summary: "again" }));
    // A queued run stopped before it started: it ended, and never started.
    await store.write(P, {}, (uow) => uow.insert("agentRuns", { id: R2, agentId: randomUUID(), projectId: P, role: "qa", status: "queued" }));
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: R2 }, { status: "stopped", stopReason: "owner" }));
    await store.write(P, {}, (uow) => uow.update("tasks", { id: T }, { status: "In review", prUrl: "https://example.com/pr/1", branch: "plania/dom-2" }));
    await store.write(P, {}, (uow) => uow.update("tasks", { id: T }, { title: "renamed" }));
    await store.write(P, {}, (uow) => uow.update("tasks", { id: T }, { status: "Merged" }));
    await store.write(P, {}, (uow) => uow.delete("tasks", { id: T }));
    const got = await store.read((r) => readDomainEvents(r, { after: from }));
    assert.deepEqual(
      got.map((e) => [e.type, e.runId ?? e.taskKey]),
      [
        ["run.started", RUN],
        ["run.ended", RUN],
        ["run.ended", R2],
        ["change.delivered", "DOM-2"],
        ["change.landed", "DOM-2"],
      ],
    );
    assert.deepEqual(got[1]!.payload, { status: "ok", started: true, stop_reason: null });
    assert.deepEqual(got[2]!.payload, { status: "stopped", started: false, stop_reason: "owner" });
    assert.deepEqual(got[3]!.payload, { from: "In progress", pr_url: "https://example.com/pr/1", branch: "plania/dom-2" });
    assert.ok(got.every((e) => e.projectId === P));
  });

  test("derivation: a row inserted already started counts, an insert-and-update in one write is judged at its end", () => {
    const run = { id: "r", projectId: P, taskKey: null, role: "taller", agentId: "a", trigger: "owner", status: "running", startedAt: new Date(), stopReason: null };
    const none = () => undefined;
    assert.deepEqual(deriveDomainEvents([{ table: "agentRuns", op: "put", key: { id: "r" }, row: run }], none).map((e) => e.type), ["run.started"]);
    const queued = { ...run, status: "queued", startedAt: null };
    const changes = [
      { table: "agentRuns" as const, op: "put" as const, key: { id: "r" }, row: queued },
      { table: "agentRuns" as const, op: "put" as const, key: { id: "r" }, row: { ...run, status: "ok" } },
    ];
    assert.deepEqual(deriveDomainEvents(changes, none).map((e) => e.type), ["run.started", "run.ended"]);
    // A task inserted In review is a new row, not a move: nothing.
    assert.deepEqual(deriveDomainEvents([{ table: "tasks", op: "put", key: { id: "t" }, row: { id: "t", key: "X-1", projectId: P, status: "In review" } }], none), []);
  });

  test("a copy (replicate) derives nothing: the commits it applies already hold their events", async () => {
    const count = await store.read((r) => r.count("domainEvents"));
    const row = { ...(await store.read((r) => r.get("agentRuns", { id: RUN })))!, status: "running", startedAt: null };
    await store.replicate({ projectId: P, changes: [{ table: "agentRuns", op: "put", key: { id: RUN }, row }] });
    await store.replicate({ projectId: P, changes: [{ table: "agentRuns", op: "put", key: { id: RUN }, row: { ...row, startedAt: new Date(), status: "ok" } }] });
    assert.equal(await store.read((r) => r.count("domainEvents")), count);
    await store.write(P, {}, (uow) => uow.update("agentRuns", { id: RUN }, { status: "queued", startedAt: null, endedAt: null }));
  });

  test("a crash cannot split an event from its rows: before the commit neither lands, after it both do", async () => {
    store.close();
    const died = await run(["1", "die-in-write"]);
    assert.equal(died.exit, 137, died.out);
    assert.doesNotMatch(died.out, /ACK/);
    store = await open();
    assert.equal(await store.read((r) => r.get("machineState", { key: "domain.1" })), undefined);
    assert.equal((await store.read((r) => readDomainEvents(r, { types: ["change.approved"] }))).filter((e) => e.payload.row === "domain.1").length, 0);
    assert.equal((await store.read((r) => r.get("agentRuns", { id: RUN })))?.status, "queued");

    const cursor = (await store.read((r) => readDomainEvents(r))).at(-1)?.seq ?? 0;
    store.close();
    const crashed = await run(["2"], { PLANIA_DEVVA_CRASH: "after-commit" });
    assert.equal(crashed.exit, 137, crashed.out);
    assert.doesNotMatch(crashed.out, /ACK/);
    store = await open();
    assert.ok(store.recovered.repaired >= 1, "boot applied the commit the dead process had not");
    assert.deepEqual((await store.read((r) => r.get("machineState", { key: "domain.2" })))?.value, { n: 2 });
    const mine = await store.read((r) => readDomainEvents(r, { after: cursor }));
    assert.deepEqual(mine.map((e) => [e.type, e.runId ?? e.payload.row]), [["change.approved", "domain.2"], ["run.started", RUN]]);
    assert.equal((await store.read((r) => r.get("agentRuns", { id: RUN })))?.status, "running");
    // The log holds them as one commit, and the projection holds them too.
    const lines = (await store.dump()).trim().split("\n").slice(1).map((l) => JSON.parse(l) as { changes: { table: string }[] });
    assert.deepEqual(lines.at(-1)!.changes.map((c) => c.table), ["agentRuns", "machineState", "domainEvents", "domainEvents"]);
    const projected = (await store.bucket(P)).filter((b) => b.table === "domainEvents").length;
    assert.equal(projected, await store.read((r) => r.count("domainEvents", { projectId: P })));
    assert.equal(await store.verify(), 0);
  });
});

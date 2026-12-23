// PLA-I3-3: snapshots of the devva store, and the store's backward compatibility. A log written by main's code boots
// unchanged; boot from a snapshot gives the state a full replay gives, over random commit sequences; a snapshot
// that does not match the log, or one a crash left half written, is never used. It needs a running devva engine.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { DevvaStore, loadClient, RETIRED_TABLES, slices } from "../src/store/devva.js";
import { completeStored } from "../src/store/defaults.js";
import { tableNames } from "../src/store/meta.js";
import * as schema from "../src/db/schema.js";

// Lobes of this file's own, as test/helpers.ts names them.
const prefix = `t_${createHash("sha1").update(`${import.meta.dirname}|${process.argv[1] ?? ""}|snap`).digest("hex").slice(0, 10)}`;
const FIXTURE = path.resolve(import.meta.dirname, "fixtures", "devva-main-log.jsonl");
const FIXTURE_STATE = path.resolve(import.meta.dirname, "fixtures", "devva-main-log.state.json");
const ROOT = path.resolve(import.meta.dirname, "..");
const writer = path.resolve(import.meta.dirname, "fixtures", "devva-writer.ts");

// A row main wrote lacks the columns added since; the store fills them when it reads the row (completeStored), so the
// fixture's rows are compared with them filled in.
const completed = (rows: Record<string, string>) =>
  Object.fromEntries(Object.entries(rows).map(([pk, row]) => [pk, JSON.stringify(completeStored(pk.slice(0, pk.indexOf(":")) as Parameters<typeof completeStored>[0], JSON.parse(row)))]));

const opened: DevvaStore[] = [];
async function open(opts: { snapshotEvery?: number; ignoreSnapshots?: boolean } = {}): Promise<DevvaStore> {
  const s = await DevvaStore.open({ prefix, snapshotEvery: 0, ...opts });
  opened.push(s);
  return s;
}
const shut = async (s: DevvaStore) => {
  await s.idle();
  s.close();
  opened.splice(opened.indexOf(s), 1);
};
async function empty(): Promise<void> {
  const s = await open();
  await s.purge();
  await shut(s);
}

// A small deterministic random source (mulberry32), so a failing sequence can be run again from its seed.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One random write: rows put, changed and removed across tables with numbered columns, dates, bigints, nested JSON,
// text beyond ASCII, a row moved between projects, runs moving through their states (domain events derived).
const PROJECTS = [randomUUID(), randomUUID()];
async function randomWrite(store: DevvaStore, rand: () => number, step: number): Promise<void> {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const project = pick(PROJECTS);
  await store.write(project, {}, async (uow) => {
    const ops = 1 + Math.floor(rand() * 4);
    for (let i = 0; i < ops; i++) {
      const what = rand();
      if (what < 0.25) {
        await uow.insert("machineState", { key: `k${Math.floor(rand() * 40)}.${step}.${i}`, value: { n: step, s: "ñ «x» 🙂", deep: { at: new Date(1_700_000_000_000 + step * 1000).toISOString(), list: [step, i] } } });
      } else if (what < 0.4) {
        const rows = await uow.find("machineState");
        if (rows.length) await uow.update("machineState", { key: pick(rows).key }, { value: { changed: step } });
      } else if (what < 0.5) {
        const rows = await uow.find("machineState");
        if (rows.length) await uow.delete("machineState", { key: pick(rows).key });
      } else if (what < 0.65) {
        await uow.insert("events", { projectId: project, type: "snap.test", actor: { agent: "t", session_id: "s" }, payload: { step } });
      } else if (what < 0.7) {
        const rows = await uow.find("events");
        if (rows.length) await uow.delete("events", { id: pick(rows).id });
      } else if (what < 0.82) {
        await uow.insert("agentRuns", { agentId: randomUUID(), projectId: project, role: "taller", status: "queued", inputTokens: 2 ** 40 + step });
      } else if (what < 0.95) {
        const runs = await uow.find("agentRuns", { status: ["queued", "running"] });
        if (runs.length) {
          const r = pick(runs);
          await uow.update("agentRuns", { id: r.id }, r.status === "queued" ? { status: "running", startedAt: uow.now } : { status: pick(["ok", "fail", "stopped"]), endedAt: uow.now });
        }
      } else {
        // A row that moves to the other project's bucket.
        const runs = await uow.find("agentRuns");
        if (runs.length) {
          const r = pick(runs);
          await uow.update("agentRuns", { id: r.id }, { projectId: PROJECTS.find((p) => p !== r.projectId)! });
        }
      }
    }
  });
}

after(async () => {
  for (const s of [...opened]) s.close();
  await empty();
});

describe("devva store snapshots", () => {
  test("a log written by main's code boots unchanged, with no snapshot and no domain events", async () => {
    await empty();
    const text = readFileSync(FIXTURE, "utf8");
    const want = JSON.parse(readFileSync(FIXTURE_STATE, "utf8")) as { commits: number; rows: Record<string, string> };
    const lines = text.trim().split("\n");
    assert.equal(lines.length - 1, want.commits);
    // Written to the log lobe record for record as main's commit() writes it: {cid, seq, nonce, body}.
    const db = await (await loadClient({ prefix }))();
    try {
      for (const body of lines.slice(1)) {
        const c = JSON.parse(body) as { seq: number; nonce: string };
        await db.execute(`PUT {cid: $cid, seq: $seq, nonce: $nonce, body: $body} IN "${prefix}_log"`, { cid: `c${String(c.seq).padStart(12, "0")}`, seq: c.seq, nonce: c.nonce, body });
      }
    } finally {
      db.close();
    }
    const store = await open();
    assert.equal(store.commits, want.commits);
    assert.deepEqual(store.recovered, { replayed: want.commits, repaired: Object.keys(want.rows).length, fromSnapshot: null });
    assert.deepEqual(Object.fromEntries(await store.fingerprint()), completed(want.rows), "the same rows, byte for byte");
    assert.equal(await store.read((r) => r.count("domainEvents")), 0, "nothing is derived for the past");
    assert.equal(await store.dump(), text, "the log is untouched");
    assert.equal(await store.verify(), 0, "the projection was rebuilt level");
    await shut(store);

    // The same log under snapshots: boot takes one, the next boot starts from it, and the state is the same.
    const first = await open({ snapshotEvery: 5 });
    assert.equal(first.recovered.fromSnapshot, null);
    assert.equal(first.recovered.repaired, 0);
    await shut(first);
    const second = await open({ snapshotEvery: 5 });
    assert.deepEqual(second.recovered, { replayed: 0, repaired: 0, fromSnapshot: want.commits });
    assert.deepEqual(Object.fromEntries(await second.fingerprint()), completed(want.rows));
    assert.equal(await second.dump(), text, "a snapshot never touches the log");
    await shut(second);
  });

  test("boot from a snapshot gives the state a full replay gives, over random commit sequences", async () => {
    for (const seed of [1, 7, 42, 2026]) {
      await empty();
      const rand = rng(seed);
      let curEvery = 1 + Math.floor(rand() * 12);
      let store = await open({ snapshotEvery: curEvery });
      const steps = 40 + Math.floor(rand() * 40);
      for (let step = 1; step <= steps; step++) {
        await randomWrite(store, rand, step);
        if (rand() < 0.08) {
          // Reboot mid-sequence: the state memory holds must be the state the next boot rebuilds.
          await store.idle();
          const held = store.state();
          await shut(store);
          curEvery = 1 + Math.floor(rand() * 12);
          store = await open({ snapshotEvery: curEvery });
          assert.deepEqual(store.state(), held, `seed ${seed}, step ${step}: reboot`);
        }
      }
      await store.idle();
      const held = store.state();
      await shut(store);
      const fromSnapshot = await open({ snapshotEvery: 1 + Math.floor(rand() * 12) });
      assert.notEqual(fromSnapshot.recovered.fromSnapshot, null, `seed ${seed}: boot started from a snapshot`);
      assert.ok(fromSnapshot.recovered.replayed < curEvery, `seed ${seed}: only the commits after it were replayed`);
      const snap = fromSnapshot.state();
      await shut(fromSnapshot);
      const replayed = await open({ ignoreSnapshots: true });
      assert.equal(replayed.recovered.fromSnapshot, null);
      assert.deepEqual(snap, replayed.state(), `seed ${seed}: snapshot boot equals full replay`);
      assert.deepEqual(replayed.state(), held, `seed ${seed}: both equal the state before the reboot`);
      assert.equal(await replayed.verify(), 0, `seed ${seed}: the projection is level`);
      // The counters came back too: the next numbered row takes the next number, not one already used.
      const before = Math.max(0, ...(await replayed.read((r) => r.find("domainEvents"))).map((e) => e.seq));
      const counter = replayed.state().counters.find(([k]) => k === "domainEvents.seq")?.[1] ?? 0;
      await replayed.write(PROJECTS[0]!, {}, (uow) => uow.insert("domainEvents", { projectId: PROJECTS[0]!, type: "run.wanted" }));
      const [last] = await replayed.read((r) => r.find("domainEvents", {}, { orderBy: [{ column: "seq", desc: true }], limit: 1 }));
      assert.equal(last!.seq, Math.max(before, counter) + 1, `seed ${seed}: numbering continues`);
      await shut(replayed);
    }
  });

  test("a snapshot whose commit is not in the log any more is ignored", async () => {
    await empty();
    const rand = rng(99);
    const store = await open({ snapshotEvery: 3 });
    for (let step = 1; step <= 7; step++) await randomWrite(store, rand, step);
    await shut(store);
    // The log and the projection are emptied and written again by another history, as a restore into the same
    // prefix would; the snapshot lobe keeps the old snapshot.
    const db = await (await loadClient({ prefix }))();
    await db.execute(`PURGE "${prefix}_log"`);
    await db.execute(`PURGE "${prefix}_ent"`);
    db.close();
    const other = await open();
    for (let step = 1; step <= 8; step++) await other.write("", {}, (uow) => uow.insert("machineState", { key: `other.${step}`, value: {} }));
    const held = other.state();
    await shut(other);
    const again = await open();
    assert.equal(again.recovered.fromSnapshot, null, "the old snapshot does not match commit 6 of the new log");
    assert.deepEqual(again.state(), held);
    await shut(again);
  });

  test("a crash while a snapshot is written leaves the previous one in use", async () => {
    await empty();
    const run = (count: number, env: Record<string, string>) =>
      new Promise<{ exit: number | null; out: string }>((resolve) => {
        const p = spawn(process.execPath, ["--import", "tsx", writer, prefix, String(count)], { env: { ...process.env, ...env } });
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += d));
        p.on("close", (exit) => resolve({ exit, out }));
      });
    const ok = await run(3, { PLANIA_DEVVA_SNAPSHOT_EVERY: "3" });
    assert.equal(ok.exit, 0, ok.out);
    const crashed = await run(3, { PLANIA_DEVVA_SNAPSHOT_EVERY: "3", PLANIA_DEVVA_CRASH: "mid-snapshot" });
    assert.equal(crashed.exit, 137, crashed.out);
    const store = await open({ snapshotEvery: 3 });
    assert.equal(store.recovered.fromSnapshot, 3, "the half-written snapshot of commit 6 is not used");
    assert.equal(store.recovered.replayed, 3);
    const snap = store.state();
    await shut(store);
    const replayed = await open({ ignoreSnapshots: true });
    assert.deepEqual(replayed.state(), snap);
    assert.equal(await replayed.read((r) => r.count("machineState")), 6);
    await shut(replayed);
  });

  test("a read-only open neither takes nor reads a snapshot, and writes nothing", async () => {
    await empty();
    const store = await open({ snapshotEvery: 4 });
    for (let step = 1; step <= 6; step++) await store.write("", {}, (uow) => uow.insert("machineState", { key: `ro.${step}`, value: {} }));
    await store.idle();
    const held = store.state();
    await shut(store);
    const headOf = async () => {
      const db = await (await loadClient({ prefix }))();
      try {
        return (await db.find(`${prefix}_snap`, { sid: "head" }).one())?.getString("body");
      } finally {
        db.close();
      }
    };
    const before = await headOf();
    assert.match(before ?? "", /"seq":4/);
    const ro = await DevvaStore.open({ prefix, readOnly: true, snapshotEvery: 1 });
    try {
      assert.equal(ro.recovered.fromSnapshot, null, "it folds the whole log");
      assert.equal(ro.recovered.replayed, 6);
      assert.deepEqual(ro.state(), held);
      await assert.rejects(ro.snapshot(), /read-only/);
      await assert.rejects(ro.write("", {}, (uow) => uow.insert("machineState", { key: "no", value: {} })), /read-only/);
      await ro.idle();
    } finally {
      ro.close();
    }
    assert.equal(await headOf(), before, "the snapshot head did not move");
  });

  test("snapshot slices never split a character", () => {
    const text = "a🙂b🙂🙂c" + "x".repeat(10);
    for (let size = 2; size < 8; size++) {
      const parts = slices(text, size);
      assert.equal(parts.join(""), text);
      for (const p of parts) assert.doesNotThrow(() => encodeURIComponent(p), `size ${size}: ${JSON.stringify(p)}`);
    }
    assert.deepEqual(slices("", 5), [""]);
  });

  // Upstream's PLA-I93 dropped El mundo, the night shift and simulated users. A store that used them still has their
  // rows in its log and in an old snapshot: it must boot, back up and restore without them.
  test("a log and a snapshot that hold rows of a retired table boot without them; an unknown table is still refused", async () => {
    await empty();
    const project = randomUUID();
    const first = await open();
    await first.write(project, {}, (uow) => uow.insert("machineState", { key: "kept", value: { n: 1 } }));
    await shut(first);
    const db = await (await loadClient({ prefix }))();
    const put = (seq: number, table: string) => {
      const nonce = randomUUID();
      const body = JSON.stringify({ seq, nonce, at: new Date().toISOString(), projectId: project, changes: [{ table, op: "put", key: { id: "x" }, row: { id: "x", projectId: project, text: "Cuando yo" } }] });
      return db.execute(`PUT {cid: $cid, seq: $seq, nonce: $nonce, body: $body} IN "${prefix}_log"`, { cid: `c${String(seq).padStart(12, "0")}`, seq, nonce, body });
    };
    try {
      for (const [i, table] of [...RETIRED_TABLES].entries()) await put(i + 2, table);
      const store = await open();
      assert.equal(store.commits, RETIRED_TABLES.size + 1, "every commit is still counted");
      assert.equal(await store.read((r) => r.count("machineState")), 1);
      assert.ok([...(await store.fingerprint()).keys()].every((k) => k.startsWith("machineState:")));
      assert.equal(await store.verify(), 0);
      const dump = await store.dump();
      assert.ok(dump.includes("behaviours"), "a backup keeps the whole log");
      await store.write(project, {}, (uow) => uow.insert("machineState", { key: "after", value: {} }));
      await store.snapshot();
      await shut(store);
      // An old snapshot that still lists a retired table.
      const head = JSON.parse((await db.find(`${prefix}_snap`, { sid: "head" }).one())!.getString("body")!);
      const sid = `s${String(head.seq).padStart(12, "0")}.0`;
      const part = JSON.parse((await db.find(`${prefix}_snap`, { sid }).one())!.getString("body")!);
      part.tables.walks = [{ id: "w" }];
      await db.execute(`PUT {sid: $sid, body: $body} IN "${prefix}_snap" ON CONFLICT UPDATE`, { sid, body: JSON.stringify(part) });
      const again = await open();
      assert.equal(again.recovered.fromSnapshot, head.seq, "the snapshot is used");
      assert.equal(await again.read((r) => r.count("machineState")), 2);
      await again.purge();
      assert.equal(await again.restore(dump), RETIRED_TABLES.size + 1);
      assert.equal(await again.read((r) => r.count("machineState")), 1);
      await shut(again);
      await put(RETIRED_TABLES.size + 2, "noSuchTable");
      await assert.rejects(DevvaStore.open({ prefix, snapshotEvery: 0 }));
    } finally {
      await db.execute(`PURGE "${prefix}_log"`);
      db.close();
      await empty();
    }
  });

  test("schema.ts describes the new records and ADR 0902 records the one-writer decision", () => {
    assert.ok(tableNames().includes("domainEvents"));
    assert.ok("domainEvents" in schema);
    const source = readFileSync(path.join(ROOT, "src", "db", "schema.ts"), "utf8");
    assert.match(source, /<prefix>_snap/, "the snapshot records are described");
    const adr = path.join(ROOT, "docs", "adr", "0902-one-serialized-writer.md");
    assert.ok(existsSync(adr));
    const text = readFileSync(adr, "utf8");
    for (const heading of ["## Context", "## Decision", "## Consequences", "## Where it shows"]) assert.ok(text.includes(heading), heading);
    assert.match(text, /^Status: Accepted$/m);
    assert.match(readFileSync(path.join(ROOT, "docs", "adr", "README.md"), "utf8"), /\[0902\]\(0902-one-serialized-writer\.md\)/);
  });
});

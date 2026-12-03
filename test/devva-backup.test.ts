// Backup on the devva store: the dump, loading it into an empty store, and the nightly job that checks it.
// It needs a running devva engine (deploy/devva/README.md).
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { makeDb, useDb } = await import("../src/db/client.js");
const { DevvaStore } = await import("../src/store/devva.js");
const { runBackup, backupState } = await import("../src/jobs/backup.js");
type Store = Awaited<ReturnType<typeof DevvaStore.open>>;

const stamp = Date.now().toString(36);
let store: Store;
let dir = "";

describe("devva backup", () => {
  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "plania-devva-backup-"));
    store = await DevvaStore.open({ prefix: `bk_${stamp}` });
    useDb(store.handle);
    await store.write("", {}, async (uow) => {
      const p = await uow.insert("projects", { slug: "zigzag", title: "Zigzag", keyPrefix: "ZIG" });
      await uow.insert("machineState", { key: "a", value: { n: 1 } });
      await uow.insert("events", { projectId: p.id, type: "x", actor: { agent: "t", session_id: "s" }, payload: {} });
    });
    await store.write("", {}, (uow) => uow.update("machineState", { key: "a" }, { value: { n: 2 } }));
    await store.write("", {}, (uow) => uow.delete("machineState", { key: "a" }));
  });
  after(async () => {
    useDb(null);
    await store.purge();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("a dump loads into an empty store and gives the same rows; a damaged dump is refused", async () => {
    const text = await store.dump();
    assert.equal(JSON.parse(text.split("\n")[0]!).commits, 3);
    const copy = await DevvaStore.open({ prefix: `bk_${stamp}_copy` });
    try {
      assert.equal(await copy.restore(text), 3);
      assert.deepEqual([...(await copy.fingerprint())].sort(), [...(await store.fingerprint())].sort());
      assert.equal(await copy.read((r) => r.count("machineState")), 0, "the delete is replayed too");
      await assert.rejects(copy.restore(text), /empty store/);
    } finally {
      await copy.purge();
      copy.close();
    }
    const other = await DevvaStore.open({ prefix: `bk_${stamp}_bad` });
    try {
      const lines = text.trimEnd().split("\n");
      await assert.rejects(other.restore(lines.slice(0, -1).join("\n")), /not a complete/);
      await assert.rejects(other.restore([lines[0], lines[2], lines[1], lines[3]].join("\n")), /out of order/);
      assert.equal(other.commits, 0, "a refused dump writes nothing");
    } finally {
      await other.purge();
      other.close();
    }
  });

  test("the nightly job writes a checked dump once a day and records it", async () => {
    const noon = new Date("2026-11-13T18:00:00Z"); // 12:00 in Mexico City
    assert.deepEqual(await runBackup(makeDb().db, noon, { dir, engineDumpDir: "" }), { dumped: 1, pruned: 0, failed: 0 });
    assert.deepEqual(readdirSync(dir), ["plania-20261113.devva.jsonl.gz"]);
    const text = gunzipSync(readFileSync(path.join(dir, "plania-20261113.devva.jsonl.gz"))).toString("utf8");
    assert.equal(JSON.parse(text.split("\n")[0]!).plania_devva_dump, 1);
    const state = await backupState(makeDb().db);
    assert.equal(state.day, "2026-11-13");
    assert.equal(state.error, null);
    assert.deepEqual(await runBackup(makeDb().db, noon, { dir, engineDumpDir: "" }), { dumped: 0, pruned: 0, failed: 0 }, "once per day");
    assert.equal(state.projection_repaired, 0, "the nightly comparison found the projection level");
    assert.equal(state.engine_dump, null, "no engine export without its folder");
  });

  test("PLA-I2-8: the update's backup reads the store fresh from the engine and writes the same checked dump", async () => {
    const { dumpStore } = await import("../src/jobs/backup.js");
    const { readDump } = await import("../src/update/restore.js");
    const file = path.join(dir, "plania-pre-update-1.0.0-to-1.1.0-x.devva.jsonl.gz");
    // The update command is another process: a store of its own on the same lobes, which sees every commit made so far.
    await store.write("", {}, (uow) => uow.insert("machineState", { key: "b", value: { n: 3 } }));
    await dumpStore({ prefix: `bk_${stamp}` }, file);
    assert.equal(readDump(file)!.commits, store.commits);
    assert.equal(gunzipSync(readFileSync(file)).toString("utf8"), await store.dump());
  });

  // The engine writes its export under its own data directory. PLANIA_DEVVA_DUMP_DIR is the host folder that
  // directory's meta/dumps is mounted on; without the mount the file cannot be seen from here.
  const engineDir = process.env.PLANIA_DEVVA_DUMP_DIR;
  test("with the engine's dump folder mounted, the run also keeps the engine's own export", { skip: engineDir ? false : "set PLANIA_DEVVA_DUMP_DIR to the mounted folder" }, async () => {
    const next = new Date("2026-11-14T18:00:00Z");
    const name = path.join(engineDir!, "plania_20261114.jsonl");
    rmSync(name, { force: true });
    try {
      assert.deepEqual(await runBackup(makeDb().db, next, { dir }), { dumped: 1, pruned: 0, failed: 0 });
      const state = await backupState(makeDb().db);
      assert.equal(state.engine_dump, name);
      const lines = readFileSync(name, "utf8").trimEnd().split("\n");
      assert.equal(JSON.parse(lines.at(-1)!).t, "end", "the export is sealed");
      assert.ok(lines.some((l) => l.includes(`"name":"bk_${stamp}_log"`)), "it declares this store's log lobe");
    } finally {
      rmSync(name, { force: true });
    }
  });

  test("a mounted folder the engine does not write to is reported, and the dump still counts", async () => {
    const wrong = mkdtempSync(path.join(tmpdir(), "plania-not-the-engine-"));
    const later = new Date("2026-11-15T18:00:00Z");
    try {
      assert.deepEqual(await runBackup(makeDb().db, later, { dir, engineDumpDir: wrong }), { dumped: 1, pruned: 0, failed: 1 });
      const state = await backupState(makeDb().db);
      assert.equal(state.day, "2026-11-15");
      assert.match(state.error ?? "", /after the dump/);
      assert.equal(state.engine_dump, null);
    } finally {
      rmSync(wrong, { recursive: true, force: true });
      if (engineDir) rmSync(path.join(engineDir, "plania_20261115.jsonl"), { force: true });
    }
  });

  // On a running server the jobs alone write every minute, and the drill takes longer than that once the log is long:
  // the nightly dump failed every hour for a week («restore drill: N rows differ from the live store») because the
  // drill was compared with the live store as it stood after the drill, not at the commit the dump ends on.
  test("a write that lands while the drill runs does not fail the dump", async () => {
    const day = new Date("2026-11-16T18:00:00Z");
    const restore = DevvaStore.prototype.restore;
    let wrote = 0;
    DevvaStore.prototype.restore = async function (this: Store, text: string) {
      // The server goes on writing to the live store while the throwaway one is being loaded.
      await store.write("", {}, (uow) => uow.insert("machineState", { key: `during-drill-${wrote++}`, value: { n: 1 } }));
      return restore.call(this, text);
    };
    try {
      const before = store.commits;
      assert.deepEqual(await runBackup(makeDb().db, day, { dir, engineDumpDir: "" }), { dumped: 1, pruned: 0, failed: 0 });
      assert.equal(wrote, 1, "the write landed during the drill");
      const state = await backupState(makeDb().db);
      assert.equal(state.error, null);
      assert.equal(state.day, "2026-11-16");
      const text = gunzipSync(readFileSync(path.join(dir, "plania-20261116.devva.jsonl.gz"))).toString("utf8");
      assert.equal(JSON.parse(text.split("\n")[0]!).commits, before, "the dump holds the store as it stood when it was read");
    } finally {
      DevvaStore.prototype.restore = restore;
    }
  });

  test("a write that lands between reading the log and reading the rows makes the job read both again", async () => {
    const day = new Date("2026-11-17T18:00:00Z");
    const dump = DevvaStore.prototype.dump;
    let reads = 0;
    DevvaStore.prototype.dump = async function (this: Store) {
      const text = await dump.call(this);
      // Only the live store's first read is followed by a write; the next read finds the store holding still.
      if (this === store && reads++ === 0) await store.write("", {}, (uow) => uow.insert("machineState", { key: "after-the-read", value: { n: 1 } }));
      return text;
    };
    try {
      assert.deepEqual(await runBackup(makeDb().db, day, { dir, engineDumpDir: "" }), { dumped: 1, pruned: 0, failed: 0 });
      assert.equal(reads, 2, "the log was read again after the write");
      const text = gunzipSync(readFileSync(path.join(dir, "plania-20261117.devva.jsonl.gz"))).toString("utf8");
      assert.ok(text.includes("after-the-read"), "the dump holds the write that made it read again");
      assert.equal((await backupState(makeDb().db)).error, null);
    } finally {
      DevvaStore.prototype.dump = dump;
    }
  });
});

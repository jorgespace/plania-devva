// PLA-I3-2: the baseline script on a fixture store. Every measure is checked against a hand-built history, and the
// script, run as the owner runs it, leaves the store's commit log as it found it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();

const { readBaseline, deliveriesOf, maxLive } = await import("../scripts/baseline.js");
const { WEB_ACTOR } = await import("../src/mcp/tx.js");
const { storeOf } = await import("../src/store/port.js");
const { makeDb } = await import("../src/db/client.js");
const { DevvaStore, loadClient } = await import("../src/store/devva.js");

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..");
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const H = 3_600_000;
const at = (h: number) => new Date(T0 + h * H);
const AGENT = { agent: "Claude Code", session_id: "baseline-fixture" };

let s: TestStore;

async function fixture(): Promise<void> {
  const M = await s.projectId("micasa");
  const W = await s.projectId("workia");
  await s.fix(async (uow) => {
    const agent = await uow.insert("agents", { slug: "baseline-taller", name: "Taller", role: "taller", kind: "coder" });
    const task = (projectId: string, key: string, kind: string, status: string, h: number, more: Record<string, unknown> = {}) =>
      uow.insert("tasks", { projectId, key, kind, status, title: key, createdAt: at(h), ...more } as never) as Promise<{ id: string }>;
    // micasa: three ideas, an initiative with two landed steps, one delivery still open, one ticket not started.
    await task(M, "MIC-IDEA1", "idea", "Done", 0, { stage: "ready", promotedTo: "MIC-I1" });
    await task(M, "MIC-IDEA2", "idea", "Done", 2, { stage: "ready", promotedTo: "MIC-3" });
    await task(M, "MIC-IDEA3", "idea", "Done", 2, { stage: "ready", promotedTo: "MIC-4" });
    const init = await task(M, "MIC-I1", "initiative", "Active", 1);
    await task(M, "MIC-I1-1", "ticket", "Merged", 1, { parentId: init.id });
    await task(M, "MIC-I1-2", "ticket", "Done", 1, { parentId: init.id });
    await task(M, "MIC-3", "ticket", "In review", 3);
    await task(M, "MIC-4", "ticket", "Backlog", 3);
    await task(W, "WRK-1", "ticket", "Merged", 0);

    const ev = (projectId: string, taskKey: string | null, type: string, h: number, payload: Record<string, unknown> = {}, actor: object = AGENT) =>
      uow.insert("events", { projectId, taskKey, type, actor, payload, createdAt: at(h) } as never);
    const move = (projectId: string, key: string, from: string, to: string, h: number, actor: object = AGENT) => ev(projectId, key, "task.status", h, { from, to }, actor);
    // MIC-I1-1: delivered, sent back by the owner, delivered again, merged.
    await move(M, "MIC-I1-1", "In progress", "In review", 5);
    await move(M, "MIC-I1-1", "In review", "Ready", 6, WEB_ACTOR);
    await move(M, "MIC-I1-1", "In progress", "In review", 8);
    await move(M, "MIC-I1-1", "In review", "Merged", 9);
    // MIC-I1-2: El Probador returns it (one send-back, though the status moves too), then it lands.
    await move(M, "MIC-I1-2", "In progress", "In review", 10);
    await ev(M, "MIC-I1-2", "probador.returned", 10.5);
    await move(M, "MIC-I1-2", "In review", "Ready", 11);
    await move(M, "MIC-I1-2", "In progress", "In review", 12);
    await move(M, "MIC-I1-2", "In review", "Needs owner", 12.5);
    await move(M, "MIC-I1-2", "Needs owner", "In review", 12.7);
    await move(M, "MIC-I1-2", "In review", "Done", 13);
    // MIC-3: one delivery, still waiting.
    await move(M, "MIC-3", "In progress", "In review", 20);
    // The owner's clicks in micasa.
    const click = (key: string | null, decision: string | null, h: number) => ev(M, key, "owner.click", h, { control: decision ?? "otro", decision }, WEB_ACTOR);
    await click("MIC-I1-1", "aceptar", 9);
    await click("MIC-I1-2", "aceptar", 13);
    await click("MIC-I1-1", "ajuste", 6);
    await click("MIC-I1-2", "respuesta", 12.7);
    await click("MIC-I1", "construyelo", 1);
    await click(null, "pedir", 0);
    await click(null, null, 0.5);
    // workia: a store from before owner.click; the screen's own writes stand in for the clicks.
    await move(W, "WRK-1", "In progress", "In review", 1);
    await move(W, "WRK-1", "In review", "Merged", 2);
    await ev(W, "WRK-1", "question.answered", 1.5, {}, WEB_ACTOR);
    await ev(W, "WRK-1", "pedido.construir", 0.5, {}, WEB_ACTOR);
    await ev(W, "WRK-1", "question.answered", 1.6, {}, AGENT);

    // Runs: three live at once in micasa (3.5 h), a fourth in workia makes four overall (3.6 h).
    const runRow = (projectId: string, taskKey: string | null, role: string, from: number | null, to: number | null, status: string) =>
      uow.insert("agentRuns", { agentId: agent.id, projectId, taskKey, role, status, workKey: `${taskKey ?? "general"}-${from}`, startedAt: from === null ? null : at(from), endedAt: to === null ? null : at(to) } as never);
    await runRow(M, "MIC-I1-1", "taller", 2, 4, "ok");
    await runRow(M, "MIC-I1-1", "taller", 6.5, 7.5, "ok");
    await runRow(M, "MIC-I1-2", "qa", 3, 5, "ok");
    await runRow(M, null, "po", 3.5, 3.75, "ok");
    await runRow(M, "MIC-3", "taller", 15, 16, "fail");
    await runRow(M, "MIC-4", "taller", null, null, "queued");
    await runRow(W, null, "po", 3.6, 3.7, "ok");

    const tok = (projectId: string, taskKey: string, input: number, output: number, cacheRead = 0, cacheCreate = 0) =>
      uow.insert("tokenUsage", { projectId, agent: "taller", taskKey, runId: `${taskKey}-${input}`, model: "m", input, output, cacheRead, cacheCreate, at: at(1) });
    await tok(M, "MIC-I1-1", 1000, 200, 50, 10);
    await tok(M, "MIC-I1-2", 500, 100);
    await tok(M, "MIC-3", 1000, 0);
  });
}

before(async () => {
  s = await resetTestStore();
  await fixture();
});
after(() => s.end());

const read = (now = new Date(T0 + 100 * H)) => storeOf(makeDb().db).read((r) => readBaseline(r, now));

// How many commits the store's log holds, read by a store opened afresh on the same lobes.
async function commitsOn(prefix: string): Promise<number> {
  const st = await DevvaStore.open({ prefix });
  try {
    return st.commits;
  } finally {
    st.close();
  }
}

// Every record of a store's two lobes, as text: the log (commits) and the projection with its watermark. Read
// with the engine's client directly, so the check does not go through the code under test.
type Client = Awaited<ReturnType<Awaited<ReturnType<typeof loadClient>>>>;
async function rawClient(prefix: string): Promise<Client> {
  return (await loadClient({ prefix }))();
}
async function lobes(prefix: string): Promise<{ log: string[]; ent: string[] }> {
  const c = await rawClient(prefix);
  try {
    const all = async (lobe: string, fields: string[]) => {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const q = c.scan(lobe).limit(1000);
        const page = await (cursor ? q.cursor(cursor) : q).records();
        for (const r of page) out.push(JSON.stringify(fields.map((f) => r.getString(f) ?? r.getNumber(f) ?? null)));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out.sort();
    };
    return { log: await all(`${prefix}_log`, ["cid", "seq", "nonce", "body"]), ent: await all(`${prefix}_ent`, ["pk", "scope", "tbl", "data"]) };
  } finally {
    c.close();
  }
}

const script = (args: string[]) => run(process.execPath, ["--import", "tsx", path.join("scripts", "baseline.ts"), "--prefix", s.prefix, ...args], { cwd: ROOT, env: process.env, maxBuffer: 10 * 1024 * 1024 });

describe("PLA-I3-2 baseline", () => {
  it("prints every measure for each project and overall", async () => {
    const b = await read();
    const mic = b.projects.find((p) => p.slug === "micasa")!;
    const wrk = b.projects.find((p) => p.slug === "workia")!;
    assert.ok(b.projects.some((p) => p.slug === "filmia" && p.accepted === 0 && p.runs.per_accepted === null));

    assert.equal(mic.accepted, 2);
    assert.deepEqual(mic.runs, { total: 5, on_accepted: 3, per_accepted: 2.5, on_accepted_per_accepted: 1.5, by_role: { taller: 3, qa: 1, po: 1 } });
    assert.deepEqual(mic.deliveries, { total: 5, sent_back: 2, accepted: 2, open: 1, sent_back_share: 0.4 });
    assert.deepEqual(mic.idea_to_delivery, { count: 2, waiting: 1, median_ms: 11.5 * H, mean_ms: 11.5 * H });
    assert.deepEqual(mic.owner, { approvals: 1, answers: 1, accepts: 2, sends_back: 1, requests: 1, per_accepted: 2, estimated: false });
    assert.deepEqual(mic.tokens, { reported_total: 2860, on_accepted: 1860, per_accepted: 930, all_per_accepted: 1430 });
    assert.deepEqual(mic.concurrency, { max_live: 3, at: at(3.5).toISOString() });

    assert.equal(wrk.accepted, 1);
    assert.deepEqual(wrk.deliveries, { total: 1, sent_back: 0, accepted: 1, open: 0, sent_back_share: 0 });
    assert.deepEqual(wrk.owner, { approvals: 1, answers: 1, accepts: 0, sends_back: 0, requests: 0, per_accepted: 2, estimated: true });
    assert.deepEqual(wrk.concurrency, { max_live: 1, at: at(3.6).toISOString() });

    const all = b.overall;
    assert.equal(all.accepted, 3);
    assert.equal(all.runs.total, 6);
    assert.equal(all.runs.per_accepted, 2);
    assert.deepEqual(all.deliveries, { total: 6, sent_back: 2, accepted: 3, open: 1, sent_back_share: 0.33 });
    assert.deepEqual(all.idea_to_delivery, mic.idea_to_delivery);
    assert.deepEqual(all.owner, { approvals: 2, answers: 2, accepts: 2, sends_back: 1, requests: 1, per_accepted: 2, estimated: true });
    assert.deepEqual(all.tokens, { reported_total: 2860, on_accepted: 1860, per_accepted: 620, all_per_accepted: 953.33 });
    assert.deepEqual(all.concurrency, { max_live: 4, at: at(3.6).toISOString() });
  });

  it("counts a delivery once however it is sent back, and back-to-back runs as not live together", () => {
    const e = (type: string, to?: string) => ({ projectId: "p", taskKey: "K", type, at: new Date(), payload: to ? { to } : {}, screen: false });
    assert.deepEqual(deliveriesOf([e("task.status", "In review"), e("qa.returned"), e("task.status", "Ready")]), { total: 1, sentBack: 1, accepted: 0, open: 0, first: deliveriesOf([e("task.status", "In review")]).first });
    assert.equal(deliveriesOf([e("task.status", "In review"), e("task.status", "Won't do")]).sentBack, 0);
    assert.deepEqual(maxLive([{ from: 0, to: 10 }, { from: 10, to: 20 }]), { max: 1, at: 0 });
  });

  it("the script reads the store as the owner runs it and writes no commit to it", async () => {
    const commitsBefore = await commitsOn(s.prefix);
    assert.ok(commitsBefore > 0);
    const lobesBefore = await lobes(s.prefix);
    const seen: unknown[] = [];
    const off = storeOf(makeDb().db).onCommit((c) => seen.push(c));
    try {
      // --json: the JSON on the terminal, the same measures the port read gives.
      const { stdout } = await script(["--json"]);
      const printed = JSON.parse(stdout);
      const direct = JSON.parse(JSON.stringify(await read(new Date())));
      assert.deepEqual({ ...printed, generated_at: null }, { ...direct, generated_at: null });

      // Default: a table on the terminal and the JSON in the --out file.
      const dir = mkdtempSync(path.join(tmpdir(), "plania-baseline-"));
      try {
        const out = path.join(dir, "baseline.json");
        const { stdout: tableOut } = await script(["--out", out]);
        assert.match(tableOut, /^project\s+accepted\s+runs\/acc/m);
        assert.match(tableOut, /^micasa\s+2\s+2\.5\s+40% of 5/m);
        assert.match(tableOut, /^overall\s+3\s+2\s+33% of 6/m);
        assert.ok(tableOut.includes(`JSON: ${out}`));
        assert.equal(JSON.parse(readFileSync(out, "utf8")).overall.accepted, 3);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }

      // In-process too: reading commits nothing.
      await read();
    } finally {
      off();
    }
    assert.equal(seen.length, 0);
    assert.equal(await commitsOn(s.prefix), commitsBefore);
    assert.deepEqual(await lobes(s.prefix), lobesBefore, "the log, the projection and its watermark are untouched");
  });

  it("refuses an unknown argument and an unknown project", async () => {
    await assert.rejects(script(["--bogus"]), /unknown argument --bogus/);
    await assert.rejects(script(["--project", "nope", "--json"]), /no project nope/);
  });
});

// PLA-I3-2: the baseline runs on the owner's live store, whose projection may lag its log or have its watermark ahead
// of what a reader scanned (the service committed in between). A normal open writes to the projection then; a
// read-only open must write nothing at all.
describe("PLA-I3-2 DevvaStore opened read-only", () => {
  const P = () => `${s.prefix}_ro`;
  const setMark = async (n: number) => {
    const c = await rawClient(P());
    try {
      await c.execute(`PUT {pk: $pk, scope: $scope, tbl: $tbl, data: $data} IN "${P()}_ent" ON CONFLICT UPDATE`, { pk: "~mark", scope: "~meta", tbl: "", data: String(n) });
    } finally {
      c.close();
    }
  };

  before(async () => {
    const w = await DevvaStore.open({ prefix: P() });
    await w.purge();
    for (let i = 1; i <= 3; i++) await w.write("", {}, (uow) => uow.insert("machineState", { key: `ro${i}`, value: { n: i } }));
    w.close();
    // A projection record gone missing: a normal boot would write it back.
    const c = await rawClient(P());
    try {
      const page = await c.scan(`${P()}_ent`).limit(1000).records();
      const pk = [...page].map((r) => r.getString("pk") ?? "").find((k) => k.startsWith("machineState:"));
      assert.ok(pk);
      await c.execute(`DELETE "${P()}_ent" WHERE pk = $pk`, { pk });
    } finally {
      c.close();
    }
  });
  after(async () => {
    const w = await DevvaStore.open({ prefix: P() });
    await w.purge();
    w.close();
  });

  async function readOnlyLeavesItAlone(): Promise<void> {
    const before = await lobes(P());
    const ro = await DevvaStore.open({ prefix: P(), readOnly: true });
    try {
      assert.equal(ro.commits, 3);
      assert.equal(await ro.read((r) => r.count("machineState")), 3, "the log is folded into memory");
      assert.equal(ro.recovered.repaired, 0);
      await assert.rejects(ro.write("", {}, (uow) => uow.insert("machineState", { key: "ro-new", value: {} })), /read-only/);
      await assert.rejects(ro.replicate({ projectId: "", changes: [{ table: "machineState", op: "delete", key: { key: "ro1" } }] }), /read-only/);
      await assert.rejects(ro.verify(), /read-only/);
      await assert.rejects(ro.purge(), /read-only/);
    } finally {
      ro.close();
    }
    assert.deepEqual(await lobes(P()), before);
  }

  it("with the watermark behind the log, it writes nothing and refuses writes", async () => {
    await setMark(1);
    await readOnlyLeavesItAlone();
  });

  it("with the watermark ahead of the log, it writes nothing and refuses writes", async () => {
    await setMark(99);
    await readOnlyLeavesItAlone();
  });

  it("a normal open of the same lobes does write (the staging is real)", async () => {
    const before = await lobes(P());
    const w = await DevvaStore.open({ prefix: P() });
    try {
      assert.ok(w.recovered.repaired >= 1);
    } finally {
      w.close();
    }
    assert.notDeepEqual((await lobes(P())).ent, before.ent);
  });

  it("never creates lobes: a prefix with none is refused", async () => {
    const none = `${s.prefix}_none`;
    await assert.rejects(DevvaStore.open({ prefix: none, readOnly: true }), /no lobe/);
    const c = await rawClient(none);
    try {
      assert.equal((await c.listLobes()).some((l) => l.name.startsWith(none)), false);
    } finally {
      c.close();
    }
  });
});

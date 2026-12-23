// PLA-I86-11: «Parar todo» reaches «Pensarlo mejor» (PLA-I86-5): a use
// still thinking ends failed with reason «stopped», its live thinking runs are stopped and nothing half-judged reaches
// the owner. «Reanudar» restarts neither. Throwaway DB; the thinking runs and the runner's stop are
// fakes: nothing real is stopped or started.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

// The real kit: a use reads its sides from kit/deliberate/sides.json.
process.env.PLANIA_KIT_DIR = path.resolve(import.meta.dirname, "..", "kit");
useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { setStopAllDeps } = await import("../src/api/screen.js");
const { runUse, setDeliberateDeps, STOPPED_REASON } = await import("../src/runner/deliberate/use.js");
const { claudeThink, stopThinking } = await import("../src/runner/deliberate/engine.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (p: string, body: unknown = {}) => app.request(p, { method: "POST", headers: jorge(), body: JSON.stringify(body) });
const one = async (q: string, args: unknown[] = []) => (await raw.query(q, args)).rows[0] as Json;
const ticket = async (title: string) => ((await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json).key as string;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
});

beforeEach(async () => {
  setStopAllDeps({ stopRun: () => true, stopLive: () => 0 });
  setDeliberateDeps(null);
  await raw.query(`update runner_settings set company_paused = false, company_paused_at = null`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
  await raw.query(`delete from deliberations`);
});

after(async () => {
  setStopAllDeps(null);
  setDeliberateDeps(null);
  await closeDb?.();
  await raw?.end();
});

// ---- «Pensarlo mejor»: a fake engine that holds the first draft until released.
const DRAFTS = [
  { title: "Copia antes de mover", what: "Se guarda una copia completa de los clientes y después se pasan a la lista nueva.", worst_case: "Si la copia falla sin avisar, se pierden los clientes de un día.", can_undo: true, undo: "Se vuelve a la copia guardada en minutos.", risks: [] },
  { title: "Mover por partes", what: "Se pasan los clientes en grupos pequeños y se revisa cada grupo.", worst_case: "Durante unos días hay clientes en las dos listas y alguien puede ver datos viejos.", can_undo: true, undo: "Se deshace grupo por grupo.", risks: [] },
];
function heldEngine() {
  const calls: string[] = [];
  let drafts = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const inside = new Promise<void>((r) => (entered = r));
  const engine = async (call: { step: string; label: string; prompt: string }) => {
    calls.push(call.label);
    if (calls.length === 1) {
      entered();
      await gate;
    }
    if (call.step === "draft") return { output: DRAFTS[(drafts++) % 2], tokens: 10 };
    if (call.step === "critic") return { output: { notes: ["A", "B"].map((l) => ({ draft: l, wrong: ["La copia no se prueba antes."] })) }, tokens: 10 };
    const ids = /Answer for every pinned decision by its id: ([^.]+)\./.exec(call.prompt)?.[1]?.split(", ") ?? [];
    return {
      output: {
        options: [
          { from: "A", title: DRAFTS[0]!.title, what: DRAFTS[0]!.what, worst_case: DRAFTS[0]!.worst_case, can_undo: true, undo: DRAFTS[0]!.undo },
          { from: "B", title: DRAFTS[1]!.title, what: DRAFTS[1]!.what, worst_case: DRAFTS[1]!.worst_case, can_undo: true, undo: DRAFTS[1]!.undo },
        ],
        pick: 0,
        why: "La primera guarda una copia y se puede volver atrás sin perder nada.",
        pinned: ids.map((id) => ({ decision: id, conflicts_with: [] })),
      },
      tokens: 10,
    };
  };
  return { engine, calls, release, inside };
}

test("I86-11 «Parar todo» ends a «Pensarlo mejor» still thinking as stopped: no further run, no question, nothing half-judged, and «Reanudar» does not restart it", async () => {
  const key = await ticket("Mover los clientes a la lista nueva");
  const d = (await one(
    `insert into deliberations (project_id, task_id, task_key, question, sides, via, requested_by) select project_id, id, key, '¿Cómo movemos los clientes?', array['safest','simplest'], 'screen', '{"agent":"owner"}'::jsonb from tasks where key = $1 returning id`,
    [key],
  )).id as string;
  const queuedKey = await ticket("Otra duda");
  const queued = (await one(
    `insert into deliberations (project_id, task_id, task_key, question, sides, via, requested_by) select project_id, id, key, '¿Y esto?', array['safest','simplest'], 'screen', '{"agent":"owner"}'::jsonb from tasks where key = $1 returning id`,
    [queuedKey],
  )).id as string;
  const f = heldEngine();
  const running = runUse(db, d, { engine: f.engine as never, machine: () => null });
  await f.inside;
  assert.equal((await one(`select status from deliberations where id = $1`, [d])).status, "running");

  const out = (await (await post("/api/screen/stop")).json()) as Json;
  const thinking = out.stopped.filter((x: Json) => x.kind === "thinking").map((x: Json) => x.what).sort();
  assert.deepEqual(thinking, ["¿Cómo movemos los clientes?", "¿Y esto?"]);
  assert.match(out.lines.join("\n"), /«Pensarlo mejor» sobre «¿Cómo movemos los clientes\?» en .* quedó parado/);

  f.release();
  assert.equal(await running, "failed");
  assert.deepEqual(f.calls.length, 1, "no run after the stop");
  for (const id of [d, queued]) {
    const row = await one(`select status, reason, result, question_id from deliberations where id = $1`, [id]);
    assert.deepEqual([row.status, row.reason, row.result, row.question_id], ["failed", STOPPED_REASON, null, null]);
  }
  assert.equal(Number((await one(`select count(*)::int as n from questions where task_id = (select id from tasks where key = $1)`, [key])).n), 0);
  const evs = (await raw.query(`select payload from events where type in ('deliberation.failed', 'deliberation.done') and payload->>'deliberation_id' = $1`, [d])).rows;
  assert.deepEqual(evs.map((e) => e.payload.reason), [STOPPED_REASON], "one end, the stop's");

  // «Reanudar»: a stopped use is not queued again, and running it again does nothing.
  assert.equal((await post("/api/company/switch", { paused: false })).status, 200);
  assert.equal(await runUse(db, queued, { engine: f.engine as never, machine: () => null }), "failed");
  assert.equal(f.calls.length, 1);
});

test("I86-11 «Parar todo» landing after the judge answered and before the question is written: no question, the use stays stopped; without the stop it asks once", async () => {
  const use = async (title: string) => {
    const key = await ticket(title);
    const id = (await one(
      `insert into deliberations (project_id, task_id, task_key, question, sides, via, requested_by) select project_id, id, key, $2, array['safest','simplest'], 'screen', '{"agent":"owner"}'::jsonb from tasks where key = $1 returning id`,
      [key, `¿${title}?`],
    )).id as string;
    return { key, id };
  };
  const questionsOf = async (key: string) => Number((await one(`select count(*)::int as n from questions where task_id = (select id from tasks where key = $1)`, [key])).n);

  // The stop lands in the gap: the judge has answered, the question is not written yet.
  const a = await use("Cambiar el proveedor de correo");
  const f = heldEngine();
  f.release();
  let stopped: Json | null = null;
  const status = await runUse(db, a.id, {
    engine: f.engine as never,
    machine: () => null,
    beforeAsk: async () => {
      stopped = (await (await post("/api/screen/stop")).json()) as Json;
    },
  });
  assert.equal(status, "failed", `calls: ${f.calls.join(", ")}; stopped: ${JSON.stringify(stopped)}`);
  assert.ok(f.calls.some((l) => /judge/i.test(l)), `the judge had answered: ${f.calls.join(", ")}`);
  assert.deepEqual(stopped!.stopped.filter((x: Json) => x.kind === "thinking").map((x: Json) => x.what), ["¿Cambiar el proveedor de correo?"]);
  const row = await one(`select status, reason, result, question_id from deliberations where id = $1`, [a.id]);
  assert.deepEqual([row.status, row.reason, row.result, row.question_id], ["failed", STOPPED_REASON, null, null]);
  assert.equal(await questionsOf(a.key), 0, "nothing half-judged reaches the owner");
  const evs = (await raw.query(`select type from events where type like 'deliberation.%' and payload->>'deliberation_id' = $1`, [a.id])).rows.map((e) => e.type);
  assert.deepEqual(evs, ["deliberation.failed"]);

  // The same path with no stop asks the owner exactly once and ends done.
  await raw.query(`update runner_settings set company_paused = false, company_paused_at = null`);
  const b = await use("Ordenar la lista");
  const g = heldEngine();
  g.release();
  assert.equal(await runUse(db, b.id, { engine: g.engine as never, machine: () => null, beforeAsk: async () => undefined }), "done");
  const done = await one(`select status, question_id from deliberations where id = $1`, [b.id]);
  assert.equal(done.status, "done");
  assert.ok(done.question_id);
  assert.equal(await questionsOf(b.key), 1);
  // A stop afterwards leaves a done use alone.
  const later = (await (await post("/api/screen/stop")).json()) as Json;
  assert.equal(later.stopped.filter((x: Json) => x.kind === "thinking").length, 0);
  assert.equal((await one(`select status from deliberations where id = $1`, [b.id])).status, "done");
});

test("I86-11: stopThinking ends a live thinking run this process supervises, and that call fails as the owner's stop", async () => {
  let stoppedWith: string | null = null;
  let resolve!: (x: { code: number | null; signal: NodeJS.Signals | null; timedOut: boolean; stoppedBy: string | null }) => void;
  const engine = claudeThink({
    env: { ...process.env, CLAUDE_CODE_BIN: "/bin/false" },
    tmpDir: mkdtempSync(path.join(tmpdir(), "plania-think-")),
    start: () => ({
      pid: 1,
      done: new Promise((r) => (resolve = r)),
      stop: (reason: string) => {
        stoppedWith = reason;
        resolve({ code: null, signal: "SIGINT", timedOut: false, stoppedBy: reason });
      },
    }),
  });
  const call = engine({ step: "draft", label: "draft A", system: "s", prompt: "p", schema: {} } as never);
  await new Promise((r) => setImmediate(r));
  assert.equal(stopThinking(), 1);
  await assert.rejects(call, /draft A stopped by the owner/);
  assert.equal(stoppedWith, "owner");
  assert.equal(stopThinking(), 0, "nothing left to stop");
});

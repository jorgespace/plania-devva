// PLA-I82-1 (guided test 4): on an 8 GB Mac the memory floor held builds one at a time for hours while Motores said
// «8 a la vez». Motores now says how many runs this machine holds now next to the project's number, and the Panel says
// when work waits for the machine, not the project. Pure rules plus one fake machine reading; fictional data.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useOwnerCode, useTestEnv } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { machineRoom, RUN_MB } = await import("../src/runner/admission.js");
const { runnerView } = await import("../src/api/company-runner.js");
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const load = async (rel: string) => (await import(new URL(`../ui/src/${rel}`, import.meta.url).href)) as Record<string, any>;
const alaVez = await load("lib/a-la-vez.ts");
const cir = await load("lib/circuito.ts");
const { PANEL } = await load("lib/panel-words.ts");

test("PLA-I82-1 #1: what the machine holds follows admission's floor, never above its capacity", () => {
  // 1.2 GB free under a 1.5 GB floor, one build live: it holds that one, nothing more.
  assert.deepEqual(
    { ...machineRoom({ freeMb: 1230, freeDiskGb: 40 }, 1, 12, 1500, 10) },
    { holds: 1, live: 1, capacity: 12, free_mb: 1230, min_free_mb: 1500, run_mb: 400, free_disk_gb: 40, min_free_disk_gb: 10, short: "memory" },
  );
  // Nothing live: admission always lets the first run start.
  assert.equal(machineRoom({ freeMb: 900, freeDiskGb: 40 }, 0, 12, 1500, 10).holds, 1);
  // Room above the floor: one more for each run's share that fits while the floor stays free (PLA-I82-1 follow-up).
  assert.equal(RUN_MB, 400);
  assert.equal(machineRoom({ freeMb: 1500 + 2 * RUN_MB + 10, freeDiskGb: 40 }, 1, 12, 1500, 10).holds, 3);
  assert.equal(machineRoom({ freeMb: 64000, freeDiskGb: 400 }, 0, 6, 1500, 10).holds, 6, "capacity caps it");
  // Disk under its floor is what is short.
  const disk = machineRoom({ freeMb: 6000, freeDiskGb: 8 }, 2, 12, 1500, 10);
  assert.equal(disk.short, "disk");
  assert.equal(disk.holds, 2);
});

test("PLA-I82-1 #2: Motores's line and the Panel's sentence, in plain Spanish", () => {
  const m = machineRoom({ freeMb: 1230, freeDiskGb: 40 }, 1, 12, 1500, 10);
  assert.equal(alaVez.machineLine({ machine: m }, "es"), "Esta máquina aguanta ahora 1 a la vez: tiene 1,2 GB de memoria libre, cada trabajo usa unos 0,4 GB y siempre deja 1,5 GB libres.");
  assert.equal(alaVez.machineLine({ machine: machineRoom({ freeMb: 1230, freeDiskGb: 40 }, 0, 12, 1500, 10) }, "es"), "Esta máquina aguanta ahora 1 a la vez: tiene 1,2 GB de memoria libre y siempre deja 1,5 GB libres.");
  assert.equal(alaVez.machineLine({ machine: machineRoom({ freeMb: 6000, freeDiskGb: 8 }, 2, 12, 1500, 10) }, "es"), "Esta máquina aguanta ahora 2 a la vez: le quedan 8 GB de disco y siempre deja 10 GB libres.");
  assert.equal(alaVez.machineLine({ machine: null }, "es"), null, "no reading, no line");

  const queue = [
    { run_id: "r1", agent: "taller-tienda", lane: "work", ticket: "TND-2", title: "Agenda", kind: "ticket", waited_min: 12, held_code: "machine", held_detail: { free_mb: 1230 }, weight: 1 },
    { run_id: "r2", agent: "taller-tienda", lane: "work", ticket: "TND-3", title: "Catálogo", kind: "ticket", waited_min: 4, held_code: "machine", held_detail: null, weight: 1 },
    { run_id: "r3", agent: "po-tienda", lane: "work", ticket: "TND-4", title: "Plan", kind: "ticket", waited_min: 1, held_code: "project_cap", held_detail: null, weight: 1 },
  ];
  assert.equal(alaVez.machineWaits({ queue }), 2);
  const runner = { live: { work: 1, consulta: 0, total: 1 }, queue, machine: m };
  const p = { team: [], paused: false, runner };
  const c = { fichas: [], counts: { total: 3 } };
  const f = cir.fraseOf(p, c);
  assert.deepEqual(f.machine, { n: 2, short: "memory" });
  assert.equal(f.working, 1);
  assert.equal(PANEL.es.frase.machine(f.machine.n, f.machine.short), "2 cosas esperan a la máquina, no al proyecto: le queda poca memoria libre.");
  assert.equal(PANEL.es.frase.machine(1, null), "Una cosa espera a la máquina, no al proyecto: le falta memoria o disco libre.");
  // Nothing held by the machine, or the project paused: the sentence says nothing about it.
  assert.equal(cir.fraseOf({ ...p, runner: { ...runner, queue: [queue[2]] } }, c).machine, undefined);
  assert.equal(cir.fraseOf({ ...p, paused: true }, c).machine, undefined);
});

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

test("PLA-I82-1 #3: Motores's read carries the machine's room from the floor in runner settings", async () => {
  await raw.fix((u) => u.update("runnerSettings", { id: 1 }, { minFreeMb: 1500, minFreeDiskGb: 10 }));
  const p = (await raw.get("projects", { slug: "micasa" }))!;
  const env = { ...process.env, PLANIA_WORKER_MAX_RUNS: "8" } as NodeJS.ProcessEnv;
  delete env.PLANIA_MIN_FREE_MB;
  const v = await runnerView(db, p, new Date(), { env, machine: async () => ({ freeMb: 1230, freeDiskGb: 40 }) });
  assert.deepEqual({ ...v.machine }, { holds: 1, live: 0, capacity: 8, free_mb: 1230, min_free_mb: 1500, run_mb: 400, free_disk_gb: 40, min_free_disk_gb: 10, short: "memory" });
  // Tests turn the real reading off: no figure is made up.
  assert.equal((await runnerView(db, p)).machine, null);
});

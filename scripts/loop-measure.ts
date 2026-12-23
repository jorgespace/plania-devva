// PLA-I83-5: what one shadow pass of the loop costs (loadLoopState + desired + diff), measured on a throwaway t_*
// store of the test engine seeded at twice the live plan's size. Never a real store: test/helpers.ts resetTestStore
// names the lobes after this checkout and this file, and empties them before and after.
//
//   DEVVA_PORT=... DEVVA_TOKEN_FILE=... node --import tsx scripts/loop-measure.ts   twice the live counts (below),
//                                                                                  3 warm-ups, 30 passes
//   LOOP_MEASURE_SCALE=0.5 node --import tsx ...                                   a smaller seed, for a quick look
//
// The sizes: the live counts read through MCP on 2026-12-04 (6 projects, about 1,800 tickets, about 41,000 events),
// doubled, and never below the plan's floor (4 projects, 3,000 tasks of which 600 open, 80,000 events, 6,000 runs, 300
// questions). It prints p50, p95 and max, and the reads (loadLoopState) and the model (desired + diff) apart.
import { performance } from "node:perf_hooks";
import { resetTestStore, useTestEnv } from "../test/helpers.js";
import type { NewRow, TableName } from "../src/store/types.js";

useTestEnv();
delete process.env.PLANIA_DEVVA_PREFIX;
const scale = Number(process.env.LOOP_MEASURE_SCALE) > 0 ? Number(process.env.LOOP_MEASURE_SCALE) : 1;
const SIZE = {
  projects: 12,
  tasks: Math.round(3_600 * scale),
  open: Math.round(600 * scale),
  ideas: Math.round(120 * scale),
  events: Math.round(82_000 * scale),
  runs: Math.round(6_000 * scale),
  questions: Math.round(300 * scale),
};
const WARM = 3;
const PASSES = 30;
const BATCH = 1_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const store = await resetTestStore();
if (!store.prefix.startsWith("t_")) throw new Error(`refusing to measure on ${store.prefix}`);

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const at = <T>(list: readonly T[], i: number): T => list[i % list.length]!;
const session = (n: number) => `run-${n.toString(16).padStart(16, "0")}`;

/** Inserts the rows in writes of BATCH, and gives their ids back in order. */
async function put<T extends TableName>(table: T, rows: NewRow<T>[]): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; from < rows.length; from += BATCH) {
    await store.fix(async (uow) => {
      for (const row of rows.slice(from, from + BATCH)) ids.push(String((await uow.insert(table, row) as { id?: unknown }).id));
    });
  }
  return ids;
}

async function seed(): Promise<void> {
  const s = SIZE;
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms);
  const pids = await put("projects", range(s.projects).map((n) => ({ slug: `lp${n}`, title: `Proyecto ${n}`, keyPrefix: `L${n}X`, runsPaused: n % 3 === 0, settings: n % 4 === 0 ? { auto_accept: true } : {} })));
  const team = await put(
    "agents",
    pids.flatMap((projectId, i) => [
      { slug: `taller-lp${i + 1}`, name: "Taller", role: "taller", kind: "coder", adapter: "claude_code", projectId, roleTemplate: "taller" },
      { slug: `po-lp${i + 1}`, name: "PO", role: "product-owner", kind: "coder", adapter: "claude_code", projectId, roleTemplate: "product-owner" },
    ]),
  );
  if (!(await store.get("agents", { slug: "asistente" }))) await put("agents", [{ slug: "asistente", name: "Asistente", role: "chief-of-staff", kind: "coder", adapter: "claude_code", projectId: null, roleTemplate: "asistente" }]);
  // Initiatives (a twentieth of the tickets), then tickets: the first ones open, the rest Done.
  const inits = Math.max(1, Math.round(s.tasks / 20));
  const initIds = await put(
    "tasks",
    range(inits).map((n) => ({ projectId: at(pids, n), kind: "initiative", key: `LI-${n}`, title: `Iniciativa ${n}`, status: at(["Active", "Planning", "On hold", "Done"], n), createdAt: ago(60 * DAY), statusChangedAt: ago((n % 50) * DAY) })),
  );
  const OPEN = ["Ready", "Ready", "In progress", "In review", "Blocked", "Needs owner"];
  const tickets = range(s.tasks).map((n) => {
    const claimed = n <= s.open && n % OPEN.length === 2;
    return {
      projectId: at(pids, n),
      kind: "ticket",
      key: `LT-${n}`,
      title: `Paso ${n}`,
      status: n <= s.open ? at(OPEN, n) : "Done",
      workType: at(["code", "code", "bug", "ops", "research"], n),
      parentId: n % 3 === 0 ? at(initIds, n) : null,
      owner: claimed ? { agent: "taller", session_id: session(n) } : null,
      leaseUntil: claimed ? new Date(now + ((n % 2) * 2 - 1) * 20 * MINUTE) : null,
      createdAt: ago((n % 60) * DAY),
      statusChangedAt: ago((n % 600) * HOUR),
    };
  });
  const ticketIds = await put("tasks", tickets);
  const ideas = range(s.ideas).map((n) => ({
    projectId: at(pids, n),
    kind: "idea",
    key: `LD-${n}`,
    title: `Idea ${n}`,
    status: n % 4 === 0 ? "Done" : "Open",
    stage: at(["idea", "research", "design", "planning", "ready"], n),
    origin: n % 2 === 0 ? "owner" : "agent",
    createdAt: ago((n % 40) * DAY),
  }));
  const ideaIds = await put("tasks", ideas);
  // A third of the Ready tickets wait on a Done ticket.
  const byStatus = (status: string) => ticketIds.filter((_, i) => tickets[i]!.status === status);
  const done = byStatus("Done");
  await put("taskBlockers", byStatus("Ready").flatMap((taskId, i) => ((i + 1) % 3 === 0 && done[i] ? [{ taskId, blockerId: done[i] }] : [])));
  // Events: most on tickets (status moves, claims, notes, PR events), some by type across projects.
  const work = [...tickets.map((t, i) => ({ id: ticketIds[i]!, key: t.key, projectId: t.projectId })), ...ideas.map((t, i) => ({ id: ideaIds[i]!, key: t.key, projectId: t.projectId }))];
  const TYPES = ["task.status", "task.status", "claim.acquired", "claim.released", "note", "note", "pr.reviewed", "pr.ci_failed", "task.updated", "result.added", "doc.put", "claim.expired"];
  await put(
    "events",
    range(s.events).map((n) => {
      const t = at(work, n);
      const k = n % TYPES.length;
      return {
        projectId: t.projectId,
        taskId: t.id,
        taskKey: t.key,
        type: TYPES[k]!,
        actor: { agent: "taller", session_id: n % 5 === 0 ? session(n % 4000) : `s${n % 40}` },
        payload: k <= 1 ? { to: at(["Ready", "In progress", "In review", "Merged", "Done"], n) } : k === 8 && n % 7 === 0 ? { changes: { stage: ["idea", "research"] } } : {},
        createdAt: ago((n % (60 * 24)) * HOUR),
      };
    }),
  );
  const OWNER = { agent: "owner", session_id: "web" };
  await put(
    "events",
    range(Math.round(s.events / 40)).map((n) => ({
      projectId: at(pids, n),
      type: at(["project.runs_resumed", "thread.message", "thread.message", "wake.queued"], n),
      actor: OWNER,
      payload: { thread_kind: n % 3 === 0 ? "company" : "project", author: n % 2 === 0 ? "owner" : "asistente" },
      createdAt: ago((n % (60 * 24)) * HOUR),
    })),
  );
  await put("events", ideas.flatMap((t, i) => (/[37]$/.test(t.key) ? [{ projectId: t.projectId, taskId: ideaIds[i]!, taskKey: t.key, type: "pedido.construir", actor: OWNER, payload: {}, createdAt: ago(3 * DAY) }] : [])));
  // Runs: ended over 60 days, a few active.
  await put(
    "agentRuns",
    range(s.runs).map((n) => ({
      agentId: at(team, n),
      projectId: pids[Math.floor((n % team.length) / 2)]!,
      taskKey: `LT-${1 + (n % s.open)}`,
      workKey: `task:LT-${1 + (n % s.open)}:${n}`,
      role: "taller",
      status: n <= 15 ? "queued" : at(["ok", "ok", "ok", "fail", "skipped", "stopped"], n),
      trigger: "event",
      reason: "medida",
      queuedAt: ago((n % (60 * 24)) * HOUR),
      stopReason: n % 6 === 3 ? "worker_lost" : null,
    })),
  );
  await put(
    "questions",
    range(s.questions).map((n) => {
      const t = at(work, n);
      const answered = n % 2 === 0;
      return { projectId: t.projectId, taskId: t.id, question: "¿?", askedBy: { agent: "po-lp1", session_id: "po" }, askedAt: ago((n % 40) * DAY), answer: answered ? "Sí" : null, answeredAt: answered ? ago((n % 30) * DAY) : null, humanOnly: n % 5 === 0 };
    }),
  );
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

try {
  const t0 = performance.now();
  await seed();
  const counts = { projects: await store.count("projects"), tasks: await store.count("tasks"), events: await store.count("events"), runs: await store.count("agentRuns"), questions: await store.count("questions") };
  console.log(`seeded in ${Math.round(performance.now() - t0)} ms:`, counts);

  const { makeDb } = await import("../src/db/client.js");
  const { loadLoopState } = await import("../src/runner/loop/state.js");
  const { desired, diff } = await import("../src/runner/loop/model.js");
  const { db } = makeDb();
  const times: number[] = [];
  const reads: number[] = [];
  const model: number[] = [];
  let differences = 0;
  for (let i = 0; i < WARM + PASSES; i++) {
    const a = performance.now();
    const state = await loadLoopState(db, new Date());
    const b = performance.now();
    differences = diff(desired(state), state.runs).length;
    const c = performance.now();
    if (i < WARM) continue;
    times.push(c - a);
    reads.push(b - a);
    model.push(c - b);
  }
  const f = (x: number) => `${x.toFixed(1)} ms`;
  console.log(`pass (loadLoopState + desired + diff), ${PASSES} runs after ${WARM} warm-ups: p50 ${f(pct(times, 50))}, p95 ${f(pct(times, 95))}, max ${f(Math.max(...times))}`);
  console.log(`of which reads p50 ${f(pct(reads, 50))}, model p50 ${f(pct(model, 50))}; differences found: ${differences}`);
} finally {
  await store.end();
}
process.exit(0);

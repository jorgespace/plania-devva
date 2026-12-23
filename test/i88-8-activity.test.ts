// PLA-I88-8: the building card says what a builder's live run is doing now (writing the change, running the tests with
// the attempt number, opening the PR), read from the run's own stream. Pure: a fake stream, no claude, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { ActivityTracker, classifyTool, runActivity, setRunActivity } = await import("../src/runner/activity.js");
const { StreamReader } = await import("../src/runner/stream.js");
const { etapaOf } = await import("../src/api/etapa.js");
const { cosasOf } = (await import(new URL("../ui/src/lib/cosas.ts", import.meta.url).href)) as Record<string, any>;

const call = (id: string, name: string, input: Record<string, unknown>, parent: string | null = null) =>
  JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { id: `m-${id}`, usage: {}, content: [{ type: "tool_use", id, name, input }] } }) + "\n";
const result = (id: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }) + "\n";

test("PLA-I88-8 #5: tool calls map to an activity; looking around keeps it; other commands clear it", () => {
  assert.equal(classifyTool("Edit", { file_path: "a.ts" }), "writing");
  assert.equal(classifyTool("Bash", { command: "pnpm test" }), "tests");
  assert.equal(classifyTool("Bash", { command: "cd app && npx jest --runInBand" }), "tests");
  assert.equal(classifyTool("Bash", { command: "node --import tsx --test test/a.test.ts" }), "tests");
  assert.equal(classifyTool("Bash", { command: "pytest -q" }), "tests");
  assert.equal(classifyTool("Bash", { command: "make check" }), null);
  assert.equal(classifyTool("Bash", { command: "make check" }, ["make check"]), "tests", "the project's own check counts");
  assert.equal(classifyTool("Bash", { command: "gh pr create --fill" }), "pr");
  assert.equal(classifyTool("mcp__plania__open_pr", {}), "pr");
  assert.equal(classifyTool("Read", { file_path: "a.ts" }), "same");
  assert.equal(classifyTool("Bash", { command: "git status" }), null);
  assert.equal(classifyTool("Bash", { command: "cat package.json | grep latest" }), null, "the word test inside a path or text is not a test run");
});

test("PLA-I88-8 #1 #2 #5: a fake run stream: writing, tests, a second test attempt, the PR; a subagent's calls do not count", () => {
  const reader = new StreamReader();
  reader.activity = new ActivityTracker();
  const seen: (string | null)[] = [];
  reader.onActivity = () => seen.push(reader.activity!.current ? `${reader.activity!.current.doing}:${reader.activity!.current.attempt}` : null);
  reader.feed(call("t1", "Edit", { file_path: "src/a.ts" }) + result("t1"));
  reader.feed(call("t2", "Read", { file_path: "src/b.ts" }) + result("t2"));
  reader.feed(call("t3", "Bash", { command: "pnpm test" }));
  assert.deepEqual(reader.activity!.current, { doing: "tests", attempt: 1 }, "while the suite runs");
  reader.feed(call("s1", "Bash", { command: "git log" }, "t9"));
  assert.deepEqual(reader.activity!.current, { doing: "tests", attempt: 1 }, "a subagent's call leaves it");
  reader.feed(result("t3"));
  assert.equal(reader.activity!.current, null, "the tests ended");
  reader.feed(call("t4", "Edit", { file_path: "src/a.ts" }) + result("t4") + call("t5", "Bash", { command: "pnpm test" }));
  assert.deepEqual(reader.activity!.current, { doing: "tests", attempt: 2 });
  reader.feed(result("t5") + call("t6", "mcp__plania__open_pr", { key: "X-1" }));
  assert.deepEqual(reader.activity!.current, { doing: "pr", attempt: 1 });
  reader.feed(result("t6"));
  assert.deepEqual(seen, ["writing:1", "tests:1", null, "writing:1", "tests:2", null, "pr:1", null]);
  // The registry the stage read uses.
  setRunActivity("run-a", { doing: "tests", attempt: 2 });
  assert.deepEqual(runActivity("run-a"), { doing: "tests", attempt: 2 });
  setRunActivity("run-a", null);
  assert.equal(runActivity("run-a"), null);
});

const NOW = new Date("2026-11-15T12:00:00.000Z");
const facts = (doing: unknown) =>
  ({
    status: "In progress",
    statusChangedAt: new Date(NOW.getTime() - 3600_000),
    owner: { agent: "taller", role: "taller" },
    lease: null,
    run: { holder: { agent: "taller-demo", role: "taller" }, since: new Date(NOW.getTime() - 600_000), doing },
    qa: { applies: false, lane: null },
    pr: null,
    waitsOn: [],
    held: null,
    blockedNote: null,
    postponed: false,
    delivery: null,
  }) as never;

test("PLA-I88-8 #4: the stage stays «Construyendo»; the activity rides along only when known", () => {
  const e = etapaOf(facts({ doing: "tests", attempt: 2 }), NOW)!;
  assert.equal(e.etapa, "construyendo");
  assert.deepEqual(e.doing, { doing: "tests", attempt: 2 });
  const quiet = etapaOf(facts(null), NOW)!;
  assert.equal(quiet.etapa, "construyendo");
  assert.equal("doing" in quiet, false);
});

const etapa = (over: Record<string, unknown> = {}) => ({ etapa: "construyendo", qa: null, holder: { agent: "taller-demo", role: "taller" }, live: true, since: "2026-11-17T10:00:00Z", ci: null, reason: null, ...over });
const project = (doing: unknown) => ({
  slug: "demo",
  title: "demo",
  paused: false,
  light: "ok",
  goal: null,
  usage: { used: 0 },
  team: [{ agent: "taller-demo", role: "taller", template: "taller", state: "running", now: { ticket: "DEM-5", since: "2026-11-17T18:00:00Z", run_id: "r1" }, last: null, produced: null, waiting: null }],
  thread: { id: "t", unread: 0, last: null },
  plan: null,
  this_week: { done: 0, docs: 0, prs: 0, last_at: null },
  next: null,
  work: { open: 1, in_progress: 1 },
  tablero: { initiatives: [], loose: [{ key: "DEM-5", title: "Alta de clientes", status: "In progress", phase: null, parent_key: null, etapa: etapa(doing ? { doing } : {}) }], loose_done: 0, done_initiatives: [] },
  pedidos: [],
});
const line = (doing: unknown) => cosasOf({ p: project(doing), decisions: [], ficha: { ideas: [], promoted: [] } }, "es").grupos.flatMap((g: any) => g.cosas).find((x: any) => x.key === "DEM-5").espera;

test("PLA-I88-8 #1 #2 #3: the card's line says what the run does, the attempt on a rerun, today's line when unknown", () => {
  assert.equal(line({ doing: "tests", attempt: 1 }), "Corriendo las pruebas · Taller trabaja «Alta de clientes».");
  assert.equal(line({ doing: "tests", attempt: 2 }), "Corriendo las pruebas (2.º intento) · Taller trabaja «Alta de clientes».");
  assert.equal(line({ doing: "writing", attempt: 1 }), "Escribiendo el cambio · Taller trabaja «Alta de clientes».");
  assert.equal(line({ doing: "pr", attempt: 1 }), "Abriendo el PR · Taller trabaja «Alta de clientes».");
  assert.equal(line(null), "Taller trabaja «Alta de clientes».");
});

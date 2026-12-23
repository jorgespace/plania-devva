// PLA-I86-5 (fork PLA-I3-16) «Pensarlo mejor», on the throwaway plania_test_<hash> database with fake engines (no real
// claude ever runs):
//   check 1  drafts start from clean contexts and never see each other: what each run was given, at the procedure's
//            port (a fake ThinkEngine) and at the engine port (claudeThink with a fake start); the drafts run one
//            after another (PLA-I86-5, 8 GB)
//   check 2  the result holds at most two options, each with a worst case, in plain Spanish; anything else ends the
//            use as failed and shows the owner nothing; the screen's route never returns the runs
//   check 3  the caps stop a further use before any run starts
//   check 4  work below «Siempre» cannot call it; nor can a worker, a verifier or a plain agent token
//   PLA-I86-5, no El motor: a turns budget stops a run through the wrapper (a fake detached spawn and log, a fake kill);
//            the memory check holds a use before its first run; the screen's GET says whether a use may start and
//            why not; a Bearer alone gets 401, a Bearer with a cookie 403 on the POST.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

// The repo's own kit: the sides and the rubric are data there (useTestEnv points elsewhere unless this is set).
process.env.PLANIA_KIT_DIR = path.resolve(import.meta.dirname, "..", "kit");
process.env.PLANIA_LANGUAGE = "es";
useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { answer } = await import("../src/mcp/questions.js");
const { deliberate, DebateRefused } = await import("../src/runner/deliberate/procedure.js");
const { claudeThink, thinkArgs } = await import("../src/runner/deliberate/engine.js");
const { checkJudge, ownerWordProblems } = await import("../src/runner/deliberate/shape.js");
const { sidesOf, rubricOf } = await import("../src/runner/deliberate/kit.js");
const { requestUse, runUse, setDeliberateDeps } = await import("../src/runner/deliberate/use.js");
const { RUNS_PER_USE } = await import("../src/runner/deliberate/caps.js");
const { questionOf } = await import("../ui/src/lib/pensarlo.js");

type Json = Record<string, any>;
type Call = { step: string; label: string; system: string; prompt: string; schema: object };
let raw: TestDb;
let store: TestDb["store"];
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;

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
  return { status: res.status, json, text };
};
const ownerWho = { human: true };
const ownerCtx = { actor: { agent: "owner", session_id: "web", machine: "screen" }, human: true, tool: "screen.pensarlo" } as never;
const agentCtx = { actor: { agent: "po-micasa", session_id: "s" }, tool: "deliberate" } as never;

// ---- A fake engine: answers per step, and keeps every call exactly as it was given.

const DRAFTS: Json[] = [
  { title: "Copia antes de mover", what: "Se guarda una copia completa de los clientes y después se pasan a la lista nueva. Zafiro.", worst_case: "Si la copia falla sin avisar, se pierden los clientes de un día.", can_undo: true, undo: "Se vuelve a la copia guardada en minutos.", risks: [] },
  { title: "Mover de una vez", what: "Se pasan todos los clientes a la lista nueva en un solo paso. Rubí.", worst_case: "Si algo sale mal a mitad, quedan clientes repetidos o perdidos.", can_undo: false, undo: "No se puede volver: lo que se pierda no regresa.", risks: ["Tarda más de lo esperado."] },
  { title: "Mover por partes", what: "Se pasan los clientes en grupos pequeños y se revisa cada grupo. Ámbar.", worst_case: "Durante unos días hay clientes en las dos listas y alguien puede ver datos viejos.", can_undo: true, undo: "Se deshace grupo por grupo.", risks: [] },
];
const CRITIC_WORD = "obsidiana";
const goodJudge = (prompt: string): Json => {
  const ids = /Answer for every pinned decision by its id: ([^.]+)\./.exec(prompt)?.[1]?.split(", ") ?? [];
  return {
    options: [
      { from: "A", title: "Copia antes de mover", what: "Se guarda una copia completa de los clientes y después se pasan a la lista nueva.", worst_case: "Si la copia falla sin avisar, se pierden los clientes de un día.", can_undo: true, undo: "Se vuelve a la copia guardada en minutos." },
      { from: "C", title: "Mover por partes", what: "Se pasan los clientes en grupos pequeños y se revisa cada grupo.", worst_case: "Durante unos días hay clientes en las dos listas y alguien puede ver datos viejos.", can_undo: true, undo: "Se deshace grupo por grupo." },
    ],
    pick: 0,
    why: "La primera guarda una copia y se puede volver atrás sin perder nada.",
    pinned: ids.map((id) => ({ decision: id, conflicts_with: [] })),
  };
};
function fakeEngine(opts: { judge?: (prompt: string) => Json; failAt?: string } = {}) {
  const calls: Call[] = [];
  let draft = 0;
  const engine = async (call: Call) => {
    calls.push(structuredClone(call));
    if (opts.failAt === call.label) throw new Error("the fake run failed");
    if (call.step === "draft") return { output: DRAFTS[draft++ % 3], tokens: 100 };
    if (call.step === "critic") return { output: { notes: ["A", "B", "C"].filter((l) => call.prompt.includes(`Draft ${l}`)).map((l) => ({ draft: l, wrong: [`La copia no se prueba antes: ${CRITIC_WORD}.`] })) }, tokens: 50 };
    return { output: (opts.judge ?? goodJudge)(call.prompt), tokens: 80 };
  };
  return { engine, calls };
}

const FACTS = {
  step: { title: "Pasar los clientes a la lista nueva", scope: "Los clientes viven en la lista vieja." },
  question: "¿Cómo pasamos los clientes sin perder ninguno?",
  facts: ["Hay unos dos mil clientes.", "La app no se puede apagar de día."],
  pinned: [{ id: "00000000-0000-4000-8000-0000000000d1", line: "Nunca se borra un cliente sin una copia." }],
};

// ---- The store

const project = async () => (await store.get("projects", { slug: "micasa" }))!;
const setSettings = async (patch: Json) => {
  const p = await project();
  await store.fix((uow: any) => uow.update("projects", { id: p.id }, { settings: { ...p.settings, ...patch } as never }));
};
let n = 0;
async function ticket(title: string, opt: { work_type?: string; files?: string[]; cambio?: string } = {}) {
  const t = (await writes.createTask(db, { project: "micasa", title: `${title} ${++n}`, scope: "s", checks: ["c"], work_type: opt.work_type ?? "code" } as never, { actor: { agent: "po-micasa", session_id: "s" } })) as Json;
  if (opt.files || opt.cambio) {
    await store.fix(async (uow: any) => {
      const [row] = await uow.update("tasks", { key: t.key }, { cambio: opt.cambio ?? "se_ve" });
      if (opt.files) await uow.insert("events", { projectId: pid, taskId: row!.id, taskKey: t.key, type: "task.areas_touched", actor: { agent: "plania", session_id: "system" } as never, payload: { files: opt.files } });
    });
  }
  return t.key as string;
}
async function runRow(slug: string, role: string, key: string | null, extra: Json = {}): Promise<string> {
  const agent = (await store.get("agents", { slug })) ?? (await store.get("agents", { slug: "po-micasa" }))!;
  return store.fix(async (uow: any) => (await uow.insert("agentRuns", { agentId: agent.id, projectId: pid, role, status: "running", startedAt: uow.now, summary: "r", taskKey: key, workKey: `task:${key}#${crypto.randomUUID().slice(0, 8)}`, trigger: "event", lane: "work", ...extra } as never)).id);
}
async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = { tokenId: "00000000-0000-4000-8000-00000000000c", agent: "po-micasa", machine: "test-mac", scopes: ["read", "write"] as never, ...(runId ? { runId } : {}) };
  await createMcpServer(db, { identity, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  return c;
}
async function callTool(c: Client, name: string, args: Json): Promise<Json> {
  const res = (await c.callTool({ name, arguments: { actor: { agent: "po-micasa", session_id: "s" }, ...args } })) as { isError?: boolean; content: { text: string }[] };
  return { isError: res.isError === true, ...JSON.parse(res.content[0]!.text) };
}
const uses = () => store.find("deliberations", {});
async function waitFor(id: string): Promise<Json> {
  for (let i = 0; i < 200; i++) {
    const d = await store.get("deliberations", { id });
    if (d && (d.status === "done" || d.status === "failed")) return d;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("the use did not end");
}

before(async () => {
  raw = await resetTestDb();
  store = raw.store;
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await app.request("/api/company", { headers: jorge() });
  pid = (await project()).id;
});

beforeEach(async () => {
  setDeliberateDeps(null);
  await store.fix(async (uow: any) => {
    for (const r of await uow.find("deliberationRuns", {})) await uow.delete("deliberationRuns", { id: r.id });
    for (const r of await uow.find("deliberations", {})) await uow.delete("deliberations", { id: r.id });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: false });
    for (const p of await uow.find("projects")) {
      const { asking: _a, ...settings } = p.settings ?? {};
      await uow.update("projects", { id: p.id }, { runsPaused: false, settings: settings as never });
    }
  });
});

after(async () => {
  setDeliberateDeps(null);
  await closeDb?.();
  await raw?.end();
});

// ---- Check 1: clean contexts

test("I3-16 #1: each draft is a new run given the same facts and its own side, and nothing of the other drafts", async () => {
  const kit = sidesOf();
  const sides = kit.default.map((k) => kit.sides[k]!);
  assert.equal(sides.length, 3, "the kit's default is three sides");
  const { engine, calls } = fakeEngine();
  const out = await deliberate({ facts: FACTS, sides, language: "es" }, engine);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(calls.map((c) => c.label), ["draft A", "draft B", "draft C", "critic", "judge"], "drafts, then one critic, then one judge, once each");
  assert.ok(calls.length <= RUNS_PER_USE);
  const drafts = calls.slice(0, 3);
  for (const [i, c] of drafts.entries()) {
    assert.equal(c.step, "draft");
    for (const f of [FACTS.step.title, FACTS.question, ...FACTS.facts, FACTS.pinned[0]!.line]) assert.ok(c.prompt.includes(f), `${c.label} has the fact «${f}»`);
    assert.ok(c.prompt.includes(sides[i]!.lens), `${c.label} has its own side`);
    for (const [j, other] of sides.entries()) if (j !== i) assert.ok(!c.prompt.includes(other.lens) && !c.prompt.includes(other.title), `${c.label} never sees the side of draft ${j}`);
    for (const d of DRAFTS) assert.ok(!c.prompt.includes(d.title) && !c.prompt.includes(d.worst_case), `${c.label} never sees a draft's answer`);
    assert.equal(c.system, drafts[0]!.system, "the same system prompt for every draft");
    // The prompt without its side line is the same for every draft: the same facts, nothing else.
    assert.equal(c.prompt.replace(sides[i]!.lens, "").replace(sides[i]!.title, ""), drafts[0]!.prompt.replace(sides[0]!.lens, "").replace(sides[0]!.title, ""));
  }
  const critic = calls[3]!;
  for (const d of DRAFTS) assert.ok(critic.prompt.includes(d.title) && critic.prompt.includes(d.worst_case), "the critic gets every finished draft");
  for (const s of sides) assert.ok(!critic.prompt.includes(s.lens) && !critic.prompt.includes(s.title), "the critic is not told the sides");
  const judge = calls[4]!;
  assert.ok(judge.prompt.includes(rubricOf().text), "the judge gets the written rubric");
  assert.ok(judge.prompt.includes(CRITIC_WORD), "the judge gets the critic's notes");
  assert.ok(judge.prompt.includes("D1: Nunca se borra"), "the judge gets the pinned decisions by id");
  assert.ok(out.ok && out.runs.every((r) => r.prompt === calls[r.seq - 1]!.prompt), "each run's record keeps exactly what it was given");
});

test("I3-16 #1: the real engine starts each run in a new empty folder, with no tools, no MCP server and no session", async () => {
  const seen: { args: string[]; cwd: string; runId: string; env: NodeJS.ProcessEnv; files: string[]; mcp: string; settings: string }[] = [];
  // PLA-I86-5: the start is superviseDetached's shape (sync, returns the supervised run).
  const fakeStart = ((opts: Json) => {
    seen.push({ args: opts.args, cwd: opts.cwd, runId: opts.runId, env: opts.env, files: readdirSync(opts.cwd).sort(), mcp: readFileSync(path.join(opts.cwd, "mcp.json"), "utf8"), settings: readFileSync(path.join(opts.cwd, "settings.json"), "utf8") });
    const out = seen.length <= 3 ? DRAFTS[seen.length - 1] : { notes: [] };
    opts.onStdout(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, structured_output: out, modelUsage: { m: { inputTokens: 10, outputTokens: 5 } } }) + "\n");
    return { pid: null, done: Promise.resolve({ code: 0, signal: null, timedOut: false, stoppedBy: null }), stop: () => undefined };
  }) as never;
  const think = claudeThink({ env: { ...process.env, ANTHROPIC_API_KEY: "sk-test-not-a-key", PLANIA_STRIP_ANTHROPIC_ENV: "1" }, start: fakeStart });
  const prompts = ["primer borrador", "segundo borrador", "tercer borrador"];
  const outs = await Promise.all(prompts.map((p, i) => think({ step: "draft", label: `draft ${i}`, system: "sistema", prompt: p, schema: { type: "object" } })));
  assert.deepEqual(outs.map((o) => o.output), DRAFTS);
  assert.equal(new Set(seen.map((s) => s.cwd)).size, 3, "a folder of its own per run");
  assert.equal(new Set(seen.map((s) => s.runId)).size, 3, "a new run id per run");
  for (const [i, s] of seen.entries()) {
    assert.deepEqual(s.files, ["mcp.json", "settings.json", "system.md"], "nothing else in its folder: no other run's files");
    assert.equal(existsSync(s.cwd), false, "the folder is gone when the run ends");
    assert.deepEqual(JSON.parse(s.mcp), { mcpServers: {} }, "no MCP server");
    assert.ok((JSON.parse(s.settings).permissions.deny as string[]).includes("Read"), "every tool denied");
    const at = s.args.indexOf("--tools");
    assert.equal(s.args[at + 1], "", "no tools");
    for (const flag of ["--no-session-persistence", "--strict-mcp-config", "--json-schema"]) assert.ok(s.args.includes(flag), flag);
    for (const flag of ["--resume", "--continue", "--session-id", "--add-dir", "--plugin-dir"]) assert.ok(!s.args.includes(flag), `never ${flag}`);
    assert.equal(s.args[s.args.indexOf("-p") + 1], prompts.find((p) => s.args.includes(p)), "its own prompt");
    assert.equal(s.args.filter((a) => prompts.includes(a)).length, 1, "only its own prompt");
    assert.equal(s.env.ANTHROPIC_API_KEY, undefined, `run ${i}: the environment every run gets (runEnv): on plan sign-in the key is stripped`);
  }
  assert.deepEqual(thinkArgs({ prompt: "x", systemPromptPath: "s", settingsPath: "t", mcpConfigPath: "m", schema: {} }).filter((a) => a.startsWith("--resume")), []);
});

// ---- Check 2: at most two options, each with a worst case, in plain Spanish

test("I3-16 #2: the code's checks refuse more than two options, a missing worst case or way back, and words the owner must not read", () => {
  const ok = goodJudge("Answer for every pinned decision by its id: D1.");
  const ctx = { drafts: 3, pinned: ["D1"], language: "es" as const };
  assert.equal(checkJudge(ok, ctx).ok, true);
  const bad = (patch: (j: Json) => void) => {
    const j = structuredClone(ok);
    patch(j);
    const r = checkJudge(j, ctx);
    return r.ok ? "ok" : r.reason;
  };
  assert.equal(bad((j) => j.options.push({ ...j.options[0], from: "B" })), "too_many_options");
  assert.equal(bad((j) => (j.options = [])), "no_options");
  assert.equal(bad((j) => (j.options[1].worst_case = " ")), "no_worst_case");
  assert.equal(bad((j) => delete j.options[0].worst_case), "no_worst_case");
  assert.equal(bad((j) => delete j.options[0].can_undo), "no_undo");
  assert.equal(bad((j) => (j.options[0].from = "Z")), "unknown_draft");
  assert.equal(bad((j) => (j.pinned = [])), "pinned_unanswered");
  assert.equal(bad((j) => (j.pinned[0].conflicts_with = [1])), "pinned_conflict");
  assert.equal(bad((j) => (j.pick = 2)), "bad_pick");
  assert.equal(bad((j) => (j.why = "Es mejor. Y además es más barata.")), "why_not_one_sentence");
  assert.equal(bad((j) => (j.options[0].what = "Se hace como dice el paso PLA-I3-16 del plan.")), "owner_words");
  assert.equal(bad((j) => (j.options[0].what = "Se corre pnpm migrate y se revisa la lista.")), "owner_words");
  assert.equal(bad((j) => (j.options[0].undo = "Se vuelve a la rama main y listo.")), "owner_words");
  assert.equal(bad((j) => (j.options[0].what = "Se cambia el archivo src/db/schema.ts y se guarda.")), "owner_words");
  assert.equal(bad((j) => (j.options[1].worst_case = "If the copy fails we will lose the data of one day.")), "owner_words", "plain Spanish, not English");
  assert.deepEqual(ownerWordProblems("Si la copia falla, se pierden los clientes de un día.", "es"), []);
});

test("I3-16 #2: a use ends with one human-only question of at most two options with their worst case; the route shows no run", async () => {
  const key = await ticket("Pasar los clientes");
  const { engine, calls } = fakeEngine();
  setDeliberateDeps({ engine: engine as never });
  const started = await http("POST", `/api/projects/micasa/tasks/${key}/pensarlo`, { question: FACTS.question, facts: FACTS.facts });
  assert.equal(started.status, 202, started.text);
  assert.equal(started.json.runs_planned, 5);
  const d = await waitFor(started.json.id);
  assert.equal(d.status, "done", JSON.stringify(d));
  assert.equal(calls.length, 5);
  assert.ok(d.result.options.length <= 2 && d.result.options.every((o: Json) => o.worst_case.trim()), "at most two options, each with its worst case");
  const q = (await store.get("questions", { id: d.questionId }))!;
  assert.equal(q.humanOnly, true, "only the owner answers it");
  assert.deepEqual(q.options, ["Opción 1: Copia antes de mover", "Opción 2: Mover por partes"]);
  assert.ok(q.question.includes("Lo peor que puede pasar: Si la copia falla"), q.question);
  assert.ok(q.question.includes("Yo tomaría la opción 1"), q.question);
  assert.deepEqual(ownerWordProblems(q.question, "es"), [], "the question itself keeps the owner's word rules");
  assert.equal((await store.get("tasks", { key }))!.status, "Needs owner");
  // The drafts and the critic are kept for audit, with what each run was given.
  const runs = await store.find("deliberationRuns", { deliberationId: d.id }, { orderBy: [{ column: "seq" }] });
  assert.deepEqual(runs.map((r) => r.label), ["draft A", "draft B", "draft C", "critic", "judge"]);
  assert.ok(runs.every((r) => r.prompt.length > 0 && r.ok));
  // ... but not what the screen's route returns: no draft that was not kept, no critic's note, no side.
  const view = await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`);
  assert.equal(view.status, 200);
  assert.equal(view.json.uses.length, 1);
  assert.deepEqual(view.json.uses[0].result, d.result);
  for (const hidden of [CRITIC_WORD, "Mover de una vez", "Zafiro", "draft A", "prompt", "safest"]) assert.ok(!view.text.includes(hidden), `the route does not return «${hidden}»`);
  // No agent answers it.
  await assert.rejects(answer(db, { project: "micasa", question_id: q.id, answer: q.options[0]! }, agentCtx), /HUMAN_ONLY/);
  // The screen's words build the same question.
  assert.equal(questionOf(FACTS.question, d.result, "es").question, q.question);
});

test("I3-16 #2: three options, a missing worst case or English text end the use as failed, and nothing reaches the owner", async () => {
  const cases: [string, (p: string) => Json][] = [
    ["too_many_options", (p) => ({ ...goodJudge(p), options: [...goodJudge(p).options, { ...goodJudge(p).options[0], from: "B" }] })],
    ["no_worst_case", (p) => ({ ...goodJudge(p), options: [{ ...goodJudge(p).options[0], worst_case: "" }] })],
    ["owner_words", (p) => ({ ...goodJudge(p), why: "The first one keeps a copy and can be undone." })],
  ];
  for (const [reason, judge] of cases) {
    await store.fix(async (uow: any) => {
      for (const r of await uow.find("deliberations", {})) await uow.update("deliberations", { id: r.id }, { createdAt: new Date(Date.now() - 30 * 86_400_000) });
    });
    const key = await ticket("Borrar lo viejo");
    const asked = await requestUse(db, { project: "micasa", key, question: "¿Cómo lo hacemos?" }, ownerWho, ownerCtx);
    const status = await runUse(db, asked.id, { engine: fakeEngine({ judge }).engine as never });
    assert.equal(status, "failed", reason);
    const d = (await store.get("deliberations", { id: asked.id }))!;
    assert.equal(d.reason, reason);
    assert.equal(d.result, null, "no result kept");
    assert.equal(d.questionId, null, "no question asked");
    assert.equal((await store.find("questions", { taskId: d.taskId })).length, 0);
    const view = await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`);
    assert.equal(view.json.uses[0].result, null);
    assert.equal(view.json.uses[0].failed, true);
  }
});

test("I3-16: a run that fails is not retried and ends the use; no debate: the procedure refuses more runs than its cap", async () => {
  const key = await ticket("Cambiar de proveedor");
  const asked = await requestUse(db, { project: "micasa", key, question: "¿Cambiamos ya?" }, ownerWho, ownerCtx);
  const f = fakeEngine({ failAt: "critic" });
  assert.equal(await runUse(db, asked.id, { engine: f.engine as never }), "failed");
  assert.deepEqual(f.calls.map((c) => c.label), ["draft A", "draft B", "draft C", "critic"], "no retry, no judge after a failed critic");
  assert.equal((await store.get("deliberations", { id: asked.id }))!.reason, "critic_failed");
  const kit = sidesOf();
  const four = [...Object.values(kit.sides), { key: "x", title: "x", lens: "x" }];
  const g = fakeEngine();
  await assert.rejects(deliberate({ facts: FACTS, sides: four, language: "es" }, g.engine), DebateRefused);
  assert.equal(g.calls.length, 0, "refused before any run");
});

// ---- Check 3: the caps

test("I3-16 #3: more runs than the cap per use, or a use past the week's cap, is refused before any run starts", async () => {
  const key = await ticket("Cerrar cuentas viejas");
  const f = fakeEngine();
  setDeliberateDeps({ engine: f.engine as never });
  // Four sides would be six runs.
  const four = Object.keys(sidesOf().sides).concat("safest");
  await assert.rejects(requestUse(db, { project: "micasa", key, question: "¿Cómo?", sides: [...new Set([...four, "extra"])] }, ownerWho, ownerCtx), /INVALID_FILTER/, "an unknown side");
  const route4 = await http("POST", `/api/projects/micasa/tasks/${key}/pensarlo`, { question: "¿Cómo?", sides: ["safest", "simplest", "easiest_to_undo", "safest"] });
  assert.equal(route4.status, 202, "the same side twice is one side");
  await waitFor(route4.json.id);
  await store.fix(async (uow: any) => {
    for (const r of await uow.find("deliberations", {})) await uow.delete("deliberations", { id: r.id });
  });
  // A kit with four sides: the cap refuses the fourth draft's use.
  const { mkdtempSync, cpSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const kitDir = mkdtempSync(path.join(tmpdir(), "pla-i3-16-kit-"));
  cpSync(path.resolve(import.meta.dirname, "..", "kit", "deliberate"), path.join(kitDir, "deliberate"), { recursive: true });
  const sides = JSON.parse(readFileSync(path.join(kitDir, "deliberate", "sides.json"), "utf8"));
  sides.sides.cheapest = { title: "The cheapest way", lens: "Look for the cheapest way." };
  writeFileSync(path.join(kitDir, "deliberate", "sides.json"), JSON.stringify(sides));
  const before = f.calls.length;
  await assert.rejects(
    requestUse(db, { project: "micasa", key, question: "¿Cómo?", sides: ["safest", "simplest", "easiest_to_undo", "cheapest"] }, ownerWho, ownerCtx, { env: { ...process.env, PLANIA_KIT_DIR: kitDir } }),
    (e: Json) => e.code === "DELIBERATE_CAP" && e.detail.cap === "runs_per_use" && e.detail.limit === 5 && e.detail.asked === 6,
  );
  assert.equal((await uses()).length, 0, "nothing queued");
  assert.equal(f.calls.length, before, "no run started");
  // PLA-284: no weekly cap. Five uses in one week all start, from the route and from a planner's tool alike.
  for (let i = 0; i < 4; i++) {
    const k = await ticket("Paso sin vuelta");
    const a = await requestUse(db, { project: "micasa", key: k, question: "¿Cómo?" }, ownerWho, ownerCtx);
    assert.equal(await runUse(db, a.id, { engine: f.engine as never }), "done");
  }
  const k = await ticket("Uno más");
  const fifth = await http("POST", `/api/projects/micasa/tasks/${k}/pensarlo`, { question: "¿Cómo?" });
  assert.notEqual(fifth.json.error, "DELIBERATE_CAP", fifth.text);
  assert.equal((await store.find("deliberations", { taskKey: k })).length, 1);
  const k2 = await ticket("Y otro más");
  const runId = await runRow("po-micasa", "product-owner", k2);
  const c = await mcpAs(runId);
  const viaTool = await callTool(c, "deliberate", { project: "micasa", key: k2, question: "¿Cómo?" });
  await c.close();
  assert.notEqual(viaTool.error, "DELIBERATE_CAP", JSON.stringify(viaTool));
  assert.equal((await store.find("deliberations", { taskKey: k2 })).length, 1);
  // A use that failed before any run (the company paused) does not count.
  await store.fix(async (uow: any) => {
    for (const r of await uow.find("deliberations", {})) await uow.delete("deliberations", { id: r.id });
    await uow.update("runnerSettings", { id: 1 }, { companyPaused: true });
  });
  const runsBefore = f.calls.length;
  const held = await requestUse(db, { project: "micasa", key: k, question: "¿Cómo?" }, ownerWho, ownerCtx);
  assert.equal(await runUse(db, held.id, { engine: f.engine as never }), "failed");
  assert.equal((await store.get("deliberations", { id: held.id }))!.reason, "held");
  assert.equal(f.calls.length, runsBefore, "a held use starts no run");
});

test("I3-16: one use at a time per ticket, until the owner answers its question", async () => {
  const key = await ticket("Migrar pagos");
  const a = await requestUse(db, { project: "micasa", key, question: "¿Cómo?" }, ownerWho, ownerCtx);
  await assert.rejects(requestUse(db, { project: "micasa", key, question: "¿Otra vez?" }, ownerWho, ownerCtx), (e: Json) => e.code === "DELIBERATE_OPEN");
  assert.equal(await runUse(db, a.id, { engine: fakeEngine().engine as never }), "done");
  await assert.rejects(requestUse(db, { project: "micasa", key, question: "¿Otra vez?" }, ownerWho, ownerCtx), (e: Json) => e.code === "DELIBERATE_OPEN", "its question still waits");
  const d = (await store.get("deliberations", { id: a.id }))!;
  await answer(db, { project: "micasa", question_id: d.questionId!, answer: "Opción 1: Copia antes de mover" }, ownerCtx);
  const again = await requestUse(db, { project: "micasa", key, question: "¿Y ahora?" }, ownerWho, ownerCtx);
  assert.equal(again.status, "queued");
});

// ---- Check 4: only work at «Siempre», only the owner or a planner on its own ticket

test("I3-16 #4: a ticket whose work is lighter than «Siempre» is refused before anything is written", async () => {
  await setSettings({ asking: { levels: { research: "at_end", screen: "at_end" } } });
  const research = await ticket("Investigar proveedores", { work_type: "research" });
  await assert.rejects(requestUse(db, { project: "micasa", key: research, question: "¿Cuál?" }, ownerWho, ownerCtx), (e: Json) => e.code === "DELIBERATE_BELOW_ALWAYS" && e.detail.kind === "research" && e.detail.level === "at_end");
  const screen = await ticket("Botón nuevo", { files: ["src/components/Boton.tsx"], cambio: "se_ve" });
  const r = await http("POST", `/api/projects/micasa/tasks/${screen}/pensarlo`, { question: "¿Cómo?" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "DELIBERATE_BELOW_ALWAYS");
  assert.equal(r.json.level, "at_end");
  assert.equal((await uses()).length, 0, "nothing queued");
  // A screen change that also touches payments is a payments change: always «Siempre», whatever the screen's level.
  const pay = await ticket("Botón de pago", { files: ["src/components/PaymentForm.tsx"], cambio: "se_ve" });
  assert.equal((await requestUse(db, { project: "micasa", key: pay, question: "¿Cómo cobramos?" }, ownerWho, ownerCtx)).status, "queued");
  // The same screen ticket with nothing set is at «Siempre» again.
  await setSettings({ asking: undefined });
  assert.equal((await requestUse(db, { project: "micasa", key: screen, question: "¿Cómo?" }, ownerWho, ownerCtx)).status, "queued");
});

test("I3-16 #4: only the owner's screen, or a planner's run on its own ticket, may start a use", async () => {
  const key = await ticket("Borrar cuentas");
  const other = await ticket("Otro paso");
  const tries: [string, string | null][] = [
    ["an agent token", null],
    ["a worker's run", await runRow("taller-micasa", "taller", key)],
    ["a verifier's run", await runRow("qa-micasa", "qa", key)],
    ["the worker function", await runRow("po-micasa", "taller", key, { function: "worker" })],
    ["the tender", await runRow("po-micasa", "product-owner", key, { function: "tender" })],
    ["a planner on another ticket", await runRow("po-micasa", "product-owner", other)],
    ["a planner run that ended", await runRow("po-micasa", "product-owner", key, { status: "ok" })],
  ];
  for (const [who, runId] of tries) {
    const c = await mcpAs(runId);
    const res = await callTool(c, "deliberate", { project: "micasa", key, question: "¿Cómo?" });
    await c.close();
    assert.equal(res.isError, true, who);
    assert.equal(res.error, "DELIBERATE_FORBIDDEN", who);
  }
  assert.equal((await uses()).length, 0);
  // Without the screen's cookie the route is closed.
  const anon = await http("POST", `/api/projects/micasa/tasks/${key}/pensarlo`, { question: "¿Cómo?" }, { "Content-Type": "application/json" });
  assert.equal(anon.status, 401);
  // The planner function on its own ticket only queues the use; the answer is the owner's.
  const f = fakeEngine();
  setDeliberateDeps({ engine: f.engine as never });
  const c = await mcpAs(await runRow("po-micasa", "product-owner", key, { function: "planner" }));
  const res = await callTool(c, "deliberate", { project: "micasa", key, question: "¿Cómo borramos sin perder nada?", facts: ["Hay copias de cada noche."] });
  await c.close();
  assert.equal(res.isError, false, JSON.stringify(res));
  assert.equal(res.status, "queued");
  const d = await waitFor(res.id);
  assert.equal(d.via, "planner");
  assert.equal(d.status, "done");
  const q = (await store.get("questions", { id: d.questionId }))!;
  assert.equal(q.humanOnly, true);
  const c2 = await mcpAs(await runRow("po-micasa", "product-owner", key, { function: "planner" }));
  const ans = await callTool(c2, "answer", { project: "micasa", question_id: q.id, answer: q.options[0] });
  await c2.close();
  assert.equal(ans.error, "HUMAN_ONLY", "no agent answers for the owner");
});

// ---- PLA-I86-5: on this Mac (no El motor)

// A fake detached wrapper: the wrapper's args are [wrapper, runId, logPath, exitPath, "--", claude, ...]. It writes the
// given stream lines to the log; with exitAfter it also writes the exit file, else only a kill ends it.
function fakeWrapper(lines: string[], opts: { exitAfter?: boolean } = {}) {
  const killed: { pid: number; signal: string }[] = [];
  let exitPath = "";
  const spawnDetached = ((_cmd: string, args: string[]) => {
    const logPath = args[2]!;
    exitPath = args[3]!;
    writeFileSync(logPath, lines.map((l) => `${l}\n`).join(""));
    if (opts.exitAfter) writeFileSync(exitPath, JSON.stringify({ code: 0, signal: null }));
    return { pid: 424_242, unref: () => undefined, on: () => undefined };
  }) as never;
  const kill = (pid: number, signal: NodeJS.Signals) => {
    killed.push({ pid, signal });
    if (signal === "SIGINT") writeFileSync(exitPath, JSON.stringify({ code: null, signal: "SIGINT" }));
  };
  return { spawnDetached, kill, killed };
}
const assistant = (id: string) => JSON.stringify({ type: "assistant", message: { id, content: [{ type: "text", text: "pensando" }], usage: { input_tokens: 10, output_tokens: 5 } } });
const resultLine = (out: unknown) => JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 2, structured_output: out, modelUsage: { m: { inputTokens: 10, outputTokens: 5 } } });
const thinkEnv = () => ({ ...process.env, CLAUDE_CODE_BIN: "/fake/bin/claude" });

test("I86-5 check 2: a run past its turns budget is stopped through the wrapper's group, the use fails, no retry and no question", async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "pla-i86-5-turns-"));
  try {
    const w = fakeWrapper(["m1", "m2", "m3", "m4", "m5", "m6"].map(assistant));
    const think = claudeThink({ env: thinkEnv(), spawnDetached: w.spawnDetached, kill: w.kill as never, pollMs: 10, tmpDir: tmp });
    await assert.rejects(think({ step: "draft", label: "draft A", system: "s", prompt: "p", schema: { type: "object" } }), /draft A went past its 4 turns/);
    assert.deepEqual(w.killed[0], { pid: 424_242, signal: "SIGINT" }, "SIGINT to the wrapper's pid, from Plania's budget");

    // The same engine inside a use: it ends failed at the first draft, one run kept, nothing asked.
    const key = await ticket("Cobrar con tarjeta", { files: ["src/payments/charge.ts"] });
    const w2 = fakeWrapper(["a1", "a2", "a3", "a4", "a5", "a6"].map(assistant));
    const asked = await requestUse(db, { project: "micasa", key, question: FACTS.question }, ownerWho, ownerCtx);
    const status = await runUse(db, asked.id, { engine: claudeThink({ env: thinkEnv(), spawnDetached: w2.spawnDetached, kill: w2.kill as never, pollMs: 10, tmpDir: tmp }) });
    assert.equal(status, "failed");
    const d = (await store.get("deliberations", { id: asked.id }))!;
    assert.equal(d.reason, "draft_failed");
    const runs = await store.find("deliberationRuns", { deliberationId: d.id });
    assert.deepEqual(runs.map((r) => [r.label, r.ok]), [["draft A", false]], "one run, no second attempt, no further draft");
    assert.match(runs[0]!.error ?? "", /went past its 4 turns/);
    assert.equal((await store.find("questions", { taskId: d.taskId })).length, 0, "nothing reaches the owner");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("I86-5: within its budget a run through the wrapper answers, its folder is gone, and its settings carry the Mac wall", { skip: process.platform !== "darwin" && "the wall without El motor is the Mac's own" }, async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "pla-i86-5-ok-"));
  try {
    let settings: Json = {};
    const w = fakeWrapper([assistant("m1"), assistant("m2"), resultLine(DRAFTS[0])], { exitAfter: true });
    const spawnDetached = ((cmd: string, args: string[], o: Json) => {
      const at = args.indexOf("--settings");
      settings = JSON.parse(readFileSync(args[at + 1]!, "utf8"));
      return (w.spawnDetached as any)(cmd, args, o);
    }) as never;
    const out = await claudeThink({ env: thinkEnv(), spawnDetached, kill: w.kill as never, pollMs: 10, tmpDir: tmp })({ step: "draft", label: "draft A", system: "s", prompt: "p", schema: { type: "object" } });
    assert.deepEqual(out.output, DRAFTS[0]);
    assert.equal(w.killed.length, 0, "never stopped");
    assert.equal(settings.sandbox?.enabled, true);
    assert.equal(settings.sandbox?.failIfUnavailable, true);
    assert.deepEqual(settings.sandbox?.network?.allowedDomains, []);
    assert.ok((settings.permissions.deny as string[]).includes("Read"), "every tool denied");
    // PLA-I93-5: no scenarios folder any more; Plania's checkout is what the wall keeps.
    assert.ok((settings.sandbox?.filesystem?.denyRead as string[]).length === 1, "Plania's checkout denied to the shell");
    assert.ok((settings.permissions.deny as string[]).some((r) => r.startsWith("Read(") && r.endsWith("/**)")), "Plania's checkout denied to Read");
    assert.deepEqual(readdirSync(tmp), [], "the run's folder is gone");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("I86-5 check 1: the drafts run one after another; no two runs of a use overlap", async () => {
  const kit = sidesOf();
  const sides = kit.default.map((k) => kit.sides[k]!);
  const { engine } = fakeEngine();
  let live = 0;
  let most = 0;
  const slow = async (call: Call) => {
    live += 1;
    most = Math.max(most, live);
    await new Promise((r) => setTimeout(r, 15));
    try {
      return await engine(call);
    } finally {
      live -= 1;
    }
  };
  const out = await deliberate({ facts: FACTS, sides, language: "es" }, slow as never);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(most, 1, "one run at a time");
});

test("I86-5: no room in memory holds the use before its first run; it does not count against the week", async () => {
  const key = await ticket("Borrar los datos de un cliente", { files: ["src/clients/delete.ts"] });
  const f = fakeEngine();
  const asked = await requestUse(db, { project: "micasa", key, question: FACTS.question }, ownerWho, ownerCtx);
  const before = (await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`)).json.uses_this_week;
  const status = await runUse(db, asked.id, { engine: f.engine as never, machine: () => ({ freeMb: 10, freeDiskGb: 100 }) });
  assert.equal(status, "failed");
  const d = (await store.get("deliberations", { id: asked.id }))!;
  assert.deepEqual([d.reason, d.runs], ["held", 0]);
  assert.equal(f.calls.length, 0, "no run started");
  assert.equal((await store.find("deliberationRuns", { deliberationId: d.id })).length, 0);
  const view = (await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`)).json;
  assert.equal(view.uses_this_week, before - 1, "a use held before any run does not count");
});

test("I86-5: the GET says whether a use may start and why not; a Bearer alone gets 401, a Bearer with the cookie 403", async () => {
  // With nothing set every kind is at «Siempre»: research is put lighter for this one.
  await setSettings({ asking: { levels: { research: "at_end" } } });
  const light = await ticket("Cambiar un texto", { work_type: "research" });
  const lightView = await http("GET", `/api/projects/micasa/tasks/${light}/pensarlo`);
  assert.equal(lightView.status, 200, lightView.text);
  assert.deepEqual([lightView.json.allowed, lightView.json.why], [false, "below_always"]);
  await setSettings({ asking: undefined });
  const key = await ticket("Cobrar la reserva", { files: ["src/payments/charge.ts"] });
  const free = (await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`)).json;
  assert.deepEqual([free.allowed, free.why], [true, null]);
  await requestUse(db, { project: "micasa", key, question: "¿Cómo?" }, ownerWho, ownerCtx);
  const open = (await http("GET", `/api/projects/micasa/tasks/${key}/pensarlo`)).json;
  assert.deepEqual([open.allowed, open.why], [false, "open"]);
  // PLA-284: no weekly cap. Four more uses on other tickets this week and a fresh ticket still may start one.
  for (let i = 0; i < 4; i++) {
    const k = await ticket("Pagar", { files: ["src/payments/pay.ts"] });
    const a = await requestUse(db, { project: "micasa", key: k, question: "¿Cómo?" }, ownerWho, ownerCtx);
    await store.fix((uow: any) => uow.update("deliberations", { id: a.id }, { status: "failed", reason: "test", runs: 1 }));
  }
  const fresh = await ticket("Cobrar otra vez", { files: ["src/payments/charge.ts"] });
  const still = (await http("GET", `/api/projects/micasa/tasks/${fresh}/pensarlo`)).json;
  assert.deepEqual([still.allowed, still.why], [true, null]);
  assert.equal("uses_per_week" in still, false);
  // Bearer alone: the session check stops it. Bearer with a cookie: refused on the POST.
  const bearerOnly = await http("POST", `/api/projects/micasa/tasks/${key}/pensarlo`, { question: "¿Cómo?" }, { Authorization: "Bearer test-token", "Content-Type": "application/json" });
  assert.equal(bearerOnly.status, 401);
  const both = await http("POST", `/api/projects/micasa/tasks/${key}/pensarlo`, { question: "¿Cómo?" }, { ...jorge(), Authorization: "Bearer test-token" });
  assert.equal(both.status, 403);
});

// PLA-I32-4: Aceptar (Done, or merge a PR into sandbox), Pedir cambios and Responder on a thread message,
// from the screen only. Throwaway DB; gh is faked through releaseGh.run, so no real gh ever runs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const writes = await import("../src/mcp/writes.js");

type Db = ReturnType<typeof makeDb>["db"];
let store: TestStore;
let db: Db;
let closeDb: () => Promise<void>;
let client: Client;
let thread: string;
const realGh = releaseGh.run;

const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const act = (body: unknown, headers: Record<string, string> = jorge()) => app.request(`/api/threads/${thread}/actions`, { method: "POST", headers, body: JSON.stringify(body) });
type Message = { id: string; links: { kind: string; ref: string }[]; actions: string[]; action_state: { action: string; result: Record<string, unknown> } | null; question_id: string | null };
const messages = async () => ((await (await app.request(`/api/threads/${thread}`, { headers: jorge() })).json()) as { messages: Message[] }).messages;

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text);
  if (r.isError) return { __error: data.error as string, ...data };
  return data;
}

const PO = { agent: "po-micasa", session_id: "s-po" };

// A ticket of micasa put In review directly (the review path itself is tested elsewhere), and a PO message on it.
async function reviewTicket(title: string, workType: string, opts: { pr?: string; owner?: string } = {}): Promise<{ key: string; message: string }> {
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: workType, ...(opts.owner ? { owner_agent: opts.owner } : {}) } as never, { actor: PO })) as { key: string };
  const [row] = await store.fix((uow) => uow.update("tasks", { key: t.key }, { status: "In review", prUrl: opts.pr ?? null }));
  await store.fix((uow) => uow.update("checks", { taskId: row!.id }, { done: true, doneAt: uow.now }));
  const links = [{ kind: "ticket", ref: t.key, title }, ...(opts.pr ? [{ kind: "pr", ref: opts.pr, title: "PR" }] : [])];
  const out = await call("thread_post", { actor: PO, thread: "micasa", body: `${t.key} listo para revisar`, links });
  return { key: t.key, message: out.message.id };
}

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await store.fix((uow) => uow.update("projects", { slug: "micasa" }, { runsPaused: false }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db).connect(serverSide);
  client = new Client({ name: "i32-actions", version: "0" });
  await client.connect(clientSide);
  thread = ((await (await app.request("/api/threads/micasa", { headers: jorge() })).json()) as { id: string }).id;
});

after(async () => {
  releaseGh.run = realGh;
  await client?.close();
  await closeDb?.();
  await store?.end();
});

test("I32-4 #3: the action route is Jorge's screen only: Bearer 403 (even with the cookie), no cookie 401, bad body 400", async () => {
  const body = { message_id: "00000000-0000-4000-8000-000000000000", action: "aceptar" };
  assert.equal((await act(body, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 403);
  assert.equal((await act(body, { ...jorge(), Authorization: `Bearer ${TEST_BEARER}` })).status, 403);
  assert.equal((await act(body, { "Content-Type": "application/json" })).status, 401);
  assert.equal((await act({ ...body, action: "borrar" })).status, 400);
  const missing = await act(body);
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { error: string }).error, "MESSAGE_NOT_FOUND");
});

test("I32-4: aceptar with an open check is refused with the reason and changes nothing", async () => {
  const { key, message } = await reviewTicket("Doc con check abierto", "ops");
  const { id: taskId } = (await store.get("tasks", { key }))!;
  await store.fix((uow) => uow.update("checks", { taskId }, { done: false, doneAt: null }));
  const res = await act({ message_id: message, action: "aceptar" });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: string }).error, "CHECKS_OPEN");
  assert.equal((await store.get("tasks", { key }))!.status, "In review");
  assert.equal((await messages()).find((m) => m.id === message)!.action_state, null);
});

test("I32-4 #1: aceptar on a doc's ticket moves it to Done; the message keeps the action and loses its buttons", async () => {
  const { key, message } = await reviewTicket("Doc de precios", "ops");
  assert.deepEqual((await messages()).find((m) => m.id === message)!.actions, ["aceptar", "cambios"]);
  const res = await act({ message_id: message, action: "aceptar" });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as { ok: boolean; action_state: { action: string; result: Record<string, unknown> } };
  assert.equal(out.ok, true);
  assert.deepEqual([out.action_state.action, out.action_state.result], ["aceptar", { ticket: key, status: "Done" }]);
  assert.equal((await store.get("tasks", { key }))!.status, "Done");
  const m = (await messages()).find((x) => x.id === message)!;
  assert.deepEqual(m.actions, []);
  assert.equal(m.action_state!.action, "aceptar");
  const again = await act({ message_id: message, action: "aceptar" });
  assert.equal(again.status, 409);
  assert.equal(((await again.json()) as { error: string }).error, "ALREADY_ACTED");
});

test("I32-4 #1: aceptar on a PR merges it into sandbox with gh pr merge --merge and stores the sha; a PR into main is refused", async () => {
  const calls: string[][] = [];
  const views: Record<string, string> = { "9": "sandbox", "10": "main" };
  releaseGh.run = async (args) => {
    calls.push(args);
    const n = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) {
      return { ok: true, stdout: JSON.stringify({ baseRefName: views[n], state: "OPEN", headRefOid: "f".repeat(40), url: `https://github.com/example/micasa/pull/${n}` }), stderr: "" };
    }
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${n}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  const good = await reviewTicket("Página de precios", "code", { pr: "https://github.com/example/micasa/pull/9" });
  assert.deepEqual((await messages()).find((m) => m.id === good.message)!.actions, ["fusionar", "cambios"]);
  const res = await act({ message_id: good.message, action: "fusionar" });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as { action_state: { result: Record<string, unknown> } };
  assert.deepEqual(out.action_state.result, { merged: true, pr: "https://github.com/example/micasa/pull/9", base: "sandbox", sha: "a".repeat(40), ticket: good.key });
  const merge = calls.find((a) => a[1] === "merge")!;
  assert.deepEqual(merge, ["pr", "merge", "9", "--repo", "example/micasa", "--merge", "--match-head-commit", "f".repeat(40)]);
  const ev = (await store.get("events", { type: "pr.merged", taskKey: good.key }))!.payload;
  assert.deepEqual([ev.number, ev.base, ev.merge_sha, ev.by], [9, "sandbox", "a".repeat(40), "screen"]);
  // PLA-82 (F-31): the step is Merged at once, not ~40 s later when the poller sees it.
  assert.equal((await store.get("tasks", { key: good.key }))!.status, "Merged");

  calls.length = 0;
  const bad = await reviewTicket("Atajo a main", "code", { pr: "https://github.com/example/micasa/pull/10" });
  const refused = await act({ message_id: bad.message, action: "aceptar" });
  assert.equal(refused.status, 409);
  const body = (await refused.json()) as { error: string; base: string };
  assert.deepEqual([body.error, body.base], ["BASE_NOT_SANDBOX", "main"]);
  assert.equal(calls.some((a) => a[1] === "merge"), false, "nothing merged");
  assert.equal((await messages()).find((m) => m.id === bad.message)!.action_state, null);

  // gh failing (no token, no access) is a 409 with the step, and nothing is recorded.
  releaseGh.run = async () => ({ ok: false, stdout: "", stderr: "HTTP 403" });
  const failed = await act({ message_id: bad.message, action: "aceptar" });
  assert.equal(failed.status, 409);
  assert.equal(((await failed.json()) as { error: string }).error, "MERGE_FAILED");
});

// PLA-I68-3: Camino's rule for the branch (required checks) holds in Aceptar too, and a squash chosen there is used.
test("I68-3: aceptar refuses while the branch's Despliegue rule names a check that is not green; squash once chosen in Despliegue", async () => {
  const p = await store.projectId("micasa");
  const config = { rules: { sandbox: { on: true, pr: true, nodel: true, agents: false } }, required_checks: { sandbox: ["check"] }, merge: { squash: true } } as never;
  await store.fix(async (uow) => {
    if (await uow.get("camino", { projectId: p })) await uow.update("camino", { projectId: p }, { config });
    else await uow.insert("camino", { projectId: p, config });
  });
  let conclusion = "FAILURE";
  const calls: string[][] = [];
  releaseGh.run = async (args) => {
    calls.push(args);
    const n = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: "f".repeat(40), url: `https://github.com/example/micasa/pull/${n}` }), stderr: "" };
    if (args[1] === "view" && args.includes("statusCheckRollup")) return { ok: true, stdout: JSON.stringify({ statusCheckRollup: [{ name: "check", conclusion }] }), stderr: "" };
    if (args[1] === "view" && args.includes("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: "MERGEABLE" }), stderr: "" };
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "c".repeat(40) }, url: `https://github.com/example/micasa/pull/${n}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  const t = await reviewTicket("Con regla", "code", { pr: "https://github.com/example/micasa/pull/31" });
  const refused = await act({ message_id: t.message, action: "fusionar" });
  assert.equal(refused.status, 409);
  const body = (await refused.json()) as { error: string; checks: string[] };
  assert.deepEqual([body.error, body.checks], ["CAMINO_RULE_BLOCKS", ["check"]]);
  assert.equal(calls.some((a) => a[1] === "merge"), false);
  conclusion = "SUCCESS";
  const res = await act({ message_id: t.message, action: "fusionar" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.ok(calls.find((a) => a[1] === "merge")!.includes("--squash"));
  await store.fix((uow) => uow.delete("camino", { projectId: p }));
});

test("a PR already merged into sandbox (another card, or GitHub) is the accept itself, not an error; closed unmerged is refused in words", async () => {
  let state = "MERGED";
  const calls: string[][] = [];
  releaseGh.run = async (args) => {
    calls.push(args);
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state, headRefOid: "f".repeat(40), url: "https://github.com/example/micasa/pull/11" }), stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "b".repeat(40) }, url: "https://github.com/example/micasa/pull/11" }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  const t = await reviewTicket("Aviso de privacidad", "code", { pr: "https://github.com/example/micasa/pull/11" });
  const res = await act({ message_id: t.message, action: "fusionar" });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as { action_state: { result: Record<string, unknown> } };
  assert.deepEqual(out.action_state.result, { merged: true, already: true, pr: "https://github.com/example/micasa/pull/11", base: "sandbox", sha: "b".repeat(40), ticket: t.key });
  assert.equal(calls.some((a) => a[1] === "merge"), false, "nothing merged again");
  assert.equal(await store.count("events", { type: "pr.merged", taskKey: t.key }), 0, "no second pr.merged");

  state = "CLOSED";
  const other = await reviewTicket("Cerrado sin fusionar", "code", { pr: "https://github.com/example/micasa/pull/11" });
  const closed = (await (await act({ message_id: other.message, action: "fusionar" })).json()) as { error: string; hint: string };
  assert.equal(closed.error, "PR_NOT_OPEN");
  assert.match(closed.hint, /cerrado sin fusionar/);
});

test("I32-4 #2: cambios sends the ticket back to Ready with the text as a note and queues its owner's wake", async () => {
  await store.fix((uow) => uow.delete("agentRuns", {}));
  const { key, message } = await reviewTicket("Plan de lanzamiento", "ops", { owner: "po-micasa" });
  const empty = await act({ message_id: message, action: "cambios" });
  assert.equal(empty.status, 409);
  assert.equal(((await empty.json()) as { error: string }).error, "TEXT_REQUIRED");
  const res = await act({ message_id: message, action: "cambios", text: "Agrega una fecha por fase" });
  assert.equal(res.status, 200);
  assert.equal((await store.get("tasks", { key }))!.status, "Ready");
  const [note] = await store.find("events", { taskKey: key, type: "note" }, { orderBy: [{ column: "id", desc: true }], limit: 1 });
  assert.match(JSON.stringify(note?.payload ?? {}), /Agrega una fecha por fase/);
  const slugs = new Map((await store.find("agents")).map((a) => [a.id, a.slug]));
  const runs = (await store.find("agentRuns")).filter((r) => slugs.has(r.agentId)).map((r) => ({ slug: slugs.get(r.agentId), status: r.status, task_key: r.taskKey }));
  assert.deepEqual(runs, [{ slug: "po-micasa", status: "queued", task_key: key }]);
});

test("I32-4 #2: a runner's question lands in the thread with Responder; responder answers it", async () => {
  const po = (await store.get("agents", { slug: "po-micasa" }))!.id;
  const micasa = await store.projectId("micasa");
  const run = (await store.fix((uow) => uow.insert("agentRuns", { agentId: po, projectId: micasa, role: "product-owner", status: "ok", startedAt: uow.now }))).id;
  const t = (await writes.createTask(db, { project: "micasa", title: "Nombre del plan", scope: "s", checks: ["c"], work_type: "ops" } as never, { actor: PO })) as { key: string };
  const asked = await call("ask", { actor: { agent: "po-micasa", session_id: `run-${run.slice(0, 8)}` }, project: "micasa", key: t.key, question: "¿Plan Básico o Plan Inicial?" });
  assert.ok(asked.question_id, JSON.stringify(asked));
  const m = (await messages()).find((x) => x.question_id === asked.question_id)!;
  assert.deepEqual(m.actions, ["responder"]);
  assert.ok(m.links.some((l) => l.kind === "question" && l.ref === asked.question_id));

  const res = await act({ message_id: m.id, action: "responder", text: "Plan Inicial" });
  assert.equal(res.status, 200);
  const q = (await store.get("questions", { id: asked.question_id }))!;
  assert.equal(q.answer, "Plan Inicial");
  assert.ok(q.answeredAt);
  assert.deepEqual((await messages()).find((x) => x.id === m.id)!.actions, []);
});

// The Taller that works micasa's steps: its own team's, else a company-level one.
async function micasaTaller(): Promise<string> {
  const micasa = await store.projectId("micasa");
  const tallers = (await store.find("agents", { roleTemplate: "taller" })).filter((a) => a.projectId === micasa || a.projectId === null);
  return (tallers.find((a) => a.projectId === micasa) ?? tallers[0]!).slug;
}
// Every run gone (their lock rows with them: the store has no foreign key to cascade).
const clearRuns = () =>
  store.fix(async (uow) => {
    await uow.delete("runLocks", {});
    await uow.delete("agentRuns", {});
  });
const runsOf = async (slug: string, key: string) => {
  const agent = await store.get("agents", { slug });
  return agent ? store.find("agentRuns", { agentId: agent.id, taskKey: key }) : [];
};

test("PLA-108: a PR that conflicts with sandbox is not merged; the delivery goes back to its Taller with the instruction and the owner is told in words", async () => {
  const taller = await micasaTaller();
  const calls: string[][] = [];
  releaseGh.run = async (args) => {
    calls.push(args);
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: "f".repeat(40), url: "https://github.com/example/micasa/pull/12" }), stderr: "" };
    if (args[1] === "view" && args.includes("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: "CONFLICTING" }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  await clearRuns();
  const t = await reviewTicket("Mover una cita", "code", { pr: "https://github.com/example/micasa/pull/12", owner: taller });
  const res = await act({ message_id: t.message, action: "fusionar" });
  assert.equal(res.status, 409);
  const body = (await res.json()) as { error: string; hint: string };
  assert.equal(body.error, "MERGE_CONFLICT");
  assert.match(body.hint, /volvió a Taller/);
  assert.equal(calls.some((a) => a[1] === "merge"), false, "nothing merged");
  assert.equal((await store.get("tasks", { key: t.key }))!.status, "Ready");
  const latest = async (type: string) => (await store.find("events", { type, taskKey: t.key }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0];
  const noteEvent = (await latest("note"))!;
  assert.match(noteEvent.payload.text as string, /choca con la rama de trabajo/);
  // PLA-I82-27 (guided test 4): Plania wrote the note and the move, not the owner.
  assert.equal((noteEvent.actor as { agent?: string }).agent, "plania");
  const moved = await latest("task.status");
  assert.equal((moved?.actor as { agent?: string } | undefined)?.agent, "plania");
  // The delivery's card stays, closed with why it went back (as QA's returns are), not silently gone.
  const m = (await messages()).find((x) => x.id === t.message)!;
  assert.equal(m.action_state?.action, "cambios");
  assert.equal(m.action_state?.result.conflict, true);
  assert.equal(m.action_state?.result.by, "plania");
  const run = await runsOf(taller, t.key);
  assert.equal(run.length, 1, "one run for Taller");
  assert.match(run[0]!.reason ?? "", /Merge origin\/sandbox into the branch/);
  // The screen's words for it.
  // PLA-I2-10: Compañía's thread words moved to lib/compania-words.ts.
  for (const f of ["../ui/src/lib/acts-words.ts", "../ui/src/lib/compania-words.ts"]) {
    assert.match(await readFile(new URL(f, import.meta.url), "utf8"), /MERGE_CONFLICT: "Choca con lo último que aceptaste/);
  }
});

test("PLA-108: mergeable UNKNOWN, then gh merge says «not mergeable»: the same conflict, back to Taller", async () => {
  const taller = await micasaTaller();
  releaseGh.run = async (args) => {
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: "f".repeat(40), url: "https://github.com/example/micasa/pull/13" }), stderr: "" };
    if (args[1] === "view" && args.includes("mergeable")) return { ok: true, stdout: JSON.stringify({ mergeable: "UNKNOWN" }), stderr: "" };
    if (args[1] === "merge") return { ok: false, stdout: "", stderr: "X Pull request example/micasa#13 is not mergeable: the merge commit cannot be cleanly created." };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
  await clearRuns();
  const t = await reviewTicket("Cancelar una cita", "code", { pr: "https://github.com/example/micasa/pull/13", owner: taller });
  const res = await act({ message_id: t.message, action: "fusionar" });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { error: string }).error, "MERGE_CONFLICT");
  assert.equal((await store.get("tasks", { key: t.key }))!.status, "Ready");
  assert.equal((await runsOf(taller, t.key)).length, 1);
});

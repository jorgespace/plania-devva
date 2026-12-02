// PLA-197: «Descartar» on a Te toca proposal or question closes it without answering it.
// 1. A PO proposal: the card is acted (action_state descartar); nothing is posted as the owner, no ticket is made,
//    no run is queued, and acting twice is 409 ALREADY_ACTED.
// 2. A question: it closes as dismissed (never read as a choice), nobody wakes, and a ticket that would go back to
//    Ready parks in Backlog instead of staying in Needs owner.
// 3. Only the screen dismisses: the stored text from an agent, the flag from an agent, and the route with the
//    agents' Bearer are all refused.
// 4. The PO does not propose again: its idle-ideas wake waits four weeks after a dismissal, and its kit says a
//    dismissed proposal is not a choice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const writes = await import("../src/mcp/writes.js");
const { ask, answer, DISMISSED_ANSWER } = await import("../src/mcp/questions.js");
const { resolveThread } = await import("../src/runner/threads.js");
const { decisionsRead } = await import("../src/api/company-decisions.js");
const asistente = await import("../src/runner/asistente.js");
const { webCtx } = await import("../src/mcp/tx.js");

type Json = Record<string, any>;
const SLUG = "tienda-descarte";
const PO = "po-tienda-descarte";
const A = { actor: { agent: PO, session_id: "s-pla-197", machine: "ci" } };
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;

const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const decide = (id: string, body: Json, headers: Record<string, string> = jorge()) =>
  app.request(`/api/company/decisions/${encodeURIComponent(id)}`, { method: "POST", headers, body: JSON.stringify(body) });
const runs = () => ts.count("agentRuns");
const ownerPosts = () => ts.count("threadMessages", { authorRole: "owner" });
const tickets = () => ts.count("tasks", { kind: "ticket" });
const status = async (key: string) => (await ts.get("tasks", { key }))!.status;
const clearRuns = () => ts.fix((u) => u.delete("agentRuns", {}));

async function poProposal(title: string): Promise<string> {
  const { thread } = await resolveThread(db, SLUG);
  const body = `${title}\n\n1. Agenda en línea\n2. Recordatorios por correo (recomiendo esta)\n3. Panel de ventas`;
  const m = await ts.fix((u) => u.insert("threadMessages", { threadId: thread.id, authorAgent: PO, authorRole: "product-owner", body, links: [] }));
  return `m-${m.id}`;
}

async function askedTicket(title: string, options: string[]): Promise<{ key: string; qid: string }> {
  const t = (await writes.createTask(db, { project: SLUG, title, scope: "s", checks: ["c"], status: "Ready", owner_agent: PO } as never, A)) as { key: string };
  await ask(db, { project: SLUG, key: t.key, question: `¿Cómo sigue ${title}?`, options }, A);
  const qid = (await ts.get("questions", { taskId: (await ts.get("tasks", { key: t.key }))!.id }))!.id;
  return { key: t.key, qid };
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await ts.fix(async (u) => {
    await u.update("projects", {}, { runsPaused: true });
    const pid = (await u.insert("projects", { slug: SLUG, title: "Tienda", keyPrefix: "TDS", runsPaused: false })).id;
    await u.insert("agents", { slug: PO, name: "PO", role: "product-owner", kind: "bot", adapter: "claude_code", projectId: pid, roleTemplate: "product-owner" });
    await u.insert("goals", { projectId: pid, title: "Vender más", why: "Crecer" });
  });
});
beforeEach(async () => {
  await clearRuns();
});
after(async () => {
  await closeDb();
});

describe("PLA-197 #1: Descartar on a PO proposal", () => {
  test("the card offers it, and using it posts nothing, makes nothing and wakes nobody", async () => {
    const id = await poProposal("¿Qué idea sigue para la tienda?");
    const row = (await decisionsRead(db)).find((d) => d.id === id)!;
    assert.equal(row.kind, "proposal");
    assert.ok(row.actions.includes("descartar"), `actions: ${row.actions.join(", ")}`);

    const [posts, made] = [await ownerPosts(), await tickets()];
    const res = await decide(id, { action: "descartar" });
    assert.equal(res.status, 200, await res.clone().text());
    const out = (await res.json()) as Json;
    assert.equal(out.state.action, "descartar");
    assert.equal(out.decision?.state?.action, "descartar");
    assert.deepEqual(out.decision?.actions, []);

    assert.equal(await ownerPosts(), posts, "nothing posted as the owner");
    assert.equal(await tickets(), made, "no ticket made");
    assert.equal(await runs(), 0, "no run queued");
    const stored = (await ts.get("threadMessages", { id: id.slice(2) }))!.actionState!;
    assert.equal(stored.action, "descartar");
    assert.equal(await ts.count("events", { type: "proposal.dismissed" }), 1);
  });

  test("acting twice is 409 ALREADY_ACTED", async () => {
    const id = await poProposal("Otra propuesta");
    assert.equal((await decide(id, { action: "descartar" })).status, 200);
    const again = await decide(id, { action: "descartar" });
    assert.equal(again.status, 409);
    assert.equal(((await again.json()) as Json).error, "ALREADY_ACTED");
  });
});

describe("PLA-197 #2: Descartar on a question", () => {
  test("closes it as dismissed, wakes nobody, and parks its ticket in Backlog", async () => {
    const { key, qid } = await askedTicket("Envíos", ["Gratis", "Con costo"]);
    assert.equal(await status(key), "Needs owner");
    await clearRuns();
    const id = `q-${qid}`;
    const row = (await decisionsRead(db)).find((d) => d.id === id)!;
    assert.deepEqual(row.actions, ["elegir", "responder", "descartar"]);

    const res = await decide(id, { action: "descartar" });
    assert.equal(res.status, 200, await res.clone().text());
    const q = (await ts.get("questions", { id: qid }))!;
    assert.ok(q.answeredAt);
    assert.equal(q.answer, DISMISSED_ANSWER);
    assert.ok(!["Gratis", "Con costo"].includes(q.answer!), "never one of the options");
    assert.equal(await status(key), "Backlog");
    assert.equal(await runs(), 0, "nobody woken");
    const ev = (await ts.find("events", { type: "question.answered" }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0]!.payload as Json;
    assert.equal(ev.dismissed, true);
    const acted = (await decisionsRead(db)).find((d) => d.id === id)!;
    assert.equal(acted.state?.action, "descartar", "reads as dismissed, not answered");
    assert.equal((await decide(id, { action: "descartar" })).status, 409);
  });

  test("a plain answer still wakes the asker (the dismissal is the only quiet close)", async () => {
    const { qid } = await askedTicket("Pagos", ["Tarjeta", "Efectivo"]);
    await clearRuns();
    assert.equal((await decide(`q-${qid}`, { action: "elegir", option: 1 })).status, 200);
    assert.ok((await runs()) > 0, "the asker wakes on a real answer");
  });
});

describe("PLA-197 #3: only the owner's screen dismisses", () => {
  test("an agent can neither store the dismissal text nor pass the flag, and the route refuses the Bearer", async () => {
    const { qid } = await askedTicket("Inventario", ["Sí", "No"]);
    await assert.rejects(answer(db, { project: SLUG, question_id: qid, answer: DISMISSED_ANSWER }, A), /INVALID_QUESTION/);
    await assert.rejects(answer(db, { project: SLUG, question_id: qid, answer: DISMISSED_ANSWER, dismissed: true }, A), /HUMAN_ONLY/);
    await assert.rejects(answer(db, { project: SLUG, question_id: qid, answer: "Sí", dismissed: true }, webCtx), /INVALID_QUESTION/);
    const bearer = await decide(`q-${qid}`, { action: "descartar" }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" });
    assert.ok([401, 403].includes(bearer.status), `Bearer got ${bearer.status}`);
    assert.equal((await ts.get("questions", { id: qid }))!.answeredAt, null);
  });

  test("no MCP tool takes the dismissed flag", () => {
    const register = readFileSync(new URL("../src/mcp/register.ts", import.meta.url), "utf8");
    assert.doesNotMatch(register, /dismissed/);
  });
});

describe("PLA-197 #4: the PO does not propose the same thing again", () => {
  test("the idle-ideas wake waits four weeks after a dismissal", async () => {
    // Nothing of the PO's own is open, so only the dismissal can hold the wake.
    await ts.fix(async (u) => u.update("tasks", { projectId: (await u.get("projects", { slug: SLUG }))!.id }, { status: "Done" }));
    const env = { PLANIA_EVENT_WAKES: "1" } as NodeJS.ProcessEnv;
    const now = Date.now();
    assert.equal(await asistente.idleProposals(db, env, new Date(now)), 0, "held right after the dismissal");
    assert.equal(await asistente.idleProposals(db, env, new Date(now + 3 * 7 * 24 * 3_600_000)), 0, "still held at three weeks");
    assert.equal(await asistente.idleProposals(db, env, new Date(now + asistente.DISMISS_QUIET_MS + 3_600_000)), 1, "back after four weeks");
  });

  test("the PO's kit reads a dismissed proposal as no choice", () => {
    const kit = readFileSync(new URL("../kit/roles/product-owner.md", import.meta.url), "utf8");
    assert.match(kit, /`action_state` is `descartar`/);
    assert.match(kit, /Do not offer those options or ask it again unless something has changed/);
  });
});

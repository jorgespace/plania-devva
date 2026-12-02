// PLA-207: a project with no deploy service releases by branch. Its merged steps wait for the owner's Publicar (or, with
// no publish step, for the release rule), never for a deploy: the watchdog no longer asks the owner to «connect the
// service that publishes». Steps that wrong card already pulled into Needs owner go back to Merged and are released.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { ask } = await import("../src/mcp/questions.js");
const { SYSTEM_ACTOR } = await import("../src/mcp/tx.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { sweepTurns, resetTurnWatchForTests } = await import("../src/jobs/turns.js");
const { releaseMerged, WITHDRAWN_DEPLOY_CARD } = await import("../src/jobs/github.js");

const A = { actor: { agent: "test-agent", session_id: "s-207" } };
const ON = { PLANIA_JOBS: "1" } as NodeJS.ProcessEnv;
const MIN = 60_000;
const REPO = "Jorg3L3on/micasa";
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";
let prNo = 100;

const settings = (patch: Record<string, unknown>) =>
  ts.fix(async (u) => {
    const { vercel: _v, release: _r, release_on: _o, ...rest } = ((await u.get("projects", { id: pid }))!.settings ?? {}) as Record<string, unknown>;
    await u.update("projects", { id: pid }, { settings: { ...rest, ...patch } as never });
  });
const minutesBefore = (m: number) => new Date(Date.now() - m * MIN);
const PUBLISH = { github: { repo: REPO }, release: { from: "sandbox", into: "main", env: "prod", mode: "merge" } };
const TRUNK = { github: { repo: REPO } };

// A step whose PR merged (merge commit c × 40) into the integration branch `minutesAgo` minutes ago.
async function mergedStep(title: string, c: string, minutesAgo: number): Promise<string> {
  const { key } = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready" } as never, A)) as { key: string };
  const n = ++prNo;
  await ts.fix(async (u) => {
    const t = (await u.get("tasks", { key }))!;
    const url = `https://github.com/${REPO}/pull/${n}`;
    await u.insert("pullRequests", { projectId: pid, repo: REPO, number: n, url, title: key, taskId: t.id, state: "merged", mergedAt: minutesBefore(minutesAgo), mergeSha: c.repeat(40), baseBranch: "sandbox" });
    await u.update("tasks", { key }, { status: "Merged", prUrl: url, statusChangedAt: minutesBefore(minutesAgo) });
  });
  return key;
}
const turnOfKey = async (key: string, now = new Date()) => (await projectEtapas(db, await findProject(db, "micasa"), now)).byTicket.get(key)!.turn;
const status = async (key: string) => (await ts.get("tasks", { key }))!.status;
const openQuestions = async (key: string) => (await ts.find("questions", { taskId: (await ts.get("tasks", { key }))!.id, answeredAt: null })).map((q) => q.question);
async function sweepFor(minutes: number) {
  const t0 = Date.now();
  for (let m = 0; m <= minutes; m += 3) await sweepTurns(db, new Date(t0 + m * MIN), ON);
}

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await ts.fix((u) => u.update("projects", {}, { runsPaused: true }));
  pid = await ts.projectId("micasa");
  await ts.fix((u) => u.update("projects", { id: pid }, { runsPaused: false }));
});

beforeEach(async () => {
  resetTurnWatchForTests();
  await ts.fix(async (u) => {
    await u.delete("questions", {});
    await u.delete("envStates", { projectId: pid });
    await u.delete("pollState", { projectId: pid, source: "deploy" });
    await u.delete("branches", { projectId: pid, name: "main" });
    await u.update("tasks", { projectId: pid, kind: "ticket" }, { status: "Won't do" });
  });
});

after(async () => {
  await closeDb?.();
});

test("a merged step of a project that publishes by branch waits for the owner's Publicar, and the watchdog raises no card", async () => {
  await settings(PUBLISH);
  const key = await mergedStep("Paso integrado hace dos horas", "a", 120);
  assert.deepEqual(await turnOfKey(key), { turn: "owner", card: "publish", detail: null });
  await sweepFor(9);
  assert.deepEqual(await openQuestions(key), []);
  assert.equal(await status(key), "Merged");
});

test("with no publish step (trunk), a merged step waits for the release rule, not for a deploy", async () => {
  await settings(TRUNK);
  const key = await mergedStep("Paso en main", "b", 10);
  const t = await turnOfKey(key);
  assert.equal(t?.turn, "outside");
  assert.equal(t?.turn === "outside" && t.on, "close");
  // Past the wait the card says it waits on something outside, never «conecta … Despliegue».
  await ts.fix((u) => u.update("tasks", { key }, { statusChangedAt: minutesBefore(180) }));
  await sweepFor(6);
  const asked = await openQuestions(key);
  assert.equal(asked.length, 1);
  assert.ok(!asked[0]!.includes("Despliegue"), asked[0]!);
});

test("a project whose release env runs a deploy still waits for it, and still says no deploy was seen", async () => {
  await settings(PUBLISH);
  await ts.fix((u) => u.insert("envStates", { projectId: pid, env: "prod", commit: "f".repeat(40), by: { agent: "t", session_id: "s" } as never }));
  const key = await mergedStep("Paso que espera el despliegue", "c", 10);
  const t = await turnOfKey(key);
  assert.equal(t?.turn === "outside" && t.on, "deploy");
  await ts.fix((u) => u.update("tasks", { key }, { statusChangedAt: minutesBefore(180) }));
  await sweepFor(6);
  const asked = await openQuestions(key);
  assert.equal(asked.length, 1);
  assert.ok(asked[0]!.includes("ningún despliegue"), asked[0]!);
});

test("steps a wrong «no deploy» card left in Needs owner go back to Merged and are released once the branch has them", async () => {
  await settings(PUBLISH);
  const wrong = await mergedStep("Publicado, con la tarjeta equivocada", "d", 300);
  const mixed = await mergedStep("Con otra pregunta del dueño", "e", 300);
  const notYet = await mergedStep("Aún no publicado", "9", 300);
  for (const k of [wrong, mixed, notYet]) await ask(db, { project: "micasa", key: k, question: "Nadie mueve…: espera publicarse y Plania no ve ningún despliegue", human_only: true }, { actor: SYSTEM_ACTOR, tool: "turn.watchdog" });
  await ask(db, { project: "micasa", key: mixed, question: "¿Lo dejo así?" }, A);
  for (const k of [wrong, mixed, notYet]) assert.equal(await status(k), "Needs owner");

  // Publicar landed the first two on main; the third merge is not there.
  await ts.fix((u) => u.insert("branches", { projectId: pid, name: "main", headSha: "d".repeat(40) }));
  const p = await findProject(db, "micasa");
  const contains = async (merge: string) => merge.startsWith("d") || merge.startsWith("e");
  await releaseMerged(db, p, contains);

  assert.equal(await status(wrong), "Released");
  assert.deepEqual(await openQuestions(wrong), []);
  const answered = (await ts.get("questions", { taskId: (await ts.get("tasks", { key: wrong }))!.id }))!.answer;
  assert.equal(answered, WITHDRAWN_DEPLOY_CARD);
  // A person's question keeps the step with the owner.
  assert.equal(await status(mixed), "Needs owner");
  assert.equal((await openQuestions(mixed)).length, 2);
  // Withdrawn but not on main yet: back to Merged, where it waits for Publicar.
  assert.equal(await status(notYet), "Merged");
  assert.deepEqual(await turnOfKey(notYet), { turn: "owner", card: "publish", detail: null });
});

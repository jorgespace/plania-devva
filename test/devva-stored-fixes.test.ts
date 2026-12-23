// Upstream's 0105 and 0111 as data steps (src/store/stored-fixes.ts): what they change, what they leave, twice over.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { oldStills, sameCommitMark } = await import("../src/store/stored-fixes.js");
let store: TestStore;
let projectId: string;
before(async () => {
  store = await resetTestStore();
  projectId = await store.projectId("micasa");
});
after(() => store.end());

const SHORT = "aaaaaaa";
const whole = "c".repeat(40);
let n = 0;
async function step(ranges: [string, string][], reach: [string, string[]][]): Promise<string> {
  const key = `MIC-${++n}`;
  await store.fix(async (uow) => {
    const t = await uow.insert("tasks", { projectId, kind: "ticket", key, title: key, status: "In review", seVe: false, cambio: "no_se_ve" });
    const event = (type: string, payload: Record<string, unknown>) => uow.insert("events", { projectId, taskId: t.id, taskKey: key, type, actor: { agent: "t", session_id: "s" }, payload });
    for (const [from, to] of ranges) await event("step.commits", { from, to, branch: "b" });
    for (const [real, files] of reach) await event("step.reach", { real, files });
  });
  return key;
}
const mark = async (key: string) => {
  const t = (await store.get("tasks", { key }))!;
  return [t.cambio, t.seVe];
};

test("PLA-377: a step delivered twice at one commit gets its mark back; one that really shows nothing keeps it", async () => {
  const lost = await step([[SHORT, "ccccccc"], ["ccccccc", whole]], [["se_ve", ["components/boton.tsx"]], ["no_se_ve", []]]);
  const internal = await step([[SHORT, whole]], [["no_se_ve", ["lib/impuestos.ts"]]]);
  const reworked = await step([[SHORT, "ddddddd"], ["ddddddd", whole]], [["se_ve", ["components/boton.tsx"]], ["no_se_ve", ["lib/impuestos.ts"]]]);
  assert.deepEqual(await store.fix(sameCommitMark), [lost]);
  assert.deepEqual(await store.fix(sameCommitMark), []);
  assert.deepEqual(await mark(lost), ["se_ve", true]);
  assert.deepEqual(await mark(internal), ["no_se_ve", false]);
  assert.deepEqual(await mark(reworked), ["no_se_ve", false]);
});

test("PLA-I109-5: the old pass's stills go, a builder's look and an untied still stay", async () => {
  await store.fix(async (uow) => {
    for (const side of ["antes", "despues", "mira", null]) {
      await uow.insert("captureStills", { projectId, runId: crypto.randomUUID(), pageKey: "p", pageLabel: "P", path: "/", viewport: "phone", width: 390, height: 800, status: "ok", actor: { agent: "t", session_id: "s" }, side } as never);
    }
  });
  assert.equal(await store.fix(oldStills), 2);
  assert.equal(await store.fix(oldStills), 0);
  assert.deepEqual((await store.find("captureStills")).map((s) => s.side).sort(), ["mira", null].sort());
});

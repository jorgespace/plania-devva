// PLA-212 (guided test 4): a builder's own `gh pr create` was refused at times by its permission classifier, so the
// server opens the PR: open_pr {key, title, body}. These tests use a fake gh; no real GitHub call runs.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestStore, useOwnerCode, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { openPr } = await import("../src/mcp/open-pr.js");
const { deniedBy, QA_DENY_RULES, DENY_RULES } = await import("../src/runner/deny.js");

type Json = Record<string, any>;
let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const builder = { actor: { agent: "taller", session_id: "run-abcd1234ef567890" } };
const other = { actor: { agent: "taller", session_id: "run-ffff0000ffff0000" } };

// A fake gh: records every call, answers list/compare/create from the test's script.
type Script = { open?: { url: string; number: number }[]; ahead?: number | "missing"; createUrl?: string; createFails?: string };
function fakeGh(s: Script) {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "list") return { ok: true, stdout: JSON.stringify((s.open ?? []).map((o) => ({ ...o, baseRefName: "sandbox" }))), stderr: "" };
    if (args[0] === "api") return s.ahead === "missing" ? { ok: false, stdout: "", stderr: "HTTP 404: Not Found" } : { ok: true, stdout: String(s.ahead ?? 2), stderr: "" };
    if (args[0] === "pr" && args[1] === "create") return s.createFails ? { ok: false, stdout: "", stderr: s.createFails } : { ok: true, stdout: `Creating pull request\n${s.createUrl ?? "https://github.com/acme/tienda/pull/42"}`, stderr: "" };
    return { ok: false, stdout: "", stderr: `unexpected gh ${args.join(" ")}` };
  };
  return { calls, run };
}

before(async () => {
  store = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  await seedOrg(made.db);
});
after(async () => {
  await closeDb?.();
});
beforeEach(async () => {
  await store.fix(async (u) => {
    const p = (await u.get("projects", { slug: "micasa" }))!;
    await u.update("projects", { id: p.id }, { settings: { ...(p.settings ?? {}), github: { ...(p.settings?.github ?? {}), repo: "acme/tienda" } } as never });
  });
});

async function heldTicket(title: string, ctx = builder): Promise<string> {
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], status: "Ready" } as never, ctx)) as Json;
  await writes.claim(db, { project: "micasa", key: t.key } as never, ctx);
  return t.key as string;
}
const taskRow = async (key: string) => {
  const t = (await store.get("tasks", { key }))!;
  return { pr_url: t.prUrl, branch: t.branch };
};

test("PLA-212 #1: open_pr opens the PR from the ticket's work branch to the start branch, with «Plania: KEY», and records pr_url", async () => {
  const key = await heldTicket("Un paso para abrir");
  const gh = fakeGh({ ahead: 3, createUrl: "https://github.com/acme/tienda/pull/42" });
  const out = await openPr(db, { project: "micasa", key, title: `${key}: algo`, body: "Qué cambia." }, builder as never, { gh: gh.run });
  assert.equal(out.created, true);
  assert.equal(out.url, "https://github.com/acme/tienda/pull/42");
  assert.equal(out.number, 42);
  assert.equal(out.base, "sandbox");
  const create = gh.calls.find((c) => c[0] === "pr" && c[1] === "create")!;
  assert.deepEqual(create.slice(0, 8), ["pr", "create", "--repo", "acme/tienda", "--base", "sandbox", "--head", out.head]);
  assert.match(create[create.indexOf("--body") + 1]!, new RegExp(`Qué cambia\\.\\n\\nPlania: ${key}$`));
  assert.equal((await taskRow(key)).pr_url, out.url);
  const ev = (await store.find("events", { taskKey: key, type: "task.updated" }, { orderBy: [{ column: "id", desc: true }], limit: 1 }))[0]!.payload as Json;
  assert.equal(ev.via, "open_pr");
});

test("PLA-212 #2: an open PR from the same branch is returned, not opened again", async () => {
  const key = await heldTicket("Ya tiene PR");
  const gh = fakeGh({ open: [{ url: "https://github.com/acme/tienda/pull/7", number: 7 }] });
  const out = await openPr(db, { project: "micasa", key, title: "t" }, builder as never, { gh: gh.run });
  assert.equal(out.created, false);
  assert.equal(out.number, 7);
  assert.equal(gh.calls.some((c) => c[1] === "create"), false);
});

test("PLA-212 #3: refused when the caller does not hold the ticket, the branch is not pushed or not ahead", async () => {
  const key = await heldTicket("Ajeno");
  await assert.rejects(openPr(db, { project: "micasa", key, title: "t" }, other as never, { gh: fakeGh({}).run }), (e: Json) => e.code === "OPEN_PR_REFUSED" && e.detail.reason === "not_your_ticket");
  await assert.rejects(openPr(db, { project: "micasa", key, title: "t" }, builder as never, { gh: fakeGh({ ahead: "missing" }).run }), (e: Json) => e.detail.reason === "not_pushed");
  await assert.rejects(openPr(db, { project: "micasa", key, title: "t" }, builder as never, { gh: fakeGh({ ahead: 0 }).run }), (e: Json) => e.detail.reason === "not_ahead");
});

test("PLA-212 #4: refused for a protected head and for a branch another open ticket records", async () => {
  const key = await heldTicket("Rama main");
  await store.fix((u) => u.update("tasks", { key }, { workspace: { branch: "main" } as never }));
  await assert.rejects(openPr(db, { project: "micasa", key, title: "t" }, builder as never, { gh: fakeGh({}).run }), (e: Json) => e.detail.reason === "protected_head");

  const mine = await heldTicket("La mía");
  const theirs = (await writes.createTask(db, { project: "micasa", title: "La otra", scope: "s", checks: ["c"], status: "Ready" } as never, other)) as Json;
  await store.fix((u) => u.update("tasks", { key: theirs.key }, { branch: "plania/compartida" }));
  await store.fix((u) => u.update("tasks", { key: mine }, { workspace: { branch: "plania/compartida" } as never }));
  await assert.rejects(openPr(db, { project: "micasa", key: mine, title: "t" }, builder as never, { gh: fakeGh({}).run }), (e: Json) => e.detail.reason === "branch_of_other_ticket" && e.detail.other === theirs.key);
});

test("PLA-212 #5: a failed gh create is OPEN_PR_FAILED and records nothing", async () => {
  const key = await heldTicket("Falla gh");
  await assert.rejects(openPr(db, { project: "micasa", key, title: "t" }, builder as never, { gh: fakeGh({ createFails: "HTTP 403" }).run }), (e: Json) => e.code === "OPEN_PR_FAILED" && e.detail.step === "create");
  assert.equal((await taskRow(key)).pr_url, null);
});

test("PLA-212 #6: QA and Preguntar runs may not call open_pr; a builder may", () => {
  assert.notEqual(deniedBy("mcp__plania__open_pr", null, [...DENY_RULES, ...QA_DENY_RULES]), null);
  assert.equal(deniedBy("mcp__plania__open_pr", null, [...DENY_RULES]), null);
});

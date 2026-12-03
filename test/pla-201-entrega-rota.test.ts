// PLA-201: a refused finish is kept on the step (verify.failed, with its commit); a step whose PR is open and green at
// that commit reads entrega_rota on the board, and «Entregar así» turns it into a delivery with a merge action.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const surface = await import("../src/mcp/agent-surface.js");
const { findProject } = await import("../src/mcp/queries.js");
const { projectEtapas } = await import("../src/api/etapa.js");
const { entregarPr, entregaRotaOf, lineOf } = await import("../src/api/entrega-rota.js");
const { actionsFor } = await import("../src/runner/threads.js");

const scratch = mkdtempSync(path.join(tmpdir(), "plania-201-"));
const me = { actor: { agent: "taller", session_id: "s-201" } };
const REPO = "o/micasa";
let ts: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid = "";

before(async () => {
  ts = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await ts.fix(async (u) => {
    await u.update("projects", {}, { runsPaused: true });
    const p = (await u.get("projects", { slug: "micasa" }))!;
    pid = p.id;
    await u.update("projects", { id: pid }, { settings: { ...(p.settings ?? {}), github: { repo: REPO }, qa: { verify: [{ name: "test", command: "jest" }] } } as never });
  });
});
after(async () => {
  await closeDb?.();
});

test("the rule: open step, open green PR, refused finish on that PR's head", () => {
  const at = new Date("2026-11-30T01:05:00Z");
  const pr = { state: "open", ci: "success", head: "abc", url: "https://github.com/o/a/pull/3" };
  const failed = { name: "test", tail: "x\nFAIL src/a.test.ts (MIC-12)\n2 failing", head: "abc", at };
  assert.deepEqual(entregaRotaOf({ status: "In progress" }, pr, failed), { check: "test", line: "2 failing", at: at.toISOString(), pr: pr.url });
  assert.ok(entregaRotaOf({ status: "Needs owner" }, pr, failed));
  assert.equal(entregaRotaOf({ status: "In review" }, pr, failed), null, "a delivered step has its own card");
  assert.equal(entregaRotaOf({ status: "In progress" }, { ...pr, ci: "failure" }, failed), null);
  assert.equal(entregaRotaOf({ status: "In progress" }, { ...pr, head: "newer" }, failed), null, "a refusal on an older commit says nothing now");
  assert.equal(lineOf("FAIL src/a.test.ts (MIC-12)"), "FAIL src/a.test.ts ()", "no ticket keys");
});

test("a refused finish marks the step; «Entregar así» makes it a delivery the owner can merge", async () => {
  const dir = path.join(scratch, "ws");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "README.md"), "x");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "c");
  const head = git("rev-parse", "HEAD");

  const key = ((await writes.createTask(db, { project: "micasa", title: "Quitar el flujo viejo", scope: "s", checks: ["c"], status: "Ready", work_type: "code" } as never, me)) as { key: string }).key;
  await surface.start(db, { project: "micasa", key, workspace: { worktree_path: dir, branch: "plania/x" } }, me as never);
  const tid = (await ts.get("tasks", { key }))!.id;
  const url = `https://github.com/${REPO}/pull/41`;
  // CI red on GitHub too, so the local failure is not taken for flaky (PLA-200): a plain refusal.
  await ts.fix((u) =>
    u.insert("pullRequests", { projectId: pid, repo: REPO, number: 41, url, title: "pr", taskId: tid, state: "open", headSha: head, headBranch: "plania/x", baseBranch: "sandbox", ciState: "failure", ghUpdatedAt: new Date() }),
  );
  const failing = async (command: string) => (command === "jest" ? { code: 1, stdout: "● Agenda › muestra la cita\n1 failing", stderr: "" } : { code: 0, stdout: "", stderr: "" });
  const input = { project: "micasa", key, result: { kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] }, pr_url: url, branch: "plania/x" };
  await assert.rejects(surface.finish(db, input as never, me as never, { exec: failing, appEnv: () => new Map(), load: () => 0 }), /VERIFY_FAILED/);
  const ev = (await ts.find("events", { taskId: tid, type: "verify.failed" })) as { payload: Record<string, any> }[];
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0]!.payload.name, ev[0]!.payload.head], ["test", head]);

  const p = await findProject(db, "micasa");
  assert.equal((await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota, undefined, "CI red: nothing to offer");
  await ts.fix((u) => u.update("pullRequests", { number: 41 }, { ciState: "success" }));
  const rota = (await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota!;
  assert.deepEqual([rota.check, rota.line, rota.pr], ["test", "1 failing", url]);

  // The run asked the owner what to do; delivering answers it.
  await ts.fix(async (u) => {
    await u.insert("questions", { projectId: pid, taskId: tid, question: "¿La cierro a mano?", askedBy: { agent: "taller", session_id: "s-201" } as never, statusBefore: "In progress" });
    await u.update("tasks", { id: tid }, { status: "Needs owner" });
  });
  const out = await entregarPr(db, "micasa", key);
  assert.deepEqual(out, { delivered: true, key });
  const t = (await ts.get("tasks", { id: tid }))!;
  assert.deepEqual([t.status, t.owner, t.prUrl], ["In review", null, url]);
  assert.equal(await ts.count("questions", { taskId: tid, answeredAt: null }), 0);
  const waived = await ts.find("checks", { taskId: tid });
  assert.ok(waived.length > 0 && waived.every((c) => /revisión local «test» en rojo/.test(c.waiveReason ?? "")), "open checks waived with the owner's reason, so Aceptar is not held");
  const msg = (await ts.find("threadMessages"))
    .filter((m) => JSON.stringify(m.links).includes(key))
    .sort((a, b) => b.at.getTime() - a.at.getTime())[0]!;
  assert.match(msg.body, /la revisión local «test» no pasó/);
  assert.doesNotMatch(msg.body, new RegExp(key), "no ticket key in the words");
  const actions = await actionsFor(db, { id: msg.id, authorAgent: msg.authorAgent, links: msg.links, questionId: null, actionState: null } as never, pid);
  assert.deepEqual(actions, ["fusionar", "cambios"], "the usual merge path");
  assert.equal((await projectEtapas(db, p)).byTicket.get(key)!.entrega_rota, undefined, "delivered: the card is the delivery's now");

  // Twice is refused: nothing left to deliver.
  assert.equal(((await entregarPr(db, "micasa", key)) as { error: string }).error, "ENTREGA_NO_APLICA");
});

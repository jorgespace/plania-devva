// PLA-I87-1: the machine job reads the machine (lsof, ps, git, du) outside the one write lock and holds it only for
// its own rows; a slow write's log line says when and where the time went; old request ids are trimmed by a job,
// not inside every write.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { runMachineTick } = await import("../src/jobs/machine/index.js");
const { recentWriteLocks, resetWriteLockStats, slowWriteLine, trimWriteRequests } = await import("../src/mcp/tx.js");

import type { Run, RunResult } from "../src/jobs/machine/run.js";

const ok = (stdout: string): RunResult => ({ ok: true, stdout });
const missing: RunResult = { ok: false, reason: "missing", stdout: "" };
const ctx = { actor: { agent: "claude", session_id: "s1", machine: "test-mac" } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("PLA-I87-1 the write lock", () => {
  let raw: TestDb;
  let db: ReturnType<typeof makeDb>["db"];
  let close: () => Promise<void>;
  before(async () => {
    raw = await resetTestDb();
    ({ db, close } = makeDb());
  });
  after(async () => {
    await close?.();
    await raw?.end();
  });

  test("a machine tick whose commands are slow holds the lock under 1 s, and an agent write during it does not wait on it", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "i87-1-"));
    const repo = path.join(root, "zigzag");
    const wt = path.join(repo, ".claude", "worktrees", "box");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    mkdirSync(wt, { recursive: true });
    await createTask(db, { project: "zigzag", kind: "initiative", title: "Sandbox", scope: "PRD", integration_branch: "jl/sandbox" }, ctx);
    await createTask(db, { project: "zigzag", title: "Box", scope: "s", checks: ["c"], parent_key: "ZIG-I1", status: "Ready" }, ctx);
    await claim(db, { project: "zigzag", key: "ZIG-I1-1", workspace: { worktree_path: wt, branch: "jl/sandbox" } }, ctx);

    const lsof = `p4242\ncnode\nf13\nn*:3069\n`;
    const cwdOut = `p4242\nfcwd\nn${wt}\n`;
    const ps = ` 4242     1 Fri Oct  9 19:58:33 2026     node ${wt}/node_modules/.bin/next dev -p 3069\n`;
    const listing = `worktree ${repo}\nHEAD aaa\nbranch refs/heads/main\n\nworktree ${wt}\nHEAD bbb\nbranch refs/heads/jl/sandbox\n`;
    // Every command the job runs takes 300 ms: a slow machine (du over a big worktree, lsof under load).
    const run: Run = async (cmd, args) => {
      await sleep(300);
      if (cmd === "lsof") return ok(args.includes("cwd") ? cwdOut : lsof);
      if (cmd === "ps") return ok(ps);
      if (cmd === "git") {
        const sub = args[2];
        if (sub === "worktree") return ok(listing);
        if (sub === "status") return ok("");
        if (sub === "log") return ok("2026-10-09T10:00:00-06:00\n");
        if (sub === "rev-parse" || sub === "symbolic-ref") return ok("main\n");
        if (sub === "merge-base") return ok("");
        if (sub === "rev-list") return ok("2\n");
      }
      if (cmd === "du") return ok(`1024\t${wt}\n`);
      return missing;
    };
    const listDatabases = async () => {
      await sleep(300);
      return null;
    };
    const deps = { run, listDatabases, machine: "test-mac", projectsRoot: root, launchAgentsDir: path.join(root, "none"), platform: "darwin" as const, systemdUserDir: path.join(root, "none"), selfPid: 1, selfPorts: [3737], state: { lastRun: {}, brewNames: [] } };

    resetWriteLockStats();
    const t0 = performance.now();
    const tick = runMachineTick(db, new Date(), deps);
    // An agent writes while the job is reading the machine.
    await sleep(400);
    const w0 = performance.now();
    await createTask(db, { project: "zigzag", title: "During the tick", scope: "s", checks: ["c"], parent_key: "ZIG-I1" }, ctx);
    const agentMs = performance.now() - w0;
    const summary = await tick;
    const tickMs = performance.now() - t0;

    assert.ok((summary.seen ?? 0) >= 2, `the tick wrote rows (seen ${summary.seen})`);
    assert.ok(tickMs > 1500, `the injected work made the tick slow (${Math.round(tickMs)} ms)`);
    const machine = recentWriteLocks().filter((w) => w.tool === "jobs.machine");
    assert.ok(machine.length >= 1, "the tick wrote through writeTx");
    for (const w of machine) assert.ok(w.hold_ms < 1000, `jobs.machine held the lock ${Math.round(w.hold_ms)} ms`);
    assert.ok(agentMs < 1000, `the agent's write took ${Math.round(agentMs)} ms`);
  });

  test("the slow-write line carries an ISO time and where the hold went", () => {
    const line = slowWriteLine(new Date("2026-12-04T21:14:03.120Z"), "jobs.machine", "zigzag", { waitMs: 200, holdMs: 68_300, bodyMs: 400, commitMs: 100, lagMs: 67_000, load: 21.37 });
    assert.equal(line, "[write] 2026-12-04T21:14:03.120Z jobs.machine on zigzag: waited 0.2s, held 68.3s (work 0.4s, commit 0.1s, loop stalled 67s, load 21.4)");
  });

  test("request ids older than 30 days are trimmed by the job, outside any write; newer ones stay and still replay", async () => {
    const id = ((await raw.query("select id from projects where slug = 'zigzag'")).rows[0] as { id: string }).id;
    await raw.query("insert into write_requests (project_id, request_id, tool, response, created_at) values ($1, 'old', 't', '{}', now() - interval '31 days'), ($1, 'new', 't', '{}', now() - interval '29 days')", [id]);
    assert.equal(await trimWriteRequests(db), 1);
    const left = (await raw.query("select request_id from write_requests where project_id = $1 and request_id in ('old', 'new')", [id])).rows.map((r) => r.request_id);
    assert.deepEqual(left, ["new"]);
  });
});

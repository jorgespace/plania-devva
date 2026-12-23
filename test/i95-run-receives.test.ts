// PLA-I95: what a run receives. Pure checks (no database): the per-role tool lists and the log reader behind
// scripts/run-tools.ts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ROLE_TOOLS, RUNNER_ROLES } from "../src/runner/limits.js";
import { roleOfLog, toolsByRole, toolsInLog } from "../src/runner/run-tools.js";
import { claudeArgs, limitsLine, userPrompt } from "../src/runner/runner.js";
import { FAILED_WORDS, retriesFresh } from "../src/runner/failed.js";
import { readFileSync } from "node:fs";

const base = { prompt: "p", settingsPath: "s", mcpConfigPath: "m", systemPromptPath: null, maxTurns: 5, resume: null };

test("PLA-I95-3: every role has a built-in tool list, passed as --tools; none offers the never-called ones", () => {
  for (const role of RUNNER_ROLES) {
    const list = ROLE_TOOLS[role];
    for (const t of ["Bash", "Read", "ToolSearch", "Skill"]) assert.ok(list.includes(t), `${role}: ${t}`);
    for (const t of ["Workflow", "CronCreate", "NotebookEdit", "PushNotification", "RemoteTrigger", "ScheduleWakeup"]) assert.ok(!list.includes(t), `${role}: ${t}`);
    const args = claudeArgs({ ...base, tools: list });
    assert.equal(args[args.indexOf("--tools") + 1], list.join(","), role);
  }
  assert.ok(ROLE_TOOLS.research.includes("WebFetch") && ROLE_TOOLS.artist.includes("WebSearch"));
  assert.ok(!claudeArgs(base).includes("--tools"), "no list: the CLI's default set");
});

test("PLA-I95-3: the log reader names a log's role, counts real tools only, and lists what a role called that its list lacks", () => {
  assert.equal(roleOfLog("2026-12-11T05-53-45-216Z-taller-filmia-903d751a.jsonl"), "taller");
  assert.equal(roleOfLog("2026-12-11T05-53-45-216Z-po-zigzag-903d751a.jsonl"), "product-owner");
  assert.equal(roleOfLog("2026-12-11T05-53-45-216Z-morning-brief-ideas-903d751a.jsonl"), null);
  const line = (o: unknown) => JSON.stringify(o);
  const call = (name: string) => line({ type: "assistant", message: { content: [{ type: "tool_use", name, input: {} }] } });
  const log = [line({ type: "system", subtype: "init", tools: ["Task", "Bash", "Read", "mcp__plania__start"] }), call("Bash"), call("Bash"), call("Task"), call("WebFetch"), call("bash_placeholder"), call("StructuredOutput"), call("mcp__plania__start"), call("Workflow")].join("\n");
  const { offered, called } = toolsInLog(log);
  assert.deepEqual([...offered], ["Agent", "Bash", "Read"]);
  assert.equal(called.get("Bash"), 2);
  const dir = mkdtempSync(path.join(tmpdir(), "plania-i95-"));
  try {
    writeFileSync(path.join(dir, "2026-12-11T05-53-45-216Z-po-zigzag-0000abcd.jsonl"), log);
    const old = path.join(dir, "2026-10-01T05-53-45-216Z-po-zigzag-0000abce.jsonl");
    writeFileSync(old, call("CronCreate"));
    utimesSync(old, new Date("2026-10-01"), new Date("2026-10-01"));
    const [po] = toolsByRole(dir, new Date("2026-11-01"));
    assert.equal(po!.runs, 1);
    assert.deepEqual(po!.called, { Bash: 2, Agent: 1, WebFetch: 1, Workflow: 1 });
    // The product owner's list has no Agent, WebFetch or Workflow: each is named.
    assert.deepEqual(po!.missing, ["Agent", "WebFetch", "Workflow"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PLA-I95-4: the limits line says the turns, the minutes and the start, with no countdown", () => {
  assert.equal(
    limitsLine({ turns: 60, minutes: 45, startedAt: new Date("2026-12-11T06:30:12Z") }),
    "Your limits: at most 60 turns and 45 minutes; this run started at 2026-12-11 06:30 UTC. Plania stops the run at either limit. Before the end, commit and leave the ticket so the next run can pick it up.",
  );
});

test("PLA-I95-4: the stale lines: the lease, the retry note, the handoff branch and the prototype's limit", () => {
  // The lease lasts 30 minutes (TTL.default); the builder heartbeats before it runs out, not every hour.
  const taller = readFileSync(new URL("../kit/roles/taller.md", import.meta.url), "utf8");
  assert.doesNotMatch(taller, /every hour/);
  assert.match(taller, /heartbeat before the lease runs out \(it lasts 30 minutes: every 20 minutes or so\)/);
  // A retry is a fresh session unless PLANIA_RETRY_FRESH=0.
  assert.equal(retriesFresh({}), true);
  assert.equal(retriesFresh({ PLANIA_RETRY_FRESH: "ab" }), true);
  assert.equal(retriesFresh({ PLANIA_RETRY_FRESH: "0" }), false);
  assert.match(FAILED_WORDS.es.retry("Taller", "x", retriesFresh({})), /lo reintenta una vez, en una sesión nueva que lee el ticket/);
  assert.match(FAILED_WORDS.es.retry("Taller", "x", retriesFresh({ PLANIA_RETRY_FRESH: "0" })), /en la misma sesión\.$/);
  assert.match(FAILED_WORDS.en.retry("Taller", "x"), /in a fresh session/);
  // The handoff uses the project's start branch.
  const text = userPrompt({ agent: "Taller", role: "taller", project: { slug: "p", title: "P", startBranch: "develop" }, goal: null, task: { key: "P-1", title: "T" }, workspace: { path: "/w", branch: "plania/p-1" }, sessionId: "s", handoff: "the last run on it failed" } as never);
  assert.match(text, /git log --oneline origin\/develop\.\.HEAD/);
  assert.doesNotMatch(text, /origin\/sandbox/);
  const proto = readFileSync(new URL("../kit/skills/prototype/SKILL.md", import.meta.url), "utf8");
  assert.doesNotMatch(proto, /About half the run\./);
  assert.match(proto, /About half your turns \(your prompt says how many the run has\)/);
});

test("PLA-I95-5: the endings block stays under 120 words and names the wrong and the right places to stop", async () => {
  const { endingsBlock } = await import("../src/runner/runner.js");
  const text = endingsBlock({})!;
  assert.ok(text.split(/\s+/).length < 120, `${text.split(/\s+/).length} words`);
  for (const line of ["finish was not called", "finish was refused", "not committed and pushed", "offer to continue", "diagnose it", "In review", "ask", "deny rule is deliberate"]) assert.ok(text.includes(line), line);
  // A moved kit without the file reads the checkout's own.
  assert.equal(endingsBlock({ PLANIA_KIT_DIR: "/nowhere" }), text);
});

test("PLA-I95-5: a builder run that succeeded without finish, ask, handoff or deliver_stage counts as a wrong stop", async () => {
  const { endingOf } = await import("../src/runner/run-tools.js");
  const result = (subtype: string) => JSON.stringify({ type: "result", subtype, is_error: subtype !== "success" });
  const call = (name: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name }] } });
  assert.deepEqual(endingOf([call("Bash"), result("success")].join("\n")), { success: true, ended: false });
  assert.deepEqual(endingOf([call("mcp__plania__finish"), result("success")].join("\n")), { success: true, ended: true });
  assert.deepEqual(endingOf([call("mcp__plania__ask"), result("error_max_turns")].join("\n")), { success: false, ended: true });
});

test("PLA-I95-6: claudeArgs passes the system prompt file together with --resume", () => {
  const args = claudeArgs({ ...base, systemPromptPath: "/tmp/run/role-prompt.md", resume: "sess-1" });
  assert.equal(args[args.indexOf("--append-system-prompt-file") + 1], "/tmp/run/role-prompt.md");
  assert.equal(args[args.indexOf("--resume") + 1], "sess-1");
});

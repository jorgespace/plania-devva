// PLA-I97-8: each role's run is offered only its tools, from kit/tools.json. This holds the list to what the role
// needs: every name is a tool the server registers, and each role keeps every tool its prompt and the protocol name
// and every tool its runs called in the logs (8 Nov to 11 Dec, 391 runs; written here because the logs are not in the
// repo). Tools that only exist for the owner or for ops are on no role's list. No database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { PLANIA_KIT_DIR: path.join(ROOT, "kit") } as NodeJS.ProcessEnv;
const { consultaTools, roleTools, roleToolLists, withoutDenied } = await import("../src/runner/role-tools.js");
const { CONSULTA_DENY_RULES, QA_DENY_RULES, DENY_RULES } = await import("../src/runner/deny.js");
const { offeredTools, planiaToolNames } = await import("../src/runner/functions.js");
const { RUNNER_ROLES } = await import("../src/runner/limits.js");
const { protocolText } = await import("../src/mcp/protocol.js");

const all = await planiaToolNames();

// What each role's runs called, from ~/Library/Logs/plania-runs (tools since removed with El mundo left out).
const CALLED: Record<string, string[]> = {
  taller: ["add_decision", "add_result", "ask", "attach_doc", "claim", "comment", "create_task", "finish", "get_doc", "get_memory", "get_project", "get_running", "get_task", "list_events", "list_tasks", "open_pr", "register_footprint", "release_footprint", "reserve_sequence", "set_check", "set_task", "start", "thread_post", "thread_read", "waive_check"],
  "product-owner": ["add_decision", "add_result", "answer_consulta", "ask", "attach_doc", "batch", "comment", "create_task", "deliver_stage", "finish", "get_doc", "get_memory", "get_project", "get_resume", "get_task", "list_agents", "list_events", "list_goals", "list_heartbeat_runs", "list_tasks", "propose", "set_check", "set_task", "start", "thread_post", "thread_read", "wake_agent"],
  artist: ["attach_doc", "attach_frames", "comment", "deliver_marks", "deliver_stage", "get_doc", "get_memory", "get_task", "set_task", "thread_post", "thread_read"],
  research: ["attach_doc", "comment", "deliver_stage", "finish", "get_doc", "get_memory", "get_task", "set_task", "start", "thread_post"],
  asistente: ["audit", "comment", "get_digest", "get_inbox", "get_resume", "get_task", "list_tasks", "start", "thread_post", "thread_read", "wake_agent"],
  qa: ["get_task"],
};
// Never a run's: the owner's own tools and the ones that set what runs where.
// Named in a skill only to explain another tool, not called by that role: handoff says what finish takes, and the
// Asistente, which carries handoff, works no ticket of its own.
const MENTIONED: Record<string, string[]> = { "asistente:handoff": ["finish"] };
// A run token carries read and write, never ops: these it cannot call (reserve_sequence is allowed with write).
const OPS_ONLY = ["lease_resource", "release_resource", "consume", "set_metric"];
const NEVER = ["answer", "answer_delegated", "set_project", "set_env", "set_agent", "create_company_project", "set_goal", "retire_decision", "record_routine_run"];

// A tool name in a prompt: one with an underscore, or a one-word tool written as code (`finish`), so the verb
// «propose» in a sentence is not read as the tool.
const named = (text: string) => new Set([...text.matchAll(/`?\b([a-z]+(?:_[a-z]+)*)\b`?/g)].filter((m) => all.includes(m[1]!) && (m[1]!.includes("_") || m[0].startsWith("`"))).map((m) => m[1]!));

describe("kit/tools.json (PLA-I97-8)", () => {
  test("every role has a list, and every name on it is a tool the server registers", () => {
    const lists = roleToolLists(env);
    for (const role of RUNNER_ROLES) {
      const list = lists[role];
      assert.ok(list?.length, role);
      for (const t of list!) assert.ok(all.includes(t), `${role}: ${t} is not a registered tool`);
      for (const t of NEVER) assert.ok(!list!.includes(t), `${role} must not be offered ${t}`);
    }
  });

  test("each role keeps the tools its prompt names and its runs called", () => {
    for (const role of RUNNER_ROLES) {
      const list = new Set(roleTools(role, env)!);
      const prompt = named(readFileSync(path.join(ROOT, "kit", "roles", `${role}.md`), "utf8"));
      for (const t of prompt) if (!NEVER.includes(t)) assert.ok(list.has(t), `${role}: its prompt names ${t}`);
      for (const t of CALLED[role] ?? []) assert.ok(list.has(t), `${role}: its runs called ${t}`);
    }
  });

  test("the protocol's reading and evidence tools are every role's", () => {
    const base = roleToolLists(env);
    for (const t of ["start", "get_resume", "get_project", "get_memory", "get_task", "claim", "handoff", "add_result", "ask", "register_footprint", "set_task"]) {
      assert.ok(protocolText().includes(t), t);
      for (const role of RUNNER_ROLES) assert.ok(base[role]!.includes(t), `${role}: ${t}`);
    }
  });

  test("each role keeps the tools its default skills call (kit/kits.json)", () => {
    const kits = JSON.parse(readFileSync(path.join(ROOT, "kit", "kits.json"), "utf8")) as Record<string, string[]>;
    for (const role of RUNNER_ROLES) {
      const list = new Set(roleTools(role, env)!);
      for (const slug of kits[role] ?? []) {
        const text = readFileSync(path.join(ROOT, "kit", "skills", slug, "SKILL.md"), "utf8");
        for (const t of named(text)) {
          if (NEVER.includes(t) || OPS_ONLY.includes(t) || MENTIONED[`${role}:${slug}`]?.includes(t)) continue;
          assert.ok(list.has(t), `${role}: its skill ${slug} calls ${t}`);
        }
      }
    }
  });

  test("deliberate is the product owner's alone: the server refuses it to every other run", () => {
    for (const role of RUNNER_ROLES) assert.equal(roleTools(role, env)!.includes("deliberate"), role === "product-owner", role);
  });

  test("a tool the run's settings deny is never pre-approved (the QA lane)", () => {
    const qa = withoutDenied(roleTools("qa", env)!, [...DENY_RULES, ...QA_DENY_RULES]);
    for (const t of ["start", "claim", "finish", "set_task", "thread_post", "open_pr"]) assert.ok(!qa.includes(t), t);
    assert.ok(qa.includes("get_task") && qa.includes("add_result"));
    const { allowed, disallowed } = offeredTools({ tools: qa }, all);
    assert.ok(disallowed.includes("mcp__plania__finish") && !allowed.includes("mcp__plania__finish"));
    assert.deepEqual(withoutDenied(["start", "finish"], []), ["start", "finish"]);
  });

  // PLA-I103-3 (H-4): a Preguntar run is read-only, so it is offered reads and answer_consulta only, whoever's seat
  // (the product owner's, or Research's about an idea) answers it.
  test("a consulta run is offered only read tools and answer_consulta", () => {
    const list = consultaTools(env)!;
    assert.ok(list, "kit/tools.json has a consulta list");
    assert.ok(list.includes("answer_consulta"));
    for (const t of list) assert.ok(all.includes(t), `${t} is a registered tool`);
    for (const t of list.filter((t) => t !== "answer_consulta")) assert.match(t, /^(get|list)_/, `${t} is a read`);
    for (const t of ["get_task", "get_doc"]) assert.ok(list.includes(t), `the idea prompt reads ${t}`);
    // Nothing its prompt forbids and nothing that writes the plan.
    for (const t of ["start", "claim", "set_task", "set_check", "add_result", "attach_doc", "deliver_stage", "ask", "add_decision", "comment", "thread_post", "create_task", "batch", "finish"]) assert.ok(!list.includes(t), t);
    const { allowed, disallowed } = offeredTools({ tools: withoutDenied(list, [...DENY_RULES, ...CONSULTA_DENY_RULES]) }, all);
    assert.ok(allowed.includes("mcp__plania__answer_consulta"), "its deny rules do not take answer_consulta away");
    assert.deepEqual([...allowed, ...disallowed].sort(), all.map((t) => `mcp__plania__${t}`).sort());
    assert.equal(roleToolLists(env).consulta, list);
  });

  test("a role's run is offered its list and every other tool is named disallowed", () => {
    for (const role of RUNNER_ROLES) {
      const { allowed, disallowed } = offeredTools({ tools: roleTools(role, env)! }, all);
      assert.deepEqual([...allowed, ...disallowed].sort(), all.map((t) => `mcp__plania__${t}`).sort(), role);
      // PLA-I110-5: 42, for the product owner's app_map and name_map_parts (it names the app's parts); it was at 40.
      assert.ok(allowed.length <= 42, `${role}: ${allowed.length} of ${all.length}`);
    }
  });

  test("the role-specific tools a prompt calls for are on that role's list", () => {
    const has = (role: (typeof RUNNER_ROLES)[number], t: string) => roleTools(role, env)!.includes(t);
    for (const [role, t] of [["taller", "finish"], ["taller", "open_pr"], ["taller", "waive_check"], ["product-owner", "deliver_stage"], ["product-owner", "propose"], ["research", "deliver_stage"], ["research", "answer_consulta"], ["artist", "deliver_marks"], ["artist", "attach_frames"], ["asistente", "wake_agent"], ["qa", "finish"], ["seguridad", "create_task"]] as const) {
      assert.ok(has(role, t), `${role} needs ${t}`);
    }
  });
});

// PLA-I3-1: the MCP contract. Every tool, input field and error code in test/mcp-contract.json must still exist, and
// no optional field may become required: sessions outside the company screen rely on them. An addition fails too
// until pnpm mcp-contract --add records it in the snapshot.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareContract, currentContract, readSnapshot, type Contract } from "../scripts/mcp-contract.js";

describe("MCP contract", () => {
  test("the MCP surface matches the committed snapshot", async () => {
    const { broken, added } = compareContract(readSnapshot(), await currentContract());
    assert.deepEqual(broken, [], "tools, fields or error codes disappeared or tightened: put them back");
    assert.deepEqual(added, [], "additions not in test/mcp-contract.json: run pnpm mcp-contract --add");
  });

  test("the snapshot is not empty", () => {
    const s = readSnapshot();
    assert.ok(Object.keys(s.tools).length > 0);
    assert.ok(s.errors.length > 0);
  });
});

describe("MCP contract checker", () => {
  const base = (): Contract => ({
    tools: {
      claim: { key: "required", project: "required", ttl: "optional", actor: "required", "actor.session_id": "required" },
      get_task: { key: "required", view: "optional" },
    },
    errors: ["CLAIM_HELD", "NOT_FOUND"],
  });

  test("passes on an identical surface", () => {
    assert.deepEqual(compareContract(base(), base()), { broken: [], added: [] });
  });

  test("fails when a tool is removed", () => {
    const now = base();
    delete now.tools.get_task;
    assert.deepEqual(compareContract(base(), now).broken, ["tool get_task removed"]);
  });

  test("fails when an input field is removed", () => {
    const now = base();
    delete now.tools.claim!.ttl;
    assert.deepEqual(compareContract(base(), now).broken, ["field claim.ttl removed"]);
  });

  test("fails when a nested input field is removed", () => {
    const now = base();
    delete now.tools.claim!["actor.session_id"];
    assert.deepEqual(compareContract(base(), now).broken, ["field claim.actor.session_id removed"]);
  });

  test("fails when an error code is removed", () => {
    const now = base();
    now.errors = ["CLAIM_HELD"];
    assert.deepEqual(compareContract(base(), now).broken, ["error NOT_FOUND removed"]);
  });

  test("fails when an optional field becomes required", () => {
    const now = base();
    now.tools.claim!.ttl = "required";
    assert.deepEqual(compareContract(base(), now).broken, ["field claim.ttl became required"]);
  });

  test("fails when an existing tool gains a required field", () => {
    const now = base();
    now.tools.get_task!.since = "required";
    assert.deepEqual(compareContract(base(), now).broken, ["field get_task.since added as required"]);
  });

  test("reports additions, which pass only once recorded", () => {
    const now = base();
    now.tools.get_task!.fields = "optional";
    now.tools.new_tool = { project: "required", workspace: "optional", "workspace.branch": "required" };
    now.tools.claim!.key = "optional";
    now.errors.push("NEW_CODE");
    const diff = compareContract(base(), now);
    assert.deepEqual(diff.broken, []);
    assert.deepEqual(diff.added.sort(), [
      "error NEW_CODE added",
      "field claim.key became optional",
      "field get_task.fields added",
      "tool new_tool added",
    ]);
    assert.deepEqual(compareContract(now, now), { broken: [], added: [] });
  });

  test("a new optional object may carry required fields of its own", () => {
    const now = base();
    now.tools.get_task!.filter = "optional";
    now.tools.get_task!["filter.kind"] = "required";
    assert.deepEqual(compareContract(base(), now).broken, []);
  });
});

// PLA-I3-9 (Tu uso es la ley): the verifier's tools for the owner's walks (src/world/walks.ts, docs/world.md "Walks").
// Additions only. Both are for a verifier run by its own run token (callerOf); anyone else gets VERIFIER_ONLY. Recording
// a walk and «Así está bien» are the owner's, on the screen's cookie, and have no MCP tool at all. A verifier reads a
// walk's steps in list_behaviours (hidden part, walk.steps).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { callerOf, RESULT_NOTE_MAX } from "../world/records.js";
import { recordWalkReplay, repairWalkStep } from "../world/walks.js";
import { changeVersions } from "../world/world.js";
import type { Ctx } from "./tx.js";

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerWalkTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    writeCtx: WriteCtx;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, write } = host;
  const project = z.string().min(1).describe("Project slug, e.g. tienda");
  const caller = () => callerOf(db, { identity });
  const stepShape = z
    .object({
      action: z.enum(["open", "click", "type", "choose", "check", "uncheck", "see"]),
      role: z.string().max(40).optional(),
      name: z.string().max(120).optional(),
      text: z.string().max(200).optional(),
      path: z.string().max(200).optional(),
      secret: z.literal(true).optional().describe("A password, code or card field: what was typed is never kept, so no text"),
    })
    .describe("One step of intent: what is acted on by its role and visible name, never coordinates or selectors");

  server.registerTool(
    "record_walk_replay",
    {
      description: [
        "Verifier runs only (VERIFIER_ONLY for anyone else): record one replay of a scenario made from the owner's walk (its check starts with plania:replay-walk; WALK_NOT_FOUND otherwise), on the change's old or new version (commit must be that version's: SCENARIO_WRONG_VERSION).",
        "outcome passed or failed is the scenario's result, as record_scenario_result records it. target_not_found (with step, its index from 0) on the new version is not a failure: the walk shows as needing review and counts neither as passing nor as proof until repaired or replayed whole; on the old version it is the behaviour missing there, a failure.",
      ].join(" "),
      inputSchema: {
        project,
        actor,
        request_id,
        scenario_id: z.string().min(1),
        version: z.enum(["old", "new"]),
        commit: z.string().min(7).max(40),
        outcome: z.enum(["passed", "failed", "target_not_found"]),
        step: z.number().int().min(0).optional().describe("target_not_found: the index (from 0) of the step whose target is gone"),
        note: z.string().max(RESULT_NOTE_MAX).optional().describe("What the replay showed, briefly; hidden like the walk"),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as { project: string; scenario_id: string; version: "old" | "new"; commit: string; outcome: "passed" | "failed" | "target_not_found"; step?: number; note?: string; actor: ActorIn; request_id?: string };
        return recordWalkReplay(db, input, await caller(), writeCtx("record_walk_replay", input, identity), changeVersions);
      }),
  );

  server.registerTool(
    "repair_walk_step",
    {
      description: [
        "Verifier runs only (VERIFIER_ONLY for anyone else): replace one step of the owner's walk whose target moved after a redesign, with the same intent (after: {action, role, name, text?}). The step before and after, who and when, are kept and shown to the owner; the behaviour's words never change.",
        "Results recorded before the repair stop counting: replay the walk on both versions again. A secret field's value is refused (WALK_STEP_INVALID).",
      ].join(" "),
      inputSchema: {
        project,
        actor,
        request_id,
        scenario_id: z.string().min(1),
        step: z.number().int().min(0).describe("The index (from 0) of the step to replace"),
        after: stepShape,
        note: z.string().max(RESULT_NOTE_MAX).optional().describe("Why, briefly: what moved"),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as { project: string; scenario_id: string; step: number; after: unknown; note?: string; actor: ActorIn; request_id?: string };
        return repairWalkStep(db, input, await caller(), writeCtx("repair_walk_step", input, identity));
      }),
  );
};

// PLA-I3-19 (usuarios simulados, docs/maintenance.md): record_simulated_result, the one Plania tool a simulated user's
// walk is offered. An addition; no existing tool changes. Who may call it is decided from the connection's own run token
// (a live run whose work key is simuser:<id>), never from the actor a caller sends.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { recordSimulatedResult, SIM_NOTE_MAX, type SimulatedResultInput } from "../world/simulated.js";
import type { Ctx } from "./tx.js";

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerSimulatedTools = (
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
  server.registerTool(
    "record_simulated_result",
    {
      description: [
        "Simulated users' walks only (the run Plania started at night for one simulated user, by its own run token; SIMULATED_USER_ONLY otherwise): record whether this walk of the product's test copy reached the user's goal.",
        "Call it once, at the end of the walk: reached true only when the goal was done as a person would see it done. A second call replaces this run's result.",
        `note: one plain line on where it stopped, up to ${SIM_NOTE_MAX} characters; never a password or a value typed into a secret field.`,
        "The result is a count on the product map only: it never proves a behaviour and never changes a part's colour.",
      ].join(" "),
      inputSchema: {
        project: z.string().min(1).describe("Project slug, e.g. tienda"),
        actor,
        request_id,
        reached: z.boolean().describe("Whether the walk reached the simulated user's goal"),
        note: z.string().max(SIM_NOTE_MAX).optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as SimulatedResultInput & { actor: ActorIn; request_id?: string };
        return recordSimulatedResult(db, input, identity, writeCtx("record_simulated_result", input, identity));
      }),
  );
};

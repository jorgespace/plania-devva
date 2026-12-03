// PLA-I3-16 («Pensarlo mejor», docs/deliberate.md): deliberate, a planner's way to ask for drafts, a critic and a judge
// on its own ticket's step that cannot be undone. An addition; no existing tool changes. Who may call it comes from the
// connection's own run token (starterOf), never from the actor a caller sends. It only queues the use: the options are
// the judge's, checked by the code, and they reach the owner as a human-only question no agent answers.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { DRAFTS_MAX, DRAFTS_MIN, RUNS_PER_USE, USES_PER_WEEK } from "../runner/deliberate/caps.js";
import { startUse, type UseRequest } from "../runner/deliberate/use.js";
import type { Ctx } from "./tx.js";

type ActorIn = { agent?: string; session_id: string; machine?: string; model?: string };
type WriteCtx = (tool: string, input: { actor: ActorIn; request_id?: string; verbose?: boolean }, identity: Identity | undefined) => Ctx;

export const registerDeliberateTools = (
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
    "deliberate",
    {
      description: [
        "A planner's run on its own ticket only (by its own run token; DELIBERATE_FORBIDDEN for a worker, a verifier, another run or an agent token): before a step that cannot be undone, ask Plania to think it through.",
        `Plania runs ${DRAFTS_MIN} or ${DRAFTS_MAX} drafts from clean contexts, each from a different side, one critic and one judge with a written rubric, then checks the judge's answer in code; the owner gets at most two options, each with its worst case, as a question only he answers. You never see or choose the options, and nothing is debated.`,
        "Only for work whose asking level is always (DELIBERATE_BELOW_ALWAYS otherwise); one use at a time per ticket (DELIBERATE_OPEN).",
        `Caps: ${RUNS_PER_USE} runs per use and ${USES_PER_WEEK} uses a week for the whole company (DELIBERATE_CAP, before any run starts). It only queues the use; the reply is its id.`,
        "question: what the owner faces, in plain words. facts: what the drafts may rely on, one plain sentence each (they read nothing else). sides: keys from the kit (default: safest, simplest, easiest_to_undo).",
      ].join(" "),
      inputSchema: {
        project: z.string().min(1).describe("Project slug, e.g. tienda"),
        actor,
        request_id,
        key: z.string().min(1).describe("Human key, e.g. TND-01-F2"),
        question: z.string().min(1).max(600),
        facts: z.array(z.string().max(600)).max(12).optional(),
        sides: z.array(z.string().max(40)).max(5).optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as UseRequest & { actor: ActorIn; request_id?: string };
        return startUse(db, { project: input.project, key: input.key, question: input.question, facts: input.facts, sides: input.sides }, { identity }, writeCtx("deliberate", input, identity));
      }),
  );
};

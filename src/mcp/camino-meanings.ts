// PLA-I89-5: explain_steps. The agent the owner's «Pedir a un agente» woke writes what each workflow step checks
// (src/camino/meanings.ts): kept in Plania, never in the repo, never over the owner's own words.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { explainSteps, MAX_ASK_STEPS, type ExplainInput } from "../camino/meanings.js";

export const registerCaminoMeaningTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, actor, request_id, run, write } = host;
  server.registerTool(
    "explain_steps",
    {
      description: [
        "Answer the owner's ask to explain a workflow's steps (a run whose reason says [pasos <path>]). Only the run or agent the ask woke may call it (CAMINO_MEANINGS_FORBIDDEN otherwise).",
        "Without steps it returns to_explain: the step ids still to explain, each with its job and step (name, command or action). Read that file in the repo, then call once with steps [{id, text}]: one plain sentence (at most 240 characters) per step, in the owner's language, saying what it checks.",
        "Kept in Plania as written by an agent, never in the repo; the owner can change it. A step the owner already explained is refused (CAMINO_MEANING_OWNER, nothing saved). That call answers the ask: a second one is refused.",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        path: z.string().min(1).max(200),
        steps: z.array(z.object({ id: z.string().min(1).max(400), text: z.string().min(1).max(400) })).max(MAX_ASK_STEPS).optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as ExplainInput & { actor: { agent?: string; session_id?: string } };
        return explainSteps(db, { project: input.project, path: input.path, steps: input.steps }, { agent: identity?.agent ?? input.actor.agent ?? "", session_id: input.actor.session_id ?? null });
      }),
  );
};

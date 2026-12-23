// PLA-I104-5: propose_check with `check` is the PO's fix for a check that turned itself off (the PO's tool list is
// full, so it is not a tool of its own); catch_not_useful: the agent a check caught says the catch was a false alarm.
// PLA-I104-3: propose_check. The project's PO proposes a check («revisión») for a lesson that keeps coming back, after
// the owner pressed «Volverla revisión» (src/runner/review-proposals.ts). It lands as a proposal the owner approves,
// edits, postpones or declines on the screen. Nothing on MCP approves a check, turns one on or off, or retires one.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import type { Actor } from "../db/schema.js";
import { agentOfCtx } from "../runner/events.js";
import { markNotUseful, proposeCheck, proposeFix, type FixInput, type ProposeInput } from "../runner/review-proposals.js";

export const registerReviewCheckTools = (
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
    "propose_check",
    {
      description: [
        "Propose one check for a lesson that keeps coming back, for the owner to approve, edit, postpone or decline on the screen; or, with check, one fix for a check that turned itself off. Only that project's product owner may (REVIEW_CHECK_NOT_PO).",
        "A new check takes lesson, name, what, runs_on and message. lesson: the lesson's id from the request (an active lesson of this project, else LESSON_NOT_FOUND or REVIEW_CHECK_STATE). name: 3-120 characters, what the check guards. what: what it checks, in plain words the owner reads. runs_on: product_test (an ordinary test in the product that Taller writes in a normal step; recommend it when the product has tests; test_file may name where it should live), plania_step (a one-line read-only command Plania runs in the step's folder on every finish: exit 0 passes, anything else catches; needs command) or photo (holds only the automatic accept). message: what the agent is told when caught: what is wrong, then the fix. why: one plain line on why you propose it. timeout_s: 5-1800, default 300.",
        "A fix takes check and note instead of lesson: check is the id of a check that is off because too many of its catches were not useful (REVIEW_CHECK_NOT_FOUND; a check that is not off is REVIEW_CHECK_STATE); note is one or two plain sentences the owner reads, saying what it will no longer catch and why; change at least one of what, command and message. A fix changes nothing by itself: the owner turns the check on with it. Proposing again replaces your fix.",
        "A bad or missing field is REVIEW_CHECK_INVALID (detail: field): no secrets anywhere; a command that deletes, pushes, installs or calls the network is refused. Proposing again for the same lesson replaces your open proposal; a lesson whose check is already on is REVIEW_CHECK_STATE.",
        "The check always lands as proposed. Nothing on MCP approves, edits, turns on or off, or retires a check: an agent that tries is REVIEW_CHECK_OWNER_ONLY.",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        lesson: z.string().min(1).max(60).optional(),
        check: z.string().min(1).max(60).optional(),
        note: z.string().max(1200).optional(),
        name: z.string().min(1).max(200).optional(),
        what: z.string().min(1).max(1200).optional(),
        runs_on: z.enum(["product_test", "plania_step", "photo"]).optional(),
        message: z.string().min(1).max(1200).optional(),
        command: z.string().max(800).optional(),
        test_file: z.string().max(400).optional(),
        why: z.string().max(1200).optional(),
        timeout_s: z.number().int().optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as Partial<ProposeInput> & Partial<FixInput> & { project: string; actor: Actor };
        const who = { ...input.actor, agent: identity?.agent ?? input.actor.agent } as Actor;
        const by = await agentOfCtx(db, { actor: who, runSession: identity?.runSession });
        if (input.check) {
          // PLA-I104-5: a fix for a check that is off. It waits on the check until the owner turns it on.
          const c = await proposeFix(db, { project: input.project, check: input.check, note: input.note ?? input.why ?? "", what: input.what, command: input.command, message: input.message }, by);
          return { check: { id: c.id, state: c.state, name: c.name, runs_on: c.runsOn }, fix: c.fix };
        }
        const c = await proposeCheck(db, input as ProposeInput, by);
        return { check: { id: c.id, state: c.state, name: c.name, runs_on: c.runsOn } };
      }),
  );
  // PLA-I104-5: the agent a check caught says the catch was a false alarm. It does not lift the check.
  server.registerTool(
    "catch_not_useful",
    {
      description: [
        "Say that one catch of a check on your own step was a false alarm (finish refused with REVIEW_CHECK_CAUGHT and what it caught is not what the check is for). catch: the id from that refusal's caught[].catch.",
        "Only the agent whose step was caught may (REVIEW_CATCH_NOT_YOURS; an unknown id or a pass is REVIEW_CATCH_NOT_FOUND). Stored once: marking again answers already: true. It lifts nothing: the check still has to pass before finish goes through. When more than 1 in 10 of a check's last catches are marked, by you or the owner, the check turns itself off (turned_off: true) and the product owner is asked for a fix.",
      ].join(" "),
      inputSchema: { actor, request_id, project: z.string().min(1), catch: z.string().min(1).max(60) },
      annotations: write,
    },
    (raw) =>
      run(async () => {
        const input = raw as { project: string; catch: string; actor: Actor };
        const who = { ...input.actor, agent: identity?.agent ?? input.actor.agent } as Actor;
        const by = await agentOfCtx(db, { actor: who, runSession: identity?.runSession });
        const r = await markNotUseful(db, input.project, input.catch, { owner: false, agent: by });
        return { catch: r.catch, already: r.already, turned_off: r.turned_off };
      }),
  );
};

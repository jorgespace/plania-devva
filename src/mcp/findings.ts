// PLA-I102-5 (PLA-IDEA46): post_finding. A run working an idea stage (the PO on idea and planning, Research on research,
// Artist on design) posts what it finds as it goes, and what it is looking at now; the owner's desk shows them live
// (src/api/idea-llegando.ts reads them back) and each stop keeps its findings after the delivery.
// Real failure: while Research worked an idea the screen showed an empty «Investigación en curso» panel for minutes.
// Why a tool of its own, not a note or a comment: notes are the idea's log the PO reads back (its «Entendí» line and the
// owner's answers live there, company-pedido.ts trailOf), and twenty findings would bury them; comments have no stop,
// source or link. A finding is an event {stop, line, source, url}; what it looks at now is an event {stop, line}.
import { ST } from "../state/status.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { FINDING, FINDING_STOP, SEARCHING } from "../api/idea-llegando.js";
import { ToolError } from "./errors.js";
import { findProject, requireTask } from "./queries.js";
import { writeTx, type Ctx } from "./tx.js";

export const FINDING_LINE_MAX = 200;
export const FINDING_SOURCE_MAX = 200;
export const FINDING_URL_MAX = 500;
export const DOING_MAX = 120;

export type PostFindingInput = { project: string; key: string; line?: string | null; source?: string | null; url?: string | null; doing?: string | null };
export type PostFindingResult = { key: string; stop: string; finding: boolean; searching: boolean };

const text = (v: string | null | undefined) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The checks that need no database: lengths, a link that is http(s), something to say. */
export function checkFinding(input: PostFindingInput): { line: string; source: string; url: string; doing: string } {
  const line = text(input.line);
  const source = text(input.source);
  const url = text(input.url);
  const doing = text(input.doing);
  if (!line && !doing) throw new ToolError("FINDING_EMPTY");
  if (line.length > FINDING_LINE_MAX) throw new ToolError("TOO_LARGE", { field: "line", max: FINDING_LINE_MAX });
  if (source.length > FINDING_SOURCE_MAX) throw new ToolError("TOO_LARGE", { field: "source", max: FINDING_SOURCE_MAX });
  if (url.length > FINDING_URL_MAX) throw new ToolError("TOO_LARGE", { field: "url", max: FINDING_URL_MAX });
  if (doing.length > DOING_MAX) throw new ToolError("TOO_LARGE", { field: "doing", max: DOING_MAX });
  if (!line && (source || url)) throw new ToolError("INVALID_FILTER", { field: source ? "source" : "url", hint: "source and url go with a finding's line" });
  if (url) {
    let ok = false;
    try {
      const u = new URL(url);
      ok = u.protocol === "http:" || u.protocol === "https:";
    } catch {
      ok = false;
    }
    if (!ok) throw new ToolError("INVALID_FILTER", { field: "url", hint: "an http or https link" });
  }
  return { line, source, url, doing };
}

export async function postFinding(db: Db, input: PostFindingInput, ctx: Ctx): Promise<PostFindingResult> {
  const f = checkFinding(input);
  const p = await findProject(db, input.project);
  return writeTx(db, p, ctx, async (_tx, emit) => {
    const t = await requireTask(_tx, p.id, input.key);
    if (t.kind !== "idea") throw new ToolError("FINDING_NOT_IDEA", { kind: t.kind });
    const stage = t.stage ?? "idea";
    const stop = FINDING_STOP[stage];
    if (t.status !== ST.open || t.promotedTo || !stop) throw new ToolError("FINDING_IDEA_SHUT", { status: t.status, promoted_to: t.promotedTo, stage });
    if (f.line) await emit(FINDING, t, { stop, line: f.line, source: f.source || null, url: f.url || null });
    if (f.doing) await emit(SEARCHING, t, { stop, line: f.doing });
    return { key: t.key, stop, finding: !!f.line, searching: !!f.doing };
  });
}

export const registerFindingTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    writeCtx: (tool: string, input: never, identity: Identity | undefined) => Ctx;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, write } = host;
  server.registerTool(
    "post_finding",
    {
      description: [
        "While you work an idea's stage (idea, research, design or planning), tell the owner what you find as you go: his screen shows it live, and the stop keeps it with its delivery.",
        `line: one finding in plain words (at most ${FINDING_LINE_MAX} characters), with source (where it comes from: a screen of the app, a file, a site; at most ${FINDING_SOURCE_MAX}) and url (an http or https link) when there is one.`,
        `doing: what you are looking at now (at most ${DOING_MAX} characters), shown on the owner's screen until your next one or your delivery. Send line, doing, or both.`,
        "Agents only. Refusals: FINDING_NOT_IDEA (not an idea), FINDING_IDEA_SHUT (closed, promoted, or on ready), FINDING_EMPTY (no line and no doing), INVALID_FILTER (a url that is not http/https, or source/url without a line), TOO_LARGE.",
        "It does not replace deliver_stage: the stage's result is still delivered there.",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        project: z.string().min(1),
        key: z.string().min(1).max(40).describe("The idea's key"),
        line: z.string().max(FINDING_LINE_MAX * 2).optional().describe("One finding, one line"),
        source: z.string().max(FINDING_SOURCE_MAX * 2).optional().describe("Where the finding comes from"),
        url: z.string().max(FINDING_URL_MAX * 2).optional().describe("A link to it (http or https)"),
        doing: z.string().max(DOING_MAX * 2).optional().describe("What you are looking at now"),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as PostFindingInput & { actor: Ctx["actor"]; request_id?: string };
        return postFinding(db, input, writeCtx("post_finding", input as never, identity));
      }),
  );
};

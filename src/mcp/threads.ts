// PLA-I32-3: the threads for bots. thread_post and thread_read work on "company", a project slug or a
// thread id. Asistente may use every thread; a PO or any other team member only its own project's thread.
// The author is the agent behind the actor (a runner session run-<id>, else the roster slug), with its role.
// After a runner's finish or add_result, closingLine posts the run's line in the project thread with a link
// to what it delivered (ticket, PR, doc), once per ticket per run for add_result.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Identity } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { LINK_KINDS, type ThreadLink } from "../db/schema.js";
import { agentOfCtx, runProjectOfCtx } from "../runner/events.js";
import { readerOf } from "../store/port.js";
import { roleOf } from "../runner/limits.js";
import { isRunSession, runPrefixOf } from "../runner/run-session.js";
import { assertThreadAccess, checkLinks, lastLineFor, messageView, postMessage, projectThread, readThread, resolveThread } from "../runner/threads.js";
import type { Ctx } from "./tx.js";
import { defineWords, say } from "../words.js";

// PLA-I2-10: the closing line a run posts in its project thread, in the install's language; the Spanish is unchanged.
export const THREAD_WORDS = defineWords({
  es: {
    prOf: (key: string) => `PR de ${key}`,
    inReview: (key: string, title: string) => `${key} queda En revisión: ${title}.`,
    evidence: (key: string, verdict: string) => `${key}: evidencia ${verdict} registrada.`,
    did: (cite: string) => `Hice: ${cite}`,
    need: (code: boolean) => `Necesito: que lo revises (${code ? "Aprobar y pasar a prueba" : "Aprobar y cerrar"} o Pedir cambios).`,
  },
  en: {
    prOf: (key: string) => `PR for ${key}`,
    inReview: (key: string, title: string) => `${key} is In review: ${title}.`,
    evidence: (key: string, verdict: string) => `${key}: ${verdict} evidence recorded.`,
    did: (cite: string) => `Done: ${cite}`,
    need: (code: boolean) => `I need: your review (${code ? "Approve into the test copy" : "Approve and close"} or Ask for changes).`,
  },
});

// A code ticket with a PR is approved into the test copy; anything else is approved and closed (src/runner/threads.ts).
const CODE_WORK = new Set(["code", "bug", "debt"]);

type WriteCtx = (
  tool: string,
  input: { actor: { agent?: string; session_id: string; machine?: string; model?: string }; request_id?: string; verbose?: boolean },
  identity: Identity | undefined,
) => Ctx;

export const THREAD_REF = "\"company\" (Asistente's thread with the owner), a project slug (that project's thread), or a thread id";

export async function threadPost(db: Db, input: { thread: string; body: string; links?: unknown }, ctx: Ctx) {
  const ref = await resolveThread(db, input.thread);
  const { agent, role } = await assertThreadAccess(db, await agentOfCtx(db, ctx), ref, await runProjectOfCtx(db, ctx));
  const links = checkLinks(input.links);
  const msg = await postMessage(db, ref, { author: { agent: agent.slug, role }, body: input.body, links }, ctx);
  return { thread: ref.thread.id, message: await messageView(db, msg, ref.project?.id ?? null) };
}

export async function threadRead(db: Db, input: { thread: string; after?: string }, ctx: Pick<Ctx, "actor" | "runSession">) {
  const ref = await resolveThread(db, input.thread);
  await assertThreadAccess(db, await agentOfCtx(db, ctx), ref, await runProjectOfCtx(db, ctx));
  return readThread(db, ref, input.after);
}

// ---- The closing line

export type Closing = { project: string; key: string; via: "finish" | "add_result"; verdict?: string; cite?: string; prUrl?: string | null };

export async function closingLine(db: Db, ctx: Ctx, c: Closing): Promise<string | null> {
  // A runner session in either spelling: 16 hex of the run id since PLA-I60-1, 8 for older runs (run-session.ts).
  // PLA-82: or the run named by X-Plania-Run, when the run invented its own session_id.
  const prefix = runPrefixOf(ctx.actor.session_id) ?? runPrefixOf(ctx.runSession);
  // PLA-53: a finish from a session that is not a runner leaves the delivery line too; without it the ticket sat In
  // review with no card and nobody's turn. Its add_result stays silent (a session adds many).
  if (!prefix && c.via !== "finish") return null;
  const r = readerOf(db);
  // The newest run whose id (dashes removed) starts with the session's prefix.
  const run = prefix ? ((await r.find("agentRuns", {}, { orderBy: [{ column: "queuedAt", desc: true }] })).find((x) => x.id.replace(/-/g, "").startsWith(prefix)) ?? null) : null;
  const rosterAgent = await agentOfCtx(db, ctx);
  if (prefix && (!run || !rosterAgent)) return null;
  const project = await r.get("projects", { slug: c.project });
  if (!project) return null;
  const t = await r.get("tasks", { projectId: project.id, key: c.key });
  if (!t) return null;
  // Who signs it: the session's roster agent, else the ticket's owner agent, else the session by its own name.
  const owner = !rosterAgent && t.ownerAgent ? await r.get("agents", { id: t.ownerAgent }) : undefined;
  const signer = rosterAgent ?? owner ?? null;
  const agent = signer
    ? { slug: signer.slug, role: roleOf(signer) ?? signer.role }
    : { slug: (ctx.actor.agent ?? "sesion").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sesion", role: "sesion" };
  const thread = await projectThread(db, project.id);
  if (c.via === "add_result" && run && (await lastLineFor(db, thread.id, agent.slug, t.key, run.startedAt ?? run.queuedAt))) return null;

  const links: ThreadLink[] = [{ kind: t.kind === "idea" ? "idea" : "ticket", ref: t.key, title: t.title.slice(0, 200) }];
  const pr = c.prUrl?.trim() || t.prUrl;
  if (pr) links.push({ kind: "pr", ref: pr, title: say(THREAD_WORDS).prOf(t.key) });
  const [doc] = await r.find("docs", { taskId: t.id }, { orderBy: [{ column: "updatedAt", desc: true }], limit: 1 });
  if (doc) links.push({ kind: "doc", ref: doc.id, title: doc.title.slice(0, 200) });

  const cite = (c.cite ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  const w = say(THREAD_WORDS);
  const head = c.via === "finish" ? w.inReview(t.key, t.title) : w.evidence(t.key, c.verdict ?? "").replace(/\s+\./, ".");
  const body = [head, cite ? w.did(cite) : null, c.via === "finish" ? w.need(!!pr && CODE_WORK.has(t.workType ?? "code")) : null].filter(Boolean).join("\n");
  const msg = await postMessage(db, { thread, project }, { author: { agent: agent.slug, role: agent.role }, body, links }, { ...ctx, requestId: undefined, tool: "thread.closing_line" });
  return msg.id;
}

// A runner's ask, posted in its project thread with the question attached (Responder answers it there).
export async function questionLine(db: Db, ctx: Ctx, q: { project: string; key: string; question: string; questionId: string }): Promise<string | null> {
  if (!isRunSession(ctx.actor.session_id) && !isRunSession(ctx.runSession)) return null;
  const r = readerOf(db);
  const agent = await agentOfCtx(db, ctx);
  const project = await r.get("projects", { slug: q.project });
  if (!agent || !project) return null;
  const t = await r.get("tasks", { projectId: project.id, key: q.key });
  const links: ThreadLink[] = t ? [{ kind: t.kind === "idea" ? "idea" : "ticket", ref: t.key, title: t.title.slice(0, 200) }] : [];
  links.push({ kind: "question", ref: q.questionId, title: q.question.slice(0, 200) });
  const thread = await projectThread(db, project.id);
  const msg = await postMessage(
    db,
    { thread, project },
    { author: { agent: agent.slug, role: roleOf(agent) ?? agent.role }, body: `Pregunta${t ? ` sobre ${t.key}` : ""}: ${q.question}`.slice(0, 4000), links, questionId: q.questionId },
    { ...ctx, requestId: undefined, tool: "thread.question_line" },
  );
  return msg.id;
}

// ---- Registration

export const registerThreadTools = (
  server: McpServer,
  host: {
    db: Db;
    identity: Identity | undefined;
    writeCtx: WriteCtx;
    actor: z.ZodType;
    request_id: z.ZodType;
    run: (fn: () => Promise<unknown>) => Promise<CallToolResult>;
    readOnly: { readOnlyHint: true; openWorldHint: false };
    write: { readOnlyHint: false; destructiveHint: false; openWorldHint: false };
  },
): void => {
  const { db, identity, writeCtx, actor, request_id, run, readOnly, write } = host;
  const link = z.object({ kind: z.enum(LINK_KINDS), ref: z.string().min(1).max(300), title: z.string().max(200) });

  server.registerTool(
    "thread_post",
    {
      description: [
        "Write a message in a thread the owner reads on Compañía: a reply, a delivered doc, PR or idea, or what you need from them.",
        "Asistente may post in every thread; any other agent in its own project's thread, and a run in the thread of the project it runs for (THREAD_FORBIDDEN otherwise).",
        "links (up to 10) point at what the message talks about: {kind ticket|doc|pr|idea|question, ref (key, doc id, PR url, question id), title}. A ticket In review gets «Aprobar y pasar a prueba» (with a PR) or «Aprobar y cerrar» (without one) and «Pedir cambios» on screen; a question link gets Responder.",
        "body: plain words in the owner's language, up to 4000 characters. You are the author (your roster slug and role).",
      ].join(" "),
      inputSchema: {
        actor,
        request_id,
        thread: z.string().min(1).describe(THREAD_REF),
        body: z.string().min(1).max(4000),
        links: z.array(link).max(10).optional(),
      },
      annotations: write,
    },
    (raw) =>
      run(() => {
        const input = raw as { actor: { agent?: string; session_id: string; machine?: string; model?: string }; request_id?: string; thread: string; body: string; links?: unknown };
        return threadPost(db, input, writeCtx("thread_post", input, identity));
      }),
  );

  server.registerTool(
    "thread_read",
    {
      description: [
        "Read a thread's messages, oldest first (the last 200, or only those after `after`: an ISO time or a message id).",
        "Each message has its author {agent, role}, body, links, the actions the owner can take on it and the one they took (action_state).",
        "Same access as thread_post: Asistente every thread, a team member its own project's.",
      ].join(" "),
      inputSchema: {
        actor,
        thread: z.string().min(1).describe(THREAD_REF),
        after: z.string().optional(),
      },
      annotations: readOnly,
    },
    (raw) =>
      run(() => {
        const input = raw as { actor: { agent?: string; session_id: string; machine?: string; model?: string }; thread: string; after?: string };
        const agent = identity?.agent ?? input.actor.agent ?? "";
        return threadRead(db, input, { actor: { ...input.actor, agent }, ...(identity?.runSession ? { runSession: identity.runSession } : {}) });
      }),
  );
};

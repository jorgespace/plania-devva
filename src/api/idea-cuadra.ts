// PLA-I102-2 (PLA-IDEA46): «No cuadra» and «Supuestos». Each assumption of the idea and the answer each stage relies
// on, with the owner's pick. Its part of the idea's read (company-idea.ts ideaDetail spreads extrasOf's result) and
// its route (mounted by company.ts):
//   POST /api/company/projects/:slug/ideas/:key/cuadra {id, answer}
//        he settles one assumption the stages answer differently: an event `idea.cuadra` {id, question, answer}, a note
//        for the PO, and the PO is woken to fix the stage docs that say otherwise. No stage move.
// The real failure it answers: the Idea doc assumed a 10 s timer on by default, Research and Design chose «off by
// default», and the Plan's done-when went back to 10 s on by default; nobody saw it.
// One row per idea decision (id d<n>): the stop «entendido» answers with the option in force (his pick on the decision
// included), then research, design and planning answer with the `assumptions` they delivered, matched by decision
// number or by the question's words. An assumption a later stage states that matches no decision is its own row.
import { ST } from "../state/status.js";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { SESSION_COOKIE, verifySession } from "../auth/session.js";
import { withDb, type Db } from "../db/client.js";
import type { Task } from "../db/schema.js";
import { findProject } from "../mcp/queries.js";
import { DELIVERED, DELIVERY_EVENTS, decisionStates, deliveredOf, normQuestion, type DeliverStage, type Mark, type StageAssumption } from "../mcp/stage-docs.js";
import { webCtx, writeTx } from "../mcp/tx.js";
import { eventWakesEnabled, queueWake, serviceAgent } from "../runner/events.js";
import { projectPo } from "./company-actions.js";
import type { PedidoStop } from "./company-pedidos.js";
import { readerOf } from "../store/port.js";

export const CUADRA = "idea.cuadra";

export type IdeaAssumptionView = {
  id: string;
  n: number | null;
  question: string;
  by: string;
  importance: Mark | null;
  evidence: Mark | null;
  answers: { stop: PedidoStop; by: string; answer: string; at: string | null }[];
  owner: { answer: string; at: string } | null;
};
export type IdeaCuadraRead = { assumptions?: IdeaAssumptionView[] };

// The later stages, in order, with the stop the screen shows and the seat that delivers each.
const LATER: { stage: Exclude<DeliverStage, "idea">; stop: PedidoStop; by: string }[] = [
  { stage: "research", stop: "investigacion", by: "research" },
  { stage: "design", stop: "diseno", by: "artist" },
  { stage: "planning", stop: "plan", by: "product-owner" },
];

/** An assumption no decision answers: its id comes from its question's words, so a new delivery finds it again. */
export const assumptionId = (question: string) => `q${createHash("sha1").update(normQuestion(question)).digest("hex").slice(0, 10)}`;

type Ev = { type: string; payload: unknown; at: Date };

/** The idea's assumptions from its events (oldest first). Pure. */
export function assumptionsOf(evs: Ev[]): IdeaAssumptionView[] {
  const { stages, picks } = deliveredOf(evs);
  // When each stage was last delivered (a stage a hand-written doc dropped is not in `stages`).
  const at: Partial<Record<DeliverStage, string>> = {};
  for (const e of evs) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === DELIVERED && typeof p.stage === "string") at[p.stage as DeliverStage] = e.at.toISOString();
  }
  const rows: IdeaAssumptionView[] = [];
  const idea = stages.idea;
  if (idea) {
    decisionStates(idea.decisions, picks).forEach((s, i) => {
      const his = s.state === "decided";
      rows.push({
        id: `d${i + 1}`,
        n: i + 1,
        question: s.question,
        by: "product-owner",
        importance: s.importance ?? null,
        evidence: s.evidence ?? null,
        answers: [{ stop: "entendido", by: his ? "owner" : "product-owner", answer: s.options[s.chosen] ?? s.options[s.recommended]!, at: (his ? s.at?.toISOString() : null) ?? at.idea ?? null }],
        owner: null,
      });
    });
  }
  for (const later of LATER) {
    const list = (stages[later.stage] as { assumptions?: StageAssumption[] } | undefined)?.assumptions ?? [];
    for (const a of list) {
      const q = normQuestion(a.question);
      let row = (a.decision ? rows.find((r) => r.n === a.decision) : undefined) ?? rows.find((r) => normQuestion(r.question) === q);
      if (!row) {
        row = { id: assumptionId(a.question), n: null, question: a.question, by: later.by, importance: null, evidence: null, answers: [], owner: null };
        rows.push(row);
      }
      row.answers.push({ stop: later.stop, by: later.by, answer: a.answer, at: at[later.stage] ?? null });
    }
  }
  // His latest pick in «No cuadra», per row.
  for (const e of evs) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type !== CUADRA || typeof p.id !== "string" || typeof p.answer !== "string") continue;
    const row = rows.find((r) => r.id === p.id);
    if (row) row.owner = { answer: p.answer, at: e.at.toISOString() };
  }
  return rows;
}

async function eventsOf(db: Db, taskId: string): Promise<Ev[]> {
  const evs = await readerOf(db).find("events", { taskId, type: [...DELIVERY_EVENTS, CUADRA] }, { orderBy: [{ column: "id" }] });
  return evs.map((e) => ({ type: e.type, payload: e.payload, at: e.createdAt }));
}

/** This feature's fields on the idea's read. */
export async function cuadraOf(db: Db, _slug: string, t: Task): Promise<IdeaCuadraRead> {
  return { assumptions: assumptionsOf(await eventsOf(db, t.id)) };
}

// ---- The route.
type Refusal = { error: string; status: 400 | 404 | 409; hint: string };

/** The note the PO reads: what he settled, and what to do about it. */
export const cuadraNote = (question: string, answer: string) =>
  `The owner settled "${question}" with "${answer}". Fix every stage doc that says otherwise (the Idea decision, and the assumptions research, design and planning delivered with deliver_stage) so they all say "${answer}".`;
const cuadraReason = (question: string) =>
  `the owner settled an assumption the stages disagreed on ("${question}"): read his note (get_task) and deliver again the stage docs that say otherwise`;

export async function ideaCuadra(db: Db, slug: string, key: string, input: { id: string; answer: string }): Promise<{ key: string; id: string; answer: string; wake: "queued" | "busy" | "off" } | Refusal> {
  const r = readerOf(db);
  const p0 = await r.get("projects", { slug });
  if (!p0) return { error: "PROJECT_NOT_FOUND", status: 404, hint: "no such project" };
  const t = await r.get("tasks", { projectId: p0.id, key });
  if (!t || t.kind !== "idea") return { error: "IDEA_NOT_FOUND", status: 404, hint: "no such idea" };
  if (t.status !== ST.open) return { error: "IDEA_CLOSED", status: 409, hint: "the idea is closed" };
  if (t.promotedTo) return { error: "IDEA_PROMOTED", status: 409, hint: `the idea is already being built as ${t.promotedTo}` };
  const row = assumptionsOf(await eventsOf(db, t.id)).find((x) => x.id === input.id);
  if (!row) return { error: "UNKNOWN_ASSUMPTION", status: 404, hint: "that assumption is no longer on the idea" };
  const answer = row.answers.find((a) => normQuestion(a.answer) === normQuestion(input.answer))?.answer;
  if (answer === undefined) return { error: "INVALID_ANSWER", status: 400, hint: "pick one of the answers the stages gave" };
  const p = await findProject(db, slug);
  const ref = { id: t.id, key: t.key };
  return writeTx(db, p, { ...webCtx, tool: "company.idea" }, async (tx, emit) => {
    await emit(CUADRA, ref, { id: row.id, question: row.question, answer });
    await emit("note", ref, { text: cuadraNote(row.question, answer), kind: "answer" });
    if (!eventWakesEnabled()) return { key, id: row.id, answer, wake: "off" as const };
    const agent = (await projectPo(db, p)) ?? (await serviceAgent(tx, "product-owner", p));
    const w = await queueWake(tx, p, ref, { agent, taskKey: t.key, reason: cuadraReason(row.question) }, CUADRA);
    return { key, id: row.id, answer, wake: w.kind === "queued" ? ("queued" as const) : ("busy" as const) };
  });
}

const CuadraBody = z.object({ id: z.string().min(1).max(40), answer: z.string().trim().min(1).max(300) }).strict();
export const ideaCuadraRoutes = new Hono();
ideaCuadraRoutes.post("/projects/:slug/ideas/:key/cuadra", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "FORBIDDEN", hint: "settling an assumption is the owner's screen only" }, 403);
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const input = CuadraBody.safeParse(await c.req.json().catch(() => undefined));
  if (!input.success) return c.json({ error: "INVALID_BODY" }, 400);
  const out = await withDb((db) => ideaCuadra(db, c.req.param("slug"), c.req.param("key"), input.data));
  if ("error" in out) {
    const { status, ...rest } = out;
    return c.json(rest, status);
  }
  return c.json(out);
});

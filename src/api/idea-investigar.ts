// PLA-I102-4 (PLA-IDEA46): Sigue investigando: his questions to Research on the idea, and their answers. Its part of the
// idea's read (company-idea.ts ideaDetail spreads extrasOf's result) and its route (mounted by company.ts).
//   POST /api/company/projects/:slug/ideas/:key/investigar {question}
//        keeps the question as a consulta for the project's Research seat, tied to the idea (event idea.consulta), and
//        queues the seat's short read-only run (src/pedidos/consultas.ts askIdeaConsulta). Any stage before
//        «Constrúyelo»; the stage does not move. A busy seat or a stage run on the idea: the run waits in the queue.
// The answer comes back through answer_consulta (short, why, links) and reads here as one IdeaConsulta.
import { ST } from "../state/status.js";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { SESSION_COOKIE, verifySession } from "../auth/session.js";
import { withDb, type Db } from "../db/client.js";
import type { Task } from "../db/schema.js";
import { webCtx, writeTx } from "../mcp/tx.js";
import { askIdeaConsulta, listIdeaConsultas, type ConsultaState, type ConsultaView, type ConsultaWake } from "../pedidos/consultas.js";
import { serviceAgent } from "../runner/events.js";
import { readerOf, uowOf } from "../store/port.js";
import { CONSTRUIR } from "./company-pedidos.js";
import { defineWords, say } from "../words.js";

// The shape the screen reads (ui/src/lib/api.ts IdeaConsulta).
export type IdeaConsultaView = {
  id: string;
  question: string;
  state: "waiting" | "running" | "answered" | "failed";
  answer: string | null;
  sources: { line: string; url: string | null }[];
  at: string;
  answered_at: string | null;
};
export type IdeaInvestigarRead = { consultas?: IdeaConsultaView[] };

const STATE: Record<ConsultaState, IdeaConsultaView["state"]> = { cola: "waiting", leyendo: "running", lista: "answered", sin_respuesta: "failed" };

/** One consulta as the desk reads it: the short answer and its reasons as one text, the links as its sources. */
export function ideaConsultaOf(c: ConsultaView): IdeaConsultaView {
  const a = c.answer;
  return {
    id: c.id,
    question: c.text,
    state: STATE[c.state],
    answer: a ? [a.short, ...a.why].filter(Boolean).join("\n") : null,
    sources: a?.links?.map((l) => ({ line: l.line, url: l.url ?? null })) ?? [],
    at: c.asked_at,
    answered_at: c.answered_at,
  };
}

/** This feature's fields on the idea's read: the idea's questions, newest first. */
export async function investigarOf(db: Db, _slug: string, t: Task): Promise<IdeaInvestigarRead> {
  const rows = await listIdeaConsultas(db, t.projectId, t.key);
  return { consultas: rows.map(ideaConsultaOf) };
}

const WORDS = defineWords({
  es: {
    notHere: "Esa idea no está en este proyecto.",
    closed: "Esa idea ya está cerrada.",
    built: "Esa idea ya se está construyendo: pregunta en su iniciativa.",
    noSeat: "Este proyecto no tiene a nadie de investigación para contestar.",
  },
  en: {
    notHere: "That idea is not in this project.",
    closed: "That idea is closed.",
    built: "That idea is already being built: ask on its initiative.",
    noSeat: "This project has no Research seat to answer.",
  },
});

export type InvestigarRefusal = { error: string; status: 404 | 409; hint: string };
export type InvestigarResult = { key: string; consulta: string; wake: ConsultaWake };

export async function ideaInvestigar(db: Db, slug: string, key: string, question: string): Promise<InvestigarResult | InvestigarRefusal> {
  const w = say(WORDS);
  const r = readerOf(db);
  const p = await r.get("projects", { slug });
  if (!p) return { error: "PROJECT_NOT_FOUND", status: 404, hint: w.notHere };
  const t = await r.get("tasks", { projectId: p.id, key });
  if (!t || t.kind !== "idea") return { error: "IDEA_NOT_FOUND", status: 404, hint: w.notHere };
  if (t.status !== ST.open) return { error: "IDEA_CLOSED", status: 409, hint: w.closed };
  if (t.promotedTo) return { error: "IDEA_BUILT", status: 409, hint: w.built };
  return writeTx(db, p, { ...webCtx, tool: "company.idea.investigar" }, async (tx, emit): Promise<InvestigarResult | InvestigarRefusal> => {
    // «Constrúyelo» already said: the idea is on its way to an initiative; a question goes there.
    if (await uowOf(tx).count("events", { taskId: t.id, type: CONSTRUIR })) return { error: "IDEA_BUILT", status: 409, hint: w.built };
    const seat = await serviceAgent(tx, "research", { id: p.id, slug: p.slug });
    if (!seat) return { error: "NO_RESEARCH_SEAT", status: 409, hint: w.noSeat };
    const made = await askIdeaConsulta(tx, emit, { id: p.id, slug: p.slug }, seat, { id: t.id, key: t.key }, question);
    return { key: t.key, consulta: made.id, wake: made.wake };
  });
}

// The route checks the owner's session itself, as ideaDecisionRoutes does: screen-only wherever it is mounted.
const Body = z.object({ question: z.string().trim().min(3).max(500) }).strict();
export const ideaInvestigarRoutes = new Hono();
ideaInvestigarRoutes.post("/projects/:slug/ideas/:key/investigar", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "FORBIDDEN", hint: "a question on an idea is the owner's screen only" }, 403);
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const input = Body.safeParse(await c.req.json().catch(() => undefined));
  if (!input.success) return c.json({ error: "INVALID_BODY" }, 400);
  const out = await withDb((db) => ideaInvestigar(db, c.req.param("slug"), c.req.param("key"), input.data.question));
  if ("error" in out) {
    const { status, ...rest } = out;
    return c.json(rest, status);
  }
  return c.json(out, 201);
});

// PLA-I102-3 (PLA-IDEA46): «De dónde sale». The idea's sources: his own request, the ones he added, and the ones
// research and design delivered (deliver_stage `sources`), numbered 1..N grouped by kind (pedido, app, web, diseno).
// Its part of the idea's read (company-idea.ts ideaDetail spreads extrasOf's result) and its route (mounted by company.ts):
//   POST /api/company/projects/:slug/ideas/:key/fuente {line, url?}
//        he adds a source: an event `idea.source` {kind: "pedido", line, url} and a note, so the next Research or
//        Artist run reads it with get_task. Nothing is woken and nothing moves.
import { ST } from "../state/status.js";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { SESSION_COOKIE, verifySession } from "../auth/session.js";
import { withDb, type Db } from "../db/client.js";
import type { Task } from "../db/schema.js";
import { findProject } from "../mcp/queries.js";
import { DELIVERED, DELIVERY_EVENTS, SOURCE_KINDS, deliveredOf, isWebUrl, type SourceKind, type SourcePart, type StageSource } from "../mcp/stage-docs.js";
import { webCtx, writeTx } from "../mcp/tx.js";
import { listTaskImages } from "../pedidos/images.js";
import { defineWords, say } from "../words.js";
import type { PedidoStop } from "./company-pedidos.js";
import { readerOf } from "../store/port.js";

export const SOURCE = "idea.source";

export type IdeaSourceView = { n: number; kind: SourceKind; line: string; url: string | null; secondhand: boolean; parts: SourcePart[]; stop: PedidoStop | null; by: string; at: string | null };
export type IdeaFuentesRead = { sources?: IdeaSourceView[] };

export const IDEA_FUENTES_WORDS = defineWords({
  es: { asked: "Tu pedido", pictures: (n: number) => (n === 1 ? "Tu pedido y 1 imagen" : `Tu pedido y ${n} imágenes`) },
  en: { asked: "Your request", pictures: (n: number) => (n === 1 ? "Your request and 1 picture" : `Your request and ${n} pictures`) },
});

type Ev = { type: string; payload: unknown; at: Date };
type Unnumbered = Omit<IdeaSourceView, "n">;

/** The idea's sources from its events (oldest first), numbered by kind. Pure. pictures: how many his request carries,
 *  null when the idea is not his request. */
export function sourcesFrom(evs: Ev[], request: { at: Date; pictures: number } | null): IdeaSourceView[] {
  const w = say(IDEA_FUENTES_WORDS);
  const all: Unnumbered[] = [];
  if (request) all.push({ kind: "pedido", line: request.pictures ? w.pictures(request.pictures) : w.asked, url: null, secondhand: false, parts: ["problem", "who"], stop: "buzon", by: "owner", at: request.at.toISOString() });
  for (const e of evs) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === SOURCE && typeof p.line === "string") all.push({ kind: "pedido", line: p.line, url: typeof p.url === "string" ? p.url : null, secondhand: false, parts: [], stop: null, by: "owner", at: e.at.toISOString() });
  }
  const { stages } = deliveredOf(evs);
  const at: Record<string, string> = {};
  for (const e of evs) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === DELIVERED && typeof p.stage === "string") at[p.stage] = e.at.toISOString();
  }
  for (const [stage, stop, by] of [["research", "investigacion", "research"], ["design", "diseno", "artist"]] as const) {
    const list = (stages[stage] as { sources?: StageSource[] } | undefined)?.sources ?? [];
    for (const x of list) all.push({ kind: x.kind, line: x.line, url: x.url ?? null, secondhand: !!x.secondhand, parts: x.parts ?? [], stop, by, at: at[stage] ?? null });
  }
  return SOURCE_KINDS.flatMap((k) => all.filter((x) => x.kind === k)).map((x, i) => ({ n: i + 1, ...x }));
}

async function eventsOf(db: Db, taskId: string): Promise<Ev[]> {
  const evs = await readerOf(db).find("events", { taskId, type: [...DELIVERY_EVENTS, SOURCE] }, { orderBy: [{ column: "id" }] });
  return evs.map((e) => ({ type: e.type, payload: e.payload, at: e.createdAt }));
}

/** This feature's fields on the idea's read. */
export async function fuentesOf(db: Db, slug: string, t: Task): Promise<IdeaFuentesRead> {
  const request = t.origin === "owner" ? { at: t.createdAt, pictures: (await listTaskImages(db, slug, t.key)).length } : null;
  return { sources: sourcesFrom(await eventsOf(db, t.id), request) };
}

// ---- The route.
type Refusal = { error: string; status: 400 | 404 | 409; hint: string };

/** The note the next Research or Artist run reads. */
export const sourceNote = (line: string, url: string | null) =>
  `The owner added a source for this idea: "${line}"${url ? ` (${url})` : ""}. Read it, use it in research and design, and list it in deliver_stage sources.`;

export async function ideaFuente(db: Db, slug: string, key: string, input: { line: string; url?: string }): Promise<{ key: string; line: string; url: string | null } | Refusal> {
  const r = readerOf(db);
  const p0 = await r.get("projects", { slug });
  if (!p0) return { error: "PROJECT_NOT_FOUND", status: 404, hint: "no such project" };
  const t = await r.get("tasks", { projectId: p0.id, key });
  if (!t || t.kind !== "idea") return { error: "IDEA_NOT_FOUND", status: 404, hint: "no such idea" };
  if (t.status !== ST.open) return { error: "IDEA_CLOSED", status: 409, hint: "the idea is closed" };
  if (t.promotedTo) return { error: "IDEA_PROMOTED", status: 409, hint: `the idea is already being built as ${t.promotedTo}` };
  const line = input.line.replace(/\s+/g, " ").trim();
  if (!/\p{L}/u.test(line)) return { error: "INVALID_SOURCE", status: 400, hint: "say what the source is in a few words" };
  const url = input.url?.trim() || null;
  if (url && !isWebUrl(url)) return { error: "INVALID_URL", status: 400, hint: "a link that starts with http:// or https://" };
  const p = await findProject(db, slug);
  const ref = { id: t.id, key: t.key };
  return writeTx(db, p, { ...webCtx, tool: "company.idea" }, async (_tx, emit) => {
    await emit(SOURCE, ref, { kind: "pedido", line, url });
    await emit("note", ref, { text: sourceNote(line, url) });
    return { key, line, url };
  });
}

const FuenteBody = z.object({ line: z.string().trim().min(1).max(200), url: z.string().trim().max(500).optional() }).strict();
export const ideaFuentesRoutes = new Hono();
ideaFuentesRoutes.post("/projects/:slug/ideas/:key/fuente", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "FORBIDDEN", hint: "a source on an idea is the owner's screen only" }, 403);
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const input = FuenteBody.safeParse(await c.req.json().catch(() => undefined));
  if (!input.success) return c.json({ error: "INVALID_BODY" }, 400);
  const out = await withDb((db) => ideaFuente(db, c.req.param("slug"), c.req.param("key"), input.data));
  if ("error" in out) {
    const { status, ...rest } = out;
    return c.json(rest, status);
  }
  return c.json(out);
});

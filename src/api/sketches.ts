// PLA-I86-3 (fork PLA-I3-13, Tres borradores, docs/sketches.md): the owner's routes. Mounted under /api/projects after the session check,
// so only the screen's cookie opens them; an MCP Bearer or a run's token never does (src/app.ts). An agent never starts
// a sketch round. No page uses them yet (the screen's page is a later step); the words are in ui/src/lib/borradores.ts.
//   POST /api/projects/:slug/ideas/:key/sketches      {count?, screen?}: a round of up to three sketches, or, for work
//                                                     with no screen or a risky kind, «Qué va a pasar» instead
//   GET  /api/projects/:slug/ideas/:key/sketches      the idea's rounds and their sketches
//   POST /api/projects/:slug/sketches/:round/keep     {sketch, pins}: keep one, pin what is wrong; the others go
//   POST /api/projects/:slug/sketches/:round/discard  none of them (or done with the kept one): every copy goes
//   GET  /api/projects/:slug/ideas/:key/what-happens  the latest «Qué va a pasar» record (null when none)
//   POST /api/projects/:slug/ideas/:key/what-happens  a fresh record (its dry run runs again)
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { webCtx } from "../mcp/tx.js";
import { discardRound, keepSketch, roundsOf, startSketchRound, whatHappensFor, whatHappensRead, type SketchDeps } from "../sketches/round.js";

export const sketchRoutes = new Hono();

// Tests inject git, the dry run's exec and the twins here; nothing else sets it.
let deps: SketchDeps = {};
export const setSketchRouteDeps = (d: SketchDeps): void => {
  deps = d;
};

const fail = (c: Context, e: unknown) => {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
};
const ownerCtx = { ...webCtx, tool: "screen.sketches" };
const answer = (c: Context, out: object) => ("error" in out && "status" in out ? c.json({ ...out, status: undefined }, (out as { status: 400 | 404 | 409 }).status) : c.json(out));

const startBody = z.object({ count: z.number().int().min(1).max(3).optional(), screen: z.boolean().optional() }).strict();
const keepBody = z.object({ sketch: z.string().min(1), pins: z.union([z.array(z.string()), z.string()]).optional() }).strict();

sketchRoutes.post("/:slug/ideas/:key/sketches", async (c) => {
  const raw = await c.req.json().catch(() => ({}));
  const body = startBody.safeParse(raw ?? {});
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "count: 1 to 3, screen: true or false" }, 400);
  try {
    return answer(c, await withDb((db) => startSketchRound(db, c.req.param("slug"), c.req.param("key"), body.data, ownerCtx, deps)));
  } catch (e) {
    return fail(c, e);
  }
});

sketchRoutes.get("/:slug/ideas/:key/sketches", async (c) => {
  try {
    return c.json(await withDb((db) => roundsOf(db, c.req.param("slug"), c.req.param("key"))));
  } catch (e) {
    return fail(c, e);
  }
});

sketchRoutes.post("/:slug/sketches/:round/keep", async (c) => {
  const body = keepBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "sketch: the sketch's id; pins: what is wrong with it, one per line" }, 400);
  try {
    return answer(c, await withDb((db) => keepSketch(db, c.req.param("slug"), c.req.param("round"), { sketch: body.data.sketch, pins: body.data.pins ?? [] }, ownerCtx, deps)));
  } catch (e) {
    return fail(c, e);
  }
});

sketchRoutes.post("/:slug/sketches/:round/discard", async (c) => {
  try {
    return answer(c, await withDb((db) => discardRound(db, c.req.param("slug"), c.req.param("round"), ownerCtx, deps)));
  } catch (e) {
    return fail(c, e);
  }
});

sketchRoutes.get("/:slug/ideas/:key/what-happens", async (c) => {
  try {
    return c.json({ record: await withDb((db) => whatHappensRead(db, c.req.param("slug"), c.req.param("key"))) });
  } catch (e) {
    return fail(c, e);
  }
});

sketchRoutes.post("/:slug/ideas/:key/what-happens", async (c) => {
  try {
    return c.json({ record: await withDb((db) => whatHappensFor(db, c.req.param("slug"), c.req.param("key"), ownerCtx, deps)) });
  } catch (e) {
    return fail(c, e);
  }
});

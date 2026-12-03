// PLA-I3-9 (Tu uso es la ley): the owner's walks through a change's preview. Mounted under /api/projects after the
// session check, so only the screen's cookie opens them; an MCP Bearer never does (src/app.ts). No page uses them yet
// (a later step builds it); the words it will show are in ui/src/lib/walk.ts.
//   GET  /api/projects/:slug/world/:key/walks              every walk of the ticket: steps as lines, replays, repairs
//   POST /api/projects/:slug/world/:key/walks              {behaviour_id}: start recording; answers the preview's url
//   POST /api/projects/:slug/world/:key/walks/:id/events   {events}: what the recorder saw (the proxy posts the same)
//   POST /api/projects/:slug/world/:key/walks/:id/ok       «Así está bien»: the walk becomes the behaviour's scenario
//   POST /api/projects/:slug/world/:key/walks/:id/discard  drop it
// The owner's route GET /api/projects/:slug/world/:key (src/api/world.ts) shows each walk-made scenario with its walk
// and every repair.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { webCtx } from "../mcp/tx.js";
import { entregaRead } from "../captures/prueba.js";
import { WALK_WORDS } from "../../ui/src/lib/walk.js";
import { startWalkProxy, stopWalkProxy } from "../world/walk-proxy.js";
import { appendWalkEvents, approveWalk, discardWalk, listWalks, startWalk, WALK_EVENTS_PER_POST } from "../world/walks.js";

export type WalkRouteDeps = { target?: (slug: string, key: string) => number | null };
let deps: WalkRouteDeps = {};
/** Tests name the preview's port; null puts the real lookup back. */
export const setWalkRouteDeps = (d: WalkRouteDeps | null): void => {
  deps = d ?? {};
};

// The preview the walk goes through: the delivery's running copy of this same ticket.
const previewPort = (slug: string, key: string): number | null => {
  if (deps.target) return deps.target(slug, key);
  const e = entregaRead(slug);
  return e && e.phase === "live" && e.port && e.key === key ? e.port : null;
};

export const walkRoutes = new Hono();

const fail = (c: Context, e: unknown) => {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
};

walkRoutes.get("/:slug/world/:key/walks", async (c) => {
  try {
    return c.json(await withDb((db) => listWalks(db, { project: c.req.param("slug"), key: c.req.param("key") })));
  } catch (e) {
    return fail(c, e);
  }
});

const startBody = z.object({ behaviour_id: z.string().min(1) });

walkRoutes.post("/:slug/world/:key/walks", async (c) => {
  const body = startBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "behaviour_id: el comportamiento que vas a recorrer" }, 400);
  const slug = c.req.param("slug");
  const key = c.req.param("key");
  const target = previewPort(slug, key);
  if (!target) return c.json({ error: "WORLD_UNAVAILABLE", reason: "no_preview_running", hint: WALK_WORDS.es.previewOff }, 409);
  try {
    const started = await withDb((db) => startWalk(db, { project: slug, key, behaviour_id: body.data.behaviour_id }, webCtx));
    const walkId = started.walk.id;
    const { port } = await startWalkProxy({
      walkId,
      target,
      onEvents: (events) => withDb((db) => appendWalkEvents(db, { project: slug, key, walk_id: walkId, events }, webCtx)),
    });
    // The same host the screen is on, so the browser sends the session cookie to the proxy too.
    const host = new URL(c.req.url).hostname === "127.0.0.1" ? "127.0.0.1" : "localhost";
    return c.json({ ...started, url: `http://${host}:${port}/` });
  } catch (e) {
    return fail(c, e);
  }
});

const eventsBody = z.object({ events: z.array(z.unknown()).max(WALK_EVENTS_PER_POST * 10) });

walkRoutes.post("/:slug/world/:key/walks/:id/events", async (c) => {
  const body = eventsBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "events: lo que viste y pulsaste" }, 400);
  try {
    return c.json(await withDb((db) => appendWalkEvents(db, { project: c.req.param("slug"), key: c.req.param("key"), walk_id: c.req.param("id"), events: body.data.events }, webCtx)));
  } catch (e) {
    return fail(c, e);
  }
});

walkRoutes.post("/:slug/world/:key/walks/:id/ok", async (c) => {
  try {
    const out = await withDb((db) => approveWalk(db, { project: c.req.param("slug"), key: c.req.param("key"), walk_id: c.req.param("id") }, webCtx));
    await stopWalkProxy(c.req.param("id"));
    return c.json(out);
  } catch (e) {
    return fail(c, e);
  }
});

walkRoutes.post("/:slug/world/:key/walks/:id/discard", async (c) => {
  try {
    const out = await withDb((db) => discardWalk(db, { project: c.req.param("slug"), key: c.req.param("key"), walk_id: c.req.param("id") }, webCtx));
    await stopWalkProxy(c.req.param("id"));
    return c.json(out);
  } catch (e) {
    return fail(c, e);
  }
});

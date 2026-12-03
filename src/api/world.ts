// PLA-I3-8 (El mundo): the owner's side of a ticket's behaviours. Mounted under /api/projects after the session check,
// so only the screen's cookie opens it; an MCP Bearer never does (src/app.ts). The owner may read the hidden parts.
//   GET  /api/projects/:slug/world/:key                   behaviours, each with its scenarios, checks and results
//   POST /api/projects/:slug/world/:key/behaviours         {text}: the owner's own words, approved as he writes them
//   POST /api/projects/:slug/world/:key/behaviours/:id     {state: "approved" | "retired"}: approve one an agent recorded, or retire one
// No page uses them yet; they are the routes a screen page will call.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { webCtx } from "../mcp/tx.js";
import { BEHAVIOUR_TEXT_MAX, decideBehaviour, listBehaviours, proposeBehaviour } from "../world/records.js";
import { clipFrameFile, clipsRead } from "../world/clips.js";
import { readClipFile } from "../captures/clip.js";

export const worldRoutes = new Hono();

const fail = (c: Context, e: unknown) => {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
};

worldRoutes.get("/:slug/world/:key", async (c) => {
  try {
    return c.json(await withDb((db) => listBehaviours(db, { project: c.req.param("slug"), key: c.req.param("key") }, { kind: "owner" })));
  } catch (e) {
    return fail(c, e);
  }
});

const addBody = z.object({ text: z.string().trim().min(1).max(BEHAVIOUR_TEXT_MAX) });

worldRoutes.post("/:slug/world/:key/behaviours", async (c) => {
  const body = addBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "text: lo que tú ves cuando funciona, con tus palabras" }, 400);
  try {
    return c.json(await withDb((db) => proposeBehaviour(db, { project: c.req.param("slug"), key: c.req.param("key"), text: body.data.text }, webCtx)));
  } catch (e) {
    return fail(c, e);
  }
});

const decideBody = z.object({ state: z.enum(["approved", "retired"]) });

worldRoutes.post("/:slug/world/:key/behaviours/:id", async (c) => {
  const body = decideBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "state: approved o retired" }, 400);
  try {
    return c.json(await withDb((db) => decideBehaviour(db, { project: c.req.param("slug"), key: c.req.param("key"), id: c.req.param("id"), state: body.data.state }, webCtx)));
  } catch (e) {
    return fail(c, e);
  }
});

// PLA-I3-10 (Video de prueba): the verifier's clips of a ticket, for the delivery card, and each frame's picture.
//   GET /api/projects/:slug/world/:key/clips                      {on, clips}: per approved behaviour its latest clip
//   GET /api/projects/:slug/world/:key/clips/:id/:n/:side.png     one frame's old or new side
worldRoutes.get("/:slug/world/:key/clips", async (c) => {
  try {
    return c.json(await withDb((db) => clipsRead(db, { project: c.req.param("slug"), key: c.req.param("key") })));
  } catch (e) {
    return fail(c, e);
  }
});

worldRoutes.get("/:slug/world/:key/clips/:id/:n/:side", async (c) => {
  const side = c.req.param("side").replace(/\.png$/, "");
  const at = await withDb((db) => clipFrameFile(db, { project: c.req.param("slug"), key: c.req.param("key"), id: c.req.param("id"), n: Number(c.req.param("n")), side }));
  const png = at ? readClipFile(at.slug, at.file) : null;
  if (!png) return c.json({ error: "NOT_FOUND" }, 404);
  return c.body(new Uint8Array(png), 200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" });
});

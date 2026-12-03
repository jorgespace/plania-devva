// PLA-I3-15 «Cuándo me pregunta»: the owner's routes. Mounted under /api/projects after the session check, so only the
// screen's cookie opens them; an MCP Bearer or a run's token never does (src/app.ts). No page uses them yet (the
// screen's page is a later step); the words are in ui/src/lib/cuando-pregunta.ts.
//   GET  /api/projects/:slug/asking                    every kind: its level, the choices, the offer, plan used per accepted change
//   PUT  /api/projects/:slug/asking/:kind              {level}: the owner's switch (accepting an offer is this, too)
//   GET  /api/projects/:slug/asking/sample             the changes Plania landed that were drawn to reach him one by one
//   POST /api/projects/:slug/asking/sample/:id/seen    he has looked at one
//   GET  /api/projects/:slug/asking/reel?day=YYYY-MM-DD the day's reel: the other landed changes, with their clips
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { webCtx } from "../mcp/tx.js";
import { askingRead, markSeen, reelRead, sampleRead, switchLevel } from "../asking/read.js";

export const askingRoutes = new Hono();

const fail = (c: Context, e: unknown) => {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
};
const ownerCtx = { ...webCtx, tool: "screen.asking" };

askingRoutes.get("/:slug/asking", async (c) => {
  try {
    return c.json(await withDb((db) => askingRead(db, c.req.param("slug"))));
  } catch (e) {
    return fail(c, e);
  }
});

const levelBody = z.object({ level: z.string() }).strict();

askingRoutes.put("/:slug/asking/:kind", async (c) => {
  const body = levelBody.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return c.json({ error: "INVALID_BODY", hint: "level: always, at_end or on_failure" }, 400);
  try {
    const out = await withDb((db) => switchLevel(db, c.req.param("slug"), c.req.param("kind"), body.data.level, ownerCtx));
    if ("error" in out) return c.json(out, out.status);
    return c.json(out);
  } catch (e) {
    return fail(c, e);
  }
});

askingRoutes.get("/:slug/asking/sample", async (c) => {
  try {
    return c.json(await withDb((db) => sampleRead(db, c.req.param("slug"))));
  } catch (e) {
    return fail(c, e);
  }
});

askingRoutes.post("/:slug/asking/sample/:id/seen", async (c) => {
  try {
    const ok = await withDb((db) => markSeen(db, c.req.param("slug"), c.req.param("id"), ownerCtx));
    return ok ? c.json({ ok: true }) : c.json({ error: "NOT_FOUND" }, 404);
  } catch (e) {
    return fail(c, e);
  }
});

askingRoutes.get("/:slug/asking/reel", async (c) => {
  try {
    const out = await withDb((db) => reelRead(db, c.req.param("slug"), c.req.query("day") ?? null));
    return out ? c.json(out) : c.json({ error: "INVALID_BODY", hint: "day: YYYY-MM-DD" }, 400);
  } catch (e) {
    return fail(c, e);
  }
});

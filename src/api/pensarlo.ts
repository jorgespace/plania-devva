// PLA-I3-16 «Pensarlo mejor»: the owner's routes. Mounted under /api/projects after the session check, so only the
// screen's cookie opens them; an MCP Bearer or a run's token never does (src/app.ts). PLA-I86-5: the step ficha's
// «Pensarlo mejor» button uses them; the POST also refuses a request that carries a Bearer even with a cookie (as the
// release route does), and the GET says whether a use may start now (allowed, why). The words are in
// ui/src/lib/pensarlo.ts.
//   POST /api/projects/:slug/tasks/:key/pensarlo   {question, facts?, sides?}: start a use on a ticket at «Siempre»
//   GET  /api/projects/:slug/tasks/:key/pensarlo   the ticket's uses: status, and for a finished one its two options at
//                                                  most and the judge's pick; never the drafts, the critic's notes or
//                                                  any run's text; allowed and why (below_always, open, cap) for
//                                                  the button
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { webCtx } from "../mcp/tx.js";
import { startUse, usesOf } from "../runner/deliberate/use.js";

export const pensarloRoutes = new Hono();

const fail = (c: Context, e: unknown) => {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
};
const ownerCtx = { ...webCtx, tool: "screen.pensarlo" };

const body = z
  .object({
    question: z.string().min(1).max(600),
    facts: z.array(z.string().max(600)).max(12).optional(),
    sides: z.array(z.string().max(40)).max(5).optional(),
  })
  .strict();

pensarloRoutes.post("/:slug/tasks/:key/pensarlo", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "HUMAN_ONLY", hint: "a deliberation starts from the owner's screen only" }, 403);
  const b = body.safeParse(await c.req.json().catch(() => undefined));
  if (!b.success) return c.json({ error: "INVALID_BODY", hint: "question, and optionally facts and sides" }, 400);
  try {
    const out = await withDb((db) => startUse(db, { project: c.req.param("slug"), key: c.req.param("key"), ...b.data }, { human: true }, ownerCtx));
    return c.json(out, 202);
  } catch (e) {
    return fail(c, e);
  }
});

pensarloRoutes.get("/:slug/tasks/:key/pensarlo", async (c) => {
  try {
    return c.json(await withDb((db) => usesOf(db, c.req.param("slug"), c.req.param("key"))));
  } catch (e) {
    return fail(c, e);
  }
});

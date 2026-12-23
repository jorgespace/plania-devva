// PLA-I104: Equipo › Revisiones, a project's checks (src/runner/review-checks.ts). Mounted on companyRoutes, so only
// the owner's session cookie reaches them (a Bearer is 403 before any of this runs): agents propose a check through
// MCP, never approve one here.
//   GET  /api/company/projects/:slug/revisiones        {checks: ReviewCheckView[]} (empty for a project with none)
//   GET  /api/company/projects/:slug/revisiones/:id    {check} — another project's check is 404 REVIEW_CHECK_NOT_FOUND
// PLA-I104-3:
//   POST /api/company/projects/:slug/revisiones/ask         {lesson} «Volverla revisión»: queues the PO once → {request, queued, check}
//   POST /api/company/projects/:slug/revisiones/:id/decide  {action: approve | edit | postpone | keep-lesson, name?, what?, runs_on?, message?, command?, test_file?}
// PLA-I104-4:
//   POST /api/company/projects/:slug/revisiones/:id/switch  {action: off | on | fix | retire | ask-fix, with_fix?, what?, command?, message?}
// PLA-I104-5:
//   POST /api/company/projects/:slug/revisiones/catches/:catch/no-sirve  «No sirve» on one catch → {catch, already, turned_off, check}
//   GET  .../revisiones also answers totals {caught_month, reached_you, off}
// Errors: 400 REVIEW_CHECK_INVALID, 404 PROJECT_NOT_FOUND | REVIEW_CHECK_NOT_FOUND | REVIEW_CATCH_NOT_FOUND | LESSON_NOT_FOUND | AGENT_NOT_FOUND, 409 REVIEW_CHECK_STATE.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { ToolError } from "../mcp/errors.js";
import { checkOf, checksOf, totalsOf } from "../runner/review-checks.js";
import { askCheck, decideCheck, markNotUseful, switchCheck } from "../runner/review-proposals.js";

export const revisionesRoutes = new Hono();

const act = async (c: Context, run: () => Promise<Response>) => {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
    throw e;
  }
};

revisionesRoutes.get("/projects/:slug/revisiones", (c) =>
  act(c, async () =>
    c.json(
      await withDb(async (db) => {
        const checks = await checksOf(db, c.req.param("slug"));
        return { checks, totals: await totalsOf(db, c.req.param("slug"), checks) };
      }),
    ),
  ),
);
revisionesRoutes.get("/projects/:slug/revisiones/:id", (c) => act(c, async () => c.json({ check: await withDb((db) => checkOf(db, c.req.param("slug"), c.req.param("id"))) })));

const OWNER = { owner: true };
async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: "INVALID_BODY" }, 400);
  return parsed.data;
}

revisionesRoutes.post("/projects/:slug/revisiones/ask", async (c) => {
  const input = await body(c, z.object({ lesson: z.string().uuid() }).strict());
  if (input instanceof Response) return input;
  return act(c, async () => c.json(await withDb((db) => askCheck(db, c.req.param("slug"), input.lesson, OWNER))));
});

const Fields = z
  .object({
    action: z.enum(["approve", "edit", "postpone", "keep-lesson"]),
    name: z.string().max(200).optional(),
    what: z.string().max(1200).optional(),
    runs_on: z.enum(["product_test", "plania_step", "photo"]).optional(),
    message: z.string().max(1200).optional(),
    command: z.string().max(800).nullable().optional(),
    test_file: z.string().max(400).nullable().optional(),
  })
  .strict();
revisionesRoutes.post("/projects/:slug/revisiones/:id/decide", async (c) => {
  const input = await body(c, Fields);
  if (input instanceof Response) return input;
  const { action, ...edit } = input;
  return act(c, async () => {
    const slug = c.req.param("slug");
    const row = await withDb((db) => decideCheck(db, slug, c.req.param("id"), action, OWNER, edit));
    return c.json({ check: await withDb((db) => checkOf(db, slug, row.id)) });
  });
});

revisionesRoutes.post("/projects/:slug/revisiones/:id/switch", async (c) => {
  const input = await body(
    c,
    z
      .object({ action: z.enum(["off", "on", "fix", "retire", "ask-fix"]), with_fix: z.boolean().optional(), what: z.string().max(1200).optional(), command: z.string().max(800).nullable().optional(), message: z.string().max(1200).optional() })
      .strict(),
  );
  if (input instanceof Response) return input;
  const { action, ...rest } = input;
  return act(c, async () => {
    const slug = c.req.param("slug");
    const row = await withDb((db) => switchCheck(db, slug, c.req.param("id"), action, OWNER, rest));
    return c.json({ check: await withDb((db) => checkOf(db, slug, row.id)) });
  });
});

revisionesRoutes.post("/projects/:slug/revisiones/catches/:catch/no-sirve", (c) =>
  act(c, async () => {
    const slug = c.req.param("slug");
    const r = await withDb((db) => markNotUseful(db, slug, c.req.param("catch"), { owner: true }));
    return c.json({ catch: r.catch, already: r.already, turned_off: r.turned_off, check: await withDb((db) => checkOf(db, slug, r.check)) });
  }),
);

// PLA-I3-17: the owner's new screen (docs/screen.md). The session cookie only, like the company routes: a Bearer (any
// agent token, a run's token) is 403 even with a cookie, no cookie is 401. No MCP tool reaches these.
//   GET  /api/screen/setting                 {screen}: "compania" (default) or "nueva"
//   PUT  /api/screen/setting {screen}        the owner's switch
//   GET  /api/screen                         the header's facts and Te toca's cards (src/screen/read.ts)
//   GET  /api/screen/producto                PLA-I3-18: the map of the product (src/screen/producto.ts), derived from
//                                            scenario results on every read. There is no write route for it.
//   POST /api/screen/stop                    «Parar todo» (src/screen/stop-all.ts) → {paused, already, stopped, lines}
//   POST /api/screen/delete/:id {name, code} Borrar on a delivery that deletes data: the name and the code the screen
//                                            showed, checked here, then Aceptar's own action (company-decisions.ts)
// Resuming is Compañía's own switch (POST /api/company/switch {paused: false}).
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { SESSION_COOKIE, verifySession } from "../auth/session.js";
import { withDb } from "../db/client.js";
import { actOnDecision, decisionsRead } from "./company-decisions.js";
import { deletingCard, screenRead } from "../screen/read.js";
import { productMap } from "../screen/producto.js";
import { SCREENS, readScreen, setScreen } from "../screen/setting.js";
import { stopEverything, type StopAllDeps } from "../screen/stop-all.js";
import { deleteConfirmed, ownerLine } from "../../ui/src/lib/pantalla.js";

export const screenRoutes = new Hono();

// Tests inject the runner's stop, the engine and the clock here; nothing else sets it.
let stopDeps: StopAllDeps = {};
export const setStopAllDeps = (d: StopAllDeps | null): void => {
  stopDeps = d ?? {};
};

screenRoutes.use("*", async (c, next) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "FORBIDDEN", hint: "the owner's screen only" }, 403);
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  await next();
});

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: "INVALID_BODY" }, 400);
  return parsed.data;
}

screenRoutes.get("/setting", async (c) => c.json({ screen: await withDb((db) => readScreen(db)) }));

screenRoutes.put("/setting", async (c) => {
  const b = await body(c, z.object({ screen: z.enum(SCREENS) }).strict());
  if (b instanceof Response) return b;
  return c.json({ screen: await withDb((db) => setScreen(db, b.screen)) });
});

screenRoutes.get("/", async (c) => c.json(await withDb((db) => screenRead(db, stopDeps.now?.() ?? new Date()))));

screenRoutes.get("/producto", async (c) => c.json(await withDb((db) => productMap(db, stopDeps.now?.() ?? new Date()))));

screenRoutes.post("/stop", async (c) => c.json(await withDb((db) => stopEverything(db, stopDeps))));

screenRoutes.post("/delete/:id", async (c) => {
  const b = await body(c, z.object({ name: z.string().max(300), code: z.string().max(12) }).strict());
  if (b instanceof Response) return b;
  const id = c.req.param("id");
  const out = await withDb(async (db) => {
    const card = await deletingCard(db, id);
    if (!card) return { error: "NOT_A_DELETE", status: 404 as const };
    if (!deleteConfirmed(b, ownerLine(card.title), id)) return { error: "DELETE_NOT_CONFIRMED", status: 409 as const };
    const d = (await decisionsRead(db)).find((x) => x.id === id);
    const action = d?.actions.includes("fusionar") ? "fusionar" : "aceptar";
    return actOnDecision(db, id, { action });
  });
  if ("error" in out) {
    const { status, ...rest } = out;
    return c.json(rest, status);
  }
  return c.json(out);
});

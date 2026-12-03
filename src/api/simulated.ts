// PLA-I3-19 (usuarios simulados, docs/maintenance.md): the owner's routes for his simulated users. Mounted under
// /api/projects after the session check, so only the screen's cookie opens them; an MCP Bearer or a run's token never
// does (src/app.ts). No page uses them yet: the map shows their number on each part's tile.
//   GET  /api/projects/:slug/simulated-users              every simulated user, its part, goal, steps and last walk
//   POST /api/projects/:slug/simulated-users              {part_id, goal, steps}: a new simulated user
//   POST /api/projects/:slug/simulated-users/:id/retire   it walks no more and leaves the count
// None starts a walk: walks start only at night with plan left over (src/runner/night/people.ts).
import { Hono } from "hono";
import { withDb } from "../db/client.js";
import { readerOf } from "../store/port.js";
import { createSimulatedUser, listSimulatedUsers, retireSimulatedUser } from "../world/simulated.js";

export const simulatedRoutes = new Hono();

simulatedRoutes.get("/:slug/simulated-users", async (c) => {
  const out = await withDb(async (db) => {
    const p = await readerOf(db).get("projects", { slug: c.req.param("slug") });
    return p ? { users: await listSimulatedUsers(db, p.id) } : null;
  });
  return out ? c.json(out) : c.json({ error: "PROJECT_NOT_FOUND" }, 404);
});

simulatedRoutes.post("/:slug/simulated-users", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const out = await withDb(async (db) => {
    const p = await readerOf(db).get("projects", { slug: c.req.param("slug") });
    return p ? createSimulatedUser(db, p.id, body ?? {}) : null;
  });
  if (!out) return c.json({ error: "PROJECT_NOT_FOUND" }, 404);
  if (!out.ok) {
    const { ok: _ok, ...refusal } = out;
    return c.json(refusal, out.error === "NO_PART" ? 404 : out.error === "TOO_MANY" ? 409 : 400);
  }
  const u = out.user;
  return c.json({ id: u.id, part_id: u.taskId ?? u.goalId, goal: u.goal, steps: u.steps, state: u.state });
});

simulatedRoutes.post("/:slug/simulated-users/:id/retire", async (c) => {
  const done = await withDb(async (db) => {
    const p = await readerOf(db).get("projects", { slug: c.req.param("slug") });
    return p ? retireSimulatedUser(db, p.id, c.req.param("id")) : false;
  });
  return done ? c.json({ id: c.req.param("id"), state: "retired" }) : c.json({ error: "NOT_FOUND" }, 404);
});

// PLA-I3-14 (El turno de noche): the owner's routes. Mounted under /api/projects after the session check, so only the
// screen's cookie opens them; an MCP Bearer or a run's token never does (src/app.ts). No page uses them yet (the
// screen's page is a later step); the words are in ui/src/lib/turno-noche.ts.
//   GET  /api/projects/:slug/night                     the setting, whether it is night, the week's share used, the
//                                                      window, every mission with its attempts, and tonight's order
//   POST /api/projects/:slug/night/missions/:id/stop   the owner stops a mission at its next boundary
// Neither lands, merges or publishes anything.
import { Hono } from "hono";
import { withDb } from "../db/client.js";
import type { Db } from "../db/client.js";
import { readerOf } from "../store/port.js";
import { stopMission } from "../runner/night/missions.js";
import { candidates } from "../runner/night/index.js";
import { attemptEstimate, nightBudget, valueOf } from "../runner/night/plan.js";
import { isNight, nightOf } from "../runner/night/settings.js";

export const nightRoutes = new Hono();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function nightRead(db: Db, slug: string, now = new Date()) {
  const r = readerOf(db);
  const p = await r.get("projects", { slug });
  if (!p) return null;
  const missions = await r.find("nightMissions", { projectId: p.id }, { orderBy: [{ column: "createdAt", desc: true }] });
  const tasks = new Map((missions.length ? await r.find("tasks", { id: missions.map((m) => m.taskId) }) : []).map((t) => [t.id, t]));
  const estimate = await attemptEstimate(db, p.id, now);
  const order = (await candidates(db, now)).filter((c) => c.project.id === p.id).map((c) => c.mission.id);
  return {
    project: p.slug,
    settings: nightOf(p.settings),
    night_now: isNight(p.settings, now),
    budget: await nightBudget(db, p, now),
    estimate,
    missions: missions.map((m) => {
      const t = tasks.get(m.taskId);
      return {
        id: m.id,
        key: m.taskKey,
        title: t?.title ?? null,
        state: m.state,
        end_reason: m.endReason,
        attempts: m.attempts,
        budget: { attempts: m.budgetAttempts, plan_tokens: m.budgetTokens },
        used_tokens: m.usedTokens,
        value: t ? valueOf(t) : null,
        next: order.indexOf(m.id) >= 0 ? order.indexOf(m.id) + 1 : null,
        card: !!m.cardQuestionId,
        created_at: m.createdAt.toISOString(),
        ended_at: m.endedAt?.toISOString() ?? null,
      };
    }),
  };
}

nightRoutes.get("/:slug/night", async (c) => {
  const out = await withDb((db) => nightRead(db, c.req.param("slug")));
  return out ? c.json(out) : c.json({ error: "PROJECT_NOT_FOUND" }, 404);
});

nightRoutes.post("/:slug/night/missions/:id/stop", async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "NOT_FOUND" }, 404);
  const out = await withDb(async (db) => {
    const p = await readerOf(db).get("projects", { slug: c.req.param("slug") });
    const m = p ? await readerOf(db).get("nightMissions", { id, projectId: p.id }) : undefined;
    if (!m) return null;
    const next = await stopMission(db, m, new Date());
    return { id: next.id, state: next.state, end_reason: next.endReason };
  });
  return out ? c.json(out) : c.json({ error: "NOT_FOUND" }, 404);
});

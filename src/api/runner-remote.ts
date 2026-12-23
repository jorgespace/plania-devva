// PLA-I60-8 (T8): the three routes a runner worker on another machine calls (src/runner/remote.ts says what each does).
// Mounted at /api/runner before the session check: the screen cookie never opens them, only a worker token
// (`Authorization: Bearer plw_…`, issued with `pnpm worker:token`, stored as a sha256). Any other Bearer is refused.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { withDb } from "../db/client.js";
import { admitRemote, finishRemote, heartbeatRemote, workerOfToken, type RemoteWorkerRow } from "../runner/remote.js";
import { kickQueue } from "../runner/queue.js";

export const runnerRemoteRoutes = new Hono();

async function authed(c: Context): Promise<RemoteWorkerRow | Response> {
  const worker = await withDb((db) => workerOfToken(db, c.req.header("Authorization")));
  if (!worker) return c.json({ error: "UNAUTHORIZED" }, 401);
  return worker;
}

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "INVALID_BODY" }, 400);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return c.json({ error: "INVALID_BODY", issues: parsed.error.issues.slice(0, 5) }, 400);
  return parsed.data;
}

// The worker names itself in every body; a token opens only its own worker.
const named = (worker: RemoteWorkerRow, id: string, c: Context): Response | null => (id === worker.id ? null : c.json({ error: "WRONG_WORKER" }, 403));

const ADMIT = z
  .object({
    worker: z.string().min(1).max(80),
    capacity: z.number().int().min(0).max(64),
    projects: z.array(z.string().min(1).max(64)).max(200),
    free_mb: z.number().nonnegative().nullable().optional(),
    free_disk_gb: z.number().nonnegative().nullable().optional(),
    root: z.string().min(1).max(500).refine((p) => /^(\/|[A-Za-z]:[\\/])/.test(p), "absolute path"),
    home: z.string().min(1).max(500).refine((p) => /^(\/|[A-Za-z]:[\\/])/.test(p), "absolute path"),
  })
  .strict();

runnerRemoteRoutes.post("/admit", async (c) => {
  const worker = await authed(c);
  if (worker instanceof Response) return worker;
  const b = await body(c, ADMIT);
  if (b instanceof Response) return b;
  const wrong = named(worker, b.worker, c);
  if (wrong) return wrong;
  const out = await withDb((db) => admitRemote(db, worker, { capacity: b.capacity, projects: b.projects, freeMb: b.free_mb ?? null, freeDiskGb: b.free_disk_gb ?? null, root: b.root, home: b.home }));
  if (out.error) return c.json({ error: out.error, launches: [], ended: [] }, 503);
  return c.json(out);
});

const HEARTBEAT = z
  .object({
    worker: z.string().min(1).max(80),
    live: z.array(z.object({ run_id: z.string().uuid(), pid: z.number().int().positive().nullable().optional(), log_path: z.string().max(500).nullable().optional() }).strict()).max(200),
  })
  .strict();

runnerRemoteRoutes.post("/heartbeat", async (c) => {
  const worker = await authed(c);
  if (worker instanceof Response) return worker;
  const b = await body(c, HEARTBEAT);
  if (b instanceof Response) return b;
  const wrong = named(worker, b.worker, c);
  if (wrong) return wrong;
  return c.json(await withDb((db) => heartbeatRemote(db, worker, b.live)));
});

const FINISH = z
  .object({
    worker: z.string().min(1).max(80),
    run_id: z.string().uuid(),
    exit: z.object({ code: z.number().int().nullable(), signal: z.string().max(20).nullable(), timed_out: z.boolean().optional(), stopped_by: z.string().max(200).nullable().optional() }).strict().optional(),
    log: z.string().max(40 * 1024 * 1024).optional(),
    failed: z.string().min(1).max(500).optional(),
  })
  .strict()
  .refine((b) => !!b.exit !== !!b.failed, "exit or failed, one of them");

runnerRemoteRoutes.post("/finish", async (c) => {
  const worker = await authed(c);
  if (worker instanceof Response) return worker;
  const b = await body(c, FINISH);
  if (b instanceof Response) return b;
  const wrong = named(worker, b.worker, c);
  if (wrong) return wrong;
  const out = await withDb((db) =>
    finishRemote(db, worker, { runId: b.run_id, exit: b.exit ? { ...b.exit, signal: b.exit.signal as NodeJS.Signals | null } : undefined, log: b.log, failed: b.failed }),
  );
  // A slot is free: the next admission need not wait for its timer.
  if (out.finished) kickQueue();
  return c.json(out);
});

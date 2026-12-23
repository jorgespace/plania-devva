import { Hono, type Context } from "hono";
import { alcanceOf } from "../captures/codigo-real.js";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { streamSSE } from "hono/streaming";
import { NOT_ACTIVITY } from "../state/activity.js"; // PLA-I83-5: loop.diff is not activity
import { stalledOf } from "../state/stalled.js";
import { z } from "zod";
import { verifyPassword } from "../auth/password.js";
import { firstStart, firstStartOpen, fromLoopback } from "../auth/first-start.js";
import { clearLightSettings, lightSettingsView, saveLightSettings, testLight } from "../light/settings.js";
import { clearFailures, noteFailure, waitSeconds } from "../auth/login-limit.js";
import { storedPasswordHash } from "../install-state.js";
import { LANGUAGES, installLanguage, languageChosen, saveLanguage } from "../language.js";
import { SESSION_COOKIE, createSession, sessionCookieOptions, verifySession } from "../auth/session.js";
import { issueToken, listTokens, revokeToken, TOKEN_SCOPES } from "../auth/tokens.js";
import { withDb, type Db } from "../db/client.js";
import { bus } from "../events.js";
import { backupFindings, backupStatus } from "../jobs/backup.js";
import { recheckGithubProject, recheckRelease } from "../jobs/github.js";
import { machineInventory, machineTotals, thisMachine } from "../jobs/machine/index.js";
import { ownerReleaseFootprint } from "../mcp/footprint.js";
import { delegationEnabled, markDelegatedReviewed, setDelegationEnabled } from "../mcp/delegate.js";
import { resolveHumanAction, SETTLED_STATUSES } from "../mcp/blockers.js";
import { waiveCheck } from "../mcp/checks.js";
import { listDecisions } from "../mcp/decisions.js";
import { footprintFindings } from "../mcp/footprint-audit.js";
import { ideaWaits } from "../mcp/ideas.js";
import { inbox } from "../mcp/inbox.js";
import { signedOutNow } from "../runner/signed-out-now.js";
import { auditCounts, fixFinding, projectAudit } from "../mcp/orden.js";
import { isGating } from "../mcp/owner-lines.js";
import { etapaRow, projectEtapas, tableroOf, zonasRow } from "./etapa.js";
import { setProject } from "../mcp/project.js";
import { shipDeps, shipRelease } from "../mcp/release-ship.js";
import { ToolError, findProject, findTask, taskFull } from "../mcp/queries.js";
import { answer } from "../mcp/questions.js";
import { nextStepLine, resumeDigest, resumeLine } from "../mcp/resume.js";
import { WEB_ACTOR, iso, webCtx, writeTx } from "../mcp/tx.js";
import { claim, createTask, setTask } from "../mcp/writes.js";
import { subscribe, unsubscribe, vapidConfig } from "../push.js";
import { readerOf } from "../store/port.js";
import { gt, type Row } from "../store/types.js";
import { teamRoutes } from "./team.js";
import { goalsApi } from "./goals.js";
import { delegationRoutes } from "./delegation.js";
import { dashboardRoutes } from "./dashboard.js";
import { usageRoutes } from "./usage.js";
import { companyRoutes } from "./company.js";
import { screenRoutes } from "./screen.js";
import { pedidoImageRoutes } from "./pedido-images.js";
import { oficioRefRoutes } from "./company-oficio-refs.js";
import { marcaRoutes } from "./marca.js";
import { plumbing } from "./company-org.js";
import { streamRead } from "./stream-read.js";
import { threadRoutes } from "./threads.js";
import { captureRoutes } from "./captures.js";
import { maquinasRoutes, tableroRoutes } from "./maquinas.js";
import { machineCheckRoutes } from "./machine-check.js";
import { guiaRoutes } from "./guia.js";
import { markQuietHome, onboardingRoutes, quietHomeSlug } from "./onboarding.js";
import { offeredFolders } from "../folders.js";
import { helpReportRoutes } from "./help-report.js";
import { runnerRemoteRoutes } from "./runner-remote.js";
import { releaseRoutes } from "./release.js";
import { limitsRoutes } from "./limits.js";
import { selfMigrationRoutes } from "./self-migrations.js";
import { qaRoutes } from "./qa.js";
import { askingRoutes } from "./asking.js";
import { pensarloRoutes } from "./pensarlo.js";
import { sketchRoutes } from "./sketches.js";
import { progressRoutes } from "./progress.js";
import { briefApi } from "./brief.js";
import { scoreboardRoutes } from "./scoreboard.js";
import { isOwnerAgent } from "../owner.js";
import { screenTz } from "../locale.js";
import { acceptHoldsOf } from "../asking/at-end.js";
import { ownerClicks } from "./clicks.js";

// JSON API for the screen, behind the plania_session cookie. Separate from /mcp:
// the MCP Bearer never opens it and the cookie never opens /mcp.
export const api = new Hono();
// PLA-I74-1: one owner.click event per write the screen makes (src/api/clicks.ts), mounted before every route.
api.use("*", ownerClicks);

const HEARTBEAT_MS = 25_000;
const LOGIN_DOOR = "login";

// Contract errors keep their detail (e.g. STALE_VERSION carries current_version).
function errorResponse(c: Context, e: unknown) {
  if (e instanceof ToolError) return c.json({ error: e.code, ...e.detail }, e.status);
  throw e;
}

const DECISIONS_LIMIT = 30;
const ACTIVITY_DAYS = 7;

// Events per project per day in the screen's time zone, the last ACTIVITY_DAYS days, oldest first.
// One read for every project; the index draws one small bar per day.
async function activityByProject(db: Db): Promise<Map<string, number[]>> {
  const tz = screenTz();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  // The window is ACTIVITY_DAYS × 24 h back from now. (Postgres subtracted days in its session zone, the
  // server's, which keeps no daylight time, so its days were 24 h too.)
  const rows = await readerOf(db).find("events", { createdAt: gt(new Date(Date.now() - ACTIVITY_DAYS * 86_400_000)) });
  const days = Array.from({ length: ACTIVITY_DAYS }, (_, i) => day.format(new Date(Date.now() - (ACTIVITY_DAYS - 1 - i) * 86_400_000)));
  const out = new Map<string, number[]>();
  const quiet = new Set<string>(NOT_ACTIVITY);
  for (const e of rows) {
    if (quiet.has(e.type)) continue;
    const list = out.get(e.projectId) ?? out.set(e.projectId, days.map(() => 0)).get(e.projectId)!;
    const i = days.indexOf(day.format(e.createdAt));
    if (i >= 0) list[i]! += 1;
  }
  return out;
}

async function readJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  if (!c.req.header("Content-Type")?.startsWith("application/json")) {
    return c.json({ error: "JSON_REQUIRED" }, 415);
  }
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json({ error: "INVALID_BODY" }, 400);
  return parsed.data;
}

// ---- Session

// PLA-I2-2: the hash from .env, else the one first start stored; ten wrong passwords in a minute and the next
// try waits (429 with Retry-After), right or wrong.
api.post("/login", async (c) => {
  const body = await readJson(c, z.object({ password: z.string() }));
  if (body instanceof Response) return body;
  const wait = waitSeconds(LOGIN_DOOR);
  if (wait != null) {
    c.header("Retry-After", String(wait));
    return c.json({ error: "TOO_MANY_TRIES", retry_after: wait }, 429);
  }
  const stored = storedPasswordHash();
  if (!body.password || !stored || !(await verifyPassword(stored, body.password))) {
    noteFailure(LOGIN_DOOR);
    return c.json({ error: "INVALID_PASSWORD" }, 401);
  }
  clearFailures(LOGIN_DOOR);
  setCookie(c, SESSION_COOKIE, createSession(), sessionCookieOptions(c.req.raw));
  return c.body(null, 204);
});

// PLA-I2-2: first start. Open (no session) only while no owner exists; the POST also needs loopback and the
// one-time code the install command printed. Success signs the owner in.
const remoteAddress = (c: Context): string | undefined =>
  (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;

// F5: the default folders, as this machine writes them, only to the browser on this machine while first start is
// open (they hold the OS user's name).
api.get("/first-start", (c) => {
  const open = firstStartOpen();
  const loopback = fromLoopback(remoteAddress(c), c.req.raw);
  return c.json({ open, loopback, ...(open && loopback ? { folders: offeredFolders() } : {}) });
});

api.post("/first-start", async (c) => {
  const body = await readJson(c, z.object({ code: z.string().max(64), name: z.string().max(200), password: z.string().max(1024), time_zone: z.string().max(64), projects_root: z.string().max(500).optional(), worktrees_root: z.string().max(500).optional(), language: z.string().max(8).optional() }).strict());
  if (body instanceof Response) return body;
  const out = await withDb((db) => firstStart(db, body, { loopback: fromLoopback(remoteAddress(c), c.req.raw) }));
  if ("error" in out) {
    if (out.retry_after) c.header("Retry-After", String(out.retry_after));
    const { status, ...rest } = out;
    return c.json(rest, status);
  }
  setCookie(c, SESSION_COOKIE, createSession(), sessionCookieOptions(c.req.raw));
  return c.json(out, 201);
});

// The machine check, before there is a session to open /api/machine-check: the first-start screen links it so the
// owner sees what is missing before finishing. Only while first start is open, and only on loopback.
api.use("/first-start/machine-check", async (c, next) => {
  if (!firstStartOpen()) return c.json({ error: "FIRST_START_CLOSED" }, 410);
  if (!fromLoopback(remoteAddress(c), c.req.raw)) return c.json({ error: "NOT_LOOPBACK" }, 403);
  return next();
});
api.route("/first-start/machine-check", machineCheckRoutes());

api.post("/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: sessionCookieOptions(c.req.raw).secure });
  return c.body(null, 204);
});

// The kill switch for answer_delegated. Screen cookie only. A Bearer is a bot: 403, even with a
// cookie. No cookie and no Bearer: 401. MCP has no tool for this, and this route is not under /mcp.
function delegationAuth(c: Context): Response | null {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) {
    return c.json({ error: "FORBIDDEN", hint: "the kill switch is the screen only" }, 403);
  }
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  return null;
}

api.get("/delegation", async (c) => {
  const refused = delegationAuth(c);
  if (refused) return refused;
  return c.json({ enabled: await withDb((db) => delegationEnabled(db)) });
});

api.post("/delegation", async (c) => {
  const refused = delegationAuth(c);
  if (refused) return refused;
  const body = await readJson(c, z.object({ enabled: z.boolean() }).strict());
  if (body instanceof Response) return body;
  const enabled = await withDb((db) => setDelegationEnabled(db, body.enabled));
  return c.json({ enabled });
});

// PLA-06: the owner marks the delegated answers he saw. Same rule as the kill switch: the
// screen cookie only, never a Bearer, and no MCP tool, so a bot cannot hide its own answers.
api.post("/delegated/reviewed", async (c) => {
  const refused = delegationAuth(c);
  if (refused) return refused;
  const body = await readJson(c, z.object({ ids: z.array(z.string().min(1).max(80)).max(500) }).strict());
  if (body instanceof Response) return body;
  const reviewed = await withDb((db) => markDelegatedReviewed(db, body.ids));
  return c.json({ reviewed });
});

// PLA-I29: runner limits and kill switches. Mounted here, before the session check, so a Bearer
// is told 403 (not 401): the cookie alone opens it (src/api/company.ts checks both).
// PLA-I54-2: pictures on a request (src/api/pedido-images.ts), cookie only, the same way.
api.route("/company", pedidoImageRoutes);
// PLA-I67-4: a seat's references (src/api/company-oficio-refs.ts), cookie only, the same way.
api.route("/company", oficioRefRoutes);
// PLA-I66-3: the Marca door's writes (src/api/marca.ts), cookie only, the same way.
api.route("/company", marcaRoutes);
api.route("/company", companyRoutes);
// PLA-I86-11: the owner's new screen (Te toca, Pedir, Producto; «Parar todo»), cookie only (src/api/screen.ts).
api.route("/screen", screenRoutes);
// PLA-I32-3: the threads, the same way (src/api/threads.ts).
api.route("/threads", threadRoutes);

// PLA-I60-8: runner workers on other machines, their own token only (src/api/runner-remote.ts), before the session check.
api.route("/runner", runnerRemoteRoutes);

// PLA-I2-10: the install's language (src/language.ts). Read without a session: the login and first-start screens
// speak it too, and it says nothing private.
api.get("/language", (c) => c.json({ language: installLanguage(), chosen: languageChosen(), languages: LANGUAGES }));

// Everything below needs a valid session.
api.use("*", async (c, next) => {
  if (!verifySession(getCookie(c, SESSION_COOKIE))) return c.json({ error: "UNAUTHORIZED" }, 401);
  return next();
});

api.get("/session", (c) => c.body(null, 204));

// PLA-I2-10: the owner changes the language in Plomería; the brief follows.
api.put("/language", async (c) => {
  const body = await readJson(c, z.object({ language: z.enum(LANGUAGES) }).strict());
  if (body instanceof Response) return body;
  return c.json({ language: await withDb((db) => saveLanguage(db, body.language)) });
});

// Plania Light set up from the screen (src/light/settings.ts): the page in the ⋯ menu. Any session sees it; only a
// browser on this machine changes it, and never while .env holds the settings. The secret never comes back.
const lightDeps = (c: Context) => ({ loopback: fromLoopback(remoteAddress(c), c.req.raw) });
const lightAnswer = (c: Context, out: Awaited<ReturnType<typeof saveLightSettings>>) =>
  "error" in out ? c.json(out.error === "LIGHT_SETTINGS_INVALID" ? { error: out.error, code: out.code } : { error: out.error }, out.status) : c.json(out);
api.get("/light", async (c) => c.json(await withDb((db) => lightSettingsView(db, lightDeps(c)))));
api.put("/light", async (c) => {
  const body = await readJson(c, z.object({ url: z.string().max(300), secret: z.string().max(300).optional() }).strict());
  if (body instanceof Response) return body;
  return lightAnswer(c, await withDb((db) => saveLightSettings(db, body, lightDeps(c))));
});
api.delete("/light", async (c) => lightAnswer(c, await withDb((db) => clearLightSettings(db, lightDeps(c)))));
api.post("/light/test", async (c) => c.json(await withDb((db) => testLight(db))));

// ---- Projects

// Every project with its generated line, open question count, and all its tasks without scope.
api.get("/projects", async (c) => {
  // F7: the home project, while it holds no work, carries quiet_home; the lists leave it out.
  if (c.req.query("for") === "stream") return c.json(await withDb(async (db) => markQuietHome(await streamRead(db), await quietHomeSlug(db))));
  const rows = await withDb(async (db) => {
    const all = await readerOf(db).find("projects", {}, { orderBy: [{ column: "slug" }] });
    const allTasks = await screenTasks(db);
    const activity = await activityByProject(db);
    const audits = await auditCounts(db);
    return Promise.all(
      all.map(async (p) => {
        const digest = await resumeDigest(db, p);
        // PLA-I53-2: the same stage per ticket as GET /api/projects/:slug, so both rows keep one shape.
        const etapas = await projectEtapas(db, p);
        return {
          slug: p.slug,
          title: p.title,
          line: resumeLine(digest),
          readiness: digest.readiness,
          // Inicio's tiles read their "Siguiente" from the next step, not the headline.
          next_line: nextStepLine(digest),
          open_questions: digest.open_questions.length,
          // The index draws one lane per initiative, so it needs every project's tasks.
          tasks: allTasks.filter((t) => t.project_id === p.id).map(({ project_id: _, ...t }) => ({ ...t, etapa: etapaRow(etapas, t), zonas: zonasRow(etapas, t) })),
          // Inicio: the next ticket an agent can take, each environment in one line, and a week of activity.
          next_claimable: digest.next_claimable,
          envs: digest.status.envs.map((e) => ({
            env: e.env,
            commit: e.commit,
            branch: e.branch,
            deployed_at: e.deployed_at,
            flags: e.flags,
            behind: e.drift.behind.length,
          })),
          activity: activity.get(p.id) ?? Array.from({ length: ACTIVITY_DAYS }, () => 0),
          // 2.11: Orden's count (the last audit run), shown on the tile when above zero.
          audit_count: audits.get(p.id) ?? 0,
          // Inicio's city: what each open initiative says it is doing and what it needs next.
          // Ahora's Bloqueado reads waiting_on (already derived for the resume) and drops what starts with "The owner".
          initiatives: digest.initiatives.map((i) => ({
            key: i.key,
            in_progress: i.in_progress.note,
            next_action: i.next_action.note,
            waiting_on: i.state.waiting_on,
          })),
          // 2.10: dates in the next two weeks, and what is past its due date.
          ...datesOf(allTasks.filter((t) => t.project_id === p.id)),
        };
      }),
    );
  });
  return c.json(markQuietHome(rows, await withDb((db) => quietHomeSlug(db))));
});

const UPCOMING_DAYS = 14;
// Open means not closed and not yet merged: the audit's OVERDUE reads it the same way.
const DATE_DONE = ["Done", "Won't do", "Merged", "Released"];

// Per project for Inicio's "Próximo": due dates and time_after blockers within UPCOMING_DAYS, and the
// keys past their due date. Days are the screen's (PLANIA_TZ); time_after keeps its instant.
export function datesOf(rows: { key: string; title: string; status: string; due_on: string | null; time_after: string | null }[], now = new Date()) {
  const tz = screenTz();
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
  const today = day(now);
  const until = day(new Date(now.getTime() + UPCOMING_DAYS * 86_400_000));
  const open = rows.filter((t) => !DATE_DONE.includes(t.status));
  const upcoming: { key: string; title: string; on: string; kind: "due" | "time_after" }[] = [];
  for (const t of open) {
    if (t.due_on && t.due_on >= today && t.due_on <= until) upcoming.push({ key: t.key, title: t.title, on: t.due_on, kind: "due" });
    if (t.time_after && day(new Date(t.time_after)) <= until) upcoming.push({ key: t.key, title: t.title, on: t.time_after, kind: "time_after" });
  }
  upcoming.sort((a, b) => a.on.localeCompare(b.on) || a.key.localeCompare(b.key));
  const overdue = open.filter((t) => t.due_on && t.due_on < today).sort((a, b) => a.due_on!.localeCompare(b.due_on!)).map((t) => t.key);
  return { upcoming, overdue };
}

// All tasks without scope, ordered like list_tasks: P0..P3, null last, then most recently updated.
// version goes back with every change; claimed_by is the live lease, if any.
// One project, or every project when projectId is omitted.
async function screenTasks(db: Db, projectId?: string) {
  const r = readerOf(db);
  const now = new Date();
  // Postgres sorts (an ascending sort puts nulls last), so priority keeps the database's text order.
  const rows = await r.find("tasks", projectId ? { projectId } : {}, { orderBy: [{ column: "priority" }, { column: "updatedAt", desc: true }] });
  const ids = rows.map((t) => t.id);
  // Parents are read with the rows; one outside them (another project's) is read by id.
  const keyById = new Map(rows.map((t) => [t.id, t.key]));
  const strays = [...new Set(rows.map((t) => t.parentId).filter((id): id is string => !!id && !keyById.has(id)))];
  if (strays.length) for (const t of await r.find("tasks", { id: strays })) keyById.set(t.id, t.key);
  const links = ids.length ? await r.find("taskBlockers", { taskId: ids }) : [];
  const linked = new Map<string, Set<string>>();
  for (const l of links) linked.set(l.taskId, (linked.get(l.taskId) ?? new Set()).add(l.blockerId));
  // The blocking tasks in key order, sorted by the store so text order stays the database's.
  const blockerIds = [...new Set(links.map((l) => l.blockerId))];
  const settled = new Set<string>(SETTLED_STATUSES);
  const waiting = blockerIds.length ? (await r.find("tasks", { id: blockerIds }, { orderBy: [{ column: "key" }] })).filter((b) => !settled.has(b.status)) : [];
  const typed = new Map<string, Row<"blockers">[]>();
  for (const b of ids.length ? await r.find("blockers", { taskId: ids }) : []) typed.set(b.taskId, [...(typed.get(b.taskId) ?? []), b]);
  return rows.map((t) => {
    const live = t.leaseUntil !== null && t.leaseUntil > now;
    const mine = typed.get(t.id) ?? [];
    const on = linked.get(t.id);
    // The earliest time_after still ahead. A spec without a time has none.
    const ahead = mine
      .filter((b) => b.type === "time_after" && b.spec.at != null)
      .map((b) => new Date(String(b.spec.at)))
      .filter((at) => at > now)
      .sort((a, b) => a.getTime() - b.getTime());
    return {
      project_id: t.projectId,
      key: t.key,
      kind: t.kind,
      title: t.title,
      summary: t.summary,
      status: t.status,
      stage: t.stage,
      promoted_to: t.promotedTo,
      priority: t.priority,
      work_type: t.workType,
      parent_key: t.parentId ? (keyById.get(t.parentId) ?? null) : null,
      blocked_note: t.blockedNote,
      pr_url: t.prUrl,
      branch: t.branch,
      base_branch: t.baseBranch,
      version: t.version,
      claimed_by: live ? t.owner : null,
      lease_until: live ? iso(t.leaseUntil) : null,
      // When the live lease started and when its holder last wrote, for "desde hace" and "visto hace".
      claimed_at: live ? iso(t.claimedAt) : null,
      last_seen_at: live ? iso(t.lastSeenAt) : null,
      updated_at: iso(t.updatedAt),
      // When the task was created. Ahora uses it to pick the oldest idea that is still waiting.
      created_at: iso(t.createdAt),
      // Tasks this one still waits on (not yet settled), so the screen can queue it behind them.
      waits_on: on ? waiting.filter((b) => on.has(b.id)).map((b) => b.key) : [],
      // Any typed blocker (env, flag, metric, time, an open human action) holds it outside the initiative.
      // 2.10: dates on screen. due_on (YYYY-MM-DD) and the earliest time_after still ahead.
      due_on: t.dueOn,
      time_after: ahead.length ? ahead[0]!.toISOString() : null,
      held: mine.some((b) => !(b.type === "human_action" && b.satisfiedAt !== null) && isGating(b.spec)),
    };
  });
}

api.get("/projects/:slug", async (c) => {
  try {
    const data = await withDb(async (db) => {
      const p = await findProject(db, c.req.param("slug"));
      const rows = await screenTasks(db, p.id);
      const waits = await ideaWaits(db, p.id);
      // PLA-I53-2: every ticket's stage (null on ideas, initiatives and Won't do), from the same function the floor reads.
      const etapas = await projectEtapas(db, p);
      return {
        slug: p.slug,
        title: p.title,
        version: p.version,
        resume: await resumeDigest(db, p),
        tasks: rows.map(({ project_id: _, ...t }) => ({
          ...t,
          etapa: etapaRow(etapas, t),
          zonas: zonasRow(etapas, t),
          ...(t.kind === "idea" ? { waits: waits.get(t.key) ?? "" } : {}),
        })),
        ahora: etapas.ahora,
        tablero: tableroOf(etapas),
        decisions: await listDecisions(db, p.id, { limit: DECISIONS_LIMIT, includeSuperseded: true, includeRetired: true }),
      };
    });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// The headline: one line on where the project stands, with the project version on screen.
api.patch("/projects/:slug", async (c) => {
  const body = await readJson(c, z.object({ headline: z.string().max(280), version: z.number().int() }));
  if (body instanceof Response) return body;
  try {
    const result = await withDb((db) => setProject(db, { project: c.req.param("slug"), ...body }, webCtx));
    return c.json(result);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// 2.11 Orden: the last audit run with can_fix per finding, and the one-click fixes, run as the owner.
api.get("/projects/:slug/audit", async (c) => {
  try {
    return c.json(await withDb(async (db) => projectAudit(db, await findProject(db, c.req.param("slug")))));
  } catch (e) {
    return errorResponse(c, e);
  }
});

api.post("/projects/:slug/audit/fix", async (c) => {
  const body = await readJson(c, z.object({ code: z.string().min(1), key: z.string().nullable().optional(), id: z.string().min(1) }));
  if (body instanceof Response) return body;
  try {
    return c.json(await withDb(async (db) => fixFinding(db, await findProject(db, c.req.param("slug")), body)));
  } catch (e) {
    return errorResponse(c, e);
  }
});

// 2.12 Pedir: the owner asks for something. A Backlog ticket as the owner with origin owner and a
// server-assigned key; agents read it first (requests) and get_next offers it before its priority's
// other tickets. A sentence is enough: the agent that takes it writes the scope and the checks.
const requestBody = z.object({
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(500).optional(),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
  parent_key: z.string().trim().min(1).nullable().optional(),
});

api.post("/projects/:slug/tasks", async (c) => {
  const body = await readJson(c, requestBody);
  if (body instanceof Response) return body;
  try {
    const result = await withDb((db) =>
      createTask(
        db,
        {
          project: c.req.param("slug"),
          title: body.title,
          summary: body.summary || undefined,
          priority: body.priority ?? "P2",
          parent_key: body.parent_key || undefined,
          origin: "owner",
          status: "Backlog",
        },
        screenCtx,
      ),
    );
    return c.json(result.task, 201);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// One task in the same shape the get_task MCP tool returns.
api.get("/projects/:slug/tasks/:key", async (c) => {
  try {
    const data = await withDb(async (db) => {
      const p = await findProject(db, c.req.param("slug"));
      const t = await findTask(db, p.id, c.req.param("key"));
      if (!t) throw new ToolError("TASK_NOT_FOUND");
      // PLA-I107-1: the screen also reads whether the step is stuck (src/state/stalled.ts); get_task does not.
      // PLA-I108-6: and why the automatic accept stopped on it, each time it did (src/asking/at-end.ts).
      // PLA-I111-4: «Lo que alcanza», the app's parts the step's diff reaches, once a finish read it through the map.
      return { ...(await taskFull(db, t, { log: true })), stalled: await stalledOf(db, t), accept_holds: await acceptHoldsOf(db, t.id), alcance: await alcanceOf(db, p.id, t) };
    });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// Writes from the screen ask for the full task back (verbose), so the panel can refresh in place.
const screenCtx = { ...webCtx, verbose: true };

// Status and priority changes from the screen go through the same set_task path agents use, as the owner:
// any move is allowed (Done included) and leases do not stop him, but the version shown must be current.
// PLA-I80-3: El mando also renames, sets the date, the tasks this one waits for (blocked_by: task keys; other
// blockers stay) and moves a step to another initiative (parent_key; it is re-keyed, the old key stays as an alias).
const taskPatch = z.object({
  status: z.string().optional(),
  priority: z.string().optional(),
  note: z.string().optional(),
  reason: z.string().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  summary: z.string().max(2000).optional(),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  blocked_by: z.array(z.string().min(1).max(40)).max(20).optional(),
  parent_key: z.string().min(1).max(40).optional(),
  version: z.number().int().optional(),
});

api.patch("/projects/:slug/tasks/:key", async (c) => {
  const body = await readJson(c, taskPatch);
  if (body instanceof Response) return body;
  try {
    const { blocked_by, ...rest } = body;
    const result = await withDb((db) => setTask(db, { project: c.req.param("slug"), key: c.req.param("key"), ...rest, ...(blocked_by ? { wait_for: blocked_by } : {}) }, screenCtx));
    // warnings ride along: closing a ticket that still has things running on the machine names each one.
    return c.json(result.warnings?.length ? { ...result.task, warnings: result.warnings } : result.task);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// The owner waives a check (no approval needed on screen); the note says why.
api.post("/projects/:slug/tasks/:key/checks/:n/waive", async (c) => {
  const body = await readJson(c, z.object({ reason: z.string().trim().min(1) }));
  if (body instanceof Response) return body;
  const n = Number(c.req.param("n"));
  if (!Number.isInteger(n)) return c.json({ error: "INVALID_BODY" }, 400);
  try {
    const result = await withDb((db) => waiveCheck(db, { project: c.req.param("slug"), key: c.req.param("key"), n, reason: body.reason }, screenCtx));
    return c.json(result.task);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// The owner marks a human action done (a ticket blocked on him); the ticket may go back to Ready at once.
api.post("/projects/:slug/blockers/:id/resolve", async (c) => {
  // 2.10: an optional note goes to the ticket's log as the owner's. A body is optional.
  const raw = c.req.header("Content-Type")?.startsWith("application/json") ? await c.req.json().catch(() => ({})) : {};
  const parsed = z.object({ note: z.string().max(2000).optional() }).safeParse(raw ?? {});
  if (!parsed.success) return c.json({ error: "INVALID_BODY" }, 400);
  try {
    const result = await withDb(async (db) => {
      const p = await findProject(db, c.req.param("slug"));
      return writeTx(db, p, webCtx, (tx, emit) => resolveHumanAction(tx, emit, p.id, c.req.param("id"), WEB_ACTOR, parsed.data.note));
    });
    return c.json(result);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// 2.13: the owner ships the release (settings.release.mode "merge"): a PR from → into, merged with
// gh pr merge --merge. The screen's cookie only: a request that carries any Bearer token is refused,
// so no agent token, CI token or MCP client can ever merge into `into`, whatever else it holds.
// PLA-24: no owner's code (the owner, who never enrolled one: "remove it from there"); the cookie-only guard above stays.
api.post("/projects/:slug/release/ship", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "HUMAN_ONLY", hint: "the release ships from the screen only" }, 403);
  try {
    // PLA-I79-9: skip_backup, only after the sheet said Plania could not copy production and the owner chose to go on.
    const body = (await c.req.json().catch(() => ({}))) as { skip_backup?: unknown };
    const run = () => withDb((db) => shipRelease(db, c.req.param("slug"), webCtx, { skip_backup: body?.skip_backup === true }));
    try {
      return c.json(await run());
    } catch (e) {
      // PLA-345: refused only because Plania still holds an old head for the test copy (a merge from the screen the
      // poller has not read yet): read GitHub now and try once more, instead of telling the owner it is published.
      if (!(e instanceof ToolError) || e.code !== "RELEASE_NOT_READY" || !e.detail.from_stale) throw e;
      await withDb((db) => (shipDeps.recheck ?? ((d, slug) => recheckGithubProject(d, slug, { fetch: (url, init) => fetch(url, init) })))(db, c.req.param("slug")));
      return c.json(await run());
    }
  } catch (e) {
    return errorResponse(c, e);
  }
});

// PLA-160 (F-35): the Publicar sheet asks GitHub again before it says there is nothing to publish (throttled).
api.post("/projects/:slug/release/recheck", async (c) => {
  try {
    // PLA-347: after the owner's approval the sheet asks for a read of its own, and learns whether the plan is behind.
    const body = (await c.req.json().catch(() => ({}))) as { after_approval?: unknown };
    return c.json(await withDb((db) => recheckRelease(db, c.req.param("slug"), { fetch: (url, init) => fetch(url, init) }, { afterApproval: body.after_approval === true })));
  } catch (e) {
    return errorResponse(c, e);
  }
});

// The owner frees a lease held by a session that is gone.
api.post("/projects/:slug/tasks/:key/release", async (c) => {
  try {
    const result = await withDb((db) =>
      claim(db, { project: c.req.param("slug"), key: c.req.param("key"), action: "release" }, screenCtx),
    );
    return c.json("task" in result ? result.task : result);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// The screen actor is the session cookie (screenCtx). A body field or a header never sets it.
// A Bearer token is a bot: it cannot answer, even when a cookie is also present.
const ACTOR_HEADERS = ["x-actor", "x-plania-actor", "x-plania-session"];

function rejectBotAnswer(c: Context): Response | null {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) {
    return c.json({ error: "HUMAN_ONLY", hint: "a human-only question is answered on the owner's screen; bots are refused" }, 403);
  }
  if (ACTOR_HEADERS.some((name) => c.req.header(name))) {
    return c.json({ error: "HUMAN_ONLY", hint: "the screen actor comes from the session cookie" }, 403);
  }
  return null;
}

// The owner answers a question an agent asked; with decision_text the answer is also logged as a decision.
// A human_only question is answered here. The stored actor is always the screen actor, not anything in the body.
api.post("/projects/:slug/questions/:id/answer", async (c) => {
  const refused = rejectBotAnswer(c);
  if (refused) return refused;
  if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "JSON_REQUIRED" }, 415);
  const raw = await c.req.json().catch(() => undefined);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return c.json({ error: "INVALID_BODY" }, 400);
  if ("actor" in raw) return c.json({ error: "HUMAN_ONLY", hint: "the screen actor comes from the session cookie" }, 403);
  const parsed = z.object({ answer: z.string().trim().min(1), decision_text: z.string().trim().optional() }).strict().safeParse(raw);
  if (!parsed.success) return c.json({ error: "INVALID_BODY" }, 400);
  try {
    const result = await withDb((db) =>
      answer(
        db,
        {
          project: c.req.param("slug"),
          question_id: c.req.param("id"),
          answer: parsed.data.answer,
          decision_text: parsed.data.decision_text || undefined,
        },
        screenCtx,
      ),
    );
    return c.json(result);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// ---- Inbox

// Everything waiting on the owner, for one project or all of them.
api.get("/inbox", async (c) => {
  const which = c.req.query("project") || "all";
  try {
    // PLA-356: Claude signed out stops every project, so the header says it once from here.
    const data = await withDb(async (db) => ({ ...(await inbox(db, which === "all" ? "all" : await findProject(db, which))), signed_out: await signedOutNow(db) }));
    return c.json(data);
  } catch (e) {
    return errorResponse(c, e);
  }
});

// ---- Push (2.12)

// The VAPID public key the browser subscribes with; PUSH_NOT_CONFIGURED until .env has the keys.
api.get("/push/public-key", (c) => {
  const vapid = vapidConfig();
  if (!vapid) return c.json({ error: "PUSH_NOT_CONFIGURED" }, 503);
  return c.json({ public_key: vapid.publicKey });
});

const pushSubscription = z.object({
  endpoint: z.string().url().startsWith("https://").max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

api.post("/push/subscribe", async (c) => {
  const body = await readJson(c, pushSubscription);
  if (body instanceof Response) return body;
  const row = await withDb((db) => subscribe(db, body, c.req.header("User-Agent")?.slice(0, 300) ?? null));
  return c.json({ id: row.id, endpoint: row.endpoint }, 201);
});

api.delete("/push/subscribe", async (c) => {
  const body = await readJson(c, z.object({ endpoint: z.string().min(1).max(2000) }));
  if (body instanceof Response) return body;
  const removed = await withDb((db) => unsubscribe(db, body.endpoint));
  return c.json({ removed });
});

// ---- Machine

// What runs and is stored on this machine for agent work (the machine job's footprints plus declarations),
// every unreleased row with its project, initiative, ticket and session, and the header totals.
// Read-only: the screen never stops or deletes anything (it may only take a row off the list, PLA-335).
api.get("/machine", async (c) => {
  const { items, findings, backup, runner } = await withDb(async (db) => {
    const backup = await backupStatus(db);
    return {
      items: await machineInventory(db),
      backup,
      // PLA-I32-6: the runner's plumbing (plan guard, switches, runs, log).
      runner: await plumbing(db),
      // What no project audit can hold: rows without a project (Plania's own repo, shared servers, nobody's),
      // and the nightly backup.
      findings: [...backupFindings(backup), ...(await footprintFindings(db, { projectless: true }))],
    };
  });
  return c.json({ machine: thisMachine(), totals: machineTotals(items), backup, findings, items, plumbing: runner });
});

// PLA-335: the owner takes one row off the machine list, whoever declared it. Bookkeeping only: the machine is
// not touched. The screen's cookie only; a request that carries a Bearer token is a bot and is refused.
api.post("/machine/footprints/:id/release", async (c) => {
  if (/^\s*bearer\b/i.test(c.req.header("Authorization") ?? "")) return c.json({ error: "HUMAN_ONLY", hint: "only the owner releases another session's row, from the screen" }, 403);
  try {
    return c.json(await withDb((db) => ownerReleaseFootprint(db, c.req.param("id"))));
  } catch (e) {
    return errorResponse(c, e);
  }
});

// ---- Agent tokens (issued here only; the secret is shown once)

api.get("/tokens", async (c) => c.json(await withDb((db) => listTokens(db))));

api.post("/tokens", async (c) => {
  const body = await readJson(
    c,
    z.object({
      name: z.string().trim().min(1).max(80),
      agent: z.string().trim().min(1).max(60),
      machine: z.string().trim().max(120).optional(),
      scopes: z.array(z.enum(TOKEN_SCOPES)).min(1),
    }),
  );
  if (body instanceof Response) return body;
  if (isOwnerAgent(body.agent)) return c.json({ error: "RESERVED_ACTOR" }, 400);
  const out = await withDb((db) => issueToken(db, body, WEB_ACTOR));
  return c.json(out, 201);
});

api.delete("/tokens/:id", async (c) => {
  const token = await withDb((db) => revokeToken(db, c.req.param("id"), c.req.query("reason")));
  if (!token) return c.json({ error: "NOT_FOUND" }, 404);
  return c.json(token);
});

// ---- Live updates

api.get("/events", (c) =>
  streamSSE(c, async (stream) => {
    const unsubscribe = bus.subscribe((event) => {
      void stream.writeSSE({ event: "change", data: JSON.stringify(event) });
    });
    const heartbeat = setInterval(() => void stream.writeSSE({ event: "ping", data: "{}" }), HEARTBEAT_MS);
    await stream.writeSSE({ event: "ready", data: "{}" });
    // Keep the stream open until the browser goes away.
    await new Promise<void>((resolve) =>
      stream.onAbort(() => {
        clearInterval(heartbeat);
        unsubscribe();
        resolve();
      }),
    );
  }),
);

api.route("/team", teamRoutes);
api.route("/goals", goalsApi);
api.route("/delegation", delegationRoutes);
api.route("/dashboard", dashboardRoutes);
api.route("/progress", progressRoutes);
api.route("/usage", usageRoutes);
// PLA-I46-6: stills of the running app (src/api/captures.ts).
api.route("/projects", captureRoutes);
// PLA-I48: Máquinas, the floor's second level, and the building's tablero (src/api/maquinas.ts).
api.route("/projects", maquinasRoutes);
api.route("/maquinas", tableroRoutes);
// PLA-I2-12: what this machine lacks to run Plania (src/api/machine-check.ts).
api.route("/machine-check", machineCheckRoutes());
// PLA-I2-16: the guide to a first delivery on the home screen (src/api/guia.ts).
api.route("/guia", guiaRoutes());
// The first-install audit: gh before a project with code (F2), Claude Code's own token (P5).
api.route("/onboarding", onboardingRoutes());
// PLA-I2-18: the help report as a file (src/api/help-report.ts).
api.route("/help-report", helpReportRoutes());
// PLA-I2-17: the release and its notes (src/api/release.ts).
api.route("/release", releaseRoutes());
// PLA-I2-7: what the team may never do, from the real rules (src/api/limits.ts).
api.route("/limits", limitsRoutes());
// PLA-I2-9: migrations agents wrote in deliveries of Plania itself, not applied (src/api/self-migrations.ts).
api.route("/projects", selfMigrationRoutes);
// PLA-I46-9: a delivery's QA evidence and the PO's check list (src/api/qa.ts).
api.route("/projects", qaRoutes);
// PLA-I86-10: «Cuándo me pregunta», the asking levels per kind of work (src/api/asking.ts).
api.route("/projects", askingRoutes);
// PLA-I86-3: «Tres borradores», a sketch round for an idea and «Qué va a pasar» (src/api/sketches.ts).
api.route("/projects", sketchRoutes);
// PLA-I86-5 (fork PLA-I3-16): «Pensarlo mejor», drafts, a critic and a judge for a step that cannot be undone (src/api/pensarlo.ts).
api.route("/projects", pensarloRoutes);
// PLA-I41-6: the Morning brief (spec §7.3).
api.route("/brief", briefApi);
// AUDIT-5: the quality scoreboard, read from what Plania already stores (src/api/scoreboard.ts).
api.route("/scoreboard", scoreboardRoutes);

// Mounted sub-apps do not use their own notFound, so claim unknown API paths explicitly.
api.all("*", (c) => c.json({ error: "NOT_FOUND" }, 404));

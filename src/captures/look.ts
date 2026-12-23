// PLA-I105-1: the builder's look. A build run changed a screen and had no way to see it: it got a worktree and nothing
// else, tried to make its own database through the shell, was refused, and asked the owner to accept visual items
// nobody had looked at. Here Plania does the machine work for it, server-side: it starts the app from the run's OWN
// worktree (uncommitted edits included; a dev server reloads them), on a free port, with a seeded throwaway copy of
// the app's database, photographs the paths asked at the project's sizes, and answers with the stills: a link and a
// local file the run opens with Read. The copy is started once per session and reused; it stops when the run ends
// (endLooks, from the runner), after IDLE_MS unused, and when Plania stops.
//
// PLA-I108-10: one warm copy per initiative. A step of an initiative that builds on one branch shares its copy with
// the other steps: the copy is the initiative's (its worktree is data, not its identity), made at the first look and
// kept when a step's run ends, so the next step's first look starts no database and no server. A migration a step
// adds is applied to the copy before the photo. The browsers and their sign-ins are kept between looks. The copy
// stops when the initiative lands, or after LOOK_INI_IDLE_MS unused, and releases what it declared. The first start
// waits for a heavy slot at most LOOK_SLOT_WAIT_MS; a look at a copy that is already up takes no slot at all.
//
// Nothing here is a shell command of the run, so no permission filter judges it. Nothing is written to the app's repo:
// the app's env file is synced into the worktree as every copy does, and kept out of git through the local exclude
// file when the repo does not already ignore it.
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
/* oxlint-disable plania/write-through-writetx -- a look changes no task: its events (look.taken, look.failed) are a
   record for finish and the step's page, written with no ticket move, so there is nothing for the bus or the loop. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import type { Db } from "../db/client.js";
import type { Project, Workspace } from "../db/schema.js";
import { writeVia } from "../runner/limits.js";
import { readerOf } from "../store/port.js";
import type { NewRow } from "../store/types.js";
import { OPEN_INITIATIVE } from "../state/status.js";
import { photosOnce } from "./once.js";
import { migrationsMark, slotWithin } from "./look-warm.js";
import type { Browser, SavedCookie } from "./chrome.js";
import { killTree, shellCommand } from "../lib/proc-tree.js";
import { processCommand } from "../lib/proc-command.js";
import { supported } from "../lib/system-support.js";
import { registerFootprint, releaseFootprint } from "../mcp/footprint.js";
import { ToolError, findProject, requireTask } from "../mcp/queries.js";
import type { Ctx } from "../mcp/tx.js";
import { heavyQueue, type HeavyQueue } from "../runner/heavy.js";
import { defaultGit, repoPathOf, type GitFn } from "../runner/worktree.js";
import { appWindow, settleTree } from "./app-wrote.js";
import { copyCommandEnv, installCommand, makeCopyDatabase, pgPathFor, pickPort, syncEnvFile } from "./prueba.js";
import { checkoutEnv, pngHeight, runCapture, shellExec, type CaptureDeps, type Exec, type ViewPage } from "./run.js";
import { accountOf, rolesOf, viewportsOf, type CaptureSettings } from "./settings.js";
import { capturesDir, imageUrl, recordStill, runRows } from "./store.js";
import { measuredWaits } from "./waits.js";

export const LOOK_SESSION = "plania-look";
export const LOOK_IDLE_MS = 20 * 60_000;
// PLA-I108-10: an initiative's copy outlives its steps' runs, so its idle limit covers the gap between two steps.
export const LOOK_INI_IDLE_MS = 30 * 60_000;
// PLA-I108-10: the longest a look waits for a heavy slot before its copy's first start (a checks run holds it).
export const LOOK_SLOT_WAIT_MS = 90_000;
// PLA-I108-10: kept browsers of a copy nobody looked at for this long are closed (the copy itself stays up).
export const LOOK_BROWSER_IDLE_MS = 5 * 60_000;
const TAIL = 40;
const FILE_MAX = 10 * 1024 * 1024;
const PATH_RE = /^\/[^\s]*$/;
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export type LookView = {
  key?: string;
  label?: string;
  path: string;
  session?: boolean;
  // PLA-I108-4: signed in as another test account of the project (settings.capture.session.accounts), by its role.
  as?: string;
  follow?: string;
  url?: string;
  acciones?: ({ click: string } | { fill: string; value: string })[];
  scroll?: string;
};
export type LookInput = {
  project: string;
  key: string;
  views?: LookView[];
  viewports?: string[];
  // PLA-I105-2: the copy's test sign-in for a browser that walks it (a fresh password on the copy's own database).
  sign_in?: boolean;
  // PLA-I109: the muestra's datos (SQL of fake rows), loaded once into the copy's own database before the photos, so
  // the builder's photos (the ones the owner sees) show the state the muestra names.
  datos?: string;
  // PLA-I105-2: a screenshot the run's browser saved (a state reached by clicking), stored as a still.
  from_file?: { path: string; key?: string; label?: string; viewport?: string; page_path?: string };
};
export type LookStill = {
  id: string;
  view: string;
  label: string;
  path: string;
  viewport: string;
  width: number;
  height: number | null;
  status: "ok" | "error";
  error: string | null;
  landed: string | null;
  image_url: string | null;
  file: string | null;
};
export type LookResult = {
  key: string;
  base_url: string | null;
  started: boolean;
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  ok: number;
  failed: number;
  stills: LookStill[];
  sign_in?: { user: string; password: string; login_path: string; user_field: string; password_field: string };
  server_log?: string[];
  // PLA-I108-2: files the app's own server rewrote while Plania ran it, put back (they are not the builder's change).
  app_rewrote?: string[];
  note: string;
};

export type LookChild = { pid?: number; stdout?: { on(e: "data", f: (d: unknown) => void): unknown } | null; stderr?: { on(e: "data", f: (d: unknown) => void): unknown } | null; once(e: "exit" | "error", f: (...a: unknown[]) => void): unknown };
export type LookDeps = {
  git?: GitFn;
  exec?: Exec;
  spawn?: (command: string, opts: { cwd: string; env: NodeJS.ProcessEnv }) => LookChild;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  capture?: typeof runCapture;
  captureDeps?: CaptureDeps;
  copyDatabase?: typeof makeCopyDatabase;
  pickPort?: (db: Db, base: number) => Promise<number | null>;
  fetch?: typeof fetch;
  queue?: HeavyQueue;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  password?: () => string;
  footprints?: boolean;
  startTimeoutMs?: number;
  pollMs?: number;
  tmp?: string;
  hooks?: boolean;
  // PLA-I108-10: the longest a first start waits for a heavy slot (default LOOK_SLOT_WAIT_MS).
  slotWaitMs?: number;
};

type Live = {
  id: string;
  slug: string;
  session: string;
  wt: string;
  port: number;
  base: string;
  pid: number | null;
  exited: string | null;
  tail: string[];
  dbEnv: Record<string, string>;
  drop: (() => Promise<void>) | null;
  command: string;
  lastUsed: number;
  password: string | null;
  passwordSet: boolean;
  files: string;
  // PLA-I108-10: the initiative this copy belongs to (null: a session's own copy, gone when its run ends).
  initiative: { id: string; key: string } | null;
  envFile: string | null;
  // The migration files the copy's database has seen (migrationsMark), and the migrate command that applies them.
  migrations: string | null;
  migrate: { command: string; env_var: string } | null;
  // Browsers kept between looks, by slot, and the slots already signed in (KeptBrowsers, src/captures/run.ts).
  browsers: Map<string, Browser>;
  signed: Set<string>;
  // PLA-346: each account's signed-in state (its cookies) and the accounts that signed in on this copy at some point.
  // They outlive the browsers (closed when idle or after a failed capture) and a restart of the server in another
  // folder of the initiative, so the account signs in once per copy; they go with the copy.
  states: Map<string, SavedCookie[]>;
  ever: Set<string>;
  // PLA-I109: the datos (hashes) already loaded into the copy's database; they go with the database.
  datos: Set<string>;
};

const looks = new Map<string, Live>();
const chains = new Map<string, Promise<unknown>>();
let moduleDeps: LookDeps = {};
let sweeper: ReturnType<typeof setInterval> | null = null;
let hooked = false;

/** Tests: the outside calls every look makes.
 * @internal */
export function setLookDeps(d: LookDeps): void {
  moduleDeps = d;
}
/** @internal */
export function resetLooks(): void {
  looks.clear();
  chains.clear();
  moduleDeps = {};
}
/** The sessions that have a copy running (tests).
 * @internal */
export const liveLooks = (): { session: string; project: string; worktree: string; port: number; base_url: string; initiative: string | null }[] =>
  [...looks.values()].map((l) => ({ session: l.session, project: l.slug, worktree: l.wt, port: l.port, base_url: l.base, initiative: l.initiative?.key ?? null }));

const idOf = (slug: string, session: string) => `${slug}::${session}`;
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300);
const lookCtx = (): Ctx => ({ actor: { agent: "plania", session_id: LOOK_SESSION, machine: hostname() }, system: true, tool: "look" });
const refuse = (reason: string, extra: Record<string, unknown> = {}) => new ToolError("LOOK_REFUSED", { reason, ...extra });
const tailOf = (lines: string[]) => lines.map((l) => l.trimEnd()).filter(Boolean).slice(-TAIL).map((l) => l.slice(0, 240));
const slugOf = (p: string) => p.replace(/[?#].*$/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40) || "inicio";
/** The copy database's suffix for a session: short, stable, safe in a database name. */
export const lookSuffix = (session: string): `_mira_${string}` => `_mira_${createHash("sha256").update(session).digest("hex").slice(0, 8)}`;

const defaultSpawn: NonNullable<LookDeps["spawn"]> = (command, { cwd, env }) => {
  const sh = shellCommand(command, process.platform, env);
  return nodeSpawn(sh.file, sh.args, { ...sh.options, cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] }) as unknown as LookChild;
};
const defaultKill: NonNullable<LookDeps["kill"]> = (pid, signal) => killTree(pid, signal);

/** One look at a time per session: a second call waits for the first (it would start a second copy otherwise). */
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const before = chains.get(id) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(fn);
  const mine: Promise<unknown> = next.catch(() => undefined).finally(() => {
    if (chains.get(id) === mine) chains.delete(id);
  });
  chains.set(id, mine);
  return next;
}

class StartError extends Error {
  constructor(
    readonly step: "browser" | "env_file" | "install" | "database" | "port" | "start",
    message: string,
    readonly tail: string[] = [],
  ) {
    super(message);
  }
}

/** PLA-I105-3 reads this: the look could not start for a machine reason during this claim. */
export const LOOK_FAILED_EVENT = "look.failed";
export const LOOK_TAKEN_EVENT = "look.taken";

/** A look's record. A write that fails never fails the look. */
async function lookEvent(db: Db, row: NewRow<"events"> & { projectId: string }): Promise<void> {
  await writeVia(db, (uow) => uow.insert("events", row), row.projectId).catch(() => undefined);
}

export async function look(db: Db, input: LookInput, ctx: Ctx, callDeps: LookDeps = {}): Promise<LookResult> {
  const deps = { ...moduleDeps, ...callDeps };
  const now = deps.now ?? Date.now;
  const p = await findProject(db, input.project);
  const s = p.settings?.capture;
  if (!s) throw refuse("no_capture_settings", { hint: "the project has no settings.capture (how its app starts); nothing can be photographed" });
  const t = await requireTask(db, p.id, input.key);
  const lease = t.leaseUntil ? new Date(t.leaseUntil).getTime() : 0;
  if (!t.owner || t.owner.session_id !== ctx.actor.session_id || lease <= now()) throw refuse("not_your_ticket");
  const wt = (t.workspace as Workspace | null)?.worktree_path?.trim();
  // PLA-I105-3: recorded as a look that could not happen, so finish lets the visual items wait for the photo pass.
  if (!wt || !existsSync(wt)) await lookEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: LOOK_FAILED_EVENT, actor: ctx.actor, payload: { step: "worktree", error: "no worktree on this machine", session_id: ctx.actor.session_id } });
  if (!wt || !existsSync(wt)) throw refuse("no_worktree", { hint: "the claim names no worktree_path on this machine (start with workspace.worktree_path)" });
  const views = viewsOf(input.views ?? [], s);
  if (!views.length && !input.from_file && !input.sign_in) throw refuse("no_views", { hint: "pass views [{path}], from_file or sign_in" });
  const sizes = viewportsOf(s);
  const unknown = (input.viewports ?? []).filter((v) => !(v in sizes));
  if (unknown.length) throw refuse("unknown_viewport", { unknown, allowed: Object.keys(sizes) });
  const names = input.viewports?.length ? input.viewports : Object.keys(sizes);
  const git = deps.git ?? defaultGit;
  const session = ctx.actor.session_id;
  // PLA-I108-10: a step of an initiative on one branch looks at the initiative's copy; anything else at its session's.
  const ini = await photosOnce(db, t);
  const holder = ini ? iniHolder(ini.key) : session;
  const id = idOf(p.slug, holder);

  return serial(id, async () => {
    const line = async (args: string[]) => {
      const r = await git(args, wt).catch(() => null);
      return r && r.code === 0 ? r.stdout.trim() : null;
    };
    const commit = await line(["rev-parse", "HEAD"]);
    const branch = await line(["branch", "--show-current"]);
    const stills: LookStill[] = [];
    let live = looks.get(id) ?? null;
    let started = false;
    // PLA-I108-2: what the app's server writes into this folder while Plania runs it is put back and named, never dirt.
    const rewrote = new Set<string>();
    const wrote = (files: string[]) => files.forEach((f) => rewrote.add(f));
    const needsCopy = views.length > 0 || Boolean(input.sign_in);
    if (needsCopy) {
      if (!deps.capture && !supported("stills")) throw await failed(db, p, t, ctx, new StartError("browser", "this machine has no Chrome or Chromium to take photos with"));
      // PLA-I108-10: an initiative's copy whose server is gone, or that another worktree of the initiative now asks
      // for, keeps its database: only the server starts again, in the worktree asked.
      let kept: KeptDb | null = null;
      let accounts: KeptSession | null = null;
      if (!live || live.wt !== wt || live.exited !== null || live.pid === null) {
        // PLA-I108-10: a start waits for a heavy slot, but never without a limit behind a checks run. A look at a
        // copy that is up takes no slot.
        const slot = await slotWithin(deps.queue ?? heavyQueue(), deps.slotWaitMs ?? LOOK_SLOT_WAIT_MS);
        if (!slot) {
          throw refuse("machine_busy", { waited_s: Math.round((deps.slotWaitMs ?? LOOK_SLOT_WAIT_MS) / 1000), hint: "the machine is busy with another build or a checks run, so the copy was not started. Nothing is wrong with your change: keep working and call look again in a few minutes" });
        }
        try {
          if (live) {
            if (live.initiative && live.drop) kept = { dbEnv: live.dbEnv, drop: live.drop, migrations: live.wt === wt ? live.migrations : null, datos: live.datos };
            // PLA-346: the initiative's copy keeps its data, so what signed in on it is still signed in.
            if (live.initiative) accounts = { states: live.states, ever: live.ever, password: live.password };
            await stop(db, live, deps, { keepDb: !!kept });
            live = null;
          }
          live = await appWindow(git, wt, () => start(db, { p, s, wt, session, id, holder, initiative: ini ? { id: ini.initiativeId, key: ini.key } : null, kept, accounts }, deps), wrote, { removeNew: true });
          started = true;
        } catch (e) {
          if (e instanceof StartError) throw await failed(db, p, t, ctx, e);
          throw e;
        } finally {
          slot();
        }
      }
      live.session = session;
      live.lastUsed = now();
      // PLA-I108-10: a migration this step added since the copy's database was made is applied before the photo.
      const migrated = await ensureMigrated(live, wt, deps);
      if (migrated && !migrated.ok) throw refuse("migration_failed", { command: migrated.command, tail: migrated.tail, hint: "the copy's database could not take the migrations in your worktree. Fix the migration (it must apply on top of the ones before it), then call look again" });
      if (input.datos?.trim()) {
        const loaded = await loadDatos(live, wt, input.datos, deps);
        if (!loaded.ok) throw refuse("datos_failed", { error: loaded.error, hint: "the datos did not load into the copy's database (one transaction, nothing kept). Fix the SQL against the schema in your worktree, then call look again" });
      }
    }
    // The env file Plania synced is not the run's change; everything else uncommitted is.
    // PLA-I108-2: nor is a file the app's own server rewrote (settleTree puts those back).
    const tree = await settleTree(git, wt);
    wrote(tree.restored);
    const dirty = tree.dirty.some((f) => !/\.env(\.|$)/.test(f));

    if (input.from_file) stills.push(await fromFile(db, p, t, ctx, input.from_file, { wt, commit, branch, dirty, sizes, tmp: filesDir(deps, id) }));

    let signIn: LookResult["sign_in"];
    let serverLog: string[] | undefined;
    if (live && views.length) {
      const password = passwordOf(live, deps);
      const base = live.base;
      const dbEnv = live.dbEnv;
      const sum = await appWindow(
        git,
        wt,
        () =>
          (deps.capture ?? runCapture)(
            db,
            { project: p.slug, checkout: wt, base_url: base, ...(commit ? { commit } : {}), ...(branch ? { branch } : {}), task_key: t.key, views, side: "mira", viewports: names, dirty, actor: ctx.actor, env: dbEnv, warm: true },
            { ...deps.captureDeps, password: () => password, kept: keptBrowsers(live!) },
          ),
        wrote,
        { removeNew: true },
      );
      // A capture with no photo at all may mean a browser died: the next look opens new ones.
      if (sum.ok === 0 && sum.failed > 0) await closeBrowsers(live);
      const signedIn = views.some((v) => v.session) && Boolean(s.session);
      if (signedIn) live.passwordSet = true;
      const rows = await runRows(db, sum.run_id);
      for (const r of rows) {
        stills.push({
          id: r.id,
          view: r.pageKey,
          label: r.pageLabel,
          path: r.path,
          viewport: r.viewport,
          width: r.width,
          height: r.height,
          status: r.status === "ok" ? "ok" : "error",
          error: r.error,
          landed: r.url,
          image_url: r.status === "ok" ? publicUrl(deps, p.slug, r.id) : null,
          file: r.file ? localCopy(p.slug, r.file, live.files, `${r.pageKey}-${r.viewport}`) : null,
        });
      }
      if (sum.failed) serverLog = tailOf(live.tail);
    }
    if (live && input.sign_in && s.session) {
      if (!live.passwordSet) {
        const password = passwordOf(live, deps);
        const cmd = s.session.password_command.replaceAll("{user}", s.session.user);
        const r = await (deps.exec ?? shellExec)(cmd, { cwd: wt, stdin: `${password}\n${password}\n`, timeoutMs: 120_000, env: checkoutEnv(live.dbEnv) });
        if (r.code !== 0) throw await failed(db, p, t, ctx, new StartError("start", "the test user's password could not be set on the copy", tailOf((r.stderr || r.stdout).split("\n"))));
        live.passwordSet = true;
      }
      signIn = { user: s.session.user, password: live.password!, login_path: s.session.login_path, user_field: s.session.user_field, password_field: s.session.password_field };
    }
    const ok = stills.filter((x) => x.status === "ok").length;
    if (stills.length)
      await lookEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: LOOK_TAKEN_EVENT, actor: ctx.actor, payload: { commit, dirty, ok, failed: stills.length - ok, still_ids: stills.filter((x) => x.status === "ok").map((x) => x.id) } });
    return {
      key: t.key,
      base_url: live?.base ?? null,
      started,
      commit,
      branch,
      dirty,
      ok,
      failed: stills.length - ok,
      stills,
      ...(signIn ? { sign_in: signIn } : {}),
      ...(serverLog?.length ? { server_log: serverLog } : {}),
      ...(rewrote.size ? { app_rewrote: [...rewrote].sort() } : {}),
      note: dirty
        ? "Open each file with Read and compare with the design and the Done when items. These photos include uncommitted changes: they help you iterate, and only photos taken after you commit prove the delivery."
        : "Open each file with Read and compare with the design and the Done when items. Cite the still ids in a visual result (attachments: their image_url, check_ns: the items they prove).",
    };
  });
}

function viewsOf(list: LookView[], s: CaptureSettings): ViewPage[] {
  if (list.length > 8) throw refuse("too_many_views", { max: 8 });
  const seen = new Set<string>();
  return list.map((v, i) => {
    if (!PATH_RE.test(v.path ?? "") || v.path.length > 300) throw refuse("bad_view", { index: i, field: "path", hint: "a path that starts with /" });
    let key = v.key ?? slugOf(v.path);
    if (!KEY_RE.test(key)) throw refuse("bad_view", { index: i, field: "key", hint: "lowercase letters, digits and dashes" });
    while (seen.has(key)) key = `${key.slice(0, 36)}-${i}`;
    seen.add(key);
    if (v.session && !s.session) throw refuse("bad_view", { index: i, field: "session", hint: "the project has no settings.capture.session (a test user to sign in with)" });
    if (v.as && !accountOf(s, v.as)) throw refuse("bad_view", { index: i, field: "as", allowed: rolesOf(s), hint: "no test account by that name in settings.capture.session.accounts; the owner adds one there" });
    return {
      key,
      path: v.path,
      label: (v.label ?? v.path).slice(0, 60),
      full_page: true,
      ...(v.session || v.as ? { session: true } : {}),
      ...(v.as ? { as: v.as } : {}),
      ...(v.follow ? { follow: v.follow } : {}),
      ...(v.url ? { url: v.url } : {}),
      ...(v.acciones?.length ? { acciones: v.acciones } : {}),
      ...(v.scroll ? { scroll: v.scroll } : {}),
    };
  });
}

const passwordOf = (live: Live, deps: LookDeps): string => (live.password ??= (deps.password ?? (() => randomBytes(18).toString("base64url")))());
const filesDir = (deps: LookDeps, id: string) => path.join(deps.tmp ?? tmpdir(), "plania-look", createHash("sha256").update(id).digest("hex").slice(0, 16));
const publicUrl = (deps: LookDeps, slug: string, stillId: string) => `${((deps.env ?? process.env).PLANIA_PUBLIC_URL ?? "http://127.0.0.1:3737").replace(/\/$/, "")}${imageUrl(slug, stillId)}`;

/** A copy of the stored PNG where the run can open it with Read (the store's folder may be outside a run's reach). */
function localCopy(slug: string, file: string, dir: string, name: string): string | null {
  try {
    const from = path.join(capturesDir(), slug, file);
    if (!existsSync(from)) return null;
    mkdirSync(dir, { recursive: true });
    const to = path.join(dir, `${name.replace(/[^a-z0-9-]+/gi, "-")}.png`);
    writeFileSync(to, readFileSync(from));
    return to;
  } catch {
    return null;
  }
}

async function failed(db: Db, p: Project, t: { id: string; key: string }, ctx: Ctx, e: StartError): Promise<ToolError> {
  await lookEvent(db, { projectId: p.id, taskId: t.id, taskKey: t.key, type: LOOK_FAILED_EVENT, actor: ctx.actor, payload: { step: e.step, error: e.message.slice(0, 300), session_id: ctx.actor.session_id } });
  return new ToolError("LOOK_FAILED", {
    step: e.step,
    error: e.message.slice(0, 300),
    tail: e.tail,
    hint: "the machine could not start or photograph the copy; this is not your change's failure. Do not start the app or make a database by hand: finish the step, and say in the result that the look failed (its visual items wait for the photo pass)",
  });
}

/** PLA-I108-10: a database an initiative's copy keeps while only its server starts again. */
type KeptDb = { dbEnv: Record<string, string>; drop: () => Promise<void>; migrations: string | null; datos: Set<string> };
/** PLA-346: what an initiative's copy knows about its test accounts, kept the same way. */
type KeptSession = { states: Live["states"]; ever: Live["ever"]; password: string | null };
const iniHolder = (key: string) => `ini:${key}`;

/** PLA-I108-10: the browsers of a copy, opened once per slot and kept until the copy stops. */
function keptBrowsers(live: Live): NonNullable<CaptureDeps["kept"]> {
  return {
    signed: live.signed,
    state: live.states,
    ever: live.ever,
    browser: async (slot, launch) => {
      const had = live.browsers.get(slot);
      if (had) return had;
      const b = await launch();
      live.browsers.set(slot, b);
      return b;
    },
  };
}
async function closeBrowsers(live: Live): Promise<void> {
  const open = [...live.browsers.values()];
  live.browsers.clear();
  live.signed.clear();
  live.passwordSet = false;
  for (const b of open) await b.close().catch(() => undefined);
}

/** PLA-I108-10: applies the worktree's migrations to the copy's database when its migration files changed since the
 * database last saw them. null: nothing to do (no database of its own, or nothing new). */
/** PLA-I109: loads a muestra's datos into the copy's own database, in one transaction, once per text. A copy with no
 * database of its own never gets them: the app's database is never written. */
async function loadDatos(live: Live, wt: string, datos: string, deps: LookDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  const hash = createHash("sha256").update(datos).digest("hex").slice(0, 16);
  if (live.datos.has(hash)) return { ok: true };
  const url = live.migrate ? live.dbEnv[live.migrate.env_var] : undefined;
  if (!url) return { ok: false, error: "the copy has no database of its own (settings.capture.database)" };
  const r = await (deps.exec ?? shellExec)(`psql "$PLANIA_COPY_URL" -X -q -v ON_ERROR_STOP=1 --single-transaction -f -`, {
    cwd: wt,
    stdin: datos,
    timeoutMs: 60_000,
    // The psql that matches the copy server's major (a test's injected exec needs none).
    env: checkoutEnv({ PLANIA_COPY_URL: url, ...(deps.exec ? {} : { PATH: await pgPathFor(url) }) }),
  });
  if (r.code !== 0) {
    const out = r.stderr || r.stdout;
    const line = out.split("\n").map((l) => l.trim()).find((l) => /ERROR/.test(l)) ?? out.trim().split("\n")[0] ?? `exit ${r.code}`;
    return { ok: false, error: line.replace(/^psql:[^:]*:\d+:\s*/, "").slice(0, 200) };
  }
  live.datos.add(hash);
  return { ok: true };
}

async function ensureMigrated(live: Live, wt: string, deps: LookDeps): Promise<{ ok: true } | { ok: false; command: string; tail: string[] } | null> {
  if (!live.migrate || !Object.keys(live.dbEnv).length) return null;
  const mark = migrationsMark(wt);
  if (mark === live.migrations) return null;
  const r = await (deps.exec ?? shellExec)(live.migrate.command, { cwd: wt, timeoutMs: 300_000, env: copyCommandEnv(wt, live.envFile, live.dbEnv) });
  if (r.code !== 0) return { ok: false, command: live.migrate.command, tail: tailOf((r.stderr || r.stdout).split("\n")) };
  live.migrations = mark;
  return { ok: true };
}

async function start(db: Db, a: { p: Project; s: CaptureSettings; wt: string; session: string; id: string; holder?: string; initiative?: Live["initiative"]; kept?: KeptDb | null; accounts?: KeptSession | null }, deps: LookDeps): Promise<Live> {
  const { p, s, wt, session, id } = a;
  const env = deps.env ?? process.env;
  const exec = deps.exec ?? shellExec;
  const git = deps.git ?? defaultGit;
  const repo = repoPathOf(p.slug, p.settings, env);
  const envFile = syncEnvFile(repo, wt, p.settings?.maquinas);
  if (envFile) await keepOutOfGit(git, wt, envFile);
  if (!existsSync(path.join(wt, "node_modules"))) {
    const install = installCommand(wt, s);
    if (install) {
      const r = await exec(install.command, { cwd: wt, timeoutMs: 15 * 60_000 });
      if (r.code !== 0) throw new StartError("install", `${install.command} failed`, tailOf((r.stderr || r.stdout).split("\n")));
    }
  }
  let dbEnv: Record<string, string> = {};
  let drop: Live["drop"] = null;
  // PLA-I108-10: the migration files as they are now: what a database made (and migrated) here has seen.
  let migrations: string | null = s.database ? migrationsMark(wt) : null;
  if (s.database && a.kept) {
    // The initiative's database, kept: nothing is copied again. What it has seen is what it had seen.
    dbEnv = a.kept.dbEnv;
    drop = a.kept.drop;
    migrations = a.kept.migrations;
  } else if (s.database) {
    const made = await (deps.copyDatabase ?? makeCopyDatabase)(db, { slug: p.slug, wt, envFile, cfg: s.database, suffix: lookSuffix(a.holder ?? session), purpose: `Copy database for a builder's look at ${p.slug}`, ...(deps.footprints === false ? { footprints: false } : {}) });
    if (!made.ok) throw new StartError("database", made.error, made.tail);
    dbEnv = made.env;
    drop = made.drop;
  }
  const port = await (deps.pickPort ?? pickPort)(db, s.port);
  if (port === null) {
    await drop?.().catch(() => undefined);
    throw new StartError("port", `no free port from ${s.port} up`);
  }
  const command = s.start_command.replaceAll("{port}", String(port));
  const live: Live = { id, slug: p.slug, session, wt, port, base: `http://localhost:${port}`, pid: null, exited: null, tail: [], dbEnv, drop, command, lastUsed: (deps.now ?? Date.now)(), password: a.accounts?.password ?? null, passwordSet: false, files: filesDir(deps, id), initiative: a.initiative ?? null, envFile, migrations, migrate: s.database ? { command: s.database.migrate_command, env_var: s.database.env_var } : null, browsers: new Map(), signed: new Set(), states: a.accounts?.states ?? new Map(), ever: a.accounts?.ever ?? new Set(), datos: a.kept?.datos ?? new Set() };
  let child: LookChild;
  try {
    child = (deps.spawn ?? defaultSpawn)(command, { cwd: wt, env: checkoutEnv({ PORT: String(port), ...dbEnv }) });
  } catch (e) {
    await drop?.().catch(() => undefined);
    throw new StartError("start", `the app could not be started: ${short(e)}`);
  }
  if (!child.pid) {
    await drop?.().catch(() => undefined);
    throw new StartError("start", "the app's process did not start");
  }
  live.pid = child.pid;
  const keep = (d: unknown) => {
    live.tail = tailOf([...live.tail, ...String(d).split("\n")]);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  child.once("error", (e) => (live.exited = short(e)));
  child.once("exit", (code, signal) => {
    live.exited = signal ? `signal ${signal as string}` : `code ${code as number}`;
    live.pid = null;
  });
  looks.set(id, live);
  hook(deps);
  if (deps.footprints !== false)
    await registerFootprint(
      db,
      { project: p.slug, kind: "server", locator: `port:${port}`, purpose: `A builder's look at ${p.slug} (${path.basename(wt)})`, teardown: `kill -TERM -${child.pid}`, details: { pid: child.pid, pgid: child.pid, server_pid: process.pid, worktree: wt, command, look_id: id } },
      lookCtx(),
    ).catch(() => undefined);
  // Up once the ready path answers below 500.
  const doFetch = deps.fetch ?? fetch;
  const until = Date.now() + (deps.startTimeoutMs ?? (await measuredWaits(db, p.slug)).qa_start_ms);
  const url = live.base + (s.ready_path ?? "/");
  for (;;) {
    if (live.exited !== null) {
      await stop(db, live, deps);
      throw new StartError("start", `the app closed while starting (${live.exited})`, tailOf(live.tail));
    }
    try {
      const r = await doFetch(url, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
      if (r.status < 500) return live;
    } catch {
      // not up yet
    }
    if (Date.now() >= until) {
      await stop(db, live, deps);
      throw new StartError("start", `the app did not answer at ${s.ready_path ?? "/"} in time`, tailOf(live.tail));
    }
    await new Promise((r) => setTimeout(r, deps.pollMs ?? 1_000));
  }
}

/** The synced env file must never reach a commit of the run (`git add -A`): when the repo does not ignore it, the
 * local exclude file does (inside .git, never in the repo's tree). */
async function keepOutOfGit(git: GitFn, wt: string, envFile: string): Promise<void> {
  try {
    const ignored = await git(["check-ignore", "-q", envFile], wt);
    if (ignored.code === 0) return;
    const tracked = await git(["ls-files", "--error-unmatch", envFile], wt);
    if (tracked.code === 0) return;
    const at = await git(["rev-parse", "--git-path", "info/exclude"], wt);
    if (at.code !== 0 || !at.stdout.trim()) return;
    const file = path.resolve(wt, at.stdout.trim());
    const have = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (have.split(/\r?\n/).includes(`/${envFile}`)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${have && !have.endsWith("\n") ? "\n" : ""}/${envFile}\n`);
  } catch {
    // best effort: the builder's kit also says never to commit env files
  }
}

async function fromFile(
  db: Db,
  p: Project,
  t: { id: string; key: string },
  ctx: Ctx,
  f: NonNullable<LookInput["from_file"]>,
  a: { wt: string; commit: string | null; branch: string | null; dirty: boolean; sizes: ReturnType<typeof viewportsOf>; tmp: string },
): Promise<LookStill> {
  const file = path.resolve(a.wt, f.path);
  const inside = (root: string) => file === root || file.startsWith(root + path.sep);
  if (!inside(path.resolve(a.wt)) && !inside(path.resolve(tmpdir())) && !inside("/tmp") && !inside("/private/tmp")) throw refuse("bad_file", { hint: "a PNG inside your worktree or the temp folder" });
  if (!existsSync(file) || !statSync(file).isFile()) throw refuse("bad_file", { hint: "no such file" });
  if (statSync(file).size > FILE_MAX) throw refuse("bad_file", { hint: "at most 10 MB" });
  const png = readFileSync(file);
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw refuse("bad_file", { hint: "not a PNG" });
  const viewport = f.viewport ?? "desktop";
  const size = a.sizes[viewport];
  if (!size) throw refuse("unknown_viewport", { unknown: [viewport], allowed: Object.keys(a.sizes) });
  const key = f.key ?? slugOf(f.label ?? path.basename(file, ".png"));
  if (!KEY_RE.test(key)) throw refuse("bad_file", { field: "key", hint: "lowercase letters, digits and dashes" });
  const width = Math.round(png.readUInt32BE(16) / size.scale);
  const row = await recordStill(db, p.slug, {
    projectId: p.id,
    taskId: t.id,
    runId: randomUUID(),
    pageKey: key,
    pageLabel: (f.label ?? key).slice(0, 60),
    path: f.page_path && PATH_RE.test(f.page_path) ? f.page_path.slice(0, 300) : "/",
    viewport,
    width,
    height: pngHeight(png, size.scale),
    commit: a.commit,
    branch: a.branch,
    actor: ctx.actor,
    side: "mira",
    dirty: a.dirty,
    ok: true,
    png,
    url: null,
  });
  return {
    id: row.id,
    view: key,
    label: row.pageLabel,
    path: row.path,
    viewport,
    width,
    height: row.height,
    status: "ok",
    error: null,
    landed: null,
    image_url: publicUrl(moduleDeps, p.slug, row.id),
    file: row.file ? localCopy(p.slug, row.file, a.tmp, `${key}-${viewport}`) : null,
  };
}

async function stop(db: Db, live: Live, deps: LookDeps = moduleDeps, opts: { keepDb?: boolean } = {}): Promise<void> {
  if (looks.get(live.id) === live) looks.delete(live.id);
  await closeBrowsers(live);
  const kill = deps.kill ?? defaultKill;
  const pid = live.pid;
  if (pid) {
    try {
      kill(pid, "SIGTERM");
    } catch {
      // gone already
    }
    const until = Date.now() + 5_000;
    while (live.exited === null && Date.now() < until) await new Promise((r) => setTimeout(r, deps.pollMs ?? 200));
    if (live.exited === null)
      try {
        kill(pid, "SIGKILL");
      } catch {
        // gone already
      }
    live.pid = null;
  }
  // PLA-I108-10: keepDb: only the server goes; the caller starts another on the same database.
  if (!opts.keepDb) await live.drop?.().catch(() => undefined);
  live.drop = null;
  if (deps.footprints !== false) await releaseFootprint(db, { project: live.slug, kind: "server", locator: `port:${live.port}` }, lookCtx()).catch(() => undefined);
  try {
    rmSync(live.files, { recursive: true, force: true });
  } catch {
    // the temp folder is the system's to clean
  }
}

/** The runner calls this when a run ends: its copy, port and database go. Returns how many were stopped. */
export async function endLooks(db: Db, sessions: readonly string[]): Promise<number> {
  // PLA-I108-10: an initiative's copy is not the run's: it stays warm for the next step (sweepLooks stops it).
  const mine = [...looks.values()].filter((l) => !l.initiative && sessions.includes(l.session));
  for (const l of mine) await serial(l.id, () => stop(db, l)).catch(() => undefined);
  return mine.length;
}

/** Copies nobody looked at for LOOK_IDLE_MS (a session that is not a runner's run never says it ended). */
export async function sweepLooks(db: Db, now: number = Date.now()): Promise<number> {
  const all = [...looks.values()];
  for (const l of all) if (l.browsers.size && now - l.lastUsed > LOOK_BROWSER_IDLE_MS) await serial(l.id, () => closeBrowsers(l)).catch(() => undefined);
  const idle = all.filter((l) => now - l.lastUsed > (l.initiative ? LOOK_INI_IDLE_MS : LOOK_IDLE_MS));
  // PLA-I108-10: an initiative's copy also stops once the initiative is no longer open (it landed, or was dropped).
  const ofIni = all.filter((l) => l.initiative && !idle.includes(l));
  const open = ofIni.length
    ? new Set((await readerOf(db).find("tasks", { id: ofIni.map((l) => l.initiative!.id), status: [...OPEN_INITIATIVE] })).map((r) => r.id))
    : new Set<string>();
  const over = ofIni.filter((l) => !open.has(l.initiative!.id));
  for (const l of [...idle, ...over]) await serial(l.id, () => stop(db, l)).catch(() => undefined);
  return idle.length + over.length;
}

/** PLA-I108-10: the initiative's warm copy for whoever photographs its branch after the builders (the close's
 * «después»): its address and database, when it is up in that same folder, with the folder's migrations applied.
 * null: no such copy, so the caller starts its own. Using it counts as a look (the idle clock starts again). */
export async function warmCopyOf(db: Db, slug: string, initiativeKey: string, wt: string, deps: LookDeps = moduleDeps): Promise<{ base_url: string; env: Record<string, string>; env_file: string | null } | null> {
  const id = idOf(slug, iniHolder(initiativeKey));
  if (!looks.has(id)) return null;
  return serial(id, async () => {
    const live = looks.get(id);
    if (!live || live.wt !== wt || live.exited !== null || live.pid === null) return null;
    const migrated = await ensureMigrated(live, wt, deps).catch(() => ({ ok: false as const }));
    if (migrated && !migrated.ok) return null;
    live.lastUsed = (deps.now ?? Date.now)();
    return { base_url: live.base, env: live.dbEnv, env_file: live.envFile };
  });
}

/** Plania stopping: every look's process group gets SIGTERM, synchronously (reapLooks releases the rest next start). */
export function stopAllLooks(): void {
  const kill = moduleDeps.kill ?? defaultKill;
  for (const l of looks.values()) {
    for (const b of l.browsers.values()) void b.close().catch(() => undefined);
    if (l.pid)
      try {
        kill(l.pid, "SIGTERM");
      } catch {
        // gone already
      }
  }
  looks.clear();
}

function hook(deps: LookDeps): void {
  if (deps.hooks === false) return;
  if (!sweeper) {
    sweeper = setInterval(() => {
      void import("../db/client.js").then(({ withDb }) => withDb((db) => sweepLooks(db))).catch(() => undefined);
    }, 60_000);
    sweeper.unref();
  }
  if (hooked) return;
  hooked = true;
  process.once("exit", stopAllLooks);
}

/** At Plania's start: a look an earlier server left running is stopped and its footprint released, as reapOrphans does
 * for the copies. Only processes whose command line still is the one started here are signalled. */
export async function reapLooks(db: Db, cmdOf: (pid: number) => Promise<string | null> = (pid) => processCommand(pid)): Promise<number> {
  const reader = readerOf(db);
  const slugs = new Map((await reader.find("projects")).map((p) => [p.id, p.slug]));
  const rows = (await reader.find("footprints", { kind: "server", releasedAt: null }))
    .filter((f) => f.holder?.session_id === LOOK_SESSION && f.projectId !== null && slugs.has(f.projectId))
    .map((f) => ({ locator: f.locator, machine: f.machine, details: f.details, project: slugs.get(f.projectId!)! }));
  let n = 0;
  for (const r of rows) {
    const d = ((r.details as { declared?: unknown }).declared ?? r.details) as { pid?: number; command?: string; server_pid?: number; look_id?: string };
    if (d.look_id && looks.has(d.look_id)) continue;
    const owner = Number(d.server_pid);
    if (Number.isInteger(owner) && owner > 1 && owner !== process.pid && alive(owner)) continue;
    const pid = Number(d.pid);
    if (Number.isInteger(pid) && pid > 1) {
      const cmd = await cmdOf(pid).catch(() => null);
      if (cmd && d.command && cmd.includes(d.command)) (moduleDeps.kill ?? defaultKill)(pid, "SIGTERM");
    }
    const c = lookCtx();
    await releaseFootprint(db, { project: r.project, kind: "server", locator: r.locator }, { ...c, actor: { ...c.actor, machine: r.machine } }).catch(() => undefined);
    n += 1;
  }
  return n;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

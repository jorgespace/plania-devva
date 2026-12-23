import path from "node:path";
import type { Db } from "../db/client.js";
import type { footprints, Task } from "../db/schema.js";
import { bus } from "../events.js";
import { FOOTPRINT_KINDS, type FootprintKind } from "../jobs/machine/infer.js";
import { readerOf, storeOf, uowOf } from "../store/port.js";
import { ToolError } from "./errors.js";
import { footprintShape, sameMachine } from "./footprint-read.js";
import { findProject, findTask } from "./queries.js";
import { iso, webCtx, writeTx, type Ctx, type Emit, type Q } from "./tx.js";

// Declarations (PLA-I1-4): an agent says what it started that outlives its command, with the command
// that removes it. The `machine` job (src/jobs/machine) sees the same things on the machine; a declaration
// for something it already sees merges into that row (source `both`), otherwise it is its own row
// (source `declared`) until the job sees it. Plania never runs a teardown: it only shows it.

type Row = typeof footprints.$inferSelect;

const bad = (field: string, hint: string, extra: Record<string, unknown> = {}) => new ToolError("INVALID_FOOTPRINT", { field, hint, ...extra });

// ---- locators

// The same forms the job writes (infer.ts / collect.ts), so a declaration lands on the observed row:
//   server     port:3069        accepts 3069, :3069, localhost:3069
//   db_server  postgres:5433    accepts 5433, :5433 (postgres), redis:6379, mysql:3306
//   database   name@127.0.0.1:5433   accepts name (host 127.0.0.1, port 5432), name@5433, name@localhost:5433
//   worktree   /absolute/path   trailing slashes removed
//   browser, tunnel   pid:N     accepts N
//   service    brew:<formula> or launchagent:<label>   (the prefix is required)
//   container  docker:<name>    accepts the bare name
//   cache      free text (a fixture dir, a Redis db index)
export function normalizeLocator(kind: FootprintKind, raw: string): string {
  const s = raw.trim();
  if (!s) throw bad("locator", "empty");
  const port = (n: string) => {
    const v = Number(n);
    if (!Number.isInteger(v) || v < 1 || v > 65535) throw bad("locator", "port must be 1..65535", { kind });
    return v;
  };
  switch (kind) {
    case "server": {
      const m = /^(?:port:|(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])?:)?(\d{1,5})$/i.exec(s);
      if (m) return `port:${port(m[1]!)}`;
      // PLA-I97-3: runs wrote the command or a URL ("next dev :3112", "http://localhost:3100/panel", "puerto 3100"):
      // one port in it is the server.
      const found = new Set([...s.matchAll(/(?:(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])?:|\b(?:port|puerto|-p|--port)[\s=:]*)(\d{2,5})\b/gi)].map((x) => x[1]!));
      if (found.size === 1) return `port:${port([...found][0]!)}`;
      throw bad("locator", "a server is port:3069 (or 3069, :3069): its port alone", { kind, fix: found.size > 1 ? `several ports in ${JSON.stringify(s)}: register one footprint per port` : `no port in ${JSON.stringify(s)}: pass the port it listens on` });
    }
    case "db_server": {
      const m = /^(?:(postgres|postgresql|redis|mysql|mariadb|mongodb):)?:?(\d{1,5})$/i.exec(s);
      if (!m) throw bad("locator", "a database server is postgres:5433 (or redis:6379, mysql:3306; a bare port means postgres)", { kind });
      const engine = (m[1] ?? "postgres").toLowerCase();
      return `${engine === "postgresql" ? "postgres" : engine}:${port(m[2]!)}`;
    }
    case "database": {
      // PLA-I97-3: a connection URL or host:port/name (seven refusals in a month) is name@host:port. Any user or
      // password in the URL is dropped, never stored.
      const url = /^(?:postgres(?:ql)?:\/\/(?:[^@/\s]*@)?)?([A-Za-z0-9.-]+|\[::1\])(?::(\d{1,5}))?\/([A-Za-z0-9_$.-]{1,63})(?:\?\S*)?$/i.exec(s);
      if (url) return normalizeLocator(kind, `${url[3]}@${url[1]}:${url[2] ?? "5432"}`);
      const m = /^([A-Za-z0-9_$.-]{1,63})(?:@(.*))?$/.exec(s);
      if (!m) throw bad("locator", "a database is name@host:port (name alone means @127.0.0.1:5432)", { kind });
      let host = "127.0.0.1";
      let at = 5432;
      if (m[2] !== undefined) {
        const h = /^(?:([A-Za-z0-9.-]+|\[::1\])?:)?(\d{1,5})$/.exec(m[2]); // 5433, :5433 or host:5433
        if (!h) throw bad("locator", "a database is name@host:port (name alone means @127.0.0.1:5432)", { kind });
        if (h[1] && !["localhost", "[::1]"].includes(h[1].toLowerCase())) host = h[1];
        at = port(h[2]!);
      }
      return `${m[1]}@${host}:${at}`;
    }
    case "worktree": {
      if (!s.startsWith("/")) throw bad("locator", "a worktree is its absolute path", { kind });
      const p = path.posix.normalize(s).replace(/\/+$/, "");
      if (!p || p === "/") throw bad("locator", "a worktree is its absolute path", { kind });
      return p;
    }
    case "browser":
    case "tunnel": {
      const m = /^(?:pid:)?(\d{1,9})$/i.exec(s);
      if (!m) throw bad("locator", `a ${kind} is pid:N (the process id)`, { kind });
      return `pid:${Number(m[1])}`;
    }
    case "service": {
      const m = /^(brew|launchagent):(\S.*)$/i.exec(s);
      if (!m) throw bad("locator", "a service is brew:<formula> or launchagent:<label>", { kind });
      return `${m[1]!.toLowerCase()}:${m[2]}`;
    }
    case "container": {
      const m = /^(?:docker:)?([A-Za-z0-9][A-Za-z0-9_.-]{0,127})$/.exec(s);
      if (!m) throw bad("locator", "a container is docker:<name>", { kind });
      return `docker:${m[1]}`;
    }
    case "cache":
      return s;
  }
}

function kindOf(kind: string): FootprintKind {
  if (!(FOOTPRINT_KINDS as readonly string[]).includes(kind)) throw bad("kind", `one of ${FOOTPRINT_KINDS.join(", ")}`, { kind });
  return kind as FootprintKind;
}

// ---- helpers

// The machine string as the job stored it (os.hostname()), when the caller spells it differently
// ("laptop-de-ana" for "laptop-de-ana.local"): one machine must be one set of rows.
async function canonicalMachine(tx: Q, name: string): Promise<string> {
  const known = new Set((await readerOf(tx).find("footprints")).map((f) => f.machine));
  return [...known].find((m) => sameMachine(m, name)) ?? name;
}

// Whether a ticket is claimed by this session with a lease that has not run out at the write's clock.
const claimedBy = (t: Task, sessionId: string, now: Date) => t.owner?.session_id === sessionId && !!t.leaseUntil && t.leaseUntil > now;

// A session is live while it holds a ticket whose lease has not run out (any project).
async function sessionIsLive(tx: Q, sessionId: string): Promise<boolean> {
  const uow = uowOf(tx);
  return (await uow.find("tasks")).some((t) => claimedBy(t, sessionId, uow.now));
}

// The ticket a declaration defaults to: the session's one live claim in the project. None or
// several: no guess (a null task is allowed; the agent can pass task_key).
async function soleClaim(tx: Q, projectId: string, sessionId: string): Promise<Task | null> {
  const uow = uowOf(tx);
  const mine = (await uow.find("tasks", { projectId })).filter((t) => claimedBy(t, sessionId, uow.now));
  return mine.length === 1 ? mine[0]! : null;
}

async function taskRef(tx: Q, id: string | null): Promise<{ id: string; key: string } | null> {
  if (!id) return null;
  const t = await readerOf(tx).get("tasks", { id });
  return t ? { id: t.id, key: t.key } : null;
}

function replyShape(r: Row, taskKey: string | null) {
  return { id: r.id, ...footprintShape(r), task_key: taskKey, session_id: r.sessionId, holder: r.holder, declared_at: iso(r.declaredAt) };
}

// ---- register_footprint

export type RegisterInput = {
  project: string;
  kind: string;
  locator: string;
  purpose: string;
  teardown: string;
  task_key?: string;
  details?: Record<string, unknown>;
};

export async function registerFootprint(db: Db, input: RegisterInput, ctx: Ctx) {
  const machineName = ctx.actor.machine?.trim();
  if (!machineName) throw bad("machine", "actor.machine is required: set it on the actor, or use an agent token that has a machine");
  const kind = kindOf(input.kind);
  const purpose = input.purpose?.trim();
  const teardown = input.teardown?.trim();
  if (!purpose) throw bad("purpose", "what is it for, in a line");
  if (!teardown) throw bad("teardown", "the command that removes it");
  const locator = normalizeLocator(kind, input.locator);
  const userDetails = input.details && typeof input.details === "object" && !Array.isArray(input.details) ? input.details : undefined;
  const p = await findProject(db, input.project);

  // The write is serialized with every other one, the machine job's included, so the live row read here
  // is still the live row when it is updated, and no other write can insert one before this insert.
  const result = await writeTx(db, p, ctx, async (tx, emit) => {
    const uow = uowOf(tx);
    const machine = await canonicalMachine(tx, machineName);
    const sid = ctx.actor.session_id;
    const now = uow.now;
    let task: Task | null = null;
    if (input.task_key) {
      task = (await findTask(tx, p.id, input.task_key)) ?? null;
      if (!task) throw new ToolError("TASK_NOT_FOUND");
    } else task = await soleClaim(tx, p.id, sid);

    // At most one: a locator is unique per machine and kind while its row is not released.
    const row = await uow.get("footprints", { machine, kind, locator, releasedAt: null });

    if (row && row.source !== "observed") {
      const holderSession = row.holder?.session_id ?? row.sessionId;
      if (holderSession && holderSession !== sid && (await sessionIsLive(tx, holderSession))) {
        throw new ToolError("FOOTPRINT_HELD", { locator, kind, holder: row.holder, purpose: row.purpose });
      }
    }

    let saved: Row | undefined;
    if (row) {
      const merged = row.source === "observed";
      const details = userDetails ? { ...row.details, declared: userDetails } : row.details;
      [saved] = await uow.update(
        "footprints",
        { id: row.id },
        {
          projectId: p.id,
          taskId: task?.id ?? row.taskId, // an inferred owner stays when the agent names none
          sessionId: sid,
          holder: ctx.actor,
          source: row.source === "declared" ? "declared" : "both",
          purpose,
          teardown,
          details,
          // gone and self rows keep the job's word; a declaration makes anything else live
          state: row.state === "gone" || row.state === "self" ? row.state : "live",
          declaredAt: now,
          updatedAt: now,
        },
      );
      await emit("footprint.declared", await taskRef(tx, saved!.taskId), {
        footprint_id: saved!.id, machine, kind, locator, purpose, teardown, merged, took_over_from: row.holder && row.holder.session_id !== sid ? row.holder : undefined,
      });
    } else {
      saved = await uow.insert("footprints", {
        machine,
        kind,
        locator,
        projectId: p.id,
        taskId: task?.id ?? null,
        sessionId: sid,
        holder: ctx.actor,
        source: "declared",
        purpose,
        teardown,
        details: userDetails ? { ...userDetails, declared: userDetails } : {},
        state: "live",
        declaredAt: now,
      });
      await emit("footprint.declared", await taskRef(tx, saved.taskId), { footprint_id: saved.id, machine, kind, locator, purpose, teardown, merged: false });
    }
    const ref = await taskRef(tx, saved!.taskId);
    return { footprint: replyShape(saved!, ref?.key ?? null), merged: !!row && row.source === "observed" };
  });
  bus.publish({ type: "footprint", project: "" });
  return result;
}

// ---- release_footprint

// Marks the row released (it leaves the inventory) and logs footprint.released. The caller has already
// checked who may. Shared with whoever releases rows later (a screen action, ghost cleanup).
export async function releaseRow(tx: Q, emit: Emit, row: Row, reason: string): Promise<Row> {
  const uow = uowOf(tx);
  const [saved] = await uow.update("footprints", { id: row.id }, { releasedAt: uow.now, state: "released", updatedAt: uow.now });
  await emit("footprint.released", await taskRef(tx, row.taskId), { footprint_id: row.id, machine: row.machine, kind: row.kind, locator: row.locator, holder: row.holder, reason });
  return saved!;
}

// machine: only for the owner's screen (its actor machine is "screen"); agents release on their own machine.
// PLA-I97-3: id (from register_footprint's reply) releases that row; runs sent it 11 times and the schema refused it.
export type ReleaseInput = { project: string; locator?: string; id?: string; kind?: string; machine?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReleaseReply = { locator?: string; id?: string; kind?: string; released: boolean; footprint?: ReturnType<typeof replyShape> };

export async function releaseFootprint(db: Db, input: ReleaseInput, ctx: Ctx): Promise<ReleaseReply> {
  if (input.id !== undefined) return releaseById(db, { ...input, id: input.id }, ctx);
  if (!input.locator?.trim()) throw bad("locator", "pass locator (as you registered it, e.g. port:3069) or id (footprint.id in register_footprint's reply)");
  const locator = input.locator;
  const machineName = (ctx.human ? input.machine : undefined)?.trim() || ctx.actor.machine?.trim();
  if (!machineName) throw bad("machine", "actor.machine is required: set it on the actor, or use an agent token that has a machine");
  const kinds = input.kind ? [kindOf(input.kind)] : [...FOOTPRINT_KINDS];
  // Without a kind, the locator is read as every kind it fits; more than one match is ambiguous.
  const wanted = new Map<string, FootprintKind>();
  let firstError: ToolError | undefined;
  for (const k of kinds) {
    try {
      wanted.set(`${k}\0${normalizeLocator(k, locator)}`, k);
    } catch (e) {
      firstError ??= e as ToolError;
    }
  }
  if (!wanted.size) throw firstError ?? bad("locator", "does not fit any kind");
  const p = await findProject(db, input.project);

  const result = await writeTx(db, p, ctx, async (tx, emit): Promise<ReleaseReply> => {
    const machine = await canonicalMachine(tx, machineName);
    const locators = [...new Set([...wanted.keys()].map((k) => k.split("\0")[1]!))];
    // Read inside the serialized write: the rows cannot change before releaseRow updates them.
    const found = (await uowOf(tx).find("footprints", { machine, locator: locators, releasedAt: null })).filter((r) => wanted.has(`${r.kind}\0${r.locator}`));
    if (found.length > 1) throw bad("kind", "the locator matches several kinds: pass kind", { kinds: found.map((r) => r.kind) });
    const row = found[0];
    if (!row) return { locator, released: false };
    return releaseOwned(tx, emit, row, p.id, ctx);
  });
  bus.publish({ type: "footprint", project: "" });
  return result;
}

// Observed rows have no holder: anyone in their project (or in none) may say it is gone.
async function releaseOwned(tx: Q, emit: Emit, row: Row, projectId: string, ctx: Ctx): Promise<ReleaseReply> {
  const holderSession = row.holder?.session_id;
  const mine = holderSession ? holderSession === ctx.actor.session_id : !row.projectId || row.projectId === projectId;
  if (!ctx.human && !mine) throw new ToolError("FOOTPRINT_HELD", { locator: row.locator, kind: row.kind, holder: row.holder, purpose: row.purpose });
  const saved = await releaseRow(tx, emit, row, ctx.human ? "released by the owner" : "released by its holder");
  const ref = await taskRef(tx, saved.taskId);
  return { locator: saved.locator, kind: saved.kind, released: true, footprint: replyShape(saved, ref?.key ?? null) };
}

// PLA-335: the owner takes any row off the machine list from the screen, whoever declared it, so a row the
// timers miss is never stuck for good. Bookkeeping only: nothing on the machine is stopped or deleted.
// A row with a project is released through writeTx (event footprint.released, reason owner); a row with
// none cannot carry an event (events.project_id is NOT NULL) and is only marked released.
export type OwnerReleaseReply = { id: string; released: boolean; reason?: "not_found" | "already_released" };

export async function ownerReleaseFootprint(db: Db, id: string): Promise<OwnerReleaseReply> {
  if (!UUID.test(id)) throw bad("id", "a footprint id (uuid)");
  id = id.toLowerCase(); // the store compares text; Postgres read a uuid in either case
  const r = readerOf(db);
  const row = await r.get("footprints", { id });
  if (!row) return { id, released: false, reason: "not_found" };
  if (row.releasedAt) return { id, released: false, reason: "already_released" };
  const [p] = row.projectId ? await r.find("projects", { id: row.projectId }) : [];
  const releaseLocked = async (tx: Q, emit: Emit | null): Promise<OwnerReleaseReply> => {
    const uow = uowOf(tx);
    const locked = await uow.get("footprints", { id, releasedAt: null });
    if (!locked) return { id, released: false, reason: "already_released" };
    if (emit) await releaseRow(tx, emit, locked, "owner");
    else await uow.update("footprints", { id }, { releasedAt: uow.now, state: "released", updatedAt: uow.now });
    return { id, released: true };
  };
  const result = p
    ? await writeTx(db, p, { ...webCtx, tool: "screen.machine" }, (tx, emit) => releaseLocked(tx, emit))
    : await storeOf(db).write("", {}, (uow) => releaseLocked(uow.sql, null));
  if (result.released) bus.publish({ type: "footprint", project: "" });
  return result;
}

async function releaseById(db: Db, input: ReleaseInput & { id: string }, ctx: Ctx): Promise<ReleaseReply> {
  if (!UUID.test(input.id)) throw bad("id", "the id register_footprint returned (a uuid); or pass locator instead");
  const p = await findProject(db, input.project);
  const result = await writeTx(db, p, ctx, async (tx, emit): Promise<ReleaseReply> => {
    const row = await uowOf(tx).get("footprints", { id: input.id.toLowerCase(), releasedAt: null });
    // A row of another project is not this call's to see.
    if (!row || (row.projectId && row.projectId !== p.id)) return { id: input.id, released: false };
    return releaseOwned(tx, emit, row, p.id, ctx);
  });
  bus.publish({ type: "footprint", project: "" });
  return result;
}

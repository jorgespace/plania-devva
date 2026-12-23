// PLA-I98-8: a model-based test of claim, heartbeat (one key and "*"), take over, handoff, release and time passing.
// Lease bugs came back five times (PLA-11, PLA-16, PLA-I82-6, PLA-I83-6, PLA-I87-5), each found by hand. Here fast-check
// runs random sequences of those operations against the real writes (src/mcp/writes.ts) on the test database, with a
// clock the test moves (Ctx.clock), and a small in-memory model must agree with the ticket after every step: status, lease
// owner, lease end, live or expired, the handoff hold, and the error code of every refused call.
//
// Reproduce a failure: PLANIA_FC_SEED=<seed> (printed on every run). PLANIA_FC_RUNS sets how many sequences run.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import fc from "fast-check";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { ToolError } = await import("../src/mcp/errors.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
});
after(async () => {
  await close?.();
  await raw?.end();
});

const PROJECT = "zigzag";
const MIN = 60_000;
const HANDOFF_MS = writes.HANDOFF_HOLD_MIN * MIN;

// Three sessions: A1 and A2 are the same agent on the same machine (A2 may take A1's lease over and back), B is another agent.
type Who = "A1" | "A2" | "B";
const WHO: Who[] = ["A1", "A2", "B"];
const AGENT: Record<Who, string> = { A1: "Claude Code", A2: "Claude Code", B: "Codex" };
const sameHolder = (a: Who, b: Who) => AGENT[a] === AGENT[b];

type Status = "Ready" | "Backlog" | "In progress";
type Model = {
  now: number; // the clock, ms
  status: Status;
  owner: Who | null;
  until: number | null; // lease end, ms
  handoff: { to: string; until: number } | null; // to: a session or "open"
};
type Real = { key: string; run: number; clock: { now: number } };

const sessionOf = (r: Real, w: Who) => `i98-8-r${r.run}-${w}`;
const ctxOf = (r: Real, w: Who) => ({ actor: { agent: AGENT[w], session_id: sessionOf(r, w), machine: "mbp.local" }, clock: () => new Date(r.clock.now) });
const live = (m: Model) => m.owner !== null && m.until !== null && m.until > m.now;

// What the first write of any successful call does first: an expired lease is let go (In progress back to Ready).
// A refused call rolls back, so its reap is undone too.
function reaped(m: Model): Model {
  if (m.until !== null && m.until < m.now) return { ...m, owner: null, until: null, status: m.status === "In progress" ? "Ready" : m.status };
  return m;
}

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof ToolError) return e.code;
    throw e;
  }
}

async function compare(m: Model, r: Real, after: string): Promise<void> {
  const row = (await raw.query(`select status, owner->>'session_id' as owner, lease_until, handoff from tasks where key = $1`, [r.key])).rows[0];
  const sessionToWho = (s: string | null): string | null => (s === null ? null : (WHO.find((w) => sessionOf(r, w) === s) ?? s));
  const real = {
    status: row.status,
    owner: sessionToWho(row.owner),
    until: row.lease_until ? new Date(row.lease_until).getTime() : null,
    live: !!row.owner && !!row.lease_until && new Date(row.lease_until).getTime() > m.now,
    handoff: row.handoff ? { to: sessionToWho(row.handoff.to), until: new Date(row.handoff.until).getTime() } : null,
  };
  const model = { status: m.status, owner: m.owner, until: m.until, live: live(m), handoff: m.handoff ? { to: sessionToWho(m.handoff.to), until: m.handoff.until } : null };
  assert.deepEqual(real, model, `after ${after}`);
}

function expect(code: string, want: string, what: string): void {
  assert.equal(code, want, `${what}: the server answered ${code}, the model expected ${want}`);
}

class Claim implements fc.AsyncCommand<Model, Real> {
  constructor(readonly who: Who, readonly ttl: number, readonly takeOver: boolean) {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    const e = reaped(m);
    let want = "ok";
    let next: Model = e;
    const held = live(e) ? e.owner : null;
    if (held && held === this.who) next = { ...e, until: e.now + this.ttl * MIN };
    else if (held && !(sameHolder(held, this.who) && this.takeOver)) want = "CLAIM_HELD";
    else if (!held && e.handoff && e.handoff.until > e.now && e.handoff.to !== "open" && e.handoff.to !== sessionOf(r, this.who)) want = "HANDOFF_HELD";
    else next = { ...e, owner: this.who, until: e.now + this.ttl * MIN, status: "In progress", handoff: null };
    expect(await outcome(writes.claim(db, { project: PROJECT, key: r.key, ttl_minutes: this.ttl, ...(this.takeOver ? { take_over: true } : {}) }, ctxOf(r, this.who))), want, this.toString());
    if (want === "ok") Object.assign(m, next);
    await compare(m, r, this.toString());
  }
  toString = () => `claim(${this.who}, ttl ${this.ttl}${this.takeOver ? ", take_over" : ""})`;
}

class Heartbeat implements fc.AsyncCommand<Model, Real> {
  constructor(readonly who: Who, readonly ttl: number) {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    const e = reaped(m);
    const held = live(e) ? e.owner : null;
    const want = held === this.who ? "ok" : held ? "CLAIM_HELD" : "LEASE_EXPIRED";
    expect(await outcome(writes.claim(db, { project: PROJECT, key: r.key, action: "heartbeat", ttl_minutes: this.ttl }, ctxOf(r, this.who))), want, this.toString());
    if (want === "ok") Object.assign(m, e, { until: e.now + this.ttl * MIN });
    await compare(m, r, this.toString());
  }
  toString = () => `heartbeat(${this.who}, ttl ${this.ttl})`;
}

// key "*": every live lease this session holds in the project. Never refused; an expired lease is not extended.
class HeartbeatAll implements fc.AsyncCommand<Model, Real> {
  constructor(readonly who: Who, readonly ttl: number) {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    const e = reaped(m);
    const mine = live(e) && e.owner === this.who;
    const res = (await writes.claim(db, { project: PROJECT, key: "*", action: "heartbeat", ttl_minutes: this.ttl }, ctxOf(r, this.who))) as { extended: string[] };
    assert.deepEqual(res.extended, mine ? [r.key] : [], `${this.toString()}: extended`);
    Object.assign(m, e, mine ? { until: e.now + this.ttl * MIN } : {});
    await compare(m, r, this.toString());
  }
  toString = () => `heartbeat*(${this.who}, ttl ${this.ttl})`;
}

class Release implements fc.AsyncCommand<Model, Real> {
  constructor(readonly who: Who, readonly to: "Ready" | "Backlog") {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    const e = reaped(m);
    let want = "ok";
    let next: Model = e; // nothing held: releasing is a no-op
    if (e.owner && e.owner !== this.who) want = "NOT_OWNER";
    else if (e.owner) next = { ...e, owner: null, until: null, status: e.status === "In progress" ? this.to : e.status };
    expect(await outcome(writes.claim(db, { project: PROJECT, key: r.key, action: "release", release_to: this.to }, ctxOf(r, this.who))), want, this.toString());
    if (want === "ok") Object.assign(m, next);
    await compare(m, r, this.toString());
  }
  toString = () => `release(${this.who} → ${this.to})`;
}

class Handoff implements fc.AsyncCommand<Model, Real> {
  constructor(readonly who: Who, readonly to: Who | "open") {}
  check = () => true;
  async run(m: Model, r: Real): Promise<void> {
    const e = reaped(m);
    const held = live(e) ? e.owner : null;
    const want = held && held !== this.who ? "NOT_OWNER" : "ok";
    const to = this.to === "open" ? "open" : sessionOf(r, this.to);
    expect(await outcome(writes.handoff(db, { project: PROJECT, key: r.key, to, note: "done: a; next: b" }, ctxOf(r, this.who))), want, this.toString());
    if (want === "ok") Object.assign(m, e, { owner: null, until: null, status: e.status === "In progress" ? "Ready" : e.status, handoff: { to, until: e.now + HANDOFF_MS } });
    await compare(m, r, this.toString());
  }
  toString = () => `handoff(${this.who} → ${this.to})`;
}

// Time passes. Postgres keeps microseconds and the model ms, so a step landing exactly on a lease or hold end is skipped:
// at that instant the server reads the lease as neither live (lease_until > now) nor expired (lease_until < now).
class Advance implements fc.AsyncCommand<Model, Real> {
  constructor(readonly ms: number) {}
  check = (m: Readonly<Model>) => m.until !== m.now + this.ms && m.handoff?.until !== m.now + this.ms;
  async run(m: Model, r: Real): Promise<void> {
    m.now += this.ms;
    r.clock.now = m.now;
    await compare(m, r, this.toString());
  }
  toString = () => `advance(${Math.round(this.ms / 1000)} s)`;
}

const who = fc.constantFrom<Who>(...WHO);
const ttl = fc.constantFrom(5, 10, 30);
const commands = fc.commands(
  [
    fc.tuple(who, ttl, fc.boolean()).map(([w, t, o]) => new Claim(w, t, o)),
    fc.tuple(who, ttl).map(([w, t]) => new Heartbeat(w, t)),
    fc.tuple(who, ttl).map(([w, t]) => new HeartbeatAll(w, t)),
    fc.tuple(who, fc.constantFrom<"Ready" | "Backlog">("Ready", "Backlog")).map(([w, t]) => new Release(w, t)),
    fc.tuple(who, fc.constantFrom<Who | "open">(...WHO, "open")).map(([w, t]) => new Handoff(w, t)),
    fc.integer({ min: 1_000, max: 40 * MIN }).map((ms) => new Advance(ms)),
  ],
  { maxCommands: 25 },
);

const seed = process.env.PLANIA_FC_SEED ? Number(process.env.PLANIA_FC_SEED) : (Date.now() ^ (Math.random() * 0x7fffffff)) | 0;
const numRuns = Number(process.env.PLANIA_FC_RUNS ?? 60);

test("PLA-I98-8 the lease model agrees with claim, heartbeat, take over, handoff, release and expiry", { timeout: 120_000 }, async () => {
  console.log(`[PLA-I98-8] fast-check seed ${seed}, ${numRuns} runs (reproduce: PLANIA_FC_SEED=${seed})`);
  let run = 0;
  try {
    await fc.assert(
      fc.asyncProperty(commands, async (cmds) => {
        run += 1;
        const created = (await writes.createTask(db, { project: PROJECT, title: `Lease model ${run}`, scope: "s", checks: ["c"], status: "Ready" } as never, { actor: { agent: "seed", session_id: "i98-8-seed" } })) as { key: string };
        const start = Date.now();
        const model: Model = { now: start, status: "Ready", owner: null, until: null, handoff: null };
        const real: Real = { key: created.key, run, clock: { now: start } };
        await fc.asyncModelRun(() => ({ model, real }), cmds);
      }),
      { seed, numRuns },
    );
  } catch (e) {
    console.log(`[PLA-I98-8] FAILED with seed ${seed}: rerun with PLANIA_FC_SEED=${seed}`);
    throw e;
  }
});

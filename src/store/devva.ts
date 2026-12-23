// The devva adapter of the store port. Plania owns the transaction; devva stores it in one atomic statement.
//
//   lock     an in-process mutex serializes writes
//   build    the handler runs against in-memory state; its changes collect in a draft
//   commit   ONE insert into <prefix>_log, anchored on a unique commit id: all or nothing, and a second
//            writer racing for the same id is refused
//   apply    the changes are written to <prefix>_ent, one record per row, bucketed by project
//
// The log is the source of truth, and it is insert-only. <prefix>_ent is a projection of it: each commit's
// changes are applied to it, then a watermark record says how far it has got. Boot replays the log into
// memory and applies only the commits past the watermark; verify() compares the whole projection.
//
// PLA-I3-3: two additions, both optional for a store that has neither.
//   domain events  rows of domain_events (src/store/domain-events.ts), inserted by the write itself, so a fact and
//                  the rows it explains are one commit. write() derives the ones a row change already says.
//   snapshots      the in-memory state as of one commit, in <prefix>_snap. Boot loads the newest one that matches
//                  the log and replays only the commits after it; with none it replays the whole log, as before.
//                  One is taken after a write once snapshotEvery commits have passed the last one, and at boot
//                  when the replay was that long. docs/adr/0902-one-serialized-writer.md has why there is one writer.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Q } from "../mcp/tx.js";
import type { Db } from "../db/client.js";
import { completeStored, withDefaults } from "./defaults.js";
import { deriveDomainEvents, emitDomainEvent } from "./domain-events.js";
import { registerStore, registerUnit } from "./handles.js";
import { keyOf, metaOf, tableNames } from "./meta.js";
import { Cond, RequestIdReused, type Change, type Committed, type FindOptions, type Idempotency, type NewRow, type Reader, type Row, type Store, type TableName, type UnitOfWork, type Where } from "./types.js";

type AnyRow = Record<string, unknown>;

// Tables the schema no longer has (El mundo, the night shift, simulated users and level landings, dropped with
// upstream's PLA-I93). The log is insert-only, so a store that ever used them still holds their changes: boot, a
// restore and an old snapshot skip those rows. Any other unknown table is an error, as before.
export const RETIRED_TABLES: ReadonlySet<string> = new Set([
  "behaviours", "scenarios", "scenarioResults", "walks", "walkReplays", "walkRepairs", "scenarioClips",
  "nightMissions", "simulatedUsers", "simulatedUserResults", "levelLandings",
]);
const kept = (changes: Change[]): Change[] => (changes.some((ch) => RETIRED_TABLES.has(ch.table)) ? changes.filter((ch) => !RETIRED_TABLES.has(ch.table)) : changes);

// The part of the devva TypeScript client this adapter uses. The client is loaded at run time (see loadClient).
type DevvaRecord = { getString(key: string): string | undefined; getNumber(key: string): number | undefined };
type DevvaPage = Iterable<DevvaRecord> & { hasMore: boolean; cursor: string | undefined };
type DevvaQuery = { limit(n: number): DevvaQuery; cursor(token: string): DevvaQuery; records(): Promise<DevvaPage>; one(): Promise<DevvaRecord | null> };
export type DevvaClient = {
  readonly isAlive: boolean;
  close(): void;
  execute(statement: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  find(lobe: string, where: Record<string, unknown>): DevvaQuery;
  scan(lobe: string, where?: Record<string, unknown>): DevvaQuery;
  listLobes(): Promise<{ name: string }[]>;
  createLobe(name: string): Promise<unknown>;
  gravityBy(spec: string, lobe: string): Promise<unknown>;
  createAnchor(field: string, lobe: string): Promise<unknown>;
};

export type DevvaOptions = {
  host?: string;
  port?: number;
  // Lobe prefix. Each store (the service, a dev server, a test run) needs its own.
  prefix: string;
  // File holding the engine token, and the built client's entry module.
  tokenFile?: string;
  clientModule?: string;
  // How long one statement may take. Default 15 s; a LOAD of a large export needs more.
  timeoutMs?: number;
  // PLA-I3-3: take a snapshot every this many commits (default PLANIA_DEVVA_SNAPSHOT_EVERY, else 1000; 0: never).
  snapshotEvery?: number;
  // PLA-I3-3: boot by replaying the whole log even when a snapshot exists (as PLANIA_DEVVA_VERIFY=1 does).
  ignoreSnapshots?: boolean;
  // PLA-I3-2: open to read only (a report on the owner's live store). Boot folds the log into memory and writes
  // nothing: no lobe is created, the projection and its watermark are left as they are, and every write throws.
  // PLA-I3-3: it neither reads nor takes a snapshot, and derives no domain event: it folds the whole log.
  readOnly?: boolean;
};

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? "";
const isTransport = (e: unknown) => codeOf(e) === "CONNECTION_ERROR" || codeOf(e) === "TIMEOUT";
// The engine answers THROTTLED when it does not admit a write in time: nothing was written, so it is retried.
export async function admitted<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (codeOf(e) !== "THROTTLED" || attempt >= 8) throw e;
      await new Promise((r) => setTimeout(r, Math.min(250 * 2 ** attempt, 5_000)));
    }
  }
}
// The projection's watermark: one record of <prefix>_ent, outside every project's bucket.
const MARK_PK = "~mark";
const MARK_SCOPE = "~meta";
const cid = (seq: number) => `c${String(seq).padStart(12, "0")}`;
// PLA-I3-3: snapshot records. SNAP_HEAD points at the newest whole snapshot; its parts are s<seq>.<n>.
const SNAP_HEAD = "head";
const snapPart = (seq: number, n: number) => `s${String(seq).padStart(12, "0")}.${n}`;
// Under the engine's 16 MiB frame with room to spare, as from-postgres.ts's batches.
const SNAP_PART_CHARS = 1_000_000;
const DEFAULT_SNAPSHOT_EVERY = 1000;
type SnapHead = { seq: number; nonce: string; parts: number; at: string };
type SnapBody = { seq: number; counters: [string, number][]; tables: Record<string, AnyRow[]> };
// Slices of text that never split a surrogate pair (a lone half would not survive the trip as UTF-8).
export function slices(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; ) {
    let end = Math.min(i + size, text.length);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && end - 1 > i && code >= 0xd800 && code <= 0xdbff) end -= 1;
    out.push(text.slice(i, end));
    i = end;
  }
  return out.length ? out : [""];
}

// Rows hold Dates and, in a few tables, bigints. JSON has neither, so both are tagged on the way in.
function encode(value: unknown): unknown {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (typeof value === "bigint") return { $bigint: value.toString() };
  if (Array.isArray(value)) return value.map(encode);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]));
  return value;
}
function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode);
  if (value !== null && typeof value === "object") {
    const o = value as AnyRow;
    if (typeof o.$date === "string" && Object.keys(o).length === 1) return new Date(o.$date);
    if (typeof o.$bigint === "string" && Object.keys(o).length === 1) return BigInt(o.$bigint);
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, decode(v)]));
  }
  return value;
}
const clone = <T>(row: T): T => structuredClone(row);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") return JSON.stringify(encode(a)) === JSON.stringify(encode(b));
  return false;
}
function matches(row: AnyRow, where: AnyRow | undefined): boolean {
  if (!where) return true;
  for (const [prop, want] of Object.entries(where)) {
    if (want === undefined) continue;
    const have = row[prop] ?? null;
    if (want instanceof Cond) {
      // As in SQL, a comparison with null is never true.
      if (have === null) return false;
      if (want.op === "notNull") continue;
      const c = compare(have, want.value);
      if (want.op === "ne" ? same(have, want.value) : !{ gt: c > 0, gte: c >= 0, lt: c < 0, lte: c <= 0 }[want.op]) return false;
    } else if (want === null) {
      if (have !== null) return false;
    } else if (Array.isArray(want)) {
      if (!want.some((w) => same(have, w))) return false;
    } else if (!same(have, want)) return false;
  }
  return true;
}
// Nulls sort last ascending, as Postgres does. Text compares by code unit, which is Postgres's "C" order.
function compare(a: unknown, b: unknown): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "bigint" && typeof b === "bigint") return a < b ? -1 : a > b ? 1 : 0;
  const [x, y] = [String(a), String(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

class Duplicate extends Error {
  readonly code = "23505"; // the code handlers already look for
  constructor(
    table: string,
    readonly constraint: string,
  ) {
    super(`duplicate key in ${table} (${constraint})`);
  }
}

type Tables = Map<TableName, Map<string, AnyRow>>;
const keyText = (table: TableName, row: AnyRow) => JSON.stringify(metaOf(table).key.map((k) => encode(row[k])));

// Reads over committed state, optionally under a write's draft (a null in the draft is a pending delete).
class MemoryReader implements Reader {
  constructor(
    protected readonly base: Tables,
    protected readonly draft?: Map<TableName, Map<string, AnyRow | null>>,
  ) {}

  protected rows(table: TableName): AnyRow[] {
    const out = new Map(this.base.get(table) ?? []);
    for (const [k, row] of this.draft?.get(table) ?? []) {
      if (row === null) out.delete(k);
      else out.set(k, row);
    }
    return [...out.values()];
  }

  async get<T extends TableName>(table: T, key: Where<T>): Promise<Row<T> | undefined> {
    const [row] = await this.find(table, key, { limit: 1 });
    return row;
  }

  async find<T extends TableName>(table: T, where?: Where<T>, options: FindOptions<T> = {}): Promise<Row<T>[]> {
    for (const prop of Object.keys(where ?? {})) if (!metaOf(table).columns.includes(prop)) throw new Error(`store: ${table} has no column ${prop}`);
    let rows = this.rows(table).filter((r) => matches(r, where as AnyRow));
    if (options.orderBy?.length) {
      rows = rows.sort((a, b) => {
        for (const o of options.orderBy!) {
          const c = compare(a[o.column as string], b[o.column as string]);
          if (c !== 0) return o.desc ? -c : c;
        }
        return 0;
      });
    }
    if (options.limit !== undefined) rows = rows.slice(0, options.limit);
    return rows.map(clone) as Row<T>[];
  }

  async count<T extends TableName>(table: T, where?: Where<T>): Promise<number> {
    return this.rows(table).filter((r) => matches(r, where as AnyRow)).length;
  }
}

class DevvaUnitOfWork extends MemoryReader implements UnitOfWork {
  readonly changes: Change[] = [];
  readonly now = new Date();
  declare protected readonly draft: Map<TableName, Map<string, AnyRow | null>>;

  // Numbers this write has handed out for store-numbered columns, on top of the committed counter.
  private readonly handedOut = new Map<string, number>();

  constructor(
    base: Tables,
    private readonly lastNumber: (table: TableName, column: string) => number,
  ) {
    super(base, new Map());
  }

  private nextNumber(table: TableName, column: string): number {
    const n = (this.handedOut.get(`${table}.${column}`) ?? this.lastNumber(table, column)) + 1;
    this.handedOut.set(`${table}.${column}`, n);
    return n;
  }

  // Not SQL: an opaque handle that uowOf and readerOf resolve back to this unit of work, so code written to
  // pass a transaction around runs unchanged.
  private handle: object | null = null;
  get sql(): Q {
    if (!this.handle) registerUnit((this.handle = {}), this);
    return this.handle as Q;
  }

  private stage(table: TableName, row: AnyRow | null, k: string): void {
    let t = this.draft.get(table);
    if (!t) this.draft.set(table, (t = new Map()));
    t.set(k, row);
  }

  private checkUnique(table: TableName, row: AnyRow, selfKey: string): void {
    for (const group of metaOf(table).unique) {
      if (group.some((p) => row[p] == null)) continue; // nulls never collide, as in SQL
      const clash = this.rows(table).find((r) => keyText(table, r) !== selfKey && group.every((p) => same(r[p], row[p])));
      if (clash) throw new Duplicate(table, group.join(","));
    }
  }

  async insert<T extends TableName>(table: T, row: NewRow<T>): Promise<Row<T>> {
    const meta = metaOf(table);
    const full = withDefaults(table, clone(row as AnyRow), this.now);
    for (const col of meta.numbered) if (full[col] === undefined) full[col] = this.nextNumber(table, col);
    for (const col of meta.columns) if (full[col] === undefined) full[col] = null;
    const k = keyText(table, full);
    if (this.rows(table).some((r) => keyText(table, r) === k)) throw new Duplicate(table, meta.key.join(","));
    this.checkUnique(table, full, k);
    this.stage(table, full, k);
    this.changes.push({ table, op: "put", key: keyOf(table, full), row: clone(full) });
    return clone(full) as Row<T>;
  }

  async update<T extends TableName>(table: T, where: Where<T>, patch: Partial<NewRow<T>>): Promise<Row<T>[]> {
    const out: AnyRow[] = [];
    for (const row of this.rows(table).filter((r) => matches(r, where as AnyRow))) {
      const before = keyText(table, row);
      const next = { ...row };
      for (const [prop, value] of Object.entries(clone(patch as AnyRow))) if (value !== undefined) next[prop] = value;
      const after = keyText(table, next);
      if (after !== before) throw new Error(`store: an update may not change the key of ${table}`);
      this.checkUnique(table, next, after);
      this.stage(table, next, after);
      this.changes.push({ table, op: "put", key: keyOf(table, next), row: clone(next) });
      out.push(clone(next));
    }
    return out as Row<T>[];
  }

  async delete<T extends TableName>(table: T, where: Where<T>): Promise<Row<T>[]> {
    const out: AnyRow[] = [];
    for (const row of this.rows(table).filter((r) => matches(r, where as AnyRow))) {
      this.stage(table, null, keyText(table, row));
      this.changes.push({ table, op: "delete", key: keyOf(table, row) });
      out.push(clone(row));
    }
    return out as Row<T>[];
  }
}

type Commit = { seq: number; nonce: string; at: string; projectId: string; changes: Change[] };

export class DevvaStore implements Store {
  private readonly tables: Tables = new Map();
  private readonly counters = new Map<string, number>();
  private readonly listeners = new Set<(c: Committed) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private db!: DevvaClient;
  private connect!: () => Promise<DevvaClient>;
  private head = 0;
  // PLA-I3-3: the nonce of commit head (a snapshot names it), and the commit the newest snapshot is of.
  private headNonce = "";
  private snapSeq = 0;
  readonly log: string;
  readonly ent: string;
  readonly snap: string;
  // What boot found: commits replayed, projection records it had to rewrite, and the commit of the snapshot it
  // started from (null: it replayed the whole log).
  recovered: { replayed: number; repaired: number; fromSnapshot: number | null } = { replayed: 0, repaired: 0, fromSnapshot: null };
  readonly stats = { commits: 0, conflicts: 0, indeterminate: 0 };

  private constructor(private readonly opts: DevvaOptions) {
    this.log = `${opts.prefix}_log`;
    this.ent = `${opts.prefix}_ent`;
    this.snap = `${opts.prefix}_snap`;
  }

  private get snapshotEvery(): number {
    const n = this.opts.snapshotEvery ?? Number(process.env.PLANIA_DEVVA_SNAPSHOT_EVERY?.trim() || DEFAULT_SNAPSHOT_EVERY);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  // What plania's code receives where it expects a database: makeDb() returns it when this store is in use.
  readonly handle = {} as Db;

  static async open(opts: DevvaOptions): Promise<DevvaStore> {
    const store = new DevvaStore(opts);
    registerStore(store.handle, store, () => new MemoryReader(store.tables));
    store.connect = await loadClient(opts);
    store.db = await store.connect();
    await (opts.readOnly ? store.requireLobes() : store.declare());
    await store.recover();
    return store;
  }

  close(): void {
    this.closed = true;
    this.db.close();
  }
  // PLA-I3-3: a closed store opens no new connection (a snapshot still queued when it closed would otherwise leave
  // one open).
  private closed = false;

  // PLA-I3-3: resolves once every write queued so far, and the snapshot that may follow it, has finished.
  async idle(): Promise<void> {
    await this.chain.catch(() => undefined);
  }

  // The client never reconnects: a dead one is replaced.
  private async live(): Promise<DevvaClient> {
    if (this.closed) throw new Error("store: closed");
    if (!this.db.isAlive) this.db = await this.connect();
    return this.db;
  }

  // Anchors and gravity are declared on empty lobes, before the first write.
  private async declare(): Promise<void> {
    const have = new Set((await this.db.listLobes()).map((l) => l.name));
    const make = async (lobe: string, anchor: string, gravity?: string) => {
      if (have.has(lobe)) return;
      try {
        await this.db.createLobe(lobe);
        if (gravity) await this.db.gravityBy(gravity, lobe);
        await this.db.createAnchor(anchor, lobe);
      } catch (e) {
        if (!(await this.db.listLobes()).some((l) => l.name === lobe)) throw e;
      }
    };
    await make(this.log, "cid");
    await make(this.ent, "pk", "scope");
    await make(this.snap, "sid");
  }

  // PLA-I3-2: a read-only store never creates its lobes: a prefix with none is refused.
  private async requireLobes(): Promise<void> {
    const have = new Set((await this.db.listLobes()).map((l) => l.name));
    for (const lobe of [this.log, this.ent]) {
      if (have.has(lobe)) continue;
      this.db.close();
      throw new Error(`store: no lobe ${lobe} (opened read-only)`);
    }
  }

  // PLA-I3-2: every path that writes to the engine calls this first.
  private writable(): void {
    if (this.opts.readOnly) throw new Error("store: opened read-only");
  }

  private table(name: TableName): Map<string, AnyRow> {
    let t = this.tables.get(name);
    if (!t) this.tables.set(name, (t = new Map()));
    return t;
  }

  private fold(c: Commit): void {
    for (const ch of kept(c.changes)) {
      const k = JSON.stringify(metaOf(ch.table).key.map((p) => encode(ch.key[p])));
      if (ch.op === "delete") this.table(ch.table).delete(k);
      else {
        this.table(ch.table).set(k, completeStored(ch.table, ch.row!));
        for (const col of metaOf(ch.table).numbered) {
          const n = Number(ch.row![col]);
          if (n > (this.counters.get(`${ch.table}.${col}`) ?? 0)) this.counters.set(`${ch.table}.${col}`, n);
        }
      }
    }
    this.head = c.seq;
    this.headNonce = c.nonce;
  }

  private async scanAll(lobe: string): Promise<DevvaRecord[]> {
    const out: DevvaRecord[] = [];
    let cursor: string | undefined;
    do {
      const q = (await this.live()).scan(lobe).limit(1000);
      const page = await (cursor ? q.cursor(cursor) : q).records();
      for (const r of page) out.push(r);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  }

  // Boot: replay the log into memory, and apply to the projection the commits it has not seen. PLA-I3-3: when a
  // snapshot matches the log, memory starts from it and only the commits after it are read.
  // With no watermark (a new store, or one written before there was one), with a watermark past the log or behind
  // the snapshot, or with PLANIA_DEVVA_VERIFY=1, the whole projection is compared instead.
  private async recover(): Promise<void> {
    if (this.opts.readOnly) return this.foldLog();
    const verifying = process.env.PLANIA_DEVVA_VERIFY === "1";
    const from = verifying || this.opts.ignoreSnapshots ? null : await this.loadSnapshot();
    const commits = from === null ? await this.wholeLog() : await this.tail(from.seq);
    const last = commits.at(-1)?.seq ?? this.head;
    const mark = await this.readMark();
    const trusted = mark !== null && mark <= last && mark >= (from?.seq ?? 0) && !verifying;
    let repaired = 0;
    for (const c of commits) {
      if (trusted && c.seq > mark) {
        const changes = kept(c.changes);
        const moved = this.movedBy(changes);
        this.fold(c);
        await this.apply(changes, moved);
        repaired += changes.length;
      } else this.fold(c);
    }
    if (!trusted) repaired = await this.repair();
    if (mark !== this.head) await this.writeMark();
    this.recovered = { replayed: commits.length, repaired, fromSnapshot: from?.seq ?? null };
    await this.maybeSnapshot();
  }

  // Every commit of the log, in order. A gap is refused.
  private async wholeLog(): Promise<Commit[]> {
    const commits = (await this.scanAll(this.log)).map((r) => decode(JSON.parse(r.getString("body") ?? "null")) as Commit).sort((a, b) => a.seq - b.seq);
    commits.forEach((c, i) => {
      if (c.seq !== i + 1) throw new Error(`store: commit log gap, expected ${i + 1} and found ${c.seq}`);
    });
    return commits;
  }

  // PLA-I3-3: the commits after seq, read one by one by their ids until the next is missing.
  private async tail(seq: number): Promise<Commit[]> {
    const out: Commit[] = [];
    for (let n = seq + 1; ; n++) {
      const row = await (await this.live()).find(this.log, { cid: cid(n) }).one();
      if (!row) return out;
      out.push(decode(JSON.parse(row.getString("body") ?? "null")) as Commit);
    }
  }

  // PLA-I3-3: memory as of the newest snapshot, or null when there is none or it cannot be trusted: a part is
  // missing, or the log's commit at its seq is not the one it was taken after (the log was purged and written
  // again). A snapshot is never trusted over the log: any doubt replays the whole log.
  private async loadSnapshot(): Promise<{ seq: number } | null> {
    try {
      const db = await this.live();
      const head = JSON.parse((await db.find(this.snap, { sid: SNAP_HEAD }).one())?.getString("body") ?? "null") as SnapHead | null;
      if (!head || !Number.isInteger(head.seq) || head.seq < 1 || !Number.isInteger(head.parts) || head.parts < 1) return null;
      if ((await db.find(this.log, { cid: cid(head.seq) }).one())?.getString("nonce") !== head.nonce) return null;
      let text = "";
      for (let n = 0; n < head.parts; n++) {
        const part = await db.find(this.snap, { sid: snapPart(head.seq, n) }).one();
        if (!part) return null;
        text += part.getString("body") ?? "";
      }
      const body = decode(JSON.parse(text)) as SnapBody;
      if (body.seq !== head.seq) return null;
      const tables: Tables = new Map();
      for (const [name, rows] of Object.entries(body.tables)) {
        if (RETIRED_TABLES.has(name)) continue;
        const t = new Map<string, AnyRow>();
        for (const row of rows) t.set(keyText(name as TableName, row), completeStored(name as TableName, row));
        tables.set(name as TableName, t);
      }
      for (const [name, t] of tables) this.tables.set(name, t);
      for (const [k, n] of body.counters) this.counters.set(k, n);
      this.head = head.seq;
      this.headNonce = head.nonce;
      this.snapSeq = head.seq;
      return { seq: head.seq };
    } catch (e) {
      console.log(`[store] snapshot not used, replaying the whole log: ${(e as Error).message}`);
      this.tables.clear();
      this.counters.clear();
      this.head = 0;
      this.headNonce = "";
      return null;
    }
  }

  // PLA-I3-3: a snapshot once snapshotEvery commits have passed the last one. Runs inside the write queue (or at
  // boot), so the state it writes is the state of commit head. A failure costs nothing but the next boot's time.
  private async maybeSnapshot(): Promise<void> {
    const every = this.snapshotEvery;
    if (!every || this.closed || this.opts.readOnly || this.head - this.snapSeq < every) return;
    try {
      await this.snapshot();
    } catch (e) {
      console.log(`[store] snapshot of commit ${this.head} failed: ${(e as Error).message}`);
    }
  }

  // Writes the parts, then moves the head record to them, then removes the previous snapshot's parts. A crash at
  // any point leaves the head on a whole snapshot, or on none. Call it only from inside the write queue (a test may
  // call it while nothing writes).
  async snapshot(): Promise<number> {
    this.writable();
    const seq = this.head;
    if (seq === 0) return 0;
    const body: SnapBody = { seq, counters: [...this.counters], tables: {} };
    for (const [name, t] of this.tables) if (t.size) body.tables[name] = [...t.values()];
    const parts = slices(JSON.stringify(encode(body)), SNAP_PART_CHARS);
    const db = await this.live();
    const prev = JSON.parse((await db.find(this.snap, { sid: SNAP_HEAD }).one())?.getString("body") ?? "null") as SnapHead | null;
    for (const [n, text] of parts.entries()) await admitted(() => db.execute(`PUT {sid: $sid, body: $body} IN "${this.snap}" ON CONFLICT UPDATE`, { sid: snapPart(seq, n), body: text }));
    // For the crash test only: die with the parts written and the head not yet moved.
    if (process.env.PLANIA_DEVVA_CRASH === "mid-snapshot") process.exit(137);
    const head: SnapHead = { seq, nonce: this.headNonce, parts: parts.length, at: new Date().toISOString() };
    await admitted(() => db.execute(`PUT {sid: $sid, body: $body} IN "${this.snap}" ON CONFLICT UPDATE`, { sid: SNAP_HEAD, body: JSON.stringify(head) }));
    this.snapSeq = seq;
    if (prev && prev.seq !== seq) for (let n = 0; n < prev.parts; n++) await admitted(() => db.execute(`DELETE "${this.snap}" WHERE sid = $sid`, { sid: snapPart(prev.seq, n) }));
    return seq;
  }

  // PLA-I3-3: everything boot rebuilds in memory, as text: the commit it is at, the counters and every row. Two
  // stores that hold the same state give equal values. For tests.
  state(): { head: number; counters: [string, number][]; rows: [string, string][] } {
    const order = <T extends [string, unknown]>(xs: T[]) => xs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const rows: [string, string][] = [];
    for (const name of tableNames()) for (const row of this.tables.get(name)?.values() ?? []) rows.push([this.entPk(name, row), JSON.stringify(encode(row))]);
    return { head: this.head, counters: order([...this.counters]), rows: order(rows) };
  }

  // PLA-I3-2: boot of a read-only store: the log folded into memory, nothing written.
  private async foldLog(): Promise<void> {
    const commits = (await this.scanAll(this.log)).map((r) => decode(JSON.parse(r.getString("body") ?? "null")) as Commit).sort((a, b) => a.seq - b.seq);
    for (const [i, c] of commits.entries()) {
      if (c.seq !== i + 1) throw new Error(`store: commit log gap, expected ${i + 1} and found ${c.seq}`);
      this.fold(c);
    }
    this.recovered = { replayed: commits.length, repaired: 0, fromSnapshot: null };
  }

  private async readMark(): Promise<number | null> {
    const row = await (await this.live()).find(this.ent, { pk: MARK_PK }).one();
    const n = Number(row?.getString("data"));
    return row && Number.isInteger(n) ? n : null;
  }

  // Written only after the changes up to head are in the projection, so it never runs ahead of it.
  private async writeMark(): Promise<void> {
    this.writable();
    const db = await this.live();
    await admitted(() => db.execute(`PUT {pk: $pk, scope: $scope, tbl: $tbl, data: $data} IN "${this.ent}" ON CONFLICT UPDATE`, { pk: MARK_PK, scope: MARK_SCOPE, tbl: "", data: String(this.head) }));
  }

  // The rows a write set moves to another bucket (a row whose project changed), by projection key. Read
  // before the changes are folded into memory.
  private movedBy(changes: readonly Change[]): Set<string> {
    const moved = new Set<string>();
    for (const ch of changes) {
      if (ch.op !== "put") continue;
      const before = this.tables.get(ch.table)?.get(JSON.stringify(metaOf(ch.table).key.map((p) => encode(ch.key[p]))));
      if (before && this.scopeOf(ch.table, before) !== this.scopeOf(ch.table, ch.row!)) moved.add(this.entPk(ch.table, ch.key));
    }
    return moved;
  }

  // Compares the whole projection with memory and rewrites what differs. Returns how many records it wrote
  // or removed; 0 means the projection was level.
  verify(): Promise<number> {
    const run = async () => {
      const n = await this.repair();
      await this.writeMark();
      return n;
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private entPk = (table: TableName, key: AnyRow) => `${table}:${JSON.stringify(metaOf(table).key.map((p) => encode(key[p])))}`;
  // The bucket a row lives in: its project's, a project's own for the project row, else the company's.
  private scopeOf = (table: TableName, row: AnyRow) => {
    const project = table === "projects" ? row.id : row.projectId;
    return typeof project === "string" ? project : "company";
  };

  private async repair(): Promise<number> {
    this.writable();
    const got = new Map((await this.scanAll(this.ent)).map((r) => [r.getString("pk") ?? "", { data: r.getString("data") ?? "", scope: r.getString("scope") ?? "" }]));
    got.delete(MARK_PK);
    const fix: Change[] = [];
    const moved = new Set<string>();
    const want = new Set<string>();
    for (const name of tableNames()) {
      for (const row of this.tables.get(name)?.values() ?? []) {
        const pk = this.entPk(name, row);
        want.add(pk);
        const have = got.get(pk);
        if (have?.data !== JSON.stringify(encode(row)) || have.scope !== this.scopeOf(name, row)) {
          fix.push({ table: name, op: "put", key: keyOf(name, row), row });
          if (have && have.scope !== this.scopeOf(name, row)) moved.add(pk);
        }
      }
    }
    const db = await this.live();
    for (const pk of got.keys()) if (!want.has(pk)) await admitted(() => db.execute(`DELETE "${this.ent}" WHERE pk = $pk`, { pk }));
    await this.apply(fix, moved);
    return fix.length + [...got.keys()].filter((pk) => !want.has(pk)).length;
  }

  // Every statement here can be repeated. An upsert updates a record in place and leaves it in its bucket,
  // so a row that moved to another project is removed first and written again.
  private async apply(changes: readonly Change[], moved: ReadonlySet<string> = new Set()): Promise<void> {
    this.writable();
    const db = await this.live();
    for (const ch of changes) {
      const pk = this.entPk(ch.table, ch.key);
      if (ch.op === "delete" || moved.has(pk)) await admitted(() => db.execute(`DELETE "${this.ent}" WHERE pk = $pk`, { pk }));
      if (ch.op === "put") await admitted(() => db.execute(`PUT {pk: $pk, scope: $scope, tbl: $tbl, data: $data} IN "${this.ent}" ON CONFLICT UPDATE`, { pk, scope: this.scopeOf(ch.table, ch.row!), tbl: ch.table, data: JSON.stringify(encode(ch.row)) }));
      if (process.env.PLANIA_DEVVA_CRASH === "mid-apply") process.exit(137);
    }
  }

  private async readBack(seq: number): Promise<string | undefined> {
    for (let i = 0; i < 20; i++) {
      try {
        return (await (await this.live()).find(this.log, { cid: cid(seq) }).one())?.getString("nonce");
      } catch (e) {
        if (!isTransport(e)) throw e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw new Error("store: the devva engine is unreachable");
  }

  // One statement, all or nothing. False means another writer owns this commit id.
  private async commit(c: Commit): Promise<boolean> {
    this.writable();
    const params = { cid: cid(c.seq), seq: c.seq, nonce: c.nonce, body: JSON.stringify(encode(c)) };
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const db = await this.live();
        await admitted(() => db.execute(`PUT {cid: $cid, seq: $seq, nonce: $nonce, body: $body} IN "${this.log}"`, params));
        return true;
      } catch (e) {
        if (codeOf(e) === "DUPLICATE_ANCHOR") return (await this.readBack(c.seq)) === c.nonce;
        if (!isTransport(e)) throw e;
        // The statement may have run. Read it back before deciding anything.
        this.stats.indeterminate += 1;
        const nonce = await this.readBack(c.seq);
        if (nonce) return nonce === c.nonce;
      }
    }
    throw new Error("store: the commit could not be written");
  }

  private async catchUp(): Promise<void> {
    for (;;) {
      const row = await (await this.live()).find(this.log, { cid: cid(this.head + 1) }).one();
      if (!row) return;
      this.fold(decode(JSON.parse(row.getString("body") ?? "null")) as Commit);
    }
  }

  read<T>(fn: (r: Reader) => Promise<T>): Promise<T> {
    return fn(new MemoryReader(this.tables));
  }

  write<T>(projectId: string, idem: Idempotency, fn: (uow: UnitOfWork) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.writable();
      for (let attempt = 0; attempt < 200; attempt++) {
        const uow = new DevvaUnitOfWork(this.tables, (table, col) => this.counters.get(`${table}.${col}`) ?? 0);
        if (idem.requestId) {
          const seen = await uow.get("writeRequests", { projectId, requestId: idem.requestId });
          if (seen && seen.tool !== idem.tool) throw new RequestIdReused(seen.tool);
          if (seen) return ((seen.response as { __void?: boolean })?.__void ? undefined : seen.response) as T;
        }
        const value = await fn(uow);
        // PLA-I3-3: the domain events this write's row changes say, inserted in the same commit.
        for (const event of deriveDomainEvents(uow.changes, (table, key) => this.tables.get(table)?.get(keyText(table, key)))) await emitDomainEvent(uow, event);
        if (idem.requestId) {
          // PLA-I87-1: old request ids are trimmed by the leases job (trimWriteRequests in src/mcp/tx.ts), not here.
          await uow.insert("writeRequests", { projectId, requestId: idem.requestId, tool: idem.tool ?? "", response: value === undefined ? { __void: true } : JSON.parse(JSON.stringify(value)) });
        }
        if (uow.changes.length === 0) return value;
        const c: Commit = { seq: this.head + 1, nonce: crypto.randomUUID(), at: uow.now.toISOString(), projectId, changes: uow.changes };
        if (!(await this.commit(c))) {
          this.stats.conflicts += 1;
          await this.catchUp();
          continue;
        }
        // For the kill tests only: die at the two points where a crash leaves the projection behind the log.
        if (process.env.PLANIA_DEVVA_CRASH === "after-commit") process.exit(137);
        const moved = this.movedBy(c.changes);
        this.fold(c);
        this.stats.commits += 1;
        await this.apply(c.changes, moved);
        await this.writeMark();
        for (const listener of this.listeners) listener({ projectId, changes: c.changes });
        return value;
      }
      throw new Error("store: too many commit conflicts");
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined).then(() => this.maybeSnapshot());
    return next;
  }

  // Applies a write set produced by another store (a copy being brought level with this one).
  replicate(c: Committed): Promise<void> {
    const run = async (): Promise<void> => {
      this.writable();
      if (c.changes.length === 0) return;
      for (;;) {
        const commit: Commit = { seq: this.head + 1, nonce: crypto.randomUUID(), at: new Date().toISOString(), projectId: c.projectId, changes: clone([...c.changes]) };
        if (await this.commit(commit)) {
          const moved = this.movedBy(commit.changes);
          this.fold(commit);
          this.stats.commits += 1;
          await this.apply(commit.changes, moved);
          await this.writeMark();
          return;
        }
        this.stats.conflicts += 1;
        await this.catchUp();
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined).then(() => this.maybeSnapshot());
    return next;
  }

  // The whole store as text: a header line, then one commit per line, in order. The log is the source of
  // truth, so this is a complete backup, read back from the engine (not from memory).
  async dump(): Promise<string> {
    const bodies = (await this.scanAll(this.log)).map((r) => ({ seq: r.getNumber("seq") ?? 0, body: r.getString("body") ?? "" })).sort((a, b) => a.seq - b.seq);
    bodies.forEach((b, i) => {
      if (b.seq !== i + 1) throw new Error(`store: commit log gap, expected ${i + 1} and found ${b.seq}`);
    });
    return [JSON.stringify({ plania_devva_dump: 1, commits: bodies.length }), ...bodies.map((b) => b.body)].join("\n") + "\n";
  }

  // Loads a dump into this store, which must be empty, then rebuilds the projection. Refuses a dump whose
  // header does not match its lines or whose commits are not 1..n in order.
  async restore(text: string): Promise<number> {
    if (this.head !== 0) throw new Error("store: restore needs an empty store");
    const lines = text.split("\n").filter((l) => l.length > 0);
    const header = JSON.parse(lines[0] ?? "{}") as { plania_devva_dump?: number; commits?: number };
    if (header.plania_devva_dump !== 1 || header.commits !== lines.length - 1) throw new Error("store: not a complete plania devva dump");
    const commits = lines.slice(1).map((l) => decode(JSON.parse(l)) as Commit);
    commits.forEach((c, i) => {
      if (c.seq !== i + 1) throw new Error(`store: dump out of order at line ${i + 2}`);
    });
    for (const c of commits) {
      if (!(await this.commit(c))) throw new Error(`store: commit ${c.seq} is already taken in the target store`);
      this.fold(c);
    }
    await this.repair();
    await this.writeMark();
    return commits.length;
  }

  // Every row of every table, as text, for comparing two stores.
  async fingerprint(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const name of tableNames()) for (const row of this.tables.get(name)?.values() ?? []) out.set(this.entPk(name, row), JSON.stringify(encode(row)));
    return out;
  }

  // The engine's own export of everything it holds (every lobe on it, with its declarations), written by
  // the engine under its data directory as meta/dumps/<name>.jsonl. Returns the engine's report lines.
  // The engine refuses a name it has already used.
  async engineDump(name: string): Promise<string[]> {
    this.writable();
    if (!/^[A-Za-z0-9_.]+$/.test(name)) throw new Error("store: a dump name is letters, digits, _ and .");
    const db = await this.live();
    // An export is proportional to the data: it gets ten minutes, not the usual statement timeout.
    const res = (await db.execute(`DUMP TO "${name}"`, undefined, 600_000)) as { info?: unknown };
    return Array.isArray(res?.info) ? res.info.map(String) : [];
  }

  // How many commits the log holds.
  get commits(): number {
    return this.head;
  }

  onCommit(listener: (c: Committed) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // The rows the projection holds for one project (or "company"), as stored in devva.
  async bucket(scope: string): Promise<{ table: string; row: AnyRow }[]> {
    const out: { table: string; row: AnyRow }[] = [];
    let cursor: string | undefined;
    do {
      const q = (await this.live()).scan(this.ent, { scope }).limit(1000);
      const page = await (cursor ? q.cursor(cursor) : q).records();
      for (const r of page) out.push({ table: r.getString("tbl") ?? "", row: decode(JSON.parse(r.getString("data") ?? "null")) as AnyRow });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  }

  // Empties this store's lobes. For tests.
  async purge(): Promise<void> {
    this.writable();
    const db = await this.live();
    for (const lobe of [this.log, this.ent, this.snap]) await db.execute(`PURGE "${lobe}"`);
    this.tables.clear();
    this.counters.clear();
    this.head = 0;
    this.headNonce = "";
    this.snapSeq = 0;
  }
}

// The devva client is not on npm: it is loaded from a built copy, by default vendor/devva-client, or the one
// DEVVA_CLIENT (or the option) names. An empty variable (a line of .env.example left blank) counts as unset.
export async function loadClient(opts: DevvaOptions): Promise<() => Promise<DevvaClient>> {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const entry = opts.clientModule || process.env.DEVVA_CLIENT?.trim() || path.join(root, "vendor", "devva-client", "lib", "index.js");
  const tokenFile = opts.tokenFile || process.env.DEVVA_TOKEN_FILE?.trim() || path.join(homedir(), ".config", "plania", "devva-token");
  const token = readFileSync(tokenFile, "utf8").trim();
  process.env.DEVVA_TOKEN = token;
  const mod = (await import(pathToFileURL(entry).href)) as { connect(host: string, port: number, timeoutMs: number): Promise<DevvaClient> };
  const host = opts.host || process.env.DEVVA_HOST?.trim() || "127.0.0.1";
  const port = opts.port || Number(process.env.DEVVA_PORT?.trim() || 2505);
  return () => mod.connect(host, port, opts.timeoutMs ?? 15_000);
}

// Plania Light: the leak test. Every table of Plania gets a row, and every text, JSON and array column of every row
// gets a value shaped like a secret (a GitHub token, one of Plania's own env secrets, a card number, an email, a URL
// that is not GitHub's) behind a marker naming its column. The snapshot is built and must carry none of the secret
// parts, pass the contract and the fail-closed check, and show a column's marker only when that column is one the
// contract lets out (a title or a one-line text, cleaned).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { buildLightSnapshot, PLANIA_KEY } = await import("../src/light/snapshot.js");
const { finalCheck, plainKnownSecrets } = await import("../src/light/clean.js");
const { lightSnapshotSchema } = await import("../src/lib/light-contract.js");

let raw: TestDb;
const ctx = { actor: { agent: "t", session_id: "s1", machine: "ci" } };

// The columns whose (cleaned) words may reach Light: titles, names and one-line texts the contract asks for.
const ALLOWED_OUT = new Set([
  "projects.title",
  "tasks.title",
  "tasks.next_action",
  "agents.name",
  "agent_runs.role",
  "questions.question",
  "questions.options", // PLA-I122: the options he may choose from, on the card
  "lessons.text",
]);

const GH = (i: number) => `ghp_${String(i).padStart(6, "0")}${"Zq7Lm2Xp9Rt4Vb8Nc1Kd5Hf3Jg6Ws0Ya".slice(0, 30)}`;
const CARD = "4111 1111 1111 1111";
const poison = (i: number, envSecret: string) => `LKM${i}Z ${GH(i)} ${envSecret} ${CARD} leak${i}@empresa.mx https://leak${i}.internal.example.net/p?k=${i}`;

type Col = { table: string; column: string; type: string; udt: string; nullable: boolean; hasDefault: boolean; identity: boolean; generated: boolean };

async function columns(): Promise<Col[]> {
  const { rows } = await raw.query(`
    select c.table_name as table, c.column_name as column, c.data_type as type, c.udt_name as udt, c.is_nullable = 'YES' as nullable,
           c.column_default is not null as "hasDefault", c.is_identity = 'YES' as identity, c.is_generated = 'ALWAYS' as generated
    from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE' order by c.table_name, c.ordinal_position`);
  return rows as Col[];
}

async function foreignKeys(): Promise<{ table: string; column: string; ref: string; refColumn: string }[]> {
  const { rows } = await raw.query(`
    select tc.table_name as table, kcu.column_name as column, ccu.table_name as ref, ccu.column_name as "refColumn"
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'`);
  return rows;
}

const TEXTY = (c: Col) => ["text", "character varying", "jsonb", "json"].includes(c.type) || (c.type === "ARRAY" && /^_(text|varchar)$/.test(c.udt));

async function checks(): Promise<Map<string, string[]>> {
  const { rows } = await raw.query(`select conrelid::regclass::text as table, pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`);
  const out = new Map<string, string[]>();
  for (const r of rows as { table: string; def: string }[]) out.set(r.table.replace(/"/g, ""), [...(out.get(r.table.replace(/"/g, "")) ?? []), r.def]);
  return out;
}

/** A value for a NOT NULL column with no default, when a table has no row yet: a value its check allows, if any. */
function filler(c: Col, i: number, fk: string | null, defs: string[]): unknown {
  if (fk !== null) return fk;
  for (const d of defs) {
    const m = new RegExp(`\\b${c.column}\\b[^']*?'([^']*)'`).exec(d);
    if (m && /^(text|character varying)$/.test(c.type)) return m[1];
  }
  if (c.type === "uuid") return crypto.randomUUID();
  if (["integer", "bigint", "smallint", "numeric", "double precision", "real"].includes(c.type)) return 1;
  if (c.type === "boolean") return false;
  if (c.type.startsWith("timestamp")) return new Date().toISOString();
  if (c.type === "date") return "2026-12-14";
  if (c.type === "jsonb" || c.type === "json") return "{}";
  if (c.type === "ARRAY") return "{}";
  if (c.type === "bytea") return Buffer.from("x");
  return `fill${i}`;
}

before(async () => {
  raw = await resetTestDb();
  const { db } = makeDb();
  // A realistic plan first, through the tools: an initiative with a step in progress and a PR, an idea, a ticket.
  await raw.query("update projects set runs_paused = false where slug in ('filmia','micasa')");
  await createTask(db, { project: "filmia", kind: "initiative", title: "Separar el catálogo", scope: "PRD" }, ctx); // FIL-I1
  await createTask(db, { project: "filmia", title: "Migración aditiva", scope: "s", checks: ["c"], parent_key: "FIL-I1", status: "Ready" }, ctx); // FIL-I1-1
  await createTask(db, { project: "filmia", title: "Arreglar el login", scope: "s", checks: ["c"], status: "Ready" }, ctx); // FIL-01
  await createTask(db, { project: "micasa", kind: "idea", title: "Una idea", scope: "s" }, ctx); // MIC-IDEA1
  // PLA-368: the owner's own request with its plan ready: it waits for «Constrúyelo» on the orbits, and on Light.
  await createTask(db, { project: "micasa", kind: "idea", title: "Ficha con foto grande", scope: "s" }, ctx); // MIC-IDEA2
  await raw.query("update tasks set origin = 'owner', stage = 'ready' where key = 'MIC-IDEA2'");
  await raw.query("update tasks set pr_url = $1 where key = 'FIL-I1'", ["https://github.com/o/filmia/pull/7"]);
  const fil = (await raw.query("select id from projects where slug = 'filmia'")).rows[0].id as string;
  const agent = (await raw.query("insert into agents (slug, name, role, kind, project_id) values ('taller-fil', 'Taller', 'taller', 'coder', $1) returning id", [fil])).rows[0].id as string;
  await raw.query("insert into agent_runs (agent_id, project_id, task_key, role, status, queued_at, started_at) values ($1, $2, 'FIL-01', 'taller', 'running', now(), now())", [agent, fil]);
  const t = (await raw.query("select id from tasks where key = 'FIL-01'")).rows[0].id as string;
  await raw.query("insert into questions (project_id, task_id, question, options, asked_by) values ($1, $2, 'Cuál prefieres', $3, $4)", [fil, t, ["A", "B"], JSON.stringify(ctx.actor)]);

  // Every table gets a row (in foreign-key order); the tests below poison them.
  cols = await columns();
  const fks = await foreignKeys();
  const checkDefs = await checks();
  const tables = [...new Set(cols.map((c) => c.table))];
  const order: string[] = [];
  const visit = (t: string, seen: Set<string>) => {
    if (order.includes(t) || seen.has(t)) return;
    seen.add(t);
    for (const f of fks.filter((x) => x.table === t && x.ref !== t)) visit(f.ref, seen);
    order.push(t);
  };
  for (const t of tables) visit(t, new Set());
  let n = 0;
  for (const t of order) {
    const has = Number((await raw.query(`select count(*)::int as n from "${t}"`)).rows[0].n);
    if (has > 0) continue;
    const need = cols.filter((c) => c.table === t && !c.nullable && !c.hasDefault && !c.identity && !c.generated);
    const sql = need.length ? `insert into "${t}" (${need.map((c) => `"${c.column}"`).join(", ")}) values (${need.map((_, i) => `$${i + 1}`).join(", ")})` : `insert into "${t}" default values`;
    // First with the values the table's checks name, then with plain ones.
    for (const defs of [checkDefs.get(t) ?? [], []]) {
      const vals: unknown[] = [];
      for (const c of need) {
        const f = fks.find((x) => x.table === t && x.column === c.column);
        const ref = f ? ((await raw.query(`select "${f.refColumn}" as v from "${f.ref}" limit 1`)).rows[0]?.v ?? null) : null;
        vals.push(filler(c, n++, ref, defs));
      }
      try {
        await raw.query(sql, vals);
        break;
      } catch (e) {
        // The table's own rules refused a made-up row; the test below says how many stayed empty.
        if (process.env.LIGHT_LEAK_DEBUG) console.log(t, (e as Error).message);
      }
    }
  }
  for (const t of tables) if (Number((await raw.query(`select count(*)::int as n from "${t}"`)).rows[0].n) === 0) emptyTables.push(t);
  tableCount = tables.length;
});

let cols: Col[] = [];
const marks = new Map<string, string>();
const poisoned = new Set<string>();
const emptyTables: string[] = [];
let tableCount = 0;
let mark = 0;

// Columns the snapshot reads to find and place things (a key, a kind, a status, an event type…). The first pass
// leaves them so every part of the snapshot is built and every text on the way is poisoned; the second takes them too.
const STRUCTURAL = new Set(["key", "kind", "status", "stage", "type", "slug", "task_key", "key_prefix", "state", "lane", "promoted_to", "origin", "actor", "asked_by", "settings"]);

/** Every text, JSON and array column (that `take` accepts) gets the poison behind its own marker. */
async function poisonColumns(take: (c: Col) => boolean): Promise<void> {
  const envSecret = process.env.SESSION_SECRET!;
  for (const c of cols.filter((x) => TEXTY(x) && take(x))) {
    mark += 1;
    marks.set(`LKM${mark}Z`, `${c.table}.${c.column}`);
    const v = poison(mark, envSecret);
    const set =
      c.type === "jsonb" || c.type === "json"
        ? `case when jsonb_typeof("${c.column}"::jsonb) = 'object' then ("${c.column}"::jsonb || jsonb_build_object('leak', $1::text)) when jsonb_typeof("${c.column}"::jsonb) = 'array' then ("${c.column}"::jsonb || jsonb_build_array($1::text)) else to_jsonb($1::text) end`
        : c.type === "ARRAY"
          ? `array_append("${c.column}", $1::text)`
          : `$1::text`;
    try {
      await raw.query(`update "${c.table}" set "${c.column}" = ${set}${c.type === "json" ? "::json" : ""}`, [v]);
      poisoned.add(`${c.table}.${c.column}`);
    } catch {
      // A check constraint or a unique index refused it: that column keeps its value.
    }
  }
}

async function snapshotNow() {
  const { db } = makeDb();
  const known = plainKnownSecrets();
  const snap = await buildLightSnapshot(db, { known, markAlone: async () => {}, version: "0.0.0-test" });
  if (process.env.LIGHT_LEAK_DEBUG) console.log(JSON.stringify({ empty: emptyTables, poisoned: poisoned.size, tables: tableCount, snap }, null, 1));
  const parsed = lightSnapshotSchema.safeParse(snap);
  assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 5)));
  assert.deepEqual(finalCheck(snap, known), []);
  return { snap, body: JSON.stringify(snap) };
}

function assertNoLeak(body: string): string[] {
  // Nothing secret-shaped, whatever column it came from.
  assert.doesNotMatch(body, /ghp_/);
  assert.ok(!body.includes(process.env.SESSION_SECRET!), "an env secret went out");
  assert.doesNotMatch(body, /4111/);
  assert.doesNotMatch(body, /@empresa\.mx/);
  assert.doesNotMatch(body, /internal\.example\.net/);
  // PLA-I122: a card and its photos carry UUIDs made from a hash (version 8); a row's own id is version 4.
  const ids = body.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
  assert.deepEqual(ids.filter((id) => id[14] !== "8"), [], "a row id went out");
  // A marker shows only where the contract lets that column's words out.
  const out = [...body.matchAll(/LKM\d+Z/g)].map((m) => marks.get(m[0])!);
  const leaked = [...new Set(out.filter((c) => !ALLOWED_OUT.has(c)))];
  assert.deepEqual(leaked, [], `columns that reached Light: ${leaked.join(", ")}`);
  return [...new Set(out)];
}

after(async () => {
  await raw?.end();
});

test("light: the snapshot of a plain plan carries every part (running, Te toca, activity, rail) and passes the contract", async () => {
  assert.ok(tableCount > 40, `only ${tableCount} tables`);
  assert.ok(emptyTables.length < tableCount * 0.1, `tables left without a row: ${emptyTables.join(", ")}`);
  const { snap } = await snapshotNow();
  const fil = snap.projects.find((p) => p.slug === "filmia")!;
  assert.ok(snap.projects.length >= 4);
  assert.deepEqual(fil.data.initiatives.map((i) => [i.key, i.pr?.number ?? null]), [["FIL-I1", 7]]);
  assert.deepEqual(fil.data.running.map((r) => [r.agent, r.task_key]), [["Taller", "FIL-01"]]);
  assert.ok(fil.data.te_toca.count >= 1, "the question is Te toca");
  // v3: each thing names the work it belongs to and since when it waits.
  for (const i of fil.data.te_toca.items) {
    if (i.key !== null) assert.match(i.key, PLANIA_KEY);
    assert.ok(i.since === null || !Number.isNaN(Date.parse(i.since)));
    assert.notEqual(i.about, i.title);
  }
  assert.ok(fil.data.te_toca.items.some((i) => i.key !== null && i.since !== null), "a question names its ticket and its time");
  assert.equal(fil.data.rail.columns.build.in_progress, true);
  assert.ok(snap.activity.length >= 1);
  assert.ok(snap.projects.find((p) => p.slug === "micasa")!.data.ideas.some((i) => i.key === "MIC-IDEA1"));
  // PLA-368: a request ready for «Constrúyelo» is Te toca on Light too (it had no decision, so Light never saw it).
  const mic = snap.projects.find((p) => p.slug === "micasa")!.data.te_toca;
  assert.deepEqual(mic.items.map((i) => [i.kind, i.title, i.column]), [["plan", "Ficha con foto grande", "list"]]);
  assert.equal(mic.count, 1);
  assert.match(snap.headline.waiting, /te espera/);
  for (const p of snap.projects) for (const i of [...p.data.initiatives, ...p.data.ideas]) assert.match(i.key, PLANIA_KEY);
});

test("light leak: every text column poisoned, structure kept: no secret reaches the snapshot, markers only from allowed columns", async () => {
  await poisonColumns((c) => !STRUCTURAL.has(c.column));
  assert.ok(poisoned.size > 200, `only ${poisoned.size} columns poisoned`);
  for (const must of ["projects.title", "projects.rules_text", "tasks.title", "tasks.scope", "tasks.next_action", "install_state.runner_token", "agent_tokens.token_hash", "agent_runs.summary", "events.payload", "questions.question", "agents.name"]) {
    assert.ok(poisoned.has(must), `${must} was not poisoned`);
  }
  const { snap, body } = await snapshotNow();
  const seen = assertNoLeak(body);
  // The poisoned texts did travel the paths they are meant to (cleaned), so the check above saw them.
  for (const c of ["projects.title", "tasks.title", "agents.name"]) assert.ok(seen.includes(c), `markers seen: ${seen.join(", ")}`);
  assert.ok(snap.activity.length >= 1 && snap.projects.find((p) => p.slug === "filmia")!.data.running.length === 1);
});

test("light leak: every column poisoned, keys and kinds too: still nothing reaches the snapshot", async () => {
  await poisonColumns((c) => STRUCTURAL.has(c.column));
  const { body } = await snapshotNow();
  assertNoLeak(body);
});

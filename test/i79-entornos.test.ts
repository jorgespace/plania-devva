// PLA-I79: environments that tell the truth. Each phase adds its describe block. Test DB only; every outside call
// (GitHub, the services, the clock) is a fake.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createHash } from "node:crypto";
import pg from "pg";
import { PG_USER, TEST_BEARER, TEST_CI_TOKEN, resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { findProject } = await import("../src/mcp/queries.js");
const { caminoDeps, caminoRead } = await import("../src/camino/store.js");
const { applyChanges } = await import("../src/camino/changes.js");
const { derivedEnvs, effectiveConfig, legacyAssumed } = await import("../src/camino/config.js");
const { dataEvidence } = await import("../src/camino/evidence.js");
const RF = await import("../src/camino/repo-facts.js");
const { normalizeEnv } = await import("../src/camino/config.js");
const E = (await import(new URL("../ui/src/lib/camino-entornos.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-entornos.js");
const C = (await import(new URL("../ui/src/lib/camino.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino.js");
const FI = (await import(new URL("../ui/src/lib/camino-ficha.ts", import.meta.url).href)) as typeof import("../ui/src/lib/camino-ficha.js");

type Json = Record<string, any>;
const FS = await import("node:fs");
let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const SLUG = "tienda";
const cookie = () => `${SESSION_COOKIE}=${createSession()}`;
const post = (p: string, body: unknown) => app.request(`/api/company${p}`, { method: "POST", headers: { Cookie: cookie(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
const version = async () => {
  const p = await raw.get("projects", { slug: SLUG });
  return (p && (await raw.get("camino", { projectId: p.id }))?.version) ?? 0;
};
const setSettings = (settings: unknown) => raw.fix((u) => u.update("projects", { slug: SLUG }, { settings: settings as never }));

// A PRODUCT's own Postgres, for the tests that read one (data evidence, the migration table): a throwaway
// plania_test_i79_ database on this machine's Postgres, never Plania's data (that is the devva store). The tests that
// need it skip when no local Postgres answers.
const PRODUCT_DB = `plania_test_i79_${createHash("sha256").update(import.meta.dirname).digest("hex").slice(0, 6)}`;
const PRODUCT_URL = `postgres://${PG_USER}@localhost:5432/${PRODUCT_DB}`;
let productDb: pg.Client | null = null;
const adminClient = () => {
  const c = new pg.Client({ host: "127.0.0.1", user: decodeURIComponent(PG_USER), database: "postgres", connectionTimeoutMillis: 3_000 });
  c.on("error", () => undefined);
  return c;
};
async function openProductDb(): Promise<pg.Client | null> {
  if (productDb) return productDb;
  const admin = adminClient();
  try {
    await admin.connect();
    await admin.query(`drop database if exists ${PRODUCT_DB} with (force)`);
    await admin.query(`create database ${PRODUCT_DB}`);
  } catch {
    return null;
  } finally {
    await admin.end().catch(() => undefined);
  }
  productDb = new pg.Client({ connectionString: PRODUCT_URL });
  await productDb.connect();
  return productDb;
}
async function dropProductDb(): Promise<void> {
  if (!productDb) return;
  await productDb.end().catch(() => undefined);
  productDb = null;
  const admin = adminClient();
  try {
    await admin.connect();
    await admin.query(`drop database if exists ${PRODUCT_DB} with (force)`);
  } finally {
    await admin.end().catch(() => undefined);
  }
}
// The part of a capture setup derivedEnvs reads: a copy with a database.
const CAPTURE = { pages: [{ path: "/" }], database: { env_var: "DATABASE_URL" } } as never;
const ok = (data: unknown, status = 200) => ({ status, headers: { get: () => null }, json: async () => data });

before(async () => {
  raw = await resetTestStore();
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
  if (!(await raw.get("projects", { slug: SLUG }))) await raw.fix((u) => u.insert("projects", { slug: SLUG, title: "Tienda", keyPrefix: "TND" }));
  // The local server the screen's database tools read is the product database's (Plania's own data has no DATABASE_URL).
  Object.assign(caminoDeps, { fetch: async () => ok({ message: "Not Found" }, 404), env: { ...process.env, DATABASE_URL: PRODUCT_URL }, now: () => new Date(), listDatabases: async () => [] });
  // Raw settings: the shapes derivedEnvs reads (a capture with a database, a release step), not a full capture setup.
  const settings = { release: { from: "sandbox", into: "main", env: "prod", mode: "merge" } };
  await setSettings(settings);
});
after(async () => {
  await dropProductDb();
  await closeDb?.();
});

describe("PLA-I79-1: each value says where it comes from", () => {
  test("#2 derived environments start «Sin confirmar» and mark Plania's guesses", async () => {
    const p = await findProject(db, SLUG);
    const envs = derivedEnvs({ ...p.settings, capture: CAPTURE });
    const copy = envs.find((e) => e.id === "copia")!;
    const prod = envs.find((e) => e.kind === "produccion")!;
    assert.equal(copy.database!.data, "sin_confirmar");
    assert.equal(prod.database!.data, "sin_confirmar");
    assert.ok(copy.assumed!.includes("when") && copy.assumed!.includes("backup"));
    // Nobody said who migrates production: that moment is a guess too.
    assert.ok(prod.assumed!.includes("when"));
    const said = derivedEnvs({ ...p.settings, release: { ...p.settings.release!, prod_migrations: "deploy" } });
    assert.ok(!said.find((e) => e.kind === "produccion")!.assumed!.includes("when"), "the release step's own setting is the owner's");
  });

  test("#2 a new environment of any kind starts «Sin confirmar», never «Falsos»", () => {
    for (const k of E.KINDS.filter((k) => k !== "versiones")) {
      const e = E.newEnv([], k, "X", "main");
      assert.equal(e.database!.data, "sin_confirmar", k);
      assert.ok(e.assumed!.includes("when") && e.assumed!.includes("backup"), k);
    }
  });

  test("#1 #6 a derived environment reads supuesto and elegido-from-settings; a saved one reads elegido with its date", async () => {
    const read = await caminoRead(db, SLUG);
    assert.equal(read.config.source.envs, "settings");
    const prod = read.config.envs.find((e) => e.kind === "produccion")!;
    const src = E.envSources(prod, read as never, {}, "es");
    assert.equal(src.when!.kind, "supuesto");
    assert.equal(src.backup!.kind, "supuesto");
    assert.equal(src.data, undefined, "«Sin confirmar» claims nothing, so it carries no source");
    assert.equal(src.runs!.kind, "elegido");
    assert.equal(src.runs!.from, "de los ajustes del proyecto");

    // The owner saves production with its database picked: those fields are theirs, the rest stays supuesto.
    const edited = E.touch(prod, { ...prod, database: { ...prod.database!, provider: "neon", data: "real" } });
    assert.ok(!edited.assumed!.includes("data") && !edited.assumed!.includes("db"));
    assert.ok(edited.assumed!.includes("backup"));
    const applied = await applyChanges(db, SLUG, { version: await version(), changes: [{ kind: "config", label: E.entornosWords("es").label(prod.name), patch: { envs: read.config.envs.map((e) => (e.id === prod.id ? edited : e)) } } as never] });
    assert.equal(applied.stopped, null, JSON.stringify(applied.stopped));
    const after = await caminoRead(db, SLUG);
    assert.equal(after.config.source.envs, "camino");
    const saved = after.config.envs.find((e) => e.kind === "produccion")!;
    const s2 = E.envSources(saved, after as never, {}, "es");
    assert.equal(s2.data!.kind, "elegido");
    assert.equal(s2.data!.from, "lo guardaste tú");
    assert.ok(s2.data!.at, `the date comes from Historial: ${JSON.stringify(after.history)} ${saved.name}`);
    assert.equal(s2.backup!.kind, "supuesto");
    // Detected wins when the value is the one read.
    const s3 = E.envSources(saved, after as never, { data: { value: "real", from: "x" } }, "es");
    assert.equal(s3.data!.kind, "detectado");
  });

  test("#2 an environment saved before I79 with Plania's old guesses reads them as supuesto, and «Falsos» as «Sin confirmar»", () => {
    const old = { ...E.newEnv([], "permanente", "Copia", "sandbox"), assumed: undefined, database: { ...E.newEnv([], "permanente", "Copia", "sandbox").database!, data: "falsos" as const } };
    const read = legacyAssumed(old);
    assert.equal(read.database!.data, "sin_confirmar");
    assert.ok(read.assumed!.includes("data") && read.assumed!.includes("when"));
    const chosen = legacyAssumed({ ...old, database: { ...old.database!, data: "copia" } });
    assert.equal(chosen.database!.data, "copia");
    assert.ok(!chosen.assumed!.includes("data"));
  });

  test("#5 Resumen's «usa datos falsos» appears only when the owner chose it", async () => {
    const read = await caminoRead(db, SLUG);
    const copy = derivedEnvs({ capture: CAPTURE }).find((e) => e.id === "copia")!;
    read.config.envs = [...read.config.envs, copy];
    const with_ = (e: typeof copy) => ({ ...read, config: { ...read.config, envs: read.config.envs.map((x) => (x.id === e.id ? e : x)) } }) as never;
    const fake = (F: { id: string }[]) => F.some((f) => f.id === `fake:${copy.id}`);
    assert.equal(fake(C.findings(with_({ ...copy, database: { ...copy.database!, data: "falsos" }, assumed: ["data"] }), new Date(), "es")), false);
    assert.equal(fake(C.findings(with_({ ...copy, database: { ...copy.database!, data: "falsos" }, assumed: [] }), new Date(), "es")), true);
  });

  test("#3 a local database shows account counts by test vs other domain; no email ever leaves", async (t) => {
    const product = await openProductDb();
    if (!product) return t.skip("no local Postgres answers on 127.0.0.1");
    await product.query(`drop schema if exists i79 cascade; create schema i79; create table i79.users (id serial primary key, email text, name text)`);
    await product.query(`insert into i79.users (email, name) values ('a@example.com','A'), ('b@demo.test','B'), ('c@gmail.com','C'), ('D@Hotmail.com','D'), (null, 'E')`);
    try {
      const ev = await dataEvidence(PRODUCT_URL);
      assert.deepEqual(ev, { ok: true, table: "i79.users", total: 4, test: 2, other: 2 });
      assert.deepEqual(await dataEvidence(PRODUCT_URL.replace("localhost", "db.example.net")), { ok: false, reason: "not_local" });
      const res = await post(`/projects/${SLUG}/camino/data-evidence`, { database: PRODUCT_DB });
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.deepEqual(JSON.parse(body), { ok: true, table: "i79.users", total: 4, test: 2, other: 2 });
      assert.ok(!/@|gmail|hotmail/i.test(body), "never an email");
      const line = E.evidenceLine(JSON.parse(body) as Json as never, "falsos", "es");
      assert.equal(line.tone, "warn");
      assert.match(line.text, /4 cuentas en i79\.users: 2 con dominios de prueba, 2 con otros dominios\. No parecen datos falsos\./);
    } finally {
      await product.query(`drop schema if exists i79 cascade`);
    }
  });

  test("#4 «Copia con datos reales» is an option, and the review names it", () => {
    assert.ok(E.DATA_OPTS.includes("copia_real"));
    const w = E.entornosWords("es");
    assert.equal(w.dataOpts.copia_real, "Copia con datos reales");
    const a = E.newEnv([], "permanente", "Copia", "sandbox");
    const b = { ...a, database: { ...a.database!, data: "copia_real" as const } };
    assert.deepEqual(E.envChanges([a], [b], "es"), ["Copia: los datos pasa de Sin confirmar a Copia con datos reales"]);
  });
});

// A fake GitHub over a map of files at one commit: the tree call and the contents calls, counted.
function fakeGh(files: Record<string, string>, sha = "a".repeat(40)) {
  const calls: string[] = [];
  const api = {
    source: "test",
    async call(_m: string, path: string) {
      calls.push(path);
      if (path.includes(`/git/trees/${sha}`)) return ok({ tree: Object.keys(files).map((p) => ({ path: p, type: "blob", size: files[p]!.length })), truncated: false });
      const m = path.match(/\/contents\/(.+)\?ref=/);
      if (m) {
        const f = decodeURIComponent(m[1]!);
        return f in files ? ok({ content: Buffer.from(files[f]!).toString("base64"), encoding: "base64" }) : ok({}, 404);
      }
      return ok({}, 404);
    },
  };
  return { api: api as never, calls, sha };
}
// Two ways of migrating inside the host's build, as real projects do it.
const BUILD_SCRIPT_REPO = {
  "package.json": JSON.stringify({ scripts: { build: "node scripts/vercel-build.mjs", "migrate:deploy": "prisma migrate deploy", start: "next start" }, devDependencies: { prisma: "6" } }),
  "scripts/vercel-build.mjs": `import { execSync } from "node:child_process";\nif (process.env.VERCEL_ENV === "production") execSync("npm run migrate:deploy", { stdio: "inherit" });\nexecSync("next build");\n`,
  "prisma/migrations/0000_init/migration.sql": "create table a();",
  "prisma/migrations/0001_b/migration.sql": "create table b();",
  "src/app/api/health/route.ts": "export const GET = () => Response.json({ ok: true });",
  "src/lib/env.ts": "export const url = process.env.DATABASE_URL; const s = process.env['AUTH_SECRET'];",
  "e2e/login.spec.ts": "const u = process.env.E2E_USER;",
  "vercel.json": "{}",
};
const INLINE_REPO = {
  "package.json": JSON.stringify({ scripts: { build: "tsx scripts/migrate-on-deploy.ts && next build" }, devDependencies: { "drizzle-kit": "1" } }),
  "scripts/migrate-on-deploy.ts": `import { migrate } from "drizzle-orm/node-postgres/migrator";\nawait migrate(db, { migrationsFolder: "drizzle" });`,
  "drizzle/0000_a.sql": "select 1;",
  "drizzle/0001_b.sql": "select 1;",
  "drizzle/0002_c.sql": "select 1;",
};

describe("PLA-I79-2: moments that exist on the server", () => {
  test("#1 «Paso propio» is gone; a saved «paso» reads «En la construcción» and still means the deploy migrates", () => {
    const e = { ...E.newEnv([], "produccion", "Producción", "main"), database: { ...E.newEnv([], "produccion", "Producción", "main").database!, provider: "neon" as const, migrate_when: "paso" as const } };
    const n = normalizeEnv(e as never);
    assert.equal(n.database!.migrate_when, "build");
    assert.equal(E.whoMigrates(n), "deploy");
    assert.ok(!E.MIGRATE_WHEN.includes("paso" as never));
    assert.equal(E.newEnv([], "produccion", "P", "main").database!.migrate_when, "build");
  });

  test("#2 a Vercel environment offers only «En la construcción» and «A mano»; a service on this Mac, «Plania tras publicar» and «A mano»", () => {
    assert.deepEqual(E.momentsFor({ server: { provider: "vercel", project: null, note: null } }), ["build", "mano"]);
    assert.deepEqual(E.momentsFor({ server: { provider: "mac_service", project: null, note: null } }), ["llegar", "mano"]);
    const w = E.entornosWords("es");
    assert.equal(w.whenOpts.build.name, "En la construcción");
    assert.equal(w.whenOpts.llegar.name, "Plania tras publicar");
  });

  test("#3 the build script that migrates is found and shown, through a script file and through an inline command", async () => {
    const a = fakeGh(BUILD_SCRIPT_REPO);
    const fa = await RF.readRepoFacts(a.api, "acme/tienda", "main", a.sha, new Date());
    assert.ok(fa.ok);
    assert.equal(fa.migrate_in.build!.file, "scripts/vercel-build.mjs");
    assert.match(fa.migrate_in.build!.line, /migrate:deploy/);
    assert.equal(fa.migrate_in.start, null, "next start does not migrate");
    assert.deepEqual(fa.migrations, { dir: "prisma/migrations", count: 2, tool: "prisma", names: ["0000_init", "0001_b"] });
    assert.deepEqual(fa.health, ["/api/health"]);
    const b = fakeGh(INLINE_REPO);
    const fb = await RF.readRepoFacts(b.api, "acme/tienda", "main", b.sha, new Date());
    assert.ok(fb.ok);
    assert.equal(fb.migrate_in.build!.file, "package.json › build");
    assert.match(fb.migrate_in.build!.line, /scripts\/migrate-on-deploy\.ts/);
    assert.equal(fb.migrations!.count, 3);
    assert.equal(fb.migrations!.tool, "drizzle");
  });

  test("a branch that did not move is not read again", async () => {
    const a = fakeGh(BUILD_SCRIPT_REPO);
    const first = await RF.readBranches(a.api, "acme/tienda", [{ name: "main", sha: a.sha }], undefined, new Date());
    const n = a.calls.length;
    await RF.readBranches(a.api, "acme/tienda", [{ name: "main", sha: a.sha }], first, new Date());
    assert.equal(a.calls.length, n);
  });

  test("#3 #4 #5 the screen shows the file, warns when the saved moment disagrees, and the box marks each line", async () => {
    const a = fakeGh(BUILD_SCRIPT_REPO);
    const facts = await RF.readRepoFacts(a.api, "acme/tienda", "main", a.sha, new Date());
    const read = await caminoRead(db, SLUG);
    const base = E.newEnv([], "produccion", "Producción", "main");
    const prod = { ...base, server: { provider: "vercel" as const, project: null, note: null }, database: { ...base.database!, provider: "neon" as const, migrate_when: "mano" as const, sql_review: true, approve_destructive: true, backup: "ninguna" as const } };
    const r = { ...read, discovery: { checked_at: "", took_ms: 0, github: { ok: false, error: "no_token" }, mac: { folder: null, postgres: null, env_example: null, scripts: null, folders: null, migrations: null }, repo: { main: facts } }, config: { ...read.config, envs: [prod] } } as never;
    const seen = E.detectedWhen(prod, r)!;
    assert.deepEqual([seen.value, seen.file], ["build", "scripts/vercel-build.mjs"]);
    const F = C.findings(r, new Date(), "es");
    const diff = F.find((f) => f.id === `when-differs:${prod.id}`)!;
    assert.ok(diff, "a warning names the file");
    assert.match(String(diff.title), /A mano/);
    assert.match(JSON.stringify(diff), /scripts\/vercel-build\.mjs/);
    const rec = E.prodRecommended(prod.database, null, seen, "es");
    const byKey = Object.fromEntries(rec.lines.map((l) => [l.key, l.done]));
    assert.deepEqual(byKey, { sql: true, approve: true, backup: false, when: false });
    assert.equal(rec.done, false);
    assert.equal(rec.patch.migrate_when, "build");
    assert.match(rec.lines.find((l) => l.key === "when")!.text, /En la construcción \(como hace scripts\/vercel-build\.mjs\)/);
    // Nothing detected: the moment is never invented and does not hold the box open.
    const none = E.prodRecommended({ ...prod.database, backup: "dump" }, null, null, "es");
    assert.equal(none.patch.migrate_when, undefined);
    assert.equal(none.done, true);
    // Detected and saved agree: the source reads detectado with the file.
    const agree = { ...prod, database: { ...prod.database, migrate_when: "build" as const } };
    assert.equal(E.envSources(agree, r, E.detectedOf(agree, r, "es"), "es").when!.kind, "detectado");
  });

  test("#6 the test copy on this Mac reads «Plania tras publicar», which is what Publicar does", async () => {
    const copy = derivedEnvs({ capture: CAPTURE }).find((e) => e.id === "copia")!;
    const seen = E.detectedWhen(copy, { discovery: null, settings: { capture: true } } as never)!;
    assert.equal(seen.value, "llegar");
    // Found in the browser pass: the host's build script says nothing about a copy on this Mac.
    const g = fakeGh(BUILD_SCRIPT_REPO);
    const facts = await RF.readRepoFacts(g.api, "acme/tienda", "sandbox", g.sha, new Date());
    assert.equal(E.detectedWhen(copy, { discovery: { repo: { sandbox: facts } }, settings: { capture: false } } as never), null);
    assert.equal(copy.database!.migrate_when, "llegar");
  });
});

// A Resumen read with one production environment and, optionally, the facts of its branch.
async function readWith(envs: Json[], repo: Json | null = null, accepted: Json = {}) {
  const read = await caminoRead(db, SLUG);
  return {
    ...read,
    discovery: { checked_at: "", took_ms: 0, github: { ok: false, error: "no_token" }, mac: { folder: null, postgres: null, env_example: null, scripts: null, folders: null, migrations: null }, ...(repo ? { repo: { main: repo } } : {}) },
    config: { ...read.config, envs, accepted },
  } as never;
}
const vercelProd = (when: "build" | "mano") => {
  const b = E.newEnv([], "produccion", "Producción", "main");
  return { ...b, server: { provider: "vercel" as const, project: null, note: null }, database: { ...b.database!, provider: "neon" as const, name: "tienda-db", migrate_when: when } };
};

describe("PLA-I79-3: nothing that does nothing; deliberate choices accepted with a reason", () => {
  test("#1 Candado and Tres usuarios are gone: the stored shape reads without them, the page has no words for them", () => {
    const old = { ...vercelProd("build"), database: { ...vercelProd("build").database, lock: true, roles_split: true } };
    const n = normalizeEnv(old as never);
    assert.equal("lock" in n.database!, false);
    assert.equal("roles_split" in n.database!, false);
    const read = effectiveConfig({}, { envs: [old as never] }, null);
    assert.equal("lock" in read.envs[0]!.database!, false);
    const w = E.entornosWords("es") as Json;
    assert.equal(w.lock, undefined);
    assert.equal(w.roles, undefined);
    assert.equal((E as Json).rolesSql, undefined);
    assert.ok(!("lock" in E.newEnv([], "produccion", "P", "main").database!));
  });

  test("#2 «Al arrancar la app» is not a choice; a start command that migrates is a warning with its file", async () => {
    assert.ok(!E.MIGRATE_WHEN.includes("nunca" as never));
    assert.equal(normalizeEnv({ ...vercelProd("build"), database: { ...vercelProd("build").database, migrate_when: "nunca" } } as never).database!.migrate_when, "mano");
    const gh = fakeGh({ "package.json": JSON.stringify({ scripts: { build: "next build", start: "prisma migrate deploy && next start" } }) });
    const facts = await RF.readRepoFacts(gh.api, "acme/tienda", "main", gh.sha, new Date());
    assert.ok(facts.ok && facts.migrate_in.start);
    const env = vercelProd("mano");
    const f = C.findings(await readWith([env], facts), new Date(), "es").find((x) => x.id === `start-migrates:${env.id}`)!;
    assert.equal(f.sev, "warn");
    assert.match(f.detail, /package\.json › start: prisma migrate deploy && next start/);
  });

  test("#3 #4 «sin candado» and «a mano» can be accepted with a reason; it shows the reason, ends after 90 days or when it stops being true", async () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const env = vercelProd("build");
    const id = E.acceptableId("build-lock", env.id);
    const fp = E.acceptFp("build-lock", env, [env], null);
    const sev = async (accepted: Json, envs: Json[] = [env], at = now) => C.findings(await readWith(envs, null, accepted), at, "es").find((x) => x.id === id);
    assert.equal((await sev({}))!.sev, "warn");
    const acc = { [id]: { reason: "Solo main construye en Vercel", fp, by: "owner", at: now.toISOString(), until: new Date(now.getTime() + 90 * 86_400_000).toISOString() } };
    const a = (await sev(acc))!;
    assert.equal(a.sev, "info");
    assert.match(a.title, /^Aceptado: /);
    assert.match(a.detail, /Solo main construye en Vercel/);
    // 91 days later it is a warning again.
    assert.equal((await sev(acc, [env], new Date(now.getTime() + 91 * 86_400_000)))!.sev, "warn");
    // A second branch starts building onto the same database: the reason no longer holds.
    const preview = { ...env, id: "previa", name: "Previa", kind: "permanente" as const, runs: { kind: "branch" as const, branch: "sandbox" } };
    assert.notEqual(E.acceptFp("build-lock", env, [env, preview], null), fp);
    assert.equal((await sev(acc, [env, preview]))!.sev, "warn");
    // By hand: accepted until the code starts migrating in its build.
    const hand = vercelProd("mano");
    assert.notEqual(E.acceptFp("by-hand", hand, [hand], null), E.acceptFp("by-hand", hand, [hand], "build"));
  });

  test("#3 #4 the server stamps the acceptance with its own clock and 90 days, and refuses one with no reason", async () => {
    const env = vercelProd("build");
    const id = E.acceptableId("build-lock", env.id);
    const at = new Date("2026-12-02T09:00:00Z");
    const deps = { ...caminoDeps, now: () => at };
    await applyChanges(db, SLUG, { version: await version(), changes: [{ kind: "config", label: "Avisos aceptados", patch: { accepted: { [id]: { reason: " Una sola rama ", fp: "build|main", by: "owner", at: "1999-01-01T00:00:00Z", until: "2999-01-01T00:00:00Z" } } } } as never] }, deps);
    const read = await caminoRead(db, SLUG);
    assert.deepEqual(read.config.accepted[id], { reason: "Una sola rama", fp: "build|main", by: "owner", at: at.toISOString(), until: new Date(at.getTime() + 90 * 86_400_000).toISOString() });
    const bad = await applyChanges(db, SLUG, { version: await version(), changes: [{ kind: "config", label: "x", patch: { accepted: { [id]: { reason: "  ", fp: "x" } } } } as never] }, deps);
    assert.equal(bad.stopped?.error, "CAMINO_CHANGE_INVALID");
  });

  test("#5 agents cannot accept a warning: the route takes only the owner's cookie, and no MCP tool writes Camino", async () => {
    const res = await app.request(`/api/company/projects/${SLUG}/camino/apply`, { method: "POST", headers: { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" }, body: JSON.stringify({ version: await version(), changes: [{ kind: "config", label: "x", patch: { accepted: {} } }] }) });
    assert.ok(res.status === 401 || res.status === 403, `status ${res.status}`);
    const { readFileSync } = await import("node:fs");
    const tools = readFileSync(new URL("../src/mcp/register.ts", import.meta.url), "utf8");
    assert.ok(!/applyChanges|writeConfig|patchConfig/.test(tools), "no MCP tool reaches Camino's writes");
  });
});

describe("PLA-I79-4: the record counts migrations; it does not keep the last number as a count", () => {
  const names = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `${String(from + i).padStart(4, "0")}_m${from + i}`);
  test("#1 #4 a deploy record with 38 names 0000–0037 reads 38 applied (37 reached), and Resumen says nothing", async () => {
    const res = await app.request("/hooks/env", { method: "POST", headers: { Authorization: `Bearer ${TEST_CI_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ project: SLUG, env: "prod", migrations: names(38), request_id: "i79-4-a" }) });
    assert.equal(res.status, 200, await res.clone().text());
    const read = await caminoRead(db, SLUG);
    const rec = read.plania.envs.find((x) => x.env === "prod")!;
    assert.deepEqual([rec.migrations_applied, rec.migrations_last, rec.migrations], [38, 37, 38]);
    assert.equal(E.recordDisagrees(rec), null);
    const prod = { ...vercelProd("build"), record: "prod" };
    const F = C.findings(await readWith([prod]), new Date(), "es");
    assert.equal(F.find((f) => f.id.startsWith("env-count:")), undefined, "38 names ending at 0037 add up");
  });

  test("#3 migration_gte keeps its documented meaning: the migration number reached", async () => {
    const { createTask } = await import("../src/mcp/writes.js");
    const { blockerList } = await import("../src/mcp/blockers.js");
    const p = await findProject(db, SLUG);
    await createTask(db, { project: SLUG, key: "TND-90", title: "Needs 0037", scope: "x", checks: ["x"], blocked_by: [{ env: "prod", condition: "migration_gte", value: "0037" }] } as never, { actor: { agent: "t", session_id: "s-i79", machine: "ci" } });
    await createTask(db, { project: SLUG, key: "TND-91", title: "Needs 0038", scope: "x", checks: ["x"], blocked_by: [{ env: "prod", condition: "migration_gte", value: "0038" }] } as never, { actor: { agent: "t", session_id: "s-i79", machine: "ci" } });
    const t = async (key: string) => {
      const row = (await raw.get("tasks", { key }))!;
      return { id: row.id, projectId: row.projectId };
    };
    const b37 = (await blockerList(db, await t("TND-90"))) as Json[];
    const b38 = (await blockerList(db, await t("TND-91"))) as Json[];
    assert.deepEqual([b37[0]!.current, b37[0]!.satisfied], [37, true]);
    assert.deepEqual([b38[0]!.current, b38[0]!.satisfied], [37, false]);
    void p;
  });

  test("#2 «no cuadran» only when the list and the number really disagree; «faltan» names the code's migrations the record lacks", async () => {
    // Written apart: the number says 0040, the list stops at 0034.
    assert.deepEqual(E.recordDisagrees({ migrations_last: 40, migration_names: names(35) }), { last: 40, listLast: 34, names: 35 });
    assert.equal(E.recordDisagrees({ migrations_last: 37, migration_names: names(38) }), null);
    assert.equal(E.recordDisagrees({ migrations_last: 12, migration_names: [] }), null, "no list, nothing to compare");
    assert.deepEqual(E.missingFromRecord({ migrations_last: 37, migration_names: names(38) }, names(40)), ["0038_m38", "0039_m39"]);
    assert.deepEqual(E.missingFromRecord({ migrations_last: 37, migration_names: [] }, names(40)), ["0038_m38", "0039_m39"]);
    const gh = fakeGh(Object.fromEntries(names(40).map((n) => [`drizzle/${n}.sql`, "select 1;"])));
    const facts = await RF.readRepoFacts(gh.api, "acme/tienda", "main", gh.sha, new Date());
    const prod = { ...vercelProd("build"), record: "prod" };
    const f = C.findings(await readWith([prod], facts), new Date(), "es").find((x) => x.id === `env-missing:${prod.id}`)!;
    assert.match(f.title, /faltan 2 migraciones/);
    assert.match(f.detail, /0038_m38, 0039_m39/);
  });
});

describe("PLA-I79-5: migrations counted on the branch and in the database", () => {
  const REPO = "acme/tienda";
  const MAIN = "d".repeat(40);
  const OLD = "e".repeat(40);
  const { mkdtempSync, mkdirSync, writeFileSync } = await_fs();
  test("#1 #2 discovery counts the files on the environment's branch on GitHub, and says the folder is behind", async () => {
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = mkdtempSync(path.join(tmpdir(), "plania-i79-5-"));
    mkdirSync(path.join(dir, ".git", "refs", "heads"), { recursive: true });
    writeFileSync(path.join(dir, ".git", "config"), `[remote "origin"]\n\turl = git@github.com:${REPO}.git\n`);
    writeFileSync(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(path.join(dir, ".git", "refs", "heads", "main"), `${OLD}\n`);
    // The folder is behind: it only has two migrations locally.
    mkdirSync(path.join(dir, "drizzle"), { recursive: true });
    for (const n of ["0000_a", "0001_b"]) writeFileSync(path.join(dir, "drizzle", `${n}.sql`), "select 1;");
    const files: Record<string, string> = { "package.json": JSON.stringify({ scripts: { build: "next build" }, devDependencies: { "drizzle-kit": "1" } }) };
    for (let i = 0; i < 5; i++) files[`drizzle/000${i}_m.sql`] = "select 1;";
    const g = fakeGh(files, MAIN);
    const fetch = async (url: string) => {
      const p = url.replace("https://api.github.com", "");
      if (p === "/user") return ok({ login: "acme" });
      if (p.startsWith("/user/repos")) return ok([{ full_name: REPO }]);
      if (p === `/repos/${REPO}`) return ok({ full_name: REPO, private: true, default_branch: "main", html_url: "", permissions: { admin: true, push: true } });
      if (p.startsWith(`/repos/${REPO}/branches`)) return ok([{ name: "main", commit: { sha: MAIN }, protected: false }]);
      if (p.startsWith(`/repos/${REPO}/compare/${OLD}...${MAIN}`)) return ok({ ahead_by: 23, behind_by: 0 });
      if (p.includes("/git/trees/") || p.includes("/contents/")) return (g.api as { call: (m: string, p: string) => Promise<unknown> }).call("GET", p);
      return ok({}, 404);
    };
    const p0 = await findProject(db, SLUG);
    await setSettings({ ...p0.settings, github: { repo: REPO }, local: { repo_path: dir } });
    const saved = { ...caminoDeps };
    Object.assign(caminoDeps, { fetch, env: { ...process.env, GITHUB_TOKEN: "ghp_test" } });
    try {
      const { discover } = await import("../src/camino/store.js");
      const d = await discover(db, await findProject(db, SLUG));
      const facts = d.repo?.main;
      assert.ok(facts?.ok);
      assert.equal(facts.migrations!.count, 5, "the branch on GitHub, not the folder's 2");
      assert.equal(d.mac.migrations!.count, 2);
      assert.deepEqual([d.mac.folder!.head!.branch, d.mac.folder!.head!.sha, d.mac.folder!.head!.behind], ["main", OLD, 23]);
      assert.match(E.entornosWords("es").folderBehind(23, "main"), /23 commits atrás de main en GitHub/);
    } finally {
      Object.assign(caminoDeps, saved);
      await setSettings(p0.settings);
    }
  });

  test("#3 #4 #5 applied is read from the migration table: locally, on Neon with the saved key (that table only), else per the record", async (t) => {
    const product = await openProductDb();
    if (!product) return t.skip("no local Postgres answers on 127.0.0.1");
    const { appliedFor, MIGRATION_TABLES } = await import("../src/camino/applied.js");
    const { localServers } = await import("../src/camino/local-db.js");
    const keys = await import("../src/camino/keys.js");
    const store = new keys.MemoryCaminoKeyStore();
    keys.useCaminoKeyStore(store);
    // The product database has no drizzle schema of its own; one is made here and dropped after.
    const had = (await product.query(`select to_regclass('drizzle.__drizzle_migrations') as t`)).rows[0].t;
    assert.equal(had, null, "the product database must not have its own drizzle table");
    await product.query(`create schema drizzle; create table drizzle.__drizzle_migrations (id serial, hash text); insert into drizzle.__drizzle_migrations (hash) values ('a'), ('b'), ('c')`);
    try {
      const p = await findProject(db, SLUG);
      const servers = localServers(PRODUCT_URL, null);
      const base = vercelProd("build");
      const local = { ...base, database: { ...base.database, provider: "local_postgres" as const, name: PRODUCT_DB } };
      const a = await appliedFor(p, local as never, "drizzle", servers, (async () => ok({})) as never);
      assert.deepEqual(a, { ok: true, count: 3, source: "local", where: `localhost:5432 / ${PRODUCT_DB}` });
      // Neon: the key opens the project, Plania asks for a connection and counts the migration table only.
      const KEY = "neon_key_0123456789";
      await store.set(SLUG, "neon", KEY);
      const seen: string[] = [];
      const neonFetch = async (url: string, init?: { headers?: Record<string, string> }) => {
        seen.push(url.replace("https://console.neon.tech/api/v2", ""));
        if (init?.headers?.Authorization !== `Bearer ${KEY}`) return ok({}, 401);
        if (url.endsWith("/projects?limit=100")) return ok({ projects: [{ id: "np_1", name: "tienda-db" }] });
        if (url.endsWith("/projects/np_1/branches")) return ok({ branches: [{ id: "br_1", name: "main", default: true }] });
        if (url.endsWith("/branches/br_1/databases")) return ok({ databases: [{ name: "neondb", owner_name: "neondb_owner" }] });
        if (url.includes("/connection_uri?")) return ok({ uri: PRODUCT_URL });
        return ok({}, 404);
      };
      const counted: [string, string][] = [];
      const spy = async (uri: string, tool: string) => (counted.push([uri, tool]), 3);
      const n = await appliedFor(p, { ...base, database: { ...base.database, provider: "neon", name: "tienda-db" } } as never, "drizzle", servers, neonFetch as never, spy as never);
      assert.deepEqual(n, { ok: true, count: 3, source: "neon", where: "tienda-db · main · neondb" });
      assert.deepEqual(counted, [[PRODUCT_URL, "drizzle"]], "one count, on the migration table");
      assert.equal(MIGRATION_TABLES.drizzle, "select count(*)::int as n from drizzle.__drizzle_migrations");
      assert.ok(seen.every((u) => /^\/projects/.test(u)), "only Neon's own API, never another call");
      // No key, no database: the screen falls back to the record, labelled as such.
      await store.delete(SLUG, "neon");
      assert.deepEqual(await appliedFor(p, { ...base, database: { ...base.database, provider: "neon", name: "tienda-db" } } as never, "drizzle", servers, neonFetch as never), { ok: false, reason: "no_key" });
      assert.match(E.entornosWords("es").appliedRecord(37, 38), /37 aplicadas de 38 · según el registro/);
    } finally {
      keys.useCaminoKeyStore(null);
      await product.query(`drop schema if exists drizzle cascade`);
    }
  });
});
describe("PLA-I79-6: the database picker by server and port", () => {
  test("#1 #2 #3 #5 every local server by host:port, two «tienda» on two ports, this project's first, a remote one marked", async () => {
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { localServers, localDbUrl } = await import("../src/camino/local-db.js");
    const dir = FS.mkdtempSync(path.join(tmpdir(), "plania-i79-6-"));
    FS.writeFileSync(path.join(dir, ".env"), "DATABASE_URL=postgres://app:secret@localhost:5433/tienda\n"); // gitleaks:allow (fake fixture)
    const p0 = await findProject(db, SLUG);
    await setSettings({ ...p0.settings, local: { repo_path: dir } });
    const saved = { ...caminoDeps };
    const asked: string[] = [];
    Object.assign(caminoDeps, {
      env: { ...process.env, DATABASE_URL: "postgres://me@localhost:5432/plania" },
      listDatabases: async () => ["plania", "tienda", "otro", "plania_test_abc123", "tienda_entrega"],
      listServer: async (s: { port: number; url: string }) => (asked.push(`${s.port}`), s.port === 5433 ? ["tienda", "postgres"] : null),
    });
    try {
      const { discover } = await import("../src/camino/store.js");
      const d = await discover(db, await findProject(db, SLUG));
      const pg = d.mac.postgres!;
      assert.deepEqual(pg.own_at, { host: "localhost", port: 5433, local: true });
      assert.deepEqual(asked, ["5433"], "the env file's server is read with its own credentials");
      assert.deepEqual(pg.servers!.map((x) => [x.host, x.port, x.databases.map((b) => `${b.name}${b.mine ? "*" : ""}`)]), [
        ["localhost", 5432, ["tienda*", "otro", "plania"]],
        ["localhost", 5433, ["tienda*", "postgres"]],
      ]);
      const o = E.dbOptions({ discovery: d } as never, { name: "tienda", port: 5433 });
      assert.deepEqual(o.mine.map((x) => x.label), ["localhost:5432 / tienda", "localhost:5433 / tienda"]);
      assert.deepEqual(o.others.map((x) => x.label), ["localhost:5432 / otro", "localhost:5432 / plania", "localhost:5433 / postgres"]);
      assert.equal(o.current, "5433/tienda");
      // The URL for one port never leaves the server; it carries that server's credentials.
      const url = localDbUrl(localServers("postgres://me@localhost:5432/plania", "postgres://app:secret@localhost:5433/tienda"), "tienda", 5433)!; // gitleaks:allow (fake fixture)
      assert.equal(new URL(url).port, "5433");
      // An env file on another host is marked and never offered.
      FS.writeFileSync(path.join(dir, ".env"), "DATABASE_URL=postgres://app:secret@db.example.net:5432/tienda\n"); // gitleaks:allow (fake fixture)
      const d2 = await discover(db, await findProject(db, SLUG));
      assert.deepEqual(d2.mac.postgres!.own_at, { host: "db.example.net", port: null, local: false });
      assert.equal(d2.mac.postgres!.servers!.length, 1);
      assert.match(E.entornosWords("es").dbRemote("db.example.net"), /no está en esta Mac/);
      assert.ok(!JSON.stringify(d2).includes("secret") && !JSON.stringify(d).includes("secret"), "no credential is stored");
    } finally {
      Object.assign(caminoDeps, saved);
      await setSettings(p0.settings);
    }
  });

  test("#4 the saved environment keeps the port, and the review names it", () => {
    const a = E.newEnv([], "permanente", "Copia", "sandbox");
    const b = { ...a, database: { ...a.database!, provider: "local_postgres" as const, name: "tienda", port: 5433 } };
    const c = E.touch(a, b);
    assert.equal(c.database!.port, 5433);
    assert.ok(E.envChanges([a], [c], "es").some((l) => l.includes(":5433 / tienda")));
  });
});

describe("PLA-I79-7: address, health and pages that are checked", () => {
  test("#1 a repo with src/app/api/health/route.ts suggests /api/health; none is made up", async () => {
    const g = fakeGh(BUILD_SCRIPT_REPO);
    const facts = await RF.readRepoFacts(g.api, "acme/tienda", "main", g.sha, new Date());
    const env = vercelProd("build");
    const r = { discovery: { repo: { main: facts } } } as never;
    assert.equal(E.healthSuggestion(env, r), "/api/health");
    assert.equal(E.healthSuggestion(env, { discovery: { repo: { main: { ...facts, health: [] } } } } as never), null);
    const withHealth = { ...env, health: { url: "/api/health", pages: [] } };
    assert.equal(E.detectedOf(withHealth, { ...(r as Json), settings: {} } as never, "es").health!.from, "el código de main");
    assert.deepEqual(RF.healthRoutes(["app/(site)/api/healthz/route.ts", "pages/api/status.ts", "src/app/api/users/route.ts"]), ["/api/status", "/api/healthz"]);
  });

  test("#2 #5 an address that redirects to a login host is protected; «Comprobar ahora» shows status and time per item, only GETs, nothing stored", async () => {
    const { checkEnv, isLoginRedirect } = await import("../src/camino/check.js");
    const calls: { url: string; method?: string; redirect?: string; headers?: Json }[] = [];
    let t = 1000;
    const fetch = async (url: string, init?: Json) => {
      calls.push({ url, method: init?.method, redirect: init?.redirect, headers: init?.headers });
      t += 40;
      if (url === "https://tienda-team.vercel.app/") return { status: 302, headers: { get: (n: string) => (n === "location" ? "https://vercel.com/sso-api?url=x&nonce=y" : null) }, json: async () => ({}) };
      if (url.endsWith("/api/health")) return { status: 200, headers: { get: () => null }, json: async () => ({}) };
      return { status: 404, headers: { get: () => null }, json: async () => ({}) };
    };
    const env = { ...vercelProd("build"), url: "https://tienda-team.vercel.app/", health: { url: "/api/health", pages: ["/precios"] } };
    const out = await checkEnv(env, fetch as never, "https://tienda.vercel.app", () => t);
    assert.deepEqual(out.items.map((i) => [i.what, i.status, i.result]), [["url", 302, "protected"], ["health", 200, "ok"], ["page", 404, "error"]]);
    assert.ok(out.items.every((i) => typeof i.ms === "number"));
    assert.equal(out.items[0]!.location, "https://vercel.com/sso-api", "no query string kept");
    assert.equal(out.suggestion, "https://tienda.vercel.app");
    assert.ok(calls.every((c) => c.method === "GET" && c.redirect === "manual" && !c.headers?.Cookie && !c.headers?.Authorization));
    assert.equal(isLoginRedirect("/login?next=/", "https://x.example.com"), true);
    assert.equal(isLoginRedirect("https://www.example.com/", "https://example.com"), false);
    // Through the route: the stored environment, nothing written.
    const before = await version();
    const read = await caminoRead(db, SLUG);
    await applyChanges(db, SLUG, { version: before, changes: [{ kind: "config", label: "x", patch: { envs: [...read.config.envs.filter((x) => x.id !== env.id), env] } } as never] });
    const saved = { ...caminoDeps };
    Object.assign(caminoDeps, { fetch });
    try {
      const v = await version();
      const res = await post(`/projects/${SLUG}/camino/check`, { env: env.id });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Json;
      assert.deepEqual(body.items.map((i: Json) => i.result), ["protected", "ok", "error"]);
      assert.equal(await version(), v, "nothing is written");
    } finally {
      Object.assign(caminoDeps, saved);
    }
  });

  test("#3 #4 a path can be typed; pages that need a session are marked and production does not offer them", () => {
    assert.ok(E.isPath("/precios"));
    assert.ok(!E.isPath("precios") && !E.isPath("/a b"));
    const r = { settings: { capture_pages: ["/", "/panel", "/login"], capture_session_pages: ["/panel"] } } as never;
    const copy = E.newEnv([], "permanente", "Copia", "sandbox");
    assert.deepEqual(E.pageChoices(copy, r).map((c) => [c.path, c.session, c.offered]), [["/", false, true], ["/panel", true, true], ["/login", false, true]]);
    const prod = { ...vercelProd("build"), health: { url: null, pages: ["/precios"] } };
    assert.deepEqual(E.pageChoices(prod, r).map((c) => [c.path, c.session, c.offered]), [["/", false, true], ["/panel", true, false], ["/login", false, true], ["/precios", false, true]]);
  });
});

describe("PLA-I79-8: the variables the code reads", () => {
  const REPO_FILES = {
    "package.json": JSON.stringify({ scripts: { build: "next build" } }),
    ".env.example": "DATABASE_URL=\nE2E_EMAIL=\nNODE_ENV=development\nSENTRY_DSN=\n",
    "src/lib/env.ts": "export const db = process.env.DATABASE_URL; export const s = process.env.AUTH_SECRET;",
    "src/lib/push.ts": "const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;",
    "src/lib/sentry.ts": "if (process.env.SENTRY_DSN) init({ dsn: process.env.SENTRY_DSN }); const env = process.env.NODE_ENV;",
    "src/lib/flags.ts": "export const on = process.env.FLAG_NEW ?? 'off';",
    "e2e/login.spec.ts": "const u = process.env.E2E_EMAIL; const base = process.env.PLAYWRIGHT_BASE_URL;",
  };
  test("#1 #2 names read in the code appear without .env.example; test-only, platform and optional names never read «falta»", async () => {
    const g = fakeGh(REPO_FILES);
    const facts = await RF.readRepoFacts(g.api, "acme/tienda", "main", g.sha, new Date());
    assert.ok(facts.ok);
    const env = vercelProd("build");
    const rows = E.varsTable(env, { discovery: { repo: { main: facts } } } as never, ["DATABASE_URL"]);
    const by = Object.fromEntries(rows.map((x) => [x.name, [x.kind, x.present]]));
    assert.deepEqual(by, {
      AUTH_SECRET: ["needed", false],
      DATABASE_URL: ["needed", true],
      E2E_EMAIL: ["test", false],
      FLAG_NEW: ["optional", false],
      NODE_ENV: ["platform", false],
      PLAYWRIGHT_BASE_URL: ["test", false],
      SENTRY_DSN: ["optional", false],
      VAPID_PRIVATE_KEY: ["needed", false],
      VAPID_PUBLIC_KEY: ["needed", false],
    });
    // Only needed names can be «falta».
    assert.deepEqual(rows.filter((x) => x.kind === "needed" && x.present === false).map((x) => x.name), ["AUTH_SECRET", "VAPID_PRIVATE_KEY", "VAPID_PUBLIC_KEY"]);
    // A second read of a branch that moved re-reads only the files that changed.
    const g2 = fakeGh({ ...REPO_FILES, "src/lib/new.ts": "process.env.NEW_ONE" }, "f".repeat(40));
    const tree = Object.keys({ ...REPO_FILES, "src/lib/new.ts": "" }).map((p) => ({ path: p, size: 10, sha: p === "src/lib/new.ts" ? "blob-new" : `blob-${p}` }));
    const reads: string[] = [];
    const prevFacts = await RF.factsFrom("main", "x", tree.filter((t) => t.path !== "src/lib/new.ts"), async (p) => (reads.push(p), (REPO_FILES as Record<string, string>)[p] ?? null), new Date());
    reads.length = 0;
    await RF.factsFrom("main", "y", tree, async (p) => (reads.push(p), ({ ...REPO_FILES, "src/lib/new.ts": "process.env.NEW_ONE" } as Record<string, string>)[p] ?? null), new Date(), prevFacts);
    assert.ok(reads.includes("src/lib/new.ts") && !reads.includes("src/lib/env.ts"), JSON.stringify(reads));
    void g2;
  });

  test("#3 #4 with Vercel connected the comparison runs (the poller's project when the environment names none); no value is read or shown", async () => {
    const { varsFor } = await import("../src/camino/envs.js");
    const keys = await import("../src/camino/keys.js");
    const store = new keys.MemoryCaminoKeyStore();
    keys.useCaminoKeyStore(store);
    await store.set(SLUG, "vercel", "vcp_test_key_123456");
    try {
      const urls: string[] = [];
      const fetch = async (url: string) => (urls.push(url), ok({ envs: [{ key: "DATABASE_URL", value: "postgres://secret@x/y", target: ["production"] }, { key: "AUTH_SECRET", value: "shh-secret", target: ["production"] }] }));
      const p = await findProject(db, SLUG);
      const out = await varsFor(p, "vercel", fetch as never, "prj_poller", "production");
      assert.deepEqual(out, { names: ["DATABASE_URL", "AUTH_SECRET"], connected: true });
      assert.ok(urls.every((u) => !u.includes("decrypt")), "decrypted values are never asked for");
      assert.ok(!JSON.stringify(out).includes("secret"));
      const res = await post(`/projects/${SLUG}/camino/providers/vercel/vars`, { project: "prj_poller", target: "production" });
      void res;
    } finally {
      keys.useCaminoKeyStore(null);
    }
    // The screen asks Vercel with the poller's project id when the environment has no project picked.
    const src = FS.readFileSync(new URL("../ui/src/components/corriente/camino-entornos.tsx", import.meta.url), "utf8");
    assert.match(src, /e\.server\.project \?\? r\.settings\.vercel_config\?\.project_id/);
  });
});

describe("PLA-I79-9: a copy before migrating that exists", () => {
  test("#1 the page shows the provider's restore window and whether it is free", () => {
    const w = E.entornosWords("es");
    assert.equal(E.rollbackOf("neon", "es")!.window, "Plan gratis: 6 horas");
    assert.equal(w.provHistory("Plan gratis: 6 horas", true), "Historia del servicio: Plan gratis: 6 horas · gratis");
    assert.match(w.provHistory("Según el plan", false), /de pago$/);
  });

  test("#2 #3 the dump lands in the project's folder, credentials only in the child's environment; old copies are pruned", async () => {
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { dumpBeforeRelease, runDump, pruneDumps, wantsDump, DUMP_KEEP } = await import("../src/camino/backup.js");
    const { localServers } = await import("../src/camino/local-db.js");
    const dir = FS.mkdtempSync(path.join(tmpdir(), "plania-i79-9-"));
    const prevDir = process.env.PLANIA_BACKUP_DIR;
    process.env.PLANIA_BACKUP_DIR = dir;
    try {
      const env = { ...vercelProd("build"), database: { ...vercelProd("build").database, provider: "local_postgres" as const, name: PRODUCT_DB, backup: "dump" as const } };
      assert.equal(wantsDump(env as never), true);
      assert.equal(wantsDump({ ...env, assumed: [], database: { ...env.database, backup: "ninguna" } } as never), false);
      const seen: { url: string; file: string }[] = [];
      const p = await findProject(db, SLUG);
      const out = await dumpBeforeRelease(p, env as never, { servers: localServers(PRODUCT_URL, null), fetch: (async () => ok({})) as never, now: new Date(2026, 11, 1, 12, 5), run: async (_bin, url, file) => (seen.push({ url, file }), FS.writeFileSync(file, "PGDMP")) });
      assert.ok(out.ok);
      assert.equal(out.path, path.join(dir, SLUG, "produccion-20261201-1205-antes-de-publicar.dump"));
      assert.equal(out.bytes, 5);
      assert.equal(new URL(seen[0]!.url).pathname, `/${PRODUCT_DB}`);
      // Old copies: the newest 5 stay, nothing older than 30 days.
      for (let i = 0; i < 7; i++) FS.writeFileSync(path.join(dir, SLUG, `produccion-2026110${i}-0000-antes-de-publicar.dump`), "x");
      FS.writeFileSync(path.join(dir, SLUG, "mine.txt"), "kept: not Plania's");
      const pr = await pruneDumps(path.join(dir, SLUG), new Date());
      assert.equal(pr.kept, DUMP_KEEP);
      assert.ok(FS.existsSync(path.join(dir, SLUG, "mine.txt")));
      // The real runner never puts the URL on the command line.
      if (process.platform !== "win32") {
        const bin = path.join(dir, "fake-pg_dump");
        FS.writeFileSync(bin, `#!/bin/sh\necho "$@" > "${dir}/argv"\necho "$PGHOST $PGPORT $PGUSER $PGDATABASE" > "${dir}/pgenv"\nwhile [ $# -gt 0 ]; do if [ "$1" = "--file" ]; then shift; echo x > "$1"; fi; shift; done\n`);
        FS.chmodSync(bin, 0o755);
        await runDump(bin, "postgres://app:s3cret@localhost:5433/tienda", path.join(dir, "out.dump")); // gitleaks:allow (fake fixture)
        const argv = FS.readFileSync(path.join(dir, "argv"), "utf8");
        assert.ok(!argv.includes("s3cret") && !argv.includes("postgres://"), argv);
        assert.equal(FS.readFileSync(path.join(dir, "pgenv"), "utf8").trim(), "localhost 5433 app tienda");
      }
      const w = E.entornosWords("es");
      assert.match(w.dumpWhere("~/plania-backups/tienda"), /pg_dump de producción en ~\/plania-backups\/tienda/);
      assert.match(w.dumpKeep, /últimas 5 copias y ninguna de más de 30 días/);
      assert.match(w.dumpDelete("~/plania-backups/tienda"), /borra la carpeta/);
      assert.match(w.dumpPrivacy, /datos reales/);
    } finally {
      if (prevDir === undefined) delete process.env.PLANIA_BACKUP_DIR;
      else process.env.PLANIA_BACKUP_DIR = prevDir;
    }
  });

  test("#5 a release that adds no migration takes no copy", async () => {
    const { addsMigrations } = await import("../src/mcp/release-ship.js");
    assert.equal(addsMigrations({ migrations: [], migration_files: [] }), false);
    assert.equal(addsMigrations({ migrations: [], migration_files: ["drizzle/0009_x.sql"] }), true);
  });
});

describe("PLA-I79-10: a production that is not published yet", () => {
  const unpublished = () => {
    const b = E.newEnv([], "produccion", "Producción", "main");
    return { ...b, database: { ...b.database!, provider: "local_postgres" as const, migrate_when: "mano" as const, sql_review: false } };
  };
  test("#1 #3 a production with no server reads «Aún no publicada», and Resumen raises no production warning for it", async () => {
    const e = unpublished();
    assert.equal(E.notLiveYet(e), true);
    assert.equal(E.notLiveYet({ ...e, server: { provider: "vercel", project: null, note: null } }), false);
    assert.equal(E.notLiveYet(e, [{ env: "prod", commit: "abc1234", deployed_at: null }]), false, "a deploy record means it is published");
    const r = await readWith([e]);
    const F = C.findings(r, new Date(), "es");
    assert.deepEqual(F.filter((f) => f.sec === `env:${e.id}`).map((f) => f.id), []);
    assert.equal(F.find((f) => f.id === "prod-unset"), undefined);
    const S = C.sections(r, F, "es");
    assert.deepEqual(S.envs.map((x) => [x.sub, x.dot]), [["Aún no publicada", "off"]]);
  });

  test("#2 #4 the page shows only «elige dónde vivirá»; picking a server shows the full page", () => {
    const src = FS.readFileSync(new URL("../ui/src/components/corriente/camino-entornos.tsx", import.meta.url), "utf8");
    const early = src.slice(src.indexOf("if (notLiveYet(e, r.plania.envs))"), src.indexOf("return (\n    <Ed id={`env-${e.id}`} title={e.name} lead={`${w.leadKind"));
    assert.ok(early.includes("w.notLivePick") && early.includes('data-servidor'), "the server picker");
    for (const hidden of ["w.db", "w.backup", "sqlReview", "approve", "Recom", "Migraciones"]) assert.ok(!early.includes(hidden), hidden);
    // Picking a server makes it a normal production environment.
    const e = unpublished();
    const picked = E.touch(e, { ...e, server: { provider: "vercel", project: null, note: null } });
    assert.equal(E.notLiveYet(picked), false);
    assert.equal(E.entornosWords("es").notLive, "Aún no publicada");
  });
});

describe("PLA-I79-11: the environment's card and the path at a glance", () => {
  test("#1 #3 one row per question with a verdict and its evidence; «Corregir» lists every write before staging", async () => {
    const g = fakeGh(BUILD_SCRIPT_REPO);
    const facts = await RF.readRepoFacts(g.api, "acme/tienda", "main", g.sha, new Date());
    const prod = { ...vercelProd("mano"), url: "https://tienda.example.com", record: "prod" };
    const r = await readWith([prod], facts);
    const rows = FI.fichaRows(prod, r, new Date(), "es");
    const by = Object.fromEntries(rows.map((x) => [x.key, x]));
    assert.deepEqual(rows.map((x) => x.key), ["corre", "donde", "datos", "migra", "migraciones", "abre", "antes"]);
    assert.equal(by.migra!.verdict, "revisar");
    assert.match(by.migra!.evidence, /scripts\/vercel-build\.mjs migra «En la construcción»/);
    assert.equal(by.abre!.verdict, "falta");
    assert.match(by.abre!.evidence, /El código sirve \/api\/health/);
    assert.equal(by.datos!.verdict, "supuesto", "«Sin confirmar» is never a fact");
    assert.equal(by.antes!.verdict, "activo");
    const fix = FI.fichaFix(prod, rows, "es");
    assert.deepEqual(fix.lines, ["Producción: cuándo se migra pasa de A mano a En la construcción", "Producción: la dirección de salud pasa de nada a /api/health"]);
    assert.equal(fix.next.database!.migrate_when, "build");
    assert.equal(fix.next.health.url, "/api/health");
    assert.ok(!fix.next.assumed!.includes("when"), "a fix the owner staged is theirs");
  });

  test("#2 Modo experto still opens the editor: the card shows only while it is closed", () => {
    const src = FS.readFileSync(new URL("../ui/src/components/corriente/camino-entornos.tsx", import.meta.url), "utf8");
    assert.match(src, /\{expert !== true && <Ficha /);
    assert.match(src, /<Experto id=\{`env-\$\{e\.id\}`\} open=\{expert\} onToggle=\{setExpert\}>/);
  });

  test("#4 the path runs branch → environment → branch → production, with the open items failing first", async () => {
    const copy = { ...E.newEnv([], "permanente", "Copia de prueba", "sandbox"), id: "copia", server: { provider: "mac_service" as const, project: null, note: null }, database: { ...E.newEnv([], "permanente", "C", "sandbox").database!, provider: "local_postgres" as const, name: "tienda", port: 5433 } };
    const prod = { ...vercelProd("mano"), url: "https://tienda.example.com/", record: "prod" };
    const r = await readWith([copy, prod]);
    const F = C.findings(r, new Date(), "es");
    const nodes = FI.envPath(r, F, "es");
    assert.deepEqual(nodes.map((n) => (n.kind === "branch" ? `[${n.name}]` : n.name)), ["[sandbox]", "Copia de prueba", "[main]", "Producción"]);
    const p = nodes.find((n) => n.kind === "env" && n.id === prod.id) as Json;
    assert.equal(p.where, "Vercel · tienda.example.com");
    assert.equal((nodes.find((n) => n.kind === "env" && n.id === "copia") as Json).db, "Postgres local :5433/tienda");
    const open = FI.envOpen(F);
    assert.ok(open.length > 0);
    for (let i = 1; i < open.length; i++) assert.ok(C.SEV_ORDER[open[i - 1]!.sev] <= C.SEV_ORDER[open[i]!.sev], "failing first");
  });

  test("#5 phone width: the rows fold to one column and the path scrolls instead of overflowing", () => {
    const css = FS.readFileSync(new URL("../ui/src/camino.css", import.meta.url), "utf8");
    assert.match(css, /@media \(max-width: 640px\) \{\s*\.cam-ficha-row \{ grid-template-columns: minmax\(0, 1fr\) auto; \}/);
    assert.match(css, /\.cam-path-nodes \{[^}]*overflow-x: auto/);
  });
});

describe("PLA-I79-12: «+ Agregar entorno» proposes from the repo", () => {
  const withRepo = async (files: Record<string, string>, integ: string | null) => {
    const g = fakeGh(files);
    const facts = await RF.readRepoFacts(g.api, "acme/tienda", "main", g.sha, new Date());
    const read = await caminoRead(db, SLUG);
    return {
      ...read,
      settings: { ...read.settings, repo: "acme/tienda" },
      discovery: { checked_at: "", took_ms: 0, github: { ok: true, branches: [{ name: "main", sha: g.sha, protected: true }, ...(integ ? [{ name: integ, sha: "1".repeat(40), protected: false }] : [])], rules: { list: [] }, repo: { default_branch: "main" } }, mac: { folder: null, postgres: null, env_example: null, scripts: null, folders: null, migrations: null }, repo: { main: facts } },
      config: { ...read.config, envs: [], branches: { published: "main", integration: integ, work_pattern: "plania/<clave>" } },
    } as never;
  };
  test("#1 #2 #4 a project with vercel.json gets a production proposal with its evidence, and it is saved in Plania only", async () => {
    const r = await withRepo(BUILD_SCRIPT_REPO, "sandbox");
    const P = FI.proposals(r, [], { vercel: [{ name: "tienda", url: "https://tienda.vercel.app" }], neon: [{ name: "tienda" }] }, "es");
    assert.deepEqual(P.map((p) => p.title), ["Producción en Vercel desde main", "Copia de prueba en esta Mac desde sandbox"]);
    const prod = P[0]!;
    assert.deepEqual(prod.evidence, ["vercel.json en main", "tienda.vercel.app es la dirección del proyecto en el servicio", "Neon «tienda» · 2 migraciones en el código", "Migra en la construcción: scripts/vercel-build.mjs"]);
    assert.equal(prod.env.server.provider, "vercel");
    assert.equal(prod.env.url, "https://tienda.vercel.app");
    assert.deepEqual([prod.env.database!.provider, prod.env.database!.name, prod.env.database!.migrate_when], ["neon", "tienda", "build"]);
    assert.equal(prod.env.health.url, "/api/health");
    assert.ok(!prod.env.assumed!.includes("when"), "what the evidence names is not a guess");
    assert.equal(FI.proposeWords("es").onlyPlania, "Se guarda solo en Plania. No cambia GitHub, Vercel ni la base.");
    // Already covered: no second production.
    assert.equal(FI.proposals(r, [prod.env], {}, "es").filter((p) => p.env.kind === "produccion").length, 0);
  });

  test("#3 #4 a project without vercel.json proposes no production, and a blank environment can still be added", async () => {
    const r = await withRepo({ "package.json": JSON.stringify({ scripts: { build: "vite build" } }) }, null);
    assert.deepEqual(FI.proposals(r, [], {}, "es"), []);
    const src = FS.readFileSync(new URL("../ui/src/components/corriente/camino-entornos.tsx", import.meta.url), "utf8");
    assert.match(src, /add\(newEnv\(envsOf\(r, cambios\), kind, name\.trim\(\)/, "the blank form still adds");
    assert.match(src, /data-campo="nuevo-entorno"/);
  });
});

function await_fs() {
  // node:fs, loaded at module level for the describe body.
  return FS;
}

void effectiveConfig;

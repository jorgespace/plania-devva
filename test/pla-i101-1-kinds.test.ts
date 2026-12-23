// PLA-I101-1: «siempre te pregunta» reads the diff, not a migration tool's bookkeeping files or the ticket's words.
// Seen: two add-only migration steps held for Drizzle's meta/*.json, one step held as «Toca pagos» for «tarjeta»
// (a game card). Pure, no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, type ChangeFacts } from "../src/asking/kinds.js";
import { addedLines } from "../src/asking/facts.js";
import { riesgoOf } from "../src/api/riesgo.js";

const facts = (patch: Partial<ChangeFacts> = {}): ChangeFacts => ({ workType: "code", cambio: "se_ve", title: "Categoría nueva", scope: "Una categoría más.", files: ["src/components/Setup.tsx"], ...patch });
const additive = (f: string) => (f.endsWith("0050_grupo.sql") ? 'CREATE TABLE "GrupoActor" ("id" integer PRIMARY KEY);' : f.endsWith("0049_budget.sql") ? 'ALTER TABLE "Catalog" ADD COLUMN IF NOT EXISTS "budgetUsd" bigint;' : null);

test("I101-1 #1: an add-only .sql with Drizzle's snapshot and journal is not deleting data", () => {
  for (const sql of ["drizzle/0050_grupo.sql", "drizzle/0049_budget.sql"]) {
    const n = sql.match(/\d{4}/)![0];
    const c = classify(facts({ files: [sql, `drizzle/meta/${n}_snapshot.json`, "drizzle/meta/_journal.json", "src/db/schema.ts"], sqlText: additive }));
    assert.deepEqual(c.fixed, [], sql);
  }
  assert.deepEqual(classify(facts({ files: ["prisma/migrations/migration_lock.toml", "prisma/migrations/20261210/migration.sql"], sqlText: () => "create table x (id int);" })).fixed, []);
  assert.deepEqual(classify(facts({ files: ["drizzle/**", "drizzle/meta/**"] })).fixed, [], "a glob from declared areas is not a migration");
});

test("I101-1 #1: a migration written as code, and a destructive .sql, still are", () => {
  assert.deepEqual(classify(facts({ files: ["db/migrate/20261210_move.rb"] })).fixed, ["deleting_data"]);
  assert.deepEqual(classify(facts({ files: ["prisma/migrations/2026/migration.ts"] })).fixed, ["deleting_data"]);
  assert.deepEqual(classify(facts({ files: ["drizzle/0051_x.sql", "drizzle/meta/0051_snapshot.json"], sqlText: () => 'ALTER TABLE "Catalog" DROP COLUMN "old";' })).fixed, ["deleting_data"]);
  assert.deepEqual(classify(facts({ files: ["drizzle/0051_x.sql"], sqlText: () => null })).fixed, ["deleting_data"], "unread SQL is never waved through");
});

test("I101-1 #2: with the diff read, words in the ticket flag nothing; with the files unknown they still do", () => {
  const cases = [
    { title: "Categoría «Año de estreno»", scope: "El año no se muestra en la tarjeta escondida." },
    { title: "Aviso push", scope: "A cada persona que tenga una suscripción a los avisos." },
    { title: "Retiro del motor", scope: "Remove the session engine (dials, bets)." },
    { title: "Cuatro arreglos", scope: "Found after release #323." },
  ];
  for (const w of cases) {
    assert.deepEqual(classify(facts(w)).fixed, [], w.scope);
  }
  assert.deepEqual(classify(facts({ ...cases[1], files: null })).fixed, ["payments"], "files unknown: words still count");
  assert.deepEqual(classify(facts({ ...cases[2], files: null })).fixed, ["sign_in"]);
  assert.deepEqual(classify(facts({ ...cases[3], files: null })).fixed, ["releases"]);
  assert.deepEqual(classify(facts({ ...cases[0], files: null })).fixed, [], "«tarjeta» alone is a UI card, not money");
  assert.deepEqual(classify(facts({ title: "Pagar con tarjeta de crédito", files: null })).fixed, ["payments"]);
  assert.deepEqual(classify(facts({ title: "Guardar la tarjeta de débito", scope: "", files: null })).fixed, ["payments"]);
});

const added = (file: string, ...lines: string[]) => new Map([[file, lines]]);

test("I101-1 #3: added code that deletes rows is deleting data, with the file named", () => {
  const cases: [string, string][] = [
    ["src/jobs/limpia.ts", "  await prisma.reserva.deleteMany({ where: { vencida: true } });"],
    ["src/lib/catalog.ts", "  await db.delete(catalog).where(eq(catalog.id, id));"],
    ["src/lib/raw.ts", '  await pool.query("DELETE FROM reviews WHERE old");'],
    ["src/lib/raw2.ts", "  await sql`TRUNCATE TABLE sessions_cache`;"],
    ["src/lib/prisma.ts", "  await prisma.user.delete({ where: { id } });"],
    ["src/lib/seq.ts", "  await Booking.destroy({ where: { expired: true } });"],
    ["src/lib/up.ts", '  await pool.query("UPDATE users SET plan = \'free\'");'],
  ];
  for (const [file, line] of cases) {
    const c = classify(facts({ files: [file], added: added(file, line) }));
    assert.deepEqual(c.fixed, ["deleting_data"], line);
    assert.ok(c.reasons.includes(`deleting_data:code:${file}`), c.reasons.join());
  }
});

test("I101-1 #3: Map/Set/params deletes, comments and tests do not", () => {
  const lines = ["  seen.delete(key);", "  params.delete('page');", "  cache.delete(id);", "  // db.delete(old) used to run here", "  list.update(items)"];
  assert.deepEqual(classify(facts({ files: ["src/lib/a.ts"], added: added("src/lib/a.ts", ...lines) })).fixed, []);
  assert.deepEqual(classify(facts({ files: ["src/lib/a.test.ts"], added: added("src/lib/a.test.ts", "await db.delete(users);", "DELETE FROM x") })).fixed, [], "tests clean up");
  assert.deepEqual(classify(facts({ files: ["test/helpers.ts"], added: added("test/helpers.ts", "await prisma.user.deleteMany();") })).fixed, []);
});

test("I101-1: addedLines reads a no-context diff: new files, a «+++» inside a hunk, deleted files", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 1..2 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,0 +2 @@",
    "+await db.delete(t);",
    "++++ not a header",
    "diff --git a/old.ts b/old.ts",
    "deleted file mode 100644",
    "--- a/old.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-gone",
  ].join("\n");
  const m = addedLines(diff);
  assert.deepEqual([...m.keys()], ["src/a.ts"]);
  assert.deepEqual(m.get("src/a.ts"), ["await db.delete(t);", "+++ not a header"]);
});

test("I101-1: the module risk uses the same file rules", async () => {
  const read = async () => "create table x (id int);";
  assert.equal(await riesgoOf(["drizzle/0050_grupo.sql", "drizzle/meta/0050_snapshot.json"], read), null);
  assert.match((await riesgoOf(["src/components/LoginButton.tsx"], read))!.reason, /acceso/, "camelCase split, as in kinds");
  assert.match((await riesgoOf(["src/billing/invoice.ts"], read))!.reason, /pagos/);
});

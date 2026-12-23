// PLA-352: a raw `delete from` that removes one row of the signed-in owner, pinned by its id and its owner column, is
// not «deleting data»: undoing a «save for later» toggle removed the empty row the toggle made, and the step was held
// for the owner under «Al final». Everything broader still counts, and the hold quotes the line that made it.
// Pure, plus real git in a temp folder for the diff; no database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { classify } = await import("../src/asking/kinds.js");
const { deliveryAdded, deliveryFiles } = await import("../src/asking/facts.js");
const { effectiveLevel } = await import("../src/asking/levels.js");
const { alwaysAsksLine } = await import("../src/api/auto-accept.js");
const { defaultGit } = await import("../src/runner/worktree.js");

const FILE = "src/components/shelf/ShelfButton.tsx";
const facts = (file: string, lines: string[]) => ({ workType: "code", cambio: "se_ve", title: "Guardar para después", scope: "Un botón que guarda y se deshace.", files: [file], added: new Map([[file, lines]]) });
const fixedOf = (lines: string[], file = FILE) => classify(facts(file, lines)).fixed;

// The shape seen: a template literal opened on the line above, the where across lines, subqueries in parentheses.
const CLEANUP = [
  "const dropIfEmpty = (userId: string, itemId: string) =>",
  "  db.execute(sql`",
  '    delete from "Item" t',
  "    where t.id = ${itemId}",
  '      and t."userId" = ${userId}',
  '      and t."seenAt" is null',
  "      and (t.note is null or btrim(t.note) = '')",
  "      and not exists (",
  '        select 1 from "ListRow" li join "List" l on l.id = li."listId"',
  '        where li."itemId" = t."itemId" and l."userId" = t."userId"',
  "      )",
  "  `);",
];

test("PLA-352 #1: a delete pinned to one row by id and owner is not deleting data", () => {
  assert.deepEqual(fixedOf(CLEANUP), []);
  assert.deepEqual(fixedOf(['  await pool.query("DELETE FROM saved WHERE id = $1 AND user_id = $2", [id, uid]);']), [], "positional, one line");
  assert.deepEqual(fixedOf(["  await knex.raw('delete from saved where saved.id = :id and saved.owner_id = :owner', { id, owner });"]), [], "named");
  assert.deepEqual(fixedOf(["  await sql`delete from saved where user_id = ${uid} and id = ${id}`;"]), [], "either order");
});

test("PLA-352 #2: deletes that are not pinned to one owned row still hold, and so do the other kinds", () => {
  const holds: [string, string[]][] = [
    ["no where", ["  await sql`delete from saved`;"]],
    ["a broad where", ["  await sql`delete from saved where created_at < now() - interval '30 days'`;"]],
    ["by owner only", ["  await sql`delete from saved where user_id = ${uid}`;"]],
    ["an or", ["  await sql`delete from saved where id = ${id} and user_id = ${uid} or archived`;"]],
    ["pinned to a column, not a value", ['  await sql`delete from saved where id = other.id and user_id = other."userId"`;']],
    ["the pin only inside a subquery", ["  await sql`delete from saved s where exists (select 1 from x where x.id = ${id} and x.user_id = ${uid})`;"]],
    ["deleteMany", ["  await prisma.saved.deleteMany({ where: { id, userId } });"]],
    ["truncate", ["  await sql`TRUNCATE TABLE saved`;"]],
    ["drop table", ['  await pool.query("DROP TABLE saved");']],
    ["update set", ['  await pool.query("UPDATE saved SET note = \'\' WHERE id = $1 AND user_id = $2");']],
  ];
  for (const [why, lines] of holds) assert.deepEqual(fixedOf(lines), ["deleting_data"], why);
  // A second, broad delete in the same file holds it even after a pinned one.
  assert.deepEqual(fixedOf([...CLEANUP, "  await sql`delete from saved where stale`;"]), ["deleting_data"]);
});

test("PLA-352 #3: pinned by id but not by an owner column still holds", () => {
  assert.deepEqual(fixedOf(['  await pool.query("DELETE FROM saved WHERE id = $1");']), ["deleting_data"]);
  assert.deepEqual(fixedOf(["  await sql`delete from saved where id = ${id} and kind = ${kind}`;"]), ["deleting_data"]);
});

test("PLA-352 #4: the hold quotes the line that made it, after the file", () => {
  const c = classify(facts("src/jobs/clean.ts", ["  const n = 1;", "  await sql`delete from saved where stale`;"]));
  assert.deepEqual(c.fixed, ["deleting_data"]);
  assert.equal(c.matched?.deleting_data, "await sql`delete from saved where stale`;");
  assert.match(alwaysAsksLine(c), /Toca datos guardados: siempre te pregunta, la decides tú\. Por src\/jobs\/clean\.ts \(«await sql`delete from saved where stale`;»\)\./);
  // A file reason is not quoted.
  assert.doesNotMatch(alwaysAsksLine(classify({ ...facts("src/lib/purge.ts", []), added: null })), /«/);
});

test("PLA-352 #1: read from a real diff, the cleanup step is no fixed kind and «Al final» stands", async () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "plania-pla352-"));
  after(() => rmSync(scratch, { recursive: true, force: true }));
  const run = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" }).trim();
  const origin = path.join(scratch, "origin");
  const repo = path.join(scratch, "repo");
  mkdirSync(origin);
  run(origin, "init", "-q", "-b", "sandbox");
  writeFileSync(path.join(origin, "README.md"), "x\n");
  run(origin, "add", ".");
  run(origin, "commit", "-qm", "base");
  run(scratch, "clone", "-q", origin, repo);
  run(repo, "checkout", "-q", "-b", "step");
  mkdirSync(path.join(repo, path.dirname(FILE)), { recursive: true });
  writeFileSync(path.join(repo, FILE), ['import { sql } from "drizzle-orm";', ...CLEANUP, ""].join("\n"));
  run(repo, "add", ".");
  run(repo, "commit", "-qm", "step");
  run(repo, "push", "-q", "origin", "step");
  const files = await deliveryFiles(defaultGit, repo, "sandbox", "step");
  const added = await deliveryAdded(defaultGit, repo, "sandbox", "step");
  const c = classify({ workType: "code", cambio: "se_ve", title: "Guardar para después", scope: "s", files, added });
  assert.deepEqual(c.fixed, []);
  assert.equal(effectiveLevel({ asking: { levels: { screen: "at_end" } } }, c).level, "at_end", "the product owner approves it");
});

// PLA-359: a delivery held as one of the four fixed kinds asks the owner a plain question about the app (the builder's
// words from finish, or the kind's sentence), never the rule and the code line that fired; the code sits behind «Ver el
// código». Deleting rows of a table the same change creates is not deleting saved data. Seen on FIL-I82-1: saving a
// Filmia list replaced its titles on a brand-new table, and the box read «toca datos guardados … («await
// db.delete(filmiaListItems)…»)». The repo is a throwaway git repo with a bare origin; the database is the test one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, sqlDb, type TestDb } from "./helpers.js";

useTestEnv();
const { classify, createdTables } = await import("../src/asking/kinds.js");
const { codeIn, ownerAsk, builderQuestionOf, OWNER_QUESTION_WORDS } = await import("../src/asking/owner-question.js");
const { makeDb } = await import("../src/db/client.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { tasks } = await import("../src/db/schema.js");
const { eq } = await import("drizzle-orm");
const { say } = await import("../src/words.js");
const { paradaOf } = (await import(new URL("../ui/src/lib/parada.ts", import.meta.url).href)) as Record<string, any>;

// FIL-I82-1's diff, cut down: the migration creates the table, the schema names it, the store replaces its rows.
const MIGRATION = ["CREATE TABLE \"filmia_list_items\" (", "\t\"list_id\" text NOT NULL,", "\t\"catalog_id\" text NOT NULL", ");"];
const SCHEMA = ['export const filmiaListItems = pgTable("filmia_list_items", {', '  listId: text("list_id").notNull(),', "});"];
const STORE = ["  await db.delete(filmiaListItems).where(eq(filmiaListItems.listId, input.id));", "  await db.insert(filmiaListItems).values(rows);"];
const facts = (added: Array<[string, string[]]>) => ({ workType: "code", cambio: "se_comporta", title: "Base de las listas de Filmia", scope: "Listas armadas a mano.", files: added.map(([f]) => f), added: new Map(added), sqlText: () => MIGRATION.join("\n") });

describe("a table the change creates", () => {
  test("FIL-I82-1's shape: deleting rows of a table the same change creates is not deleting saved data", () => {
    const c = classify(facts([["drizzle/0052_listas_filmia.sql", MIGRATION], ["src/db/schema.ts", SCHEMA], ["src/lib/filmia-lists/store.ts", STORE]]));
    assert.deepEqual(c.fixed, []);
    assert.deepEqual([...createdTables(new Map([["drizzle/0052_listas_filmia.sql", MIGRATION], ["src/db/schema.ts", SCHEMA]]))].sort(), ["filmialistitems"]);
  });

  test("the same delete on a table that already exists still asks (FIL-I83-1's verJuntosCards)", () => {
    const c = classify(facts([["src/lib/ver-juntos/deck-store.ts", ["    await db.delete(verJuntosCards).where(and(eq(verJuntosCards.roomId, roomId), eq(verJuntosCards.round, 1)));"]]]));
    assert.deepEqual(c.fixed, ["deleting_data"]);
    // A schema line alone is not a new table (it may be one moved in the file): only an added CREATE TABLE counts.
    const moved = classify(facts([["src/db/schema.ts", SCHEMA], ["src/lib/filmia-lists/store.ts", STORE]]));
    assert.deepEqual(moved.fixed, ["deleting_data"]);
  });

  test("a delete on another table beside a new one, an update, and Prisma's and raw SQL's names", () => {
    const other = classify(facts([["drizzle/0052_listas_filmia.sql", MIGRATION], ["src/lib/x.ts", ["await db.delete(users).where(eq(users.id, id));"]]]));
    assert.deepEqual(other.fixed, ["deleting_data"]);
    const raw = classify(facts([["drizzle/0052_listas_filmia.sql", MIGRATION], ["src/lib/x.ts", ['await sql`delete from "filmia_list_items" where list_id = ${id}`;']]]));
    assert.deepEqual(raw.fixed, []);
    const prisma = classify(facts([["prisma/migrations/1/migration.sql", ['CREATE TABLE "FilmiaListItem" ("id" TEXT);']], ["src/lib/x.ts", ["await prisma.filmiaListItem.deleteMany({ where: { listId } });"]]]));
    assert.deepEqual(prisma.fixed, []);
  });
});

describe("the owner's question", () => {
  const detail = "Toca datos guardados: siempre te pregunta, la decides tú. Por src/lib/filmia-lists/store.ts («await db.delete(filmiaListItems).where(eq(filmiaListItems.listId, input.id));»).";
  const Q = { cambia: "Al guardar una lista de Filmia en /admin, sus películas se reemplazan por las que elijas.", si_falla: "Si algo falla a mitad de guardar, la lista puede quedar vacía; la vuelves a guardar y se arregla." };

  test("the builder's words lead; without them, the kind's sentence; the rule and code are only the detail", () => {
    const own = ownerAsk(["deleting_data"], detail, Q);
    assert.deepEqual(own, { pregunta: Q.cambia, si_falla: Q.si_falla, detalle: detail, propia: true });
    const generic = ownerAsk(["deleting_data"], detail, null);
    assert.equal(generic.pregunta, say(OWNER_QUESTION_WORDS).fallback.deleting_data);
    assert.equal(generic.si_falla, null);
    assert.doesNotMatch(generic.pregunta, /siempre te pregunta|db\.|\.ts/);
    assert.match(ownerAsk(["payments", "sign_in"], detail, null).pregunta, /cobra[\s\S]*entra|charges[\s\S]*get into/);
  });

  test("code in a sentence is caught; plain words with a route pass", () => {
    assert.deepEqual(codeIn(Q), []);
    assert.deepEqual(codeIn({ cambia: "Se llama a db.delete(filmiaListItems) al guardar.", si_falla: "Nada." }), ["cambia"]);
    assert.deepEqual(codeIn({ cambia: "Cambia src/lib/filmia-lists/store.ts.", si_falla: "Se borra con `truncate`." }), ["cambia", "si_falla"]);
  });

  test("the box: the wait, then the question and the worst case; the code and files behind a click; never «lo resuelve solo»", () => {
    const NOW = Date.parse("2026-12-11T02:00:00Z");
    const d = { state: null, at: "2026-12-11T01:55:00Z", checks: { ci: "pending" }, sola: { entra: false, motivo: detail, pregunta: { pregunta: Q.cambia, si_falla: Q.si_falla, detalle: detail } } };
    const v = paradaOf(d, NOW, "es");
    assert.equal(v.line, "Te espera desde hace 5 min.");
    assert.equal(v.question.text, Q.cambia);
    assert.equal(v.question.worst, Q.si_falla);
    assert.equal(v.question.detail, detail);
    assert.deepEqual(v.files, ["src/lib/filmia-lists/store.ts"]);
    assert.equal(v.selfClearing, false, "a fixed-kind hold waits for the owner whatever CI does");
    assert.doesNotMatch(`${v.line} ${v.question.text} ${v.question.worst}`, /db\.|siempre te pregunta|store\.ts/);
    // Without a question (any other hold) the box reads as before.
    assert.equal(paradaOf({ ...d, sola: { entra: false, motivo: "Las pruebas siguen corriendo." } }, NOW, "es").selfClearing, true);
  });
});

describe("finish and the question", () => {
  type Json = Record<string, any>;
  const A = { agent: "test-agent", session_id: "s-pla-359", machine: "ci" };
  const P = { project: "micasa" };
  const PR = "https://github.com/jorge/micasa/pull/9";
  const pass = () => ({ kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", check_ns: [1] });
  let client: Client;
  let raw: TestDb;
  let db: ReturnType<typeof makeDb>["db"];
  let closeDb: () => Promise<void>;
  const root = mkdtempSync(path.join(tmpdir(), "plania-359-"));
  const repo = path.join(root, "micasa");
  const origin = path.join(root, "origin.git");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString();
  const commitFile = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), body);
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", file);
  };
  const call = async (name: string, args: Json): Promise<Json> => {
    const r = (await client.callTool({ name, arguments: { actor: A, ...args } })) as { isError?: boolean; content: { text: string }[] };
    const data = JSON.parse(r.content[0]!.text);
    return r.isError ? { __error: data.error, ...data } : data;
  };
  const ticket = async (title: string, branch: string) => {
    const t = await call("create_task", { ...P, title, scope: "s", checks: [`${title} works`], status: "Ready" });
    await call("start", { ...P, key: t.key, workspace: { worktree_path: repo, branch } });
    return t.key as string;
  };

  before(async () => {
    process.env.PLANIA_PROJECTS_ROOT = root;
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", "--bare", "-b", "sandbox", origin]);
    git("init", "-q", "-b", "sandbox");
    git("remote", "add", "origin", origin);
    commitFile("README.md", "base\n");
    git("push", "-q", "origin", "sandbox");
    git("checkout", "-qb", "jl/borra");
    commitFile("src/lib/decks/store.ts", "export async function rebuild(db, roomId) {\n  await db.delete(deckCards).where(eq(deckCards.roomId, roomId));\n}\n");
    git("push", "-q", "origin", "jl/borra");
    git("checkout", "-q", "sandbox");
    raw = await resetTestDb();
    const made = makeDb();
    db = made.db;
    closeDb = made.close;
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(s);
    client = new Client({ name: "test", version: "0" });
    await client.connect(c);
  });

  after(async () => {
    await client.close();
    await closeDb();
    await raw.end();
    rmSync(root, { recursive: true, force: true });
  });

  test("a pregunta with code in it is refused, and nothing is written", async () => {
    const key = await ticket("Rehacer el mazo", "jl/borra");
    const r = await call("finish", { ...P, key, result: pass(), pr_url: PR, branch: "jl/borra", pregunta: { cambia: "Llama a db.delete(deckCards) al rehacer.", si_falla: "Se pierde el avance." } });
    assert.equal(r.__error, "OWNER_QUESTION_INVALID");
    assert.equal((await call("get_task", { ...P, key })).status, "In progress");
  });

  test("a fixed-kind delivery without a pregunta finishes with a warning; with one, it is recorded for the box", async () => {
    const key = await ticket("Rehacer el mazo otra vez", "jl/borra");
    const bare = await call("finish", { ...P, key, result: pass(), pr_url: PR, branch: "jl/borra" });
    assert.ok(!bare.__error, JSON.stringify(bare));
    assert.ok((bare.warnings ?? []).some((w: string) => /pregunta/.test(w)), JSON.stringify(bare.warnings));

    const key2 = await ticket("Rehacer el mazo con pregunta", "jl/borra");
    const q = { cambia: "Al volver a armar las tarjetas de una sala, se borran las de antes y se crean de nuevo.", si_falla: "Si alguien ya había deslizado, pierde ese avance." };
    const done = await call("finish", { ...P, key: key2, result: pass(), pr_url: PR, branch: "jl/borra", pregunta: q });
    assert.ok(!done.__error, JSON.stringify(done));
    assert.ok(!(done.warnings ?? []).some((w: string) => /pregunta/.test(w)));
    const [t] = await sqlDb().select().from(tasks).where(eq(tasks.key, key2));
    assert.deepEqual(await builderQuestionOf(db, t!.id), q);
  });
});

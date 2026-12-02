// PLA-I82-26 (guided test 4): the owner approved «toma la captura en una pantalla que exista» after El Probador refused
// a sample page that answered 404; a later run of the same seat repeated it. The approved lesson rides in the seat's
// run prompt, and El Probador refusing the same mistake again reports it on the lesson and in the note to the seat.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestStore, type TestStore, useTestEnv } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { lessonBlock, lessonsForRun } = await import("../src/runner/lessons.js");
const { lessonsBrokenBy, mistakeSignature, repeatsOf } = await import("../src/runner/lesson-watch.js");
const { PROBADOR_WORDS } = await import("../src/captures/probador.js");
const { say } = await import("../src/words.js");

let raw: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let projectId: string;
let seat: string;
let lessonId: string;
const LESSON = "Toma la captura en una pantalla que exista.";

before(async () => {
  raw = await resetTestStore();
  projectId = (await raw.fix((u) => u.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND" }))).id;
  seat = (await raw.fix((u) => u.insert("agents", { slug: "taller-tienda", name: "Taller", role: "taller", kind: "bot", projectId }))).id;
  // El Probador refused TND-1 for a page that answered 404; the owner's correction became a lesson, approved.
  lessonId = await raw.fix(async (u) => {
    const ago = (h: number) => new Date(u.now.getTime() - h * 3_600_000);
    await u.insert("events", {
      projectId,
      taskKey: "TND-1",
      type: "probador.returned",
      actor: { agent: "plania" } as never,
      payload: { error: "No salió ninguna foto de la entrega: /panel/novias respondió 404" },
      createdAt: ago(2),
    });
    const l = await u.insert("lessons", { projectId, agentId: seat, scope: "agent", role: "taller", text: LESSON, state: "active", proposedBy: "reflector", taskKey: "TND-1", approvedAt: ago(1), createdAt: ago(1) });
    return l.id;
  });
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
});

test("the approved lesson rides in the seat's run prompt", async () => {
  const a = await raw.get("agents", { id: seat });
  const carried = await lessonsForRun(db, a!);
  assert.deepEqual(carried.map((l) => l.text), [LESSON]);
  assert.match(lessonBlock(carried)!, /Lessons the owner approved for you[\s\S]*- Toma la captura en una pantalla que exista\./);
});

test("the same page answering 404 again is reported on the lesson and named in the note; another mistake is not", async () => {
  assert.equal(mistakeSignature("No salió ninguna foto: /panel/novias respondió 404"), "404 /panel/novias");
  assert.equal(mistakeSignature("x /panel/novias/0b5f3c1e-1111-2222-3333-444455556666 respondió 404"), "404 /panel/novias/:id");

  const other = await lessonsBrokenBy(db, { id: projectId }, seat, { key: "TND-4" }, "La copia no respondió en 30 s");
  assert.deepEqual(other, []);

  const broken = await lessonsBrokenBy(db, { id: projectId }, seat, { key: "TND-4" }, "No salió ninguna foto de la entrega: /panel/novias respondió 404");
  assert.deepEqual(broken, [{ id: lessonId, text: LESSON }]);
  const view = (await repeatsOf(db, [lessonId])).get(lessonId)!;
  assert.equal(view.suggested.length, 1, "a repeat the owner confirms on the lesson's page");
  assert.equal(view.suggested[0]!.task_key, "TND-4");
  assert.equal(view.confirmed, 0);
  const note = say(PROBADOR_WORDS, "es").againstLesson([LESSON]);
  assert.match(note, /mismo error que dejó una lección aprobada por el dueño: «Toma la captura/);

  // A seat with no such lesson, or no seat, reports nothing.
  assert.deepEqual(await lessonsBrokenBy(db, { id: projectId }, null, { key: "TND-5" }, "/panel/novias respondió 404"), []);
  assert.equal(await raw.count("lessonRepeats"), 1);
});

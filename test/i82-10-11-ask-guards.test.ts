// PLA-I82-10 and PLA-I82-11 (guided test 4): ask refuses a programmer's question to the owner and files it for whoever
// runs Plania; ask refuses a question the owner already answered on the ticket, and a re-run's prompt carries the
// owner's answers.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { resetTestDb, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { projects, tasks } = await import("../src/db/schema.js");
const writes = await import("../src/mcp/writes.js");
const questions = await import("../src/mcp/questions.js");
const { technicalTerms, overlap } = await import("../src/mcp/ask-guard.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { ownerAnswersOf, userPrompt } = await import("../src/runner/runner.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const run = { actor: { agent: "taller", session_id: "run-abcd1234ef567890" } };

before(async () => {
  raw = await resetTestDb();
  await raw.query("insert into projects (slug, title, key_prefix) values ('tienda','Tienda','TND'), ('plania','Plania','PLA')");
  const made = makeDb();
  db = made.db;
  closeDb = made.close;
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

const step = async (title: string) =>
  ((await writes.createTask(db, { project: "tienda", title, status: "Ready", scope: "s", checks: ["c"] }, { actor: { agent: "po", session_id: "po-1" } })) as { key: string }).key;
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as { code: string; detail: Record<string, any> };
  }
  assert.fail("expected a refusal");
};

test("the technical words of guided test 4 are caught; the owner's own kind of question is not", () => {
  for (const q of [
    "¿Me das permiso para correr `gh pr create`?",
    "¿Corro npm run format:check antes de entregar?",
    "¿Me das permiso para tomar solo la línea TEST_DATABASE_URL de ese archivo?",
    "¿Hago el waive del check 4?",
    "¿Cambio la rama de origen del paso?",
    "El clasificador de permisos bloqueó leer el archivo: ¿doy permiso de Bash?",
    // PLA-337: a run may never replace pushed work, whatever the owner answers.
    "¿Me dejas reemplazar ese cambio ya subido con la descripción corregida (el código no cambia)?",
    "Para corregirla tengo que reemplazar lo que ya está subido. ¿Me dejas?",
  ])
    assert.ok(technicalTerms(q).length > 0, q);
  for (const q of ["¿El recibo lleva el logo de la tienda o solo el nombre?", "¿Los abonos se pueden anular después de un día?", "¿Mostramos el saldo como «Falta por pagar»?", "¿Al cambiar la foto reemplazamos la imagen ya subida o guardamos las dos?"]) assert.deepEqual(technicalTerms(q), [], q);
});

test("an agent's technical question is refused with a hint, files one operator card per stuck step, and the step does not wait on the owner", async () => {
  const key = await step("Anular un pago");
  const r = await refusal(questions.ask(db, { project: "tienda", key, question: "¿Exporto TEST_DATABASE_URL en el entorno del runner?", options: ["Sí", "No"] }, run));
  assert.equal(r.code, "OWNER_QUESTION_TECHNICAL");
  assert.match(String(r.detail.hint), /not a programmer/);
  const card = r.detail.operator_card as string;
  assert.match(card, /^PLA-/);
  const [home] = await sqlDb().select().from(projects).where(eq(projects.slug, "plania"));
  const [made] = await sqlDb().select().from(tasks).where(and(eq(tasks.projectId, home!.id), eq(tasks.key, card)));
  assert.equal(made!.workType, "ops");
  assert.match(made!.scope, /TEST_DATABASE_URL/);
  assert.equal((await sqlDb().select({ s: tasks.status }).from(tasks).where(eq(tasks.key, key)))[0]!.s, "Ready", "no Needs owner");
  // The same step asking another technical thing adds to the same card.
  const again = await refusal(questions.ask(db, { project: "tienda", key, question: "¿Cambio la rama de origen?" }, run));
  assert.equal(again.detail.operator_card, card);
  // The owner's screen is never refused.
  await questions.ask(db, { project: "tienda", key, question: "Nota para mí: revisar la rama norte" }, webCtx);
});

test("PLA-321: the same refused question asked again adds no note to the operator card; a different one adds one", async () => {
  const key = await step("Corte de caja");
  const ask = (q: string) => refusal(questions.ask(db, { project: "tienda", key, question: q }, run));
  const first = await ask("¿Corro pnpm test:db antes de entregar?");
  const card = first.detail.operator_card as string;
  for (let i = 0; i < 3; i++) assert.equal((await ask("¿Corro pnpm test:db antes de entregar?")).detail.operator_card, card);
  await ask("¿Exporto TEST_DATABASE_URL en el entorno?");
  await ask("¿Exporto TEST_DATABASE_URL en el entorno?");
  const notes = (await raw.query(`select payload->>'text' as text from events where task_key = $1 and type = 'note' order by id`, [card])).rows.map((r: { text: string }) => r.text);
  assert.equal(notes.length, 2, notes.join("\n"));
  assert.match(notes[0]!, /pnpm test:db/);
  assert.match(notes[1]!, /TEST_DATABASE_URL/);
});

test("PLA-I82-10: an install without Plania's own project files the card on the asking project's board", async () => {
  const key = await step("Cobro en efectivo");
  const was = process.env.PLANIA_PROMPTS_PROJECT;
  process.env.PLANIA_PROMPTS_PROJECT = "no-existe";
  try {
    const r = await refusal(questions.ask(db, { project: "tienda", key, question: "¿Corro pnpm test:db antes de entregar?" }, run));
    assert.equal(r.code, "OWNER_QUESTION_TECHNICAL");
    const card = r.detail.operator_card as string;
    assert.match(card, /^TND-/, "filed on the asking project");
    const [made] = await sqlDb().select().from(tasks).where(eq(tasks.key, card));
    assert.equal(made!.workType, "ops");
    assert.equal(made!.status, "Backlog");
    assert.equal((await sqlDb().select({ s: tasks.status }).from(tasks).where(eq(tasks.key, key)))[0]!.s, "Ready", "no Needs owner");
  } finally {
    if (was === undefined) delete process.env.PLANIA_PROMPTS_PROJECT;
    else process.env.PLANIA_PROMPTS_PROJECT = was;
  }
});

test("a question the owner already answered on the ticket is refused with the answer; a new question still goes", async () => {
  const key = await step("Recibo del abono");
  const asked = (await questions.ask(db, { project: "tienda", key, question: "¿El recibo lleva el logo de la tienda o solo el nombre?", options: ["Logo", "Nombre"] }, run)) as { question_id: string };
  await questions.answer(db, { project: "tienda", question_id: asked.question_id, answer: "Logo" } as never, webCtx);
  const r = await refusal(questions.ask(db, { project: "tienda", key, question: "¿El recibo debe llevar el logo de la tienda, o sólo su nombre?", options: ["Logo", "Nombre"] }, run));
  assert.equal(r.code, "QUESTION_ALREADY_ANSWERED");
  assert.equal(r.detail.answer, "Logo");
  assert.ok(overlap("¿El recibo lleva el logo?", "¿Qué color tiene el botón de pagar?") < 0.7);
  await questions.ask(db, { project: "tienda", key, question: "¿Qué color tiene el botón de pagar?" }, run);

  // The re-run's prompt carries the answer.
  const [p] = await sqlDb().select().from(projects).where(eq(projects.slug, "tienda"));
  const answers = await ownerAnswersOf(db, p!.id, key);
  assert.deepEqual(answers, [{ question: "¿El recibo lleva el logo de la tienda o solo el nombre?", answer: "Logo" }]);
  const prompt = userPrompt({ agent: "Taller", role: "taller", project: { slug: "tienda", title: "Tienda" }, goal: null, task: { key, title: "Recibo del abono" }, workspace: null, sessionId: "run-x", answers });
  assert.match(prompt, /The owner already answered these questions on this ticket[\s\S]*«¿El recibo lleva el logo de la tienda o solo el nombre\?» → «Logo»/);
});

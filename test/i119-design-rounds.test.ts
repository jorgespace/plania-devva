// PLA-I119-1: Artist's frames are kept per round, the owner picks one of Artist's design options (with notes on frames
// of any option), and the design delivery carries its options, its recommendation and an answer to each note.
// Throwaway DB and a scratch canvases folder; fake values only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const scratch = mkdtempSync(path.join(tmpdir(), "plania-i119-"));
const CANVASES = path.join(scratch, "canvases");
process.env.PLANIA_CAPTURES_DIR = path.join(scratch, "store");
process.env.PLANIA_CANVASES_ROOT = CANVASES;
process.env.PLANIA_EVENT_WAKES = "1";
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const docsMod = await import("../src/mcp/docs.js");
const { attachFrames } = await import("../src/pedidos/frames.js");
const { deliverStage } = await import("../src/mcp/stage-docs.js");
const { ensureMember } = await import("../src/runner/team.js");
const { roundsOf } = await import("../src/api/company-idea.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const post = (url: string, body: Json = {}) => app.request(url, { method: "POST", headers: jorge(), body: JSON.stringify(body) });
const detail = async (key: string) => {
  const res = await app.request(`/api/company/projects/micasa/ideas/${key}`, { headers: jorge() });
  assert.equal(res.status, 200);
  return (await res.json()) as Json;
};
const versionOf = async (key: string) => (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;
const RUN = (seat: string) => ({ actor: { agent: "plania-runner", session_id: `${seat}-micasa-idea-20261221` } });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGM8IWLDwMDAxAAGUAoAFagBHl5+zA0AAAAASUVORK5CYII=", "base64");
const DESIGN = {
  approach: "Cada plataforma es un botón de vidrio y la tuya va primero.",
  scope: ["Ver la sección sin caja"],
  out_of_scope: ["Cambiar qué plataformas aparecen"],
};
const OPTIONS = [
  { group: "A", name: "Vidrio, mismos grupos", line: "Botones de vidrio; la tuya va primero." },
  { group: "B", name: "Fila de logos grandes", line: "Logos como iconos de app; algunos quedan fuera en el teléfono." },
];

// An idea on the design stage with Artist's two options drawn: A1, A2 (option A) and B1 (option B).
async function inDesign(text: string): Promise<string> {
  const res = await post("/api/company/projects/micasa/ask", { text, mode: "forma" });
  assert.equal(res.status, 201, await res.clone().text());
  const key = ((await res.json()) as Json).key as string;
  await docsMod.attachDoc(db, { project: "micasa", key, title: "Idea", markdown: "## Problem\nx\n## Who it is for\ny\n## Why now\nz" }, RUN("po"));
  await writes.setTask(db, { project: "micasa", key, stage: "research", version: await versionOf(key) } as never, RUN("po"));
  await docsMod.attachDoc(db, { project: "micasa", key, title: "Research", markdown: "## What we learned\nAlgo.\n## Options\n1. **Uno.** x\n2. **Dos.** y\n## Recommendation\nUno." }, RUN("research"));
  await writes.setTask(db, { project: "micasa", key, stage: "design", version: await versionOf(key) } as never, RUN("research"));
  mkdirSync(path.join(CANVASES, key), { recursive: true });
  for (const f of ["a1", "a2", "b1", "a1v2", "a2v2"]) writeFileSync(path.join(CANVASES, key, `${f}.png`), PNG);
  await attachFrames(
    db,
    {
      project: "micasa",
      key,
      frames: [
        { id: "A1", name: "Teléfono", group: "A", path: `${key}/a1.png` },
        { id: "A2", name: "Escritorio", group: "A", path: `${key}/a2.png` },
        { id: "B1", name: "Logos grandes", group: "B", path: `${key}/b1.png` },
      ],
    },
    RUN("artist"),
  );
  await deliverStage(db, { project: "micasa", key, stage: "design", data: { ...DESIGN, options: OPTIONS, recommended: "a" } }, RUN("artist"));
  await raw.query(`delete from agent_runs`);
  return key;
}

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  const [p] = (await raw.query(`select id, slug, title from projects where slug = 'micasa'`)).rows;
  for (const t of ["research", "artist"] as const) await ensureMember(db, p, t, { reportsTo: "ceo", note: "test" });
});
beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (slug <> 'micasa')`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
  rmSync(scratch, { recursive: true, force: true });
});

test("I119-1: the design delivery stores its options and its recommendation; the idea read returns them with round 1", async () => {
  const key = await inDesign("La sección de plataformas como en Apple TV");
  const d = await detail(key);
  const data = d.stops.find((s: Json) => s.stop === "diseno").data;
  assert.equal(data.recommended, "A", "the group is kept in capitals");
  assert.deepEqual(data.options.map((o: Json) => o.group), ["A", "B"]);
  assert.deepEqual(d.rounds.map((r: Json) => [r.ronda, r.frames.length, r.answer]), [[1, 3, null]]);
  assert.deepEqual(d.frames.map((f: Json) => [f.frame, f.group, f.ronda]), [["A1", "A", 1], ["A2", "A", 1], ["B1", "B", 1]]);
  const doc = (await raw.query(`select markdown from docs d join tasks t on t.id = d.task_id where t.key = $1 and d.title = 'Design'`, [key])).rows[0].markdown as string;
  assert.match(doc, /## Options\n\n- \*\*A · Vidrio, mismos grupos \(recommended\)\.\*\*/);
  await assert.rejects(deliverStage(db, { project: "micasa", key, stage: "design", data: { ...DESIGN, options: OPTIONS, recommended: "C" } }, RUN("artist")), /INVALID_FILTER/, "the recommendation is one of the options");
  await assert.rejects(deliverStage(db, { project: "micasa", key, stage: "design", data: { ...DESIGN, options: OPTIONS } }, RUN("artist")), (e: Json) => e.code === "STAGE_REQUIREMENTS_MISSING" && JSON.stringify(e.detail ?? e).includes("recommended"), "options need a recommendation");
});

test("I119-1: re-attaching with no answer replaces the latest round", async () => {
  const key = await inDesign("Ficha de la película más clara");
  const again = (await attachFrames(db, { project: "micasa", key, frames: [{ id: "A1", name: "Teléfono", group: "A", path: `${key}/a1.png` }] }, RUN("artist"))) as Json;
  assert.equal(again.ronda, 1);
  const d = await detail(key);
  assert.deepEqual(d.rounds.map((r: Json) => [r.ronda, r.frames.map((f: Json) => f.frame)]), [[1, ["A1"]]]);
});

test("I119-1: picking option B with a note on a B frame sends Artist a note naming the option; its next delivery is round 2 and keeps round 1", async () => {
  const key = await inDesign("Dónde ver la película");
  const url = `/api/company/projects/micasa/ideas/${key}/respuesta`;
  assert.equal((await post(url, { stop: "diseno", verdict: "opcion", group: "C" })).status, 400, "an option the frames do not have");
  assert.equal((await post(url, { stop: "diseno", verdict: "opcion" })).status, 400, "the option is named");
  const res = await post(url, { stop: "diseno", verdict: "opcion", group: "b", notes: [{ frame: "B1", x: 40, y: 80, text: "Los logos más chicos" }, { frame: "A1", x: 70, y: 60, text: "El borde naranja de la A, aquí" }] });
  assert.equal(res.status, 200, await res.clone().text());
  const note = (await raw.query(`select payload->>'text' as t from events where task_key = $1 and type = 'note' order by id desc limit 1`, [key])).rows[0].t as string;
  assert.match(note, /elige la opción B del diseño \(recomendabas la A\)/);
  assert.match(note, /1\. Marco B1 \(Logos grandes, opción B\), punto 40% desde la izquierda y 80% desde arriba: Los logos más chicos/);
  assert.match(note, /2\. Marco A1 \(Teléfono, opción A\)/);
  assert.match(note, /solo de la opción B/);
  assert.match(note, /Contesta cada nota/);
  const woke = (await raw.query(`select a.slug from agent_runs r join agents a on a.id = r.agent_id where r.task_key = $1 and r.status = 'queued'`, [key])).rows.map((r) => r.slug);
  assert.ok(woke.some((s) => /artist/.test(s)), JSON.stringify(woke));
  let d = await detail(key);
  assert.equal(d.stops.find((s: Json) => s.stop === "diseno").answer.group, "B");

  // Artist's next delivery: option B only, round 2, with an answer to each note.
  const r2 = (await attachFrames(db, { project: "micasa", key, frames: [{ id: "B1", name: "Logos grandes", group: "B", path: `${key}/a1v2.png` }, { id: "B2", name: "Escritorio", group: "B", path: `${key}/a2v2.png` }] }, RUN("artist"))) as Json;
  assert.equal(r2.ronda, 2);
  await deliverStage(
    db,
    {
      project: "micasa",
      key,
      stage: "design",
      data: { ...DESIGN, answers: [{ note: 1, done: true, text: "Logos a 48 px." }, { note: 2, done: false, text: "El borde naranja choca con el vidrio; la tuya lleva la etiqueta." }] },
    },
    RUN("artist"),
  );
  d = await detail(key);
  assert.deepEqual(d.frames.map((f: Json) => [f.frame, f.ronda]), [["B1", 2], ["B2", 2]], "frames is the latest round");
  assert.deepEqual(d.rounds.map((r: Json) => [r.ronda, r.frames.length]), [[1, 3], [2, 2]]);
  assert.equal(d.rounds[0].answer.verdict, "opcion");
  assert.equal(d.rounds[0].answer.group, "B");
  assert.equal(d.rounds[0].answer.notes.length, 2);
  assert.equal(d.rounds[1].answer, null);
  assert.equal(d.stops.find((s: Json) => s.stop === "diseno").answer, null, "the new round waits for his answer");
  assert.deepEqual(d.stops.find((s: Json) => s.stop === "diseno").data.answers.map((a: Json) => [a.note, a.done]), [[1, true], [2, false]]);
  // The same frame label lives in two rounds.
  const labels = (await raw.query(`select frame_id, ronda from idea_frames f join tasks t on t.id = f.task_id where t.key = $1 order by ronda, position`, [key])).rows.map((r) => `${r.ronda}${r.frame_id}`);
  assert.deepEqual(labels, ["1A1", "1A2", "1B1", "2B1", "2B2"]);
});

test("I119-1: changes on the design (no option) also start a new round", async () => {
  const key = await inDesign("Plataformas en la ficha");
  const res = await post(`/api/company/projects/micasa/ideas/${key}/respuesta`, { stop: "diseno", verdict: "cambios", notes: [{ frame: "A1", x: 10, y: 10, text: "Más contraste" }] });
  assert.equal(res.status, 200);
  const r2 = (await attachFrames(db, { project: "micasa", key, frames: [{ id: "A1", name: "Teléfono", group: "A", path: `${key}/a1v2.png` }] }, RUN("artist"))) as Json;
  assert.equal(r2.ronda, 2);
});

test("I119-1: roundsOf gives each round the last changes or option answer before the next round arrived", () => {
  const f = (frame: string, ronda: number) => ({ id: frame + ronda, frame, name: frame, group: "A", hace: null, porque: null, url: "", width: null, height: null, ronda });
  const t = (m: number) => new Date(Date.UTC(2026, 11, 21, 10, m));
  const rounds = roundsOf(
    [f("A1", 1), f("A1", 2), f("A1", 3)],
    new Map([
      [1, t(0)],
      [2, t(10)],
      [3, t(20)],
    ]),
    [
      { payload: { stop: "diseno", verdict: "cambios", notes: [{ frame: "A1", x: 1, y: 1, text: "uno" }] }, at: t(5) },
      { payload: { stop: "diseno", verdict: "ok" }, at: t(12) },
      { payload: { stop: "diseno", verdict: "cambios", text: "dos" }, at: t(15) },
      { payload: { stop: "diseno", verdict: "ok" }, at: t(25) },
    ],
  );
  assert.deepEqual(
    rounds.map((r) => [r.ronda, r.answer?.verdict ?? null, r.answer?.text ?? null]),
    [
      [1, "cambios", null],
      [2, "cambios", "dos"],
      [3, null, null],
    ],
  );
});

// PLA-I111-1 («La ruta a medida»): the skeleton of an idea's route. Migration 0107 adds tasks.route and runs twice; a
// null route is the full path (every stage move is the same as before); the idea's read marks a stop its route leaves
// out with the reason of its stage.skipped event; the rail draws that stop struck through with «no hizo falta» and its
// page says why. Throwaway DB, a project of its own, fake values only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
const { makeDb } = await import("../src/db/client.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const ideas = await import("../src/mcp/ideas.js");
const { ideaDetail } = await import("../src/api/company-idea.js");
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const riel = await load("lib/ficha-riel.ts");
const paradas = await load("lib/ficha-paradas.ts");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const RUN = { actor: { agent: "plania-runner", session_id: "po-app-ruta-20261217" } };

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await raw.query(`insert into projects (slug, title, key_prefix) values ('app', 'App', 'APP')`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

async function newIdea(title: string, stage: string, route: string[] | null): Promise<string> {
  const t = (await writes.createTask(db, { project: "app", kind: "idea", title } as never, RUN as never)) as Json;
  const key = (t.task?.key ?? t.key) as string;
  await raw.query(`update tasks set stage = $2, route = $3 where key = $1`, [key, stage, route]);
  return key;
}
const event = (key: string, type: string, payload: Json) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania-runner"}'::jsonb, $3 from tasks where key = $1`, [key, type, payload]);

test("a null route is the full path: the same stages, nothing skipped, and every stage move as before", () => {
  assert.deepEqual(ideas.routeOf(null), [...ideas.STAGES]);
  assert.deepEqual(ideas.routeOf([]), [...ideas.STAGES]);
  assert.deepEqual(ideas.skippedOf(null), []);
  assert.deepEqual(ideas.skipsOf(null, [{ type: ideas.STAGE_SKIPPED, payload: { stage: "design", why: "x" } }]), []);
  // assertStageMove with no route answers exactly what it did before routes: one stage at a time, back with a note.
  for (const from of ideas.STAGES)
    for (const to of ideas.STAGES) {
      const d = ideas.STAGES.indexOf(to) - ideas.STAGES.indexOf(from);
      const expect = d === 0 ? "same" : d === 1 ? "forward" : d === -1 ? "back" : "refused";
      let got: string;
      try {
        got = ideas.assertStageMove(from, to, "una nota");
      } catch (e) {
        got = (e as { code?: string }).code === "INVALID_STAGE_MOVE" ? "refused" : String(e);
      }
      assert.equal(got, expect, `${from} → ${to}`);
    }
  assert.throws(() => ideas.assertStageMove("design", "research"), /INVALID_STAGE_MOVE/);
});

test("the idea's read marks a skipped stop with its reason; a null route marks none", async () => {
  const full = await newIdea("Un cálculo con camino completo", "planning", null);
  const read = (await ideaDetail(db, "app", full)) as Json;
  assert.ok(read.stops.every((s: Json) => !s.skipped), "no stop is skipped on a null route");

  const key = await newIdea("Completar títulos cada noche", "planning", ["idea", "research", "planning", "ready"]);
  await event(key, ideas.STAGE_SKIPPED, { stage: "design", why: "No cambia ninguna pantalla.", by: "product-owner" });
  const d = (await ideaDetail(db, "app", key)) as Json;
  const diseno = d.stops.find((s: Json) => s.stop === "diseno");
  assert.equal(diseno.skipped.why, "No cambia ninguna pantalla.");
  assert.equal(diseno.skipped.by, "product-owner");
  assert.ok(diseno.skipped.at);
  assert.ok(d.stops.filter((s: Json) => s.stop !== "diseno").every((s: Json) => !s.skipped));

  // A route that skips a stop with no stage.skipped event still marks it, with no reason.
  const bare = await newIdea("Sin razón escrita", "planning", ["idea", "planning", "ready"]);
  const b = (await ideaDetail(db, "app", bare)) as Json;
  assert.deepEqual(b.stops.filter((s: Json) => s.skipped).map((s: Json) => [s.stop, s.skipped.why]), [["investigacion", null], ["diseno", null]]);
});

const T0 = Date.parse("2026-12-17T12:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const fmt = (iso: string) => new Date(iso).toISOString().slice(11, 16);
const stop = (s: string, i: number, over: Json = {}) => ({ stop: s, state: i < 4 ? "done" : i === 4 ? "here" : "todo", by: "product-owner", at: i === 3 ? null : at(i * 3), delivered: i < 5 && i !== 3, doc: null, seen: true, answer: null, ...over });
const ideaRead = (stops: Json[]): Json => ({ key: "APP-IDEA1", kind: "idea", stop: "plan", state: "quieta", status: "Open", stops, trail: [], built: null, sources: [] });

test("the rail draws a skipped stop struck through with «no hizo falta», its reason in the tooltip, and its page says why", () => {
  const stops = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"].map((s, i) => stop(s, i, s === "diseno" ? { skipped: { why: "No cambia ninguna pantalla.", by: "product-owner", at: at(9) } } : {}));
  const r = riel.rielOf(ideaRead(stops), fmt);
  const d = r.camino.find((c: Json) => c.id === "diseno");
  assert.equal(d.icon, "skip");
  assert.equal(d.meta, "no hizo falta");
  assert.equal(d.time, null);
  assert.equal(d.tip, "Diseño · no hizo falta: No cambia ninguna pantalla.");
  // The line runs solid through it: Investigación is done and Plan is delivered after it.
  assert.equal(r.camino.find((c: Json) => c.id === "investigacion").line, "solid");
  assert.equal(d.line, "solid");
  // It is a page of its own: the arrows go through it.
  assert.ok(r.order.includes("diseno"));

  const v = paradas.skipView(ideaRead(stops), "diseno", fmt);
  assert.equal(v.title, "Sin diseño: no cambia ninguna pantalla");
  assert.equal(v.eye, "Diseño · no hizo falta · lo decidió el PO · 12:09");
  assert.equal(v.why, "No cambia ninguna pantalla");
  assert.match(v.line, /Artist no despertó/);
  // A stop on the route has no such page.
  assert.equal(paradas.skipView(ideaRead(stops), "investigacion", fmt), null);
  // No reason written: the title is the bare stop and the card says nobody wrote why.
  const bare = ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"].map((s, i) => stop(s, i, s === "investigacion" ? { skipped: { why: null, by: "owner", at: null }, delivered: false, at: null } : {}));
  const vb = paradas.skipView(ideaRead(bare), "investigacion", fmt);
  assert.equal(vb.title, "Sin investigación");
  assert.equal(vb.why, null);
  assert.equal(vb.eye, "Investigación · no hizo falta · lo decidiste tú");
});

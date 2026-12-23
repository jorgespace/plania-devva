// PLA-I111-2 («La ruta a medida»): each idea chooses its route. The server proposes one from the words and the owner's
// pictures; deliver_stage idea {touches, route} confirms or changes it with a reason; a contradiction is
// ROUTE_CONTRADICTS; set_task stage follows the route (STAGE_NOT_IN_ROUTE) and a step back can put Design back; every
// skipped stop has a stage.skipped event; the loop never wants Artist for an idea whose route skips Design; the owner's
// «Pedir diseño» and «No hace falta» change the route. Throwaway DB, a project of its own, fake values only.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_EVENT_WAKES = "1";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { ensureMember } = await import("../src/runner/team.js");
const { deliverStage } = await import("../src/mcp/stage-docs.js");
const { proposeRoute } = await import("../src/mcp/route.js");
const ideas = await import("../src/mcp/ideas.js");
const { loadLoopState } = await import("../src/runner/loop/state.js");
const { desired } = await import("../src/runner/loop/model.js");
const { stageReason } = await import("../src/runner/stages.js");
const { ideaRuta } = await import("../src/api/company-idea.js");
type Json = Record<string, any>;
const load = async (p: string) => (await import(new URL(`../ui/src/${p}`, import.meta.url).href)) as Record<string, any>;
const paradas = await load("lib/ficha-paradas.ts");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const RUN = (seat: string) => ({ actor: { agent: "plania-runner", session_id: `${seat}-app-ruta-20261217` } }) as never;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  const [p] = (await raw.query(`insert into projects (slug, title, key_prefix) values ('app', 'App', 'APP') returning id, slug, title`)).rows;
  for (const t of ["product-owner", "research", "artist"] as const) await ensureMember(db, p, t, { reportsTo: "ceo", note: "test" });
});
beforeEach(async () => {
  await raw.query(`delete from agent_runs`);
  await raw.query(`update runner_settings set company_paused = false`);
  await raw.query(`update projects set runs_paused = (slug <> 'app')`);
});
after(async () => {
  await closeDb?.();
  await raw?.end();
});

const IDEA = { problem: "El catálogo tiene títulos sin ficha en español y nadie los completa.", who: "Quien busca películas en la app", why_now: "Cada semana entran títulos nuevos sin ficha." };
const RESEARCH = { learned: ["La fuente pública trae la ficha en español de casi todos los títulos."], options: [{ title: "Por lotes", text: "Un lote cada noche con los que faltan." }, { title: "Al vuelo", text: "Se pide la ficha cuando alguien abre el título." }], recommendation: { option: 0, why: "No hace esperar a nadie." }, unknowns: [] };
const versionOf = async (key: string) => (await raw.query(`select version from tasks where key = $1`, [key])).rows[0].version as number;
const rowOf = async (key: string) => (await raw.query(`select stage, route from tasks where key = $1`, [key])).rows[0] as Json;
const eventsOf = async (key: string, type: string) => (await raw.query(`select payload from events where task_key = $1 and type = $2 order by id`, [key, type])).rows.map((r) => r.payload as Json);
const move = (key: string, stage: string, seat: string, note?: string) => versionOf(key).then((version) => writes.setTask(db, { project: "app", key, stage, version, ...(note ? { note } : {}) } as never, RUN(seat)));
const refusal = async (p: Promise<unknown>): Promise<Json> => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};
async function newIdea(title: string): Promise<string> {
  const t = (await writes.createTask(db, { project: "app", kind: "idea", title } as never, RUN("po"))) as Json;
  return (t.task?.key ?? t.key) as string;
}
const wantsFor = async (key: string) => desired(await loadLoopState(db, new Date())).filter((w) => w.taskKey === key);
const roleOfAgent = async (id: string) => (await raw.query(`select role_template from agents where id = $1`, [id])).rows[0]?.role_template as string;
const wantedRoles = async (key: string) => Promise.all((await wantsFor(key)).map((w) => roleOfAgent(w.agentId)));

test("the server proposes a route from the words and the pictures", () => {
  const screen = proposeRoute({ text: "Un botón para compartir la película", images: 0 });
  assert.deepEqual([screen.touches, screen.design.needed, screen.research.needed], ["screen", true, true]);
  const picture = proposeRoute({ text: "Arreglar esto", images: 1 });
  assert.deepEqual([picture.touches, picture.design.needed], ["screen", true]);
  assert.match(picture.design.why!, /picture/);
  const behaviour = proposeRoute({ text: "Mandar un correo al administrador si el lote falla", images: 0 });
  assert.deepEqual([behaviour.touches, behaviour.design.needed], ["behaviour", false]);
  const internal = proposeRoute({ text: "Completar los títulos que faltan en el catálogo", images: 0 });
  assert.deepEqual([internal.touches, internal.design.needed], ["internal", false]);
  const missed = proposeRoute({ text: "Completar los títulos", images: 0, designByDefault: "las rutas fallaron 3 de las últimas 10" });
  assert.equal(missed.design.needed, true);
});

test("an internal idea moves from Idea to Plan without Design, every skipped stop has its reason, and the loop never wants Artist", async () => {
  const key = await newIdea("Completar los títulos cada noche");
  const why = "No cambia ninguna pantalla: completa los títulos de noche en lib/catalog.";
  const out = (await deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "internal", route: { research: { needed: true }, design: { needed: false, why } } } }, RUN("po"))) as Json;
  assert.deepEqual(out.route, ["idea", "research", "planning", "ready"]);
  assert.deepEqual(out.skipped, ["design"]);
  assert.match(out.next, /stage: "research"/);
  assert.deepEqual((await rowOf(key)).route, ["idea", "research", "planning", "ready"]);
  const decided = await eventsOf(key, ideas.ROUTE_DECIDED);
  assert.equal(decided.length, 1);
  assert.equal(decided[0]!.touches, "internal");
  assert.equal(decided[0]!.proposed.design.needed, false, "Plania proposed no design either");
  assert.deepEqual(await eventsOf(key, ideas.STAGE_SKIPPED), [{ stage: "design", why, by: "product-owner" }]);

  await move(key, "research", "po");
  assert.ok(!(await wantedRoles(key)).includes("artist"));
  const r = (await deliverStage(db, { project: "app", key, stage: "research", data: RESEARCH }, RUN("research"))) as Json;
  assert.match(r.next, /stage: "planning"/, "research is told to move it to planning");
  // Design is not on its route: refused, and the loop has nobody to wake for it.
  const off = await refusal(move(key, "design", "research"));
  assert.equal(off.code, "STAGE_NOT_IN_ROUTE");
  assert.equal(off.next, "planning");
  await move(key, "planning", "research");
  assert.equal((await rowOf(key)).stage, "planning");
  const roles = await wantedRoles(key);
  assert.deepEqual(roles, ["product-owner"], "planning wants the PO, never Artist");

  // Both stops skipped: Idea goes straight to Plan.
  const k2 = await newIdea("Recalcular los totales del mes");
  await deliverStage(db, { project: "app", key: k2, stage: "idea", data: { ...IDEA, touches: "internal", route: { research: { needed: false, why: "La regla ya está en el código de totales." }, design: { needed: false, why: "Nada cambia en pantalla: solo el cálculo." } } } }, RUN("po"));
  assert.deepEqual((await eventsOf(k2, ideas.STAGE_SKIPPED)).map((e) => e.stage), ["research", "design"]);
  await move(k2, "planning", "po");
  assert.equal((await rowOf(k2)).stage, "planning");
  assert.ok(!(await wantedRoles(k2)).includes("artist"));
  assert.ok(!(await wantedRoles(k2)).includes("research"));
});

test("the loop model wants nobody for a stage the route leaves out", () => {
  const state = { companyPaused: false, projects: [{ id: "p", slug: "p", paused: false, level: 0, resumedAt: null }], agents: [{ id: "artist", slug: "artist", role: "artist", projectId: null, paused: false }, { id: "po", slug: "po-p", role: "product-owner", projectId: "p", paused: false }], tasks: [] as Json[], runs: [], questions: [], ownerMessage: null };
  const idea = (route: string[] | null) => ({ id: "I-1", key: "I-1", projectId: "p", kind: "idea", status: "Open", owner: "po", workType: null, prueba: false, blocked: false, leaseLive: false, personOwned: false, parentHeld: false, parentStarted: null, statusAt: 100, handedBackBy: null, heldByEndedRun: null, ciRedAt: null, reviewAt: null, stage: "design", stageAt: 100, origin: "owner", route });
  state.tasks = [idea(null)];
  assert.deepEqual(desired(state as never).map((w) => w.agentId), ["artist"], "the full path wants Artist at design");
  state.tasks = [idea(["idea", "research", "design", "planning", "ready"])];
  assert.deepEqual(desired(state as never).map((w) => w.agentId), ["artist"]);
  state.tasks = [idea(["idea", "research", "planning", "ready"])];
  assert.deepEqual(desired(state as never), [], "a route without design never wants Artist");
});

test("a route that skips Design on a screen is refused with ROUTE_CONTRADICTS; a reason that names the code is let through", async () => {
  const key = await newIdea("Un botón para compartir la película");
  const screen = await refusal(deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "screen", route: { design: { needed: false, why: "No hace falta dibujar nada." } } } }, RUN("po")));
  assert.equal(screen.code, "ROUTE_CONTRADICTS");
  assert.equal(screen.field, "route.design");
  // Plania reads «botón» as a screen: skipping Design needs a reason that names the code.
  const words = await refusal(deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "Me parece que no cambia nada visible." } } } }, RUN("po")));
  assert.equal(words.code, "ROUTE_CONTRADICTS");
  assert.equal(words.field, "route.design.why");
  assert.equal(words.proposed.touches, "screen");
  assert.equal((await rowOf(key)).route, null, "a refusal stores nothing");
  assert.equal((await eventsOf(key, ideas.ROUTE_DECIDED)).length, 0);
  const ok = (await deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "behaviour", route: { design: { needed: false, why: "El botón ya existe en app/share/button.tsx; solo cambia lo que manda el servidor." } } } }, RUN("po"))) as Json;
  assert.deepEqual(ok.skipped, ["design"]);
  // A skipped stop with no reason is a missing field.
  const k2 = await newIdea("Recalcular totales");
  const bare = await refusal(deliverStage(db, { project: "app", key: k2, stage: "idea", data: { ...IDEA, route: { research: { needed: false } } } }, RUN("po")));
  assert.equal(bare.code, "STAGE_REQUIREMENTS_MISSING");
  assert.deepEqual(bare.missing, ["route.research.why"]);
  // No route sent: the full path, and the proposal in the reply.
  const none = (await deliverStage(db, { project: "app", key: k2, stage: "idea", data: IDEA }, RUN("po"))) as Json;
  assert.equal((await rowOf(k2)).route, null);
  assert.equal(none.route_proposed.touches, "internal");
  assert.match(none.next, /stage: "research"/);
});

test("a step back to a stage the route left out puts it back on the route, and Artist is wanted again", async () => {
  const key = await newIdea("Completar las fichas del catálogo");
  await deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "No cambia ninguna pantalla." } } } }, RUN("po"));
  await move(key, "research", "po");
  await deliverStage(db, { project: "app", key, stage: "research", data: RESEARCH }, RUN("research"));
  await move(key, "planning", "research");
  const noNote = await refusal(move(key, "design", "po"));
  assert.equal(noNote.code, "INVALID_STAGE_MOVE");
  await move(key, "design", "po", "El plan encontró que la ficha del título sí cambia en pantalla.");
  const row = await rowOf(key);
  assert.equal(row.stage, "design");
  assert.equal(row.route, null, "design is back: the full path again");
  assert.deepEqual(await eventsOf(key, ideas.ROUTE_ADDED), [{ stage: "design", why: "El plan encontró que la ficha del título sí cambia en pantalla." }]);
  assert.deepEqual(await wantedRoles(key), ["artist"]);
});

test("the owner's «Pedir diseño» sends the idea back to Design and Artist wakes; «No hace falta» removes a planned stop with an event", async () => {
  const key = await newIdea("Completar los títulos que faltan");
  await deliverStage(db, { project: "app", key, stage: "idea", data: { ...IDEA, touches: "internal", route: { design: { needed: false, why: "No cambia ninguna pantalla." } } } }, RUN("po"));
  await move(key, "research", "po");
  await deliverStage(db, { project: "app", key, stage: "research", data: RESEARCH }, RUN("research"));
  await move(key, "planning", "research");
  const res = await app.request(`/api/company/projects/app/ideas/${key}/ruta`, { method: "POST", headers: owner(), body: JSON.stringify({ stage: "design", needed: true }) });
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as Json;
  assert.equal(body.stage, "design");
  assert.deepEqual(body.route, ["idea", "research", "design", "planning", "ready"]);
  assert.equal((await rowOf(key)).stage, "design");
  assert.equal((await eventsOf(key, ideas.ROUTE_ADDED))[0]!.by, "owner");
  assert.deepEqual(await wantedRoles(key), ["artist"], "Artist is wanted on the idea now");
  // Again: refused in his words.
  const again = (await ideaRuta(db, "app", key, { stage: "design", needed: true })) as Json;
  assert.equal(again.error, "ALREADY_ON_ROUTE");

  // «No hace falta» on a stop the idea has not reached.
  const k2 = await newIdea("Recalcular los totales");
  await deliverStage(db, { project: "app", key: k2, stage: "idea", data: IDEA }, RUN("po"));
  const drop = (await ideaRuta(db, "app", k2, { stage: "design", needed: false })) as Json;
  assert.deepEqual(drop.route, ["idea", "research", "planning", "ready"]);
  assert.deepEqual(await eventsOf(k2, ideas.STAGE_SKIPPED), [{ stage: "design", why: "Dijiste que no hace falta.", by: "owner" }]);
  await move(k2, "research", "po");
  const reached = (await ideaRuta(db, "app", k2, { stage: "research", needed: false })) as Json;
  assert.equal(reached.error, "STOP_REACHED");
  // A stop asked for ahead of the idea is only put back on the route: the idea does not move.
  const ahead = (await ideaRuta(db, "app", k2, { stage: "design", needed: true })) as Json;
  assert.deepEqual([ahead.stage, ahead.wake], ["research", "none"]);
  // The screen's buttons: «Pedir» on a skipped stop, «No hace falta» on a stop ahead.
  const stops = (over: Json) => ["buzon", "entendido", "investigacion", "diseno", "plan", "lista"].map((s, i) => ({ stop: s, state: i < 4 ? "done" : "todo", delivered: i < 3, ...over[s] }));
  const read = (over: Json) => ({ kind: "idea", status: "Open", promoted_to: null, stops: stops(over) });
  assert.equal(paradas.rutaAction(read({ diseno: { skipped: { why: "x" } } }), "diseno").label, "Pedir diseño de todas formas");
  assert.equal(paradas.rutaAction(read({ diseno: { state: "todo" } }), "diseno").label, "No hace falta");
  assert.equal(paradas.rutaAction(read({}), "investigacion"), null, "a stop it reached");
  assert.equal(paradas.rutaAction({ ...read({ diseno: { skipped: { why: "x" } } }), promoted_to: "APP-I1" }, "diseno"), null, "a built idea");
});

test("a stage's wake reason names the next stop of the route", () => {
  assert.match(stageReason("research", null), /move the idea to design$/);
  assert.match(stageReason("research", ["idea", "research", "planning", "ready"]), /leaves out design: move it to planning instead/);
  assert.match(stageReason("design", ["idea", "design", "planning", "ready"]), /move the idea to planning$/);
});

test("routeWith stores the full path as null and keeps the fixed stages; nextOnRoute skips what the route leaves out", () => {
  assert.equal(ideas.routeWith(["research", "design"]), null, "the full path stores as null");
  assert.deepEqual(ideas.routeWith(["research"]), ["idea", "research", "planning", "ready"]);
  assert.deepEqual(ideas.routeWith([]), ["idea", "planning", "ready"]);
  assert.deepEqual(ideas.skippedOf(["idea", "research", "planning", "ready"]), ["design"]);
  assert.equal(ideas.nextOnRoute(null, "research"), "design");
  assert.equal(ideas.nextOnRoute(["idea", "research", "planning", "ready"], "research"), "planning");
  assert.equal(ideas.nextOnRoute(["idea", "planning", "ready"], "idea"), "planning");
  assert.equal(ideas.nextOnRoute(null, "ready"), undefined);
});

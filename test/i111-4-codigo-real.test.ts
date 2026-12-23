// PLA-I111-4 («Al terminar decide el código real»): at finish the plan's prediction meets the diff, read through the
// app map. The 3x3 matrix of planned versus real cambio; only the screens the diff reaches are photographed; every
// reached screen «igual» makes the step internal with no photos; a step planned to show nothing that reaches a screen
// is held as MUESTRA_REQUIRED and, delivered, reaches the owner with route.mismatch on the step and the initiative.
// A diff that cannot be read stays unknown; a project whose map was not read keeps the older rule. Throwaway DB.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_CAPTURES_DIR = mkdtempSync(path.join(tmpdir(), "plania-i111-4-"));
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const { finish } = await import("../src/mcp/agent-surface.js");
const { recordStill } = await import("../src/captures/store.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { runSession } = await import("../src/runner/run-session.js");
const { saveMap } = await import("../src/screen/map/store.js");
const { reconcile, viewOnScreens, STEP_REACH } = await import("../src/captures/codigo-real.js");
const one = await import("../src/runner/one-branch.js");
const { fotosDelCambio } = await import("../src/captures/fotos-cambio.js");
const { cambioOf } = await import("../src/captures/muestra.js");
const { mismatchedOf } = await import("../src/asking/at-end.js");
const { ROUTE_MISMATCH } = await import("../src/mcp/ideas.js");
const h = (await import(new URL("../ui/src/lib/historia.ts", import.meta.url).href)) as Record<string, any>;
const etapas = (await import(new URL("../ui/src/lib/etapas.ts", import.meta.url).href)) as Record<string, any>;
const alcance = (await import(new URL("../ui/src/lib/lo-que-alcanza.ts", import.meta.url).href)) as Record<string, any>;

type Json = Record<string, any>;
const P = "tienda";
const PR = "https://github.com/acme/tienda/pull/3";
const COMMIT = "abc1234def5678900000000000000000000000aa";
const BEFORE = "0001111def5678900000000000000000000000bb";
const CAPTURE = { start_command: "start-app --port {port}", port: 4100, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] };
const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, n)]);
const MAP = {
  status: "ok" as const,
  framework: "next-app",
  parts: [
    { key: "tienda", name: "Tienda", place: "barra" as const, menuOrder: 1 },
    { key: "cuenta", name: "Cuenta", place: "barra" as const, menuOrder: 2 },
  ],
  screens: [
    { route: "/productos/[id]", file: "app/productos/[id]/page.tsx", part: "tienda", files: ["app/productos/[id]/page.tsx", "lib/precio.ts"] },
    { route: "/carrito", file: "app/carrito/page.tsx", part: "tienda", files: ["app/carrito/page.tsx", "components/boton.tsx"] },
    { route: "/cuenta", file: "app/cuenta/page.tsx", part: "cuenta", files: ["app/cuenta/page.tsx"] },
  ],
};
const VIEW = {
  producto: { key: "producto", label: "Ficha de un producto", path: "/productos/42", scroll: "#precio" },
  carrito: { key: "carrito", label: "Carrito", path: "/carrito", scroll: "#boton" },
  cuenta: { key: "cuenta", label: "Mi cuenta", path: "/cuenta", scroll: "main" },
};
const muestra = (...vistas: Json[]) => ({ frase: "El precio se ve con el descuento.", vistas, pasos: ["Abre un producto", "Mira el precio", "Añádelo al carrito"] });

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;
let projectId: string;
let builder: { actor: { agent: string; session_id: string; machine: string } };
let initiative: string;
let files: string[] | null = [];
const git = async () => ({ code: 1, stdout: "", stderr: "" });
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });

async function ticket(mark: { se_ve?: boolean; muestra?: Json } = {}): Promise<string> {
  const t = (await createTask(db, { project: P, title: "Precio con descuento", parent_key: initiative, scope: "s", checks: ["La ficha se ve bien a 375px", "El precio suma el descuento"], status: "Ready" } as never, builder)) as { key: string };
  if (mark.se_ve !== undefined) await raw.query("update tasks set se_ve = $2, cambio = $3 where key = $1", [t.key, mark.se_ve, mark.se_ve ? "se_ve" : "no_se_ve"]);
  if (mark.muestra) await raw.query("update tasks set muestra = $2 where key = $1", [t.key, JSON.stringify(mark.muestra)]);
  await claim(db, { project: P, key: t.key, action: "claim" } as never, builder);
  return t.key;
}
async function still(key: string, view: Json, o: { commit?: string; viewport: string; image?: number }): Promise<void> {
  const [{ id }] = (await raw.query("select id from tasks where key = $1", [key])).rows;
  await recordStill(db, P, { projectId, taskId: id, runId: randomUUID(), pageKey: view.key, pageLabel: view.label, path: view.path, viewport: o.viewport, width: o.viewport === "phone" ? 375 : 1440, height: 812, commit: o.commit ?? COMMIT, branch: "b", actor: builder.actor, side: "mira", dirty: false, ok: true, png: png(o.image ?? 1), url: null, part: { x: 0, y: 300, w: 375, h: 120 } } as never);
}
const both = async (key: string, view: Json, o: { commit?: string; image?: number } = {}) => {
  await still(key, view, { ...o, viewport: "desktop" });
  await still(key, view, { ...o, viewport: "phone" });
};
const deliver = (key: string, extra: Json = {}) =>
  finish(db, { project: P, key, branch: "plania/precio", result: { kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", commit: COMMIT, check_ns: [1, 2] }, pr_url: PR, ...extra } as never, builder as never, { deliveryCopy: () => null, git, changedFiles: async () => files } as never) as Promise<Json>;
const refused = async (p: Promise<unknown>): Promise<Json> => {
  try {
    await p;
  } catch (e) {
    return { code: (e as Json).code, ...(e as Json).detail };
  }
  assert.fail("it was not refused");
};
const row = async (key: string) => (await raw.query("select status, cambio, se_ve, muestra from tasks where key = $1", [key])).rows[0] as Json;
const evs = async (key: string, type: string) => (await raw.query("select payload from events where task_key = $1 and type = $2 order by id", [key, type])).rows.map((r) => r.payload as Json);

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
  projectId = (await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id")).rows[0].id;
  const p = await findProject(db, P);
  await setProject(db, { project: P, version: p.version, settings: { capture: CAPTURE } } as never, webCtx);
  await raw.query("insert into agents (slug, name, role, kind, adapter, project_id, role_template) values ('taller-tnd', 'taller-tnd', 'taller', 'bot', 'claude_code', $1, 'taller')", [projectId]);
  const [{ id: run }] = (await raw.query("insert into agent_runs (agent_id, project_id, role, status, summary) select id, project_id, role_template, 'running', '' from agents where slug = 'taller-tnd' returning id")).rows;
  builder = { actor: { agent: "taller-tnd", session_id: runSession(run), machine: "ci" } };
  initiative = ((await createTask(db, { project: P, kind: "initiative", title: "Descuentos" } as never, webCtx)) as Json).key;
  await saveMap(db, projectId, MAP);
  await raw.query("insert into app_map_part_names (project_id, part_key, name, name_by) values ($1, 'cuenta', 'Mi cuenta', 'owner')", [projectId]);
});
after(async () => {
  await close();
  await raw.end();
});

describe("1. the 3x3 matrix of planned versus real cambio", () => {
  test("reconcile: a reached screen needs a muestra (a miss when the plan said it would not show); otherwise none", () => {
    const kinds = ["se_ve", "se_comporta", "no_se_ve"] as const;
    const got = Object.fromEntries([...kinds, null].map((planned) => [String(planned), kinds.map((real) => reconcile(planned, real))]));
    const req = { muestra: "required", mismatch: false };
    const miss = { muestra: "required", mismatch: true };
    const drop = { muestra: "dropped", mismatch: false };
    const ref = { muestra: "refused", mismatch: false };
    assert.deepEqual(got, { se_ve: [req, drop, drop], se_comporta: [miss, drop, drop], no_se_ve: [miss, ref, ref], null: [req, drop, drop] });
  });

  test("cambioOf is sharper: API routes and server-only files are not se_ve; a mail among them is still a behaviour", () => {
    assert.equal(cambioOf(["app/api/pedidos/route.ts"]), "no_se_ve");
    assert.equal(cambioOf(["pages/api/pedidos.tsx"]), "no_se_ve");
    assert.equal(cambioOf(["src/server/precio.tsx", "lib/precio.server.tsx", "middleware.ts"]), "no_se_ve");
    assert.equal(cambioOf(["app/api/export-csv/route.tsx"]), "se_comporta");
    assert.equal(cambioOf(["components/boton.tsx"]), "se_ve");
  });

  test("a view opens a reached screen by its path, its url or the record its follow opens", () => {
    assert.equal(viewOnScreens(VIEW.producto as never, ["/productos/[id]"]), true);
    assert.equal(viewOnScreens({ key: "l", label: "L", path: "/productos", follow: "/productos/" } as never, ["/productos/[id]"]), true);
    assert.equal(viewOnScreens(VIEW.cuenta as never, ["/productos/[id]", "/carrito"]), false);
    assert.equal(viewOnScreens({ key: "l", label: "L", path: "/", follow: "a.tarjeta" } as never, ["/carrito"]), true, "a CSS follow cannot be read: kept");
  });

  test("planned no_se_ve, diff reaches no screen: a muestra is refused, none is fine and the step is internal", async () => {
    files = ["lib/impuestos.ts"];
    const key = await ticket({ se_ve: false });
    assert.equal((await refused(deliver(key, { muestra: muestra(VIEW.producto) }))).code, "MUESTRA_NOT_EXPECTED");
    const r = await deliver(key);
    assert.equal(r.status, "In review");
    assert.deepEqual([(await row(key)).cambio, (await row(key)).se_ve], ["no_se_ve", false]);
    assert.deepEqual(await evs(key, ROUTE_MISMATCH), []);
  });

  test("planned se_ve, diff reaches no screen: the planned or stored muestra is not used and no photo is asked", async () => {
    files = ["src/server/precio.ts", "app/api/pedidos/route.ts"];
    const key = await ticket({ se_ve: true, muestra: muestra(VIEW.producto) });
    const r = await deliver(key);
    assert.equal(r.status, "In review", "no CHANGE_PHOTOS_MISSING: nothing is photographed");
    assert.match((r.warnings as string[]).join(" "), /reaches no screen/);
    const t = await row(key);
    assert.deepEqual([t.cambio, t.se_ve, t.muestra], ["no_se_ve", false, null]);
  });

  test("planned none, diff reaches a screen: a muestra is required, naming the screens", async () => {
    files = ["components/boton.tsx"];
    const key = await ticket();
    const e = await refused(deliver(key));
    assert.equal(e.code, "MUESTRA_REQUIRED");
    assert.deepEqual([e.screens, e.ui_files, e.planned], [["/carrito"], ["components/boton.tsx"], undefined]);
  });
});

describe("2. only the screens the diff reaches are photographed", () => {
  test("views on screens the diff does not reach are left out of the photos and of the stored muestra", async () => {
    files = ["components/boton.tsx"];
    const key = await ticket({ se_ve: true });
    // No view opens /carrito: refused, with the screens to show.
    const none = await refused(deliver(key, { muestra: muestra(VIEW.cuenta) }));
    assert.deepEqual([none.code, none.screens, none.views], ["MUESTRA_REQUIRED", ["/carrito"], ["/cuenta"]]);
    // Photos of the carrito only: /cuenta is not asked for.
    await both(key, VIEW.carrito, { image: 7 });
    const r = await deliver(key, { muestra: muestra(VIEW.carrito, VIEW.cuenta) });
    assert.equal(r.status, "In review");
    assert.match((r.warnings as string[]).join(" "), /not photographed: cuenta/);
    const t = await row(key);
    assert.deepEqual(t.muestra.vistas.map((v: Json) => v.key), ["carrito"]);
    assert.deepEqual([t.cambio, t.se_ve], ["se_ve", true]);
    const reach = (await evs(key, STEP_REACH))[0]!;
    assert.deepEqual([reach.screens, reach.dropped_views, reach.internal], [["/carrito"], ["cuenta"], false]);
  });
});

describe("3. every reached screen «igual» makes the step internal", () => {
  test("photos byte for byte the same as before the change: no muestra, no photos, cambio no_se_ve", async () => {
    files = ["components/boton.tsx"];
    const key = await ticket({ se_ve: true });
    await both(key, VIEW.carrito, { commit: BEFORE, image: 3 });
    await both(key, VIEW.carrito, { image: 3 });
    const r = await deliver(key, { muestra: muestra(VIEW.carrito) });
    assert.equal(r.status, "In review");
    const t = await row(key);
    assert.deepEqual([t.cambio, t.se_ve, t.muestra], ["no_se_ve", false, null]);
    const reach = (await evs(key, STEP_REACH))[0]!;
    assert.deepEqual([reach.internal, reach.igual], [true, ["carrito"]]);
    assert.deepEqual(await evs(key, "task.muestra"), []);
    // The visual item closed with the step's passing result, not with photos.
    const { rows } = await raw.query("select r.kind from checks c join results r on r.id = c.evidence_id where c.task_id = (select id from tasks where key = $1) and c.n = 1", [key]);
    assert.equal(rows[0].kind, "unit");
  });

  test("one view that changed keeps the step visible, with its photos", async () => {
    files = ["components/boton.tsx"];
    const key = await ticket({ se_ve: true });
    await both(key, VIEW.carrito, { commit: BEFORE, image: 4 });
    await both(key, VIEW.carrito, { image: 5 });
    await deliver(key, { muestra: muestra(VIEW.carrito) });
    const t = await row(key);
    assert.deepEqual([t.cambio, t.se_ve, !!t.muestra], ["se_ve", true, true]);
    assert.equal((await evs(key, STEP_REACH))[0]!.internal, false);
  });
});

describe("4. a misprediction reaches the owner, recorded", () => {
  test("planned no_se_ve whose diff reaches a screen: MUESTRA_REQUIRED, then route.mismatch on the step and the initiative", async () => {
    files = ["lib/precio.ts"]; // logic, no UI glob: the map says the product page imports it
    const key = await ticket({ se_ve: false });
    const e = await refused(deliver(key));
    assert.deepEqual([e.code, e.planned, e.screens], ["MUESTRA_REQUIRED", "no_se_ve", ["/productos/[id]"]]);
    assert.match(e.hint, /The plan said no_se_ve/);
    await both(key, VIEW.producto, { image: 9 });
    const r = await deliver(key, { muestra: muestra(VIEW.producto) });
    assert.equal(r.status, "In review");
    const t = await row(key);
    assert.deepEqual([t.cambio, t.se_ve], ["se_ve", true]);
    const m = (await evs(key, ROUTE_MISMATCH))[0]!;
    assert.deepEqual([m.kind, m.planned, m.real, m.screens], ["plan", "no_se_ve", "se_ve", ["/productos/[id]"]]);
    const onInitiative = await evs(initiative, ROUTE_MISMATCH);
    assert.deepEqual(onInitiative.map((x) => [x.kind, x.step]), [["plan", key]]);
    // The owner looks at it (no automatic landing), and its history says why in plain words.
    const [{ id }] = (await raw.query("select id from tasks where key = $1", [key])).rows;
    assert.ok((await mismatchedOf(db, [id])).has(id));
    assert.match(h.historiaLine({ type: ROUTE_MISMATCH, payload: m }, etapas.statusWord, "es"), /La predicción falló/);
    // Once a step: a second finish records nothing new.
    await deliver(key, { muestra: muestra(VIEW.producto) }).catch(() => null);
    assert.equal((await evs(key, ROUTE_MISMATCH)).length, 1);

    // «Lo que alcanza» on the step's read: the parts by their names, what the step changes.
    const read = (await (await app.request(`/api/projects/${P}/tasks/${key}`, { headers: owner() })).json()) as Json;
    assert.deepEqual(read.alcance, { parts: [{ name: "Tienda", screens: 2, changed: 1 }, { name: "Mi cuenta", screens: 1, changed: 0 }] });
    const view = alcance.alcanceView(read.alcance);
    assert.deepEqual(view.tiles.map((x: Json) => [x.name, x.state]), [["Tienda", "cambia"], ["Mi cuenta", "sin_tocar"]]);
  });
});

describe("what stays as before", () => {
  test("a diff that cannot be read leaves cambio unknown, so the step asks", async () => {
    files = null;
    const key = await ticket({ se_ve: false });
    const r = await deliver(key);
    assert.match((r.warnings as string[]).join(" "), /could not read/);
    assert.equal((await row(key)).cambio, null);
    const read = (await (await app.request(`/api/projects/${P}/tasks/${key}`, { headers: owner() })).json()) as Json;
    assert.equal(read.alcance, null);
  });

  test("a project whose map was not read keeps the UI-file globs and the plan's mark", async () => {
    await saveMap(db, projectId, { status: "error", error: "no se pudo leer" });
    files = ["lib/precio.ts"];
    const quiet = await ticket({ se_ve: false });
    assert.equal((await deliver(quiet)).status, "In review", "lib/precio.ts is no screen file by the globs");
    files = ["components/boton.tsx"];
    const planned = await ticket({ se_ve: false });
    const r = await deliver(planned);
    assert.match((r.warnings as string[]).join(" "), /se_ve false but it touches screen files/);
    assert.deepEqual(await evs(planned, STEP_REACH), []);
  });
});

// PLA-377: FIL-I93-5 was delivered as 39dee9c, sent back by the final review and delivered again, with nothing new, under
// its whole sha. Read as another commit, its range was empty, so the step «showed nothing» and lost its photos.
describe("the same commit delivered again, short and then whole", () => {
  const BRANCH = "plania/dos-veces";
  const SHORT = COMMIT.slice(0, 7);
  let ini: string;
  const reads: [string, string][] = [];
  const again = (key: string, commit: string, extra: Json = {}) =>
    finish(db, { project: P, key, branch: BRANCH, result: { kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", commit, check_ns: [1, 2] }, pr_url: PR, ...extra } as never, builder as never, {
      deliveryCopy: () => null,
      git,
      // As git answers: nothing between a commit and itself.
      changedFiles: async (_r: string, from: string, to: string) => {
        reads.push([from, to]);
        return from.startsWith(to) || to.startsWith(from) ? [] : ["components/boton.tsx"];
      },
    } as never) as Promise<Json>;
  const step = async () => {
    const key = ((await createTask(db, { project: P, title: "Color", parent_key: ini, scope: "s", checks: ["Se ve", "Pasa"], status: "Ready" } as never, builder)) as Json).key as string;
    await raw.query("update tasks set se_ve = true, cambio = 'se_ve' where key = $1", [key]);
    await claim(db, { project: P, key, action: "claim" } as never, builder);
    return key;
  };
  const sentBack = async (key: string) => {
    await raw.query("update tasks set status = 'Ready' where key = $1", [key]);
    await claim(db, { project: P, key, action: "claim" } as never, builder);
  };
  const idOf = async (key: string) => (await raw.query("select id from tasks where key = $1", [key])).rows[0].id as string;
  const event = (key: string, type: string, payload: Json) =>
    raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, $2, '{"agent":"plania","session_id":"s"}'::jsonb, $3::jsonb from tasks where key = $1`, [key, type, JSON.stringify(payload)]);

  before(async () => {
    ini = ((await createTask(db, { project: P, kind: "initiative", title: "Dos veces" } as never, webCtx)) as Json).key;
    await raw.query("update tasks set branch = $2 where key = $1", [ini, BRANCH]);
    await event(ini, one.ONE_BRANCH_EVENT, { branch: BRANCH, from: null, step_id: null });
  });

  test("the step keeps its range, its visible mark, its muestra and its photos on the final card", async () => {
    const key = await step();
    await both(key, VIEW.carrito, { image: 9 });
    await again(key, SHORT, { muestra: muestra(VIEW.carrito) });
    const first = await evs(key, one.STEP_COMMITS_EVENT);
    await sentBack(key);
    reads.length = 0;
    const r = await again(key, COMMIT);
    assert.equal(r.status, "In review");
    assert.equal(reads.some(([a, b]) => a.startsWith(b) || b.startsWith(a)), false, "never a commit against itself");
    assert.deepEqual(await evs(key, one.STEP_COMMITS_EVENT), first, "no second range");
    const t = await row(key);
    assert.deepEqual([t.cambio, t.se_ve, t.muestra?.vistas.map((v: Json) => v.key)], ["se_ve", true, ["carrito"]]);
    const paso = (await fotosDelCambio(db, P, ini))!.pasos.find((p) => p.key === key)!;
    assert.deepEqual(paso.fotos.map((f) => f.viewport), ["desktop", "phone"]);
  });

  test("an empty range already recorded gives way to the real one before it; a step with only an empty one keeps it", async () => {
    const o = { initiativeId: await idOf(ini), branch: BRANCH };
    const [a, b] = ["a".repeat(40), "b".repeat(40)];
    const key = await step();
    await event(key, one.STEP_COMMITS_EVENT, { from: a, to: b.slice(0, 7), branch: BRANCH });
    await event(key, one.STEP_COMMITS_EVENT, { from: b.slice(0, 7), to: b, branch: BRANCH });
    assert.equal((await one.stepRangeOf(db, await idOf(key)))!.from, a);
    assert.equal((await one.pendingRange(db, await idOf(key), o, b)).from, a);
    assert.equal(await one.nextStepRange(db, await idOf(key), o, b), null);
    const none = await step();
    await event(none, one.STEP_COMMITS_EVENT, { from: b, to: b, branch: BRANCH });
    assert.equal((await one.stepRangeOf(db, await idOf(none)))!.from, b);
  });

});

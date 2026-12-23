// PLA-I114-4: «Tomar fotos» from the Mapa: which screens a pass photographs and at what address, one pass per project,
// the route, and the words. The test copy and the capture are injected; nothing starts a browser or a server.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import type { CaptureInput } from "../src/captures/run.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { saveMap } = await import("../src/screen/map/store.js");
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const F = await import("../src/screen/map/fotos.js");
const D = await import("../ui/src/lib/mapa-door.js");
const V = await import("../ui/src/lib/mapa-vista.js");
// Mapa redesign: the last pass shows as strips (fotosNews); read together they say the line the old door said.
const fotosLine = (f: Parameters<typeof V.fotosNews>[0], language?: "es" | "en"): string | null => {
  const news = V.fotosNews(f, language);
  return news.length ? news.map((n) => n.text).join(" ") : null;
};

test("I114-4: a fixed route is its own address; a route with a value takes a seen one, fixed routes first", () => {
  assert.equal(F.fixedPath("/"), "/");
  assert.equal(F.fixedPath("/(tienda)/cesta"), "/cesta");
  assert.equal(F.fixedPath("/producto/[id]"), null);
  assert.equal(F.fixedPath("/c/:id"), null);
  const all = ["/producto/[id]", "/producto/nuevo", "/producto/[id]/opiniones", "/cesta"];
  const got = F.resolvePaths(all, ["/producto/nuevo", "/producto/42", "/producto/42/opiniones"], all);
  assert.equal(got.get("/producto/[id]"), "/producto/42", "a fixed route's address is never taken for the pattern");
  assert.equal(got.get("/producto/nuevo"), "/producto/nuevo");
  assert.equal(got.get("/producto/[id]/opiniones"), "/producto/42/opiniones");
  assert.equal(F.resolvePaths(["/listas/[id]"], []).get("/listas/[id]"), null);
  assert.deepEqual(F.viewOf("/producto/[id]", "/producto/42"), { key: "mapa-producto-id", label: "/producto/[id]", path: "/producto/42", not_found_heading: true, must_load: true });
  assert.equal(F.viewOf("/", "/").key, "mapa-inicio");
});

describe("I114-4: a photo pass", () => {
  let raw: TestDb;
  let handle: ReturnType<typeof makeDb>;
  let projectId: string;
  before(async () => {
    raw = await resetTestDb();
  });
  after(async () => {
    F.resetFotos();
    await handle?.close();
    await raw.end();
  });
  beforeEach(async () => {
    F.resetFotos();
    await handle?.close();
    await raw.end();
    raw = await resetTestDb();
    handle = makeDb();
    const { rows } = await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id");
    projectId = rows[0].id;
  });
  const still = (path: string, url: string | null = null, viewport = "desktop") =>
    raw.query(
      `insert into capture_stills (project_id, run_id, page_key, page_label, path, viewport, width, status, file, url, side, actor, taken_at)
       values ($1, gen_random_uuid(), 'x', 'x', $2, $5, 1440, 'ok', $3, $4, null, '{"agent":"plania"}', now())`,
      [projectId, path, `${"a".repeat(64)}.png`, url, viewport],
    );
  const copy = { checkout: "/tmp/copia", base_url: "http://localhost:4100", env: {}, branch: "main" };

  test("no map read: refused", async () => {
    assert.deepEqual(await F.takeMapPhotos(handle.db, "tienda"), { ok: false, error: "MAP_NOT_READ" });
    assert.deepEqual(await F.takeMapPhotos(handle.db, "nada"), { ok: false, error: "PROJECT_NOT_FOUND" });
  });

  test("the screens without a photo, on the live copy, at desktop; a value nobody saw asks for an example", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    await still("/"); // Inicio has its photo
    // An address seen for /producto/[id] (a phone still: an address, not the map's desktop photo).
    await still("/p", "http://localhost:3000/producto/42", "phone");
    const asked: CaptureInput[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    F.setFotosDeps({
      live: () => copy,
      capture: async (_db, input) => {
        asked.push(input);
        await held;
        return { run_id: "r", project: "tienda", task_key: null, commit: null, branch: "main", base_url: copy.base_url, ok: 6, failed: 1, stills: input.views!.map((v) => ({ page: v.key, viewport: "desktop", status: v.path === "/admin" ? "error" : "ok", id: v.key, ...(v.path === "/admin" ? { error: "Foto equivocada: «/admin» salió en /login" } : {}) })) };
      },
    });
    const r = await F.takeMapPhotos(handle.db, "tienda");
    assert.ok(r.ok);
    assert.equal(r.fotos.state, "taking");
    // PLA-I115-1: no address seen for opiniones, but /producto/42 leads there: searched for, not asked of the owner.
    assert.deepEqual(r.fotos.needExample, []);
    assert.deepEqual(r.fotos.searching, ["/producto/[id]/opiniones"]);
    assert.equal(r.fotos.asked, 8);
    assert.equal(r.fotos.total, 7);
    // One pass at a time.
    const again = await F.takeMapPhotos(handle.db, "tienda");
    assert.equal(again.ok, false);
    assert.equal(!again.ok && again.error, "PHOTOS_RUNNING");
    release();
    await F.fotosSettled("tienda");
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0]!.viewports, ["desktop"]);
    assert.equal(asked[0]!.base_url, copy.base_url);
    assert.deepEqual(asked[0]!.views!.map((v) => v.path).sort(), ["/admin", "/buscar", "/cesta", "/cuenta", "/cuenta/pedidos", "/entrar", "/producto/42"]);
    const done = F.fotosOf("tienda")!;
    assert.equal(done.state, "done");
    // No page linked to a real opiniones address: it ends needing one, not as a failed photo.
    assert.deepEqual(done.needExample, ["/producto/[id]/opiniones"]);
    assert.equal(done.taken, 6);
    assert.equal(done.failed, 1);
    assert.deepEqual(done.failedRoutes, ["/admin"]);
    // PLA-I114-6: and why, for the screen's panel.
    assert.deepEqual(done.failedWhy, { "/admin": "Foto equivocada: «/admin» salió en /login" });
    assert.equal(D.mapaDoorWords("es").fotoFalloPor(done.failedWhy!["/admin"]!), "La última vez la foto no salió: Foto equivocada: «/admin» salió en /login");
    const door = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
    assert.match(door, /fotos\.failedWhy\?\.\[route\]/);
    assert.match(door, /d\.fotoFalloPor\(failedWhy\)/);
    // PLA-I115-3: no address to type; Plania asked the project for test data itself.
    assert.equal(done.datosPedidos, true);
    assert.equal(fotosLine(done, "es"), "6 fotos nuevas; 1 no salió. 1 pantalla sigue sin foto: en la copia de prueba ningún enlace lleva a ella. Plania ya pidió agregar datos de prueba para fotografiarlas.");
  });

  test("one screen at a typed address; an address of another screen is refused", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const asked: CaptureInput[] = [];
    F.setFotosDeps({ live: () => copy, capture: async (_db, input) => (asked.push(input), { run_id: "r", project: "tienda", task_key: null, commit: null, branch: null, base_url: "", ok: 1, failed: 0, stills: [] }) });
    const bad = await F.takeMapPhotos(handle.db, "tienda", { route: "/producto/[id]/opiniones", path: "/cesta" });
    assert.equal(!bad.ok && bad.error, "PATH_NOT_ROUTE");
    const r = await F.takeMapPhotos(handle.db, "tienda", { route: "/producto/[id]/opiniones", path: "http://localhost:3000/producto/9/opiniones?x=1" });
    assert.ok(r.ok);
    await F.fotosSettled("tienda");
    assert.deepEqual(asked[0]!.views, [{ key: "mapa-producto-id-opiniones", label: "/producto/[id]/opiniones", path: "/producto/9/opiniones", not_found_heading: true, must_load: true }]);
    assert.equal(F.fotosOf("tienda")!.state, "done");
  });

  test("no copy up: it is started and waited for; a copy that fails ends the pass with its reason", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    let t = 0;
    let up = false;
    const started: string[] = [];
    F.setFotosDeps({
      now: () => t,
      sleep: async (ms) => void ((t += ms), (up = t >= 4000)),
      live: () => (up ? copy : null),
      start: async (_db, slug) => (started.push(slug), { phase: "starting", error: null }),
      phase: () => ({ phase: "starting", error: null }),
      capture: async () => ({ run_id: "r", project: "tienda", task_key: null, commit: null, branch: null, base_url: "", ok: 1, failed: 0, stills: [] }),
    });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda", { routes: ["/cesta"] })).ok);
    await F.fotosSettled("tienda");
    assert.deepEqual(started, ["tienda"]);
    assert.equal(F.fotosOf("tienda")!.state, "done");

    F.resetFotos();
    F.setFotosDeps({ sleep: async () => {}, live: () => null, start: async () => ({ phase: "failed", error: "No arrancó: falta pnpm" }), phase: () => null });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda", { routes: ["/cesta"] })).ok);
    await F.fotosSettled("tienda");
    assert.equal(F.fotosOf("tienda")!.state, "failed");
    assert.equal(F.fotosOf("tienda")!.error, "No arrancó: falta pnpm");
    assert.equal(fotosLine(F.fotosOf("tienda"), "es"), "No se pudieron tomar: No arrancó: falta pnpm");
  });

  test("nothing to take: said, nothing starts", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    F.setFotosDeps({ live: () => assert.fail("no copy needed") });
    const r = await F.takeMapPhotos(handle.db, "tienda", { routes: ["/nada"] });
    assert.equal(!r.ok && r.error, "NOTHING_TO_TAKE");
  });
});

test("I114-4: the door's words and helpers", () => {
  assert.equal(fotosLine(null), null);
  const base = { asked: 3, total: 3, taken: 0, failed: 0, needExample: [], failedRoutes: [], error: null, startedAt: "", endedAt: null };
  assert.equal(fotosLine({ ...base, state: "taking" }, "es"), "Tomando 3 fotos en la copia de prueba… Puedes seguir usando Plania; el mapa se llena solo.");
  assert.equal(fotosLine({ ...base, state: "done", taken: 3 }, "es"), "3 fotos nuevas.");
  assert.equal(fotosLine({ ...base, state: "done", total: 0, needExample: ["/a/[id]"] }, "es"), "1 pantalla sigue sin foto: en la copia de prueba ningún enlace lleva a ella.");
  assert.equal(D.mapaDoorWords("es").tomarFaltan(5), "Tomar las 5 que faltan");
  const src = readFileSync(new URL("../src/api/company.ts", import.meta.url), "utf8");
  assert.match(src, /companyRoutes\.post\("\/projects\/:slug\/mapa\/fotos"/);
  assert.match(src, /const fotos = fotosOf\(r\.slug\);/);
  const ui = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
  assert.match(ui, /data-control="tomar-faltan"/);
  assert.match(ui, /data-control="tomar-una"/);
  assert.match(ui, /fotos\?\.state === "taking" \? 4000 : 120_000/);
});

// ---- PLA-I114-5: signed in like the project's own pages; a not-found heading is no photo
const NF = await import("../src/captures/not-found.js");

test("I114-5: views sign in with the test user, as a role under its segment, and signed out on sign-in screens", () => {
  const capture = { session: { user: "prueba@example.com", password_command: "echo x", accounts: [{ as: "admin", user: "admin@example.com" }] } } as never;
  const v = (r: string) => F.viewOf(r, r, capture);
  assert.equal(v("/para-ti").session, true);
  assert.equal(v("/para-ti").as, undefined);
  assert.equal(v("/admin").as, "admin");
  assert.equal(v("/admin/quinielas/1").as, "admin");
  assert.equal(v("/(app)/admin").as, "admin", "route groups are skipped");
  assert.equal(v("/administrar").as, undefined, "a whole segment only");
  for (const r of ["/login", "/entrar", "/registro", "/auth/callback", "/oauth", "/olvide"]) assert.equal(v(r).session, undefined, r);
  assert.equal(F.viewOf("/para-ti", "/para-ti", null).session, undefined, "no test session: signed out");
  assert.equal(v("/para-ti").not_found_heading, true);
});

test("I114-5: a short not-found first heading fails a map photo; plain captures still read only the title", () => {
  const filmia = { title: "Filmia", heads: "Página no encontrada\nTrama de cartelera" };
  assert.equal(NF.notFoundOf(filmia), null, "the title-only reading is unchanged");
  assert.equal(NF.notFoundOf(filmia, { heading: true }), "Página no encontrada");
  assert.equal(NF.notFoundOf({ title: "Filmia", heads: "Tus listas\nNo se encontró la película" }, { heading: true }), null, "only the first heading");
  assert.equal(NF.notFoundOf({ title: "Filmia", heads: "No se encontraron películas" }, { heading: true }), null, "an empty state is a real page");
  const run = readFileSync(new URL("../src/captures/run.ts", import.meta.url), "utf8");
  assert.match(run, /notFoundOf\(await page\.evaluate<PageHeads>\(PAGE_HEADS_SCRIPT\)\.catch\(\(\) => null\), \{ heading: !!pg\.not_found_heading \}\)/);
});

// ---- PLA-I114-7: screens that only lead elsewhere, and a failure that hides an older photo
const { mapRead } = await import("../src/screen/map/store.js");

describe("I114-7: redirects and failures read from the stills", () => {
  let raw: TestDb;
  let handle: ReturnType<typeof makeDb>;
  let projectId: string;
  before(async () => {
    raw = await resetTestDb();
  });
  after(async () => {
    await handle?.close();
    await raw.end();
  });
  beforeEach(async () => {
    await handle?.close();
    await raw.end();
    raw = await resetTestDb();
    handle = makeDb();
    const { rows } = await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id");
    projectId = rows[0].id;
  });
  const still = (key: string, path: string, at: string, more: { status?: string; url?: string | null; error?: string | null } = {}) =>
    raw.query(
      `insert into capture_stills (project_id, run_id, page_key, page_label, path, viewport, width, status, file, url, error, side, actor, taken_at)
       values ($1, gen_random_uuid(), $2, $2, $3, 'desktop', 1440, $4, $5, $6, $7, null, '{"agent":"plania"}', $8) returning id`,
      [projectId, key, path, more.status ?? "ok", (more.status ?? "ok") === "ok" ? `${"a".repeat(64)}.png` : null, more.url ?? null, more.error ?? null, at],
    );

  test("a map photo that landed elsewhere leads there; one that failed keeps its reason and hides the older photo", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    await still("x", "/cesta", "2026-01-01T00:00:00Z");
    // /cesta only leads to /buscar now; /buscar has its photo.
    await still("mapa-cesta", "/cesta", "2026-01-02T00:00:00Z", { status: "error", url: "http://localhost:3000/buscar?q=", error: "Foto equivocada" });
    await still("x", "/buscar", "2026-01-01T00:00:00Z");
    // /admin: an old photo, then a not-found failure of the Mapa's pass.
    await still("x", "/admin", "2026-01-01T00:00:00Z");
    await still("mapa-admin", "/admin", "2026-01-02T00:00:00Z", { status: "error", error: "/admin muestra la página de «no encontrada»" });
    // /cuenta sent to the login: a session problem, not a redirect.
    await still("mapa-cuenta", "/cuenta", "2026-01-02T00:00:00Z", { status: "error", url: "http://localhost:3000/entrar", error: "Foto equivocada: salió en /entrar" });
    // Another capture's failure (not the Mapa's) does not hide anything.
    await still("x", "/entrar", "2026-01-01T00:00:00Z");
    await still("entrar", "/entrar", "2026-01-03T00:00:00Z", { status: "error", error: "timeout" });
    const r = (await mapRead(handle.db, "tienda"))!.read!;
    assert.deepEqual(r.redirects, { "/cesta": "/buscar" });
    assert.deepEqual(r.fallos, { "/admin": "/admin muestra la página de «no encontrada»", "/cuenta": "Foto equivocada: salió en /entrar" });
    assert.deepEqual(Object.keys(r.photos!).sort(), ["/buscar", "/entrar"]);

    // The door: /cesta leads to Buscar with its photo and is not missing; /admin says why.
    const map = r as never as import("../ui/src/lib/mapa-door.js").MapaMap;
    const cesta = D.screenView(map, "/cesta", Date.now(), "es")!;
    assert.equal(cesta.leads!.path, "/buscar");
    assert.equal(cesta.leads!.screen!.route, "/buscar");
    assert.equal(cesta.leads!.photo, r.photos!["/buscar"]!.url);
    assert.equal(D.missingRoutes(map).includes("/cesta"), false);
    assert.equal(D.screenView(map, "/admin", Date.now(), "es")!.fallo, "/admin muestra la página de «no encontrada»");
    assert.equal(D.screenView(map, "/admin", Date.now(), "es")!.photo, null);
    assert.equal(D.screenAt(map, "/producto/42")!.route, "/producto/[id]");
    assert.equal(D.screenAt(map, "/nada"), null);

    // A pass never asks again for a screen that only leads elsewhere.
    const asked: CaptureInput[] = [];
    F.resetFotos();
    F.setFotosDeps({ live: () => ({ checkout: "/tmp", base_url: "http://x", env: {}, branch: "main" }), capture: async (_db, input) => (asked.push(input), { run_id: "r", project: "tienda", task_key: null, commit: null, branch: null, base_url: "", ok: 0, failed: 0, stills: [] }) });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda")).ok);
    await F.fotosSettled("tienda");
    assert.equal(asked[0]!.views!.some((v) => v.path === "/cesta"), false);
    assert.equal(asked[0]!.views!.some((v) => v.path === "/admin"), true, "a failure is tried again");
    F.resetFotos();
  });
});

test("I114-7: a pass counts screens that lead elsewhere apart from failures", async () => {
  const w = D.mapaDoorWords("es");
  assert.equal(w.fotosDone(36, 1, 4), "36 fotos nuevas; 4 pantallas solo llevan a otra; 1 no salió.");
  assert.equal(w.fotosDone(0, 0, 1), "1 pantalla solo lleva a otra.");
  assert.equal(w.fotosDone(0, 2, 0), "2 fotos no salieron.");
  const src = readFileSync(new URL("../src/screen/map/fotos.ts", import.meta.url), "utf8");
  assert.match(src, /else if \(leads\(got\)\) redirected\+\+;/);
  const ui = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
  assert.match(ui, /data-control="lleva-a"/);
  // Mapa redesign: the count leaves out screens that lead elsewhere (mapaChips, tested in mapa-vista.test.ts).
  assert.match(ui, /d\.photosLine\(chips\.withPhoto, chips\.photographable\)/);
});

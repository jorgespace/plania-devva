// PLA-I110-1: the app map's skeleton. Migration 0106 runs twice, a sample app's map saves and loads whole, a new read
// replaces the old one, a read that contradicts itself is refused, and the Mapa door's route and words.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { saveMap, mapRead, MapInvalid } = await import("../src/screen/map/store.js");
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const ui = await import("../ui/src/lib/mapa.js");
const corr = await import("../ui/src/lib/corriente.js");

let raw: TestDb;
let handle: ReturnType<typeof makeDb>;
let projectId: string;
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });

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

describe("the map in the database", () => {
  test("a project not read yet has no map, and an unknown one is null", async () => {
    assert.deepEqual(await mapRead(handle.db, "tienda"), { slug: "tienda", read: null });
    assert.equal(await mapRead(handle.db, "nada"), null);
  });

  test("the sample app's map saves and loads whole", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP, new Date("2026-01-02T03:04:05Z"));
    const r = (await mapRead(handle.db, "tienda"))!;
    assert.equal(r.read?.status, "ok");
    assert.equal(r.read?.home, "/");
    assert.equal(r.read?.readAt, "2026-01-02T03:04:05.000Z");
    assert.equal(r.read?.screens.length, SAMPLE_MAP.screens!.length);
    assert.equal(r.read?.links.length, SAMPLE_MAP.links!.length);
    assert.deepEqual(r.read?.parts.find((p) => p.key === "producto"), { key: "producto", name: "Producto", nameBy: "reader", place: "abre", menuOrder: null, screens: 2 });
    assert.deepEqual(r.read?.parts.filter((p) => p.place === "barra").map((p) => p.key), ["buscar", "cesta", "cuenta"]);
    assert.deepEqual(r.read?.screens.find((s) => s.route === "/cesta")?.files, ["src/app/cesta/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"]);
    assert.equal(r.read?.pieces.find((p) => p.name === "Cabecera")?.routes.length, 7);
    // The screens a file reaches: the index the reach of a change will use (PLA-I110-5).
    const { rows } = await raw.query("select route from app_map_screens where files && $1 order by route", [["src/lib/precio.ts"]]);
    assert.deepEqual(rows.map((x) => x.route), ["/buscar", "/cesta", "/cuenta/pedidos", "/producto/[id]"]);
  });

  test("a new read replaces the old one whole", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    await saveMap(handle.db, projectId, { status: "sin_pantallas", commit: "abc1234def" });
    const r = (await mapRead(handle.db, "tienda"))!;
    assert.equal(r.read?.status, "sin_pantallas");
    assert.deepEqual([r.read?.parts.length, r.read?.screens.length, r.read?.links.length, r.read?.pieces.length], [0, 0, 0, 0]);
    const { rows } = await raw.query("select (select count(*) from app_maps)::int as maps, (select count(*) from app_map_screens)::int as screens");
    assert.deepEqual(rows[0], { maps: 1, screens: 0 });
  });

  test("a read that contradicts itself is refused and the old map stays", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const bad = [
      { ...SAMPLE_MAP, screens: [...SAMPLE_MAP.screens!, { route: "/x", file: "x.tsx", part: "nada", files: [] }] },
      { ...SAMPLE_MAP, links: [{ from: "/", to: "/nada" }] },
      { ...SAMPLE_MAP, home: "/nada" },
      { ...SAMPLE_MAP, status: "sin_pantallas" as const },
    ];
    for (const m of bad) await assert.rejects(saveMap(handle.db, projectId, m), MapInvalid);
    assert.equal((await mapRead(handle.db, "tienda"))?.read?.screens.length, SAMPLE_MAP.screens!.length);
  });

  test("deleting the project deletes its map", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    await raw.query("delete from projects where id = $1", [projectId]);
    const { rows } = await raw.query("select (select count(*) from app_maps)::int + (select count(*) from app_map_screens)::int as n");
    assert.equal(rows[0].n, 0);
  });
});

describe("the Mapa door", () => {
  test("the route answers the map to the owner, 404 for an unknown project", async () => {
    let res = await app.request("/api/company/projects/tienda/mapa", { headers: owner() });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { slug: "tienda", read: null });
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    res = await app.request("/api/company/projects/tienda/mapa", { headers: owner() });
    assert.equal(((await res.json()) as { read: { screens: unknown[] } }).read.screens.length, 9);
    res = await app.request("/api/company/projects/nada/mapa", { headers: owner() });
    assert.equal(res.status, 404);
  });

  test("the route needs the owner's session", async () => {
    const res = await app.request("/api/company/projects/tienda/mapa");
    assert.ok(res.status === 401 || res.status === 403, `status ${res.status}`);
  });

  test("Mapa sits between Todo and Equipo", () => {
    const doors = ["panel", "todo", ...corr.DOORS];
    assert.equal(doors.indexOf("mapa"), doors.indexOf("todo") + 1);
    assert.equal(doors.indexOf("equipo"), doors.indexOf("mapa") + 1);
    assert.equal(corr.tabOf("mapa"), "mapa");
    assert.equal(corr.CORRIENTE_LIB_WORDS.es.tab.mapa, "Mapa");
  });

  test("the door's states and words", async () => {
    const es = ui.mapaWords("es");
    const unread = { slug: "tienda", read: null };
    assert.equal(ui.mapaState(unread), "unread");
    assert.equal(es.unread, "El mapa aún no se ha leído");
    assert.equal(ui.mapaDoorCount(unread, "es"), null);
    assert.equal(ui.mapaHead(unread, "es"), null);
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const read = (await mapRead(handle.db, "tienda"))!;
    assert.equal(ui.mapaState(read), "map");
    assert.equal(ui.mapaDoorCount(read, "es"), "9 PANTALLAS");
    assert.deepEqual(ui.mapaHead(read, "es"), { summary: "9 pantallas · 7 partes", from: "leído de 0000000" });
    const none = { slug: "tienda", read: { ...read.read!, status: "sin_pantallas" as const, screens: [], parts: [] } };
    assert.equal(ui.mapaState(none), "none");
    assert.equal(ui.mapaDoorCount(none, "es"), null);
    assert.equal(ui.mapaState({ slug: "tienda", read: { ...read.read!, status: "error" as const } }), "failed");
    // Plain Spanish, no keys or branch names on the screen.
    for (const s of [es.unread, es.unreadLine, es.none, es.noneLine, es.failed]) assert.doesNotMatch(s, /PLA-|\bmain\b|sandbox/);
  });
});

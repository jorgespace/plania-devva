// PLA-I115-3: the Mapa never asks the owner to type an address. A screen Plania could not reach says why in plain
// words, and Plania itself files one ticket in the project asking for the missing test data (not a second while open).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { saveMap } = await import("../src/screen/map/store.js");
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const F = await import("../src/screen/map/fotos.js");
const D = await import("../ui/src/lib/mapa-door.js");

test("I115-3: no word or control on the Mapa asks the owner to type an address", () => {
  for (const lang of ["es", "en"] as const) {
    const w = D.mapaDoorWords(lang) as Record<string, unknown>;
    for (const k of ["ejemploLabel", "ejemploHint", "ejemploBad", "needExample"]) assert.equal(w[k], undefined, `${lang}.${k}`);
    const all = Object.values(w)
      .map((v) => {
        if (typeof v !== "function") return String(v);
        try {
          return String((v as (...a: unknown[]) => unknown)(1, 1, 1));
        } catch {
          return "";
        }
      })
      .join("\n");
    assert.doesNotMatch(all, /escribe una|dirección de ejemplo|type one|example address/i, lang);
  }
  const ui = readFileSync(new URL("../ui/src/components/corriente/mapa.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ui, /tomar-ejemplo|mapa-ejemplo|ejemploHint/);
  const base = { state: "done" as const, asked: 1, total: 0, taken: 0, failed: 0, needExample: ["/retos/[id]"], failedRoutes: [], error: null, startedAt: "", endedAt: "" };
  assert.equal(D.screenFotoLine({ ...base, datosPedidos: true }, "/retos/[id]", "es"), "Sin foto todavía: en la copia de prueba ningún enlace lleva a esta pantalla. Plania ya pidió agregar datos de prueba para fotografiarla.");
  assert.equal(D.screenFotoLine(base, "/retos/[id]", "es"), "Sin foto todavía: en la copia de prueba ningún enlace lleva a esta pantalla, así que no hay qué fotografiar.");
  assert.equal(D.screenFotoLine({ ...base, state: "taking", needExample: [], searching: ["/retos/[id]"] }, "/retos/[id]", "es"), "Plania busca una dirección real de esta pantalla abriendo las que llevan a ella.");
  assert.equal(D.screenFotoLine(base, "/otra", "es"), null);
  assert.doesNotMatch(D.screenFotoLine({ ...base, datosPedidos: true }, "/retos/[id]", "es")!, /[A-Z]{2,}-\d/, "no ticket keys");
});

describe("I115-3: the test-data ticket", () => {
  let raw: TestDb;
  let handle: ReturnType<typeof makeDb>;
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
    await saveMap(handle.db, rows[0].id, SAMPLE_MAP);
  });
  const copy = { checkout: "/tmp/copia", base_url: "http://localhost:4100", env: {}, branch: "main" };
  const noLinks = async (_db: unknown, input: { views?: { key: string }[] }) => ({ run_id: "r", project: "tienda", task_key: null, commit: null, branch: null, base_url: "", ok: 0, failed: 0, stills: input.views!.map((v) => ({ page: v.key, viewport: "desktop", status: "ok" as const, id: v.key })) });

  test("a pass that leaves screens without an address files one ticket, and not a second while it is open", async () => {
    F.setFotosDeps({ live: () => copy, capture: noLinks });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda", { routes: ["/producto/[id]", "/producto/[id]/opiniones"] })).ok);
    await F.fotosSettled("tienda");
    const done = F.fotosOf("tienda")!;
    assert.deepEqual([...done.needExample].sort(), ["/producto/[id]", "/producto/[id]/opiniones"]);
    assert.equal(done.datosPedidos, true);
    const made = await raw.query("select key, title, status, work_type, origin, scope from tasks where title like 'Datos de prueba%'");
    assert.equal(made.rows.length, 1);
    assert.equal(made.rows[0].status, "Ready");
    assert.equal(made.rows[0].origin, "discovered");
    assert.match(made.rows[0].scope, /`\/producto\/\[id\]\/opiniones`/);
    const checks = await raw.query("select count(*)::int as n from checks c join tasks t on t.id = c.task_id where t.key = $1", [made.rows[0].key]);
    assert.equal(checks.rows[0].n, 2);

    F.resetFotos();
    F.setFotosDeps({ live: () => copy, capture: noLinks });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda", { routes: ["/producto/[id]"] })).ok);
    await F.fotosSettled("tienda");
    assert.equal(F.fotosOf("tienda")!.datosPedidos, true, "the open one still covers it");
    assert.equal((await raw.query("select count(*)::int as n from tasks where title like 'Datos de prueba%'")).rows[0].n, 1);
  });

  test("a pass where every address was found files nothing", async () => {
    F.setFotosDeps({ live: () => copy, capture: async (_db, input) => ({ ...(await noLinks(_db, input)), stills: input.views!.map((v) => ({ page: v.key, viewport: "desktop", status: "ok" as const, id: v.key, links: ["/producto/5", "/producto/5/opiniones"] })) }) });
    assert.ok((await F.takeMapPhotos(handle.db, "tienda", { routes: ["/producto/[id]", "/producto/[id]/opiniones"] })).ok);
    await F.fotosSettled("tienda");
    assert.equal(F.fotosOf("tienda")!.datosPedidos, undefined);
    assert.equal((await raw.query("select count(*)::int as n from tasks where title like 'Datos de prueba%'")).rows[0].n, 0);
  });
});

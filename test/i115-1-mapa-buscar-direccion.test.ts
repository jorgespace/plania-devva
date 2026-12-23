// PLA-I115-1: a Mapa photo pass finds the real address of a screen whose route has a value by itself: it opens the
// pages that lead there, takes the first link that fits, and photographs it, in rounds. Nothing asks the owner.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";
import type { CaptureInput, CaptureSummary } from "../src/captures/run.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { saveMap } = await import("../src/screen/map/store.js");
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const F = await import("../src/screen/map/fotos.js");

test("I115-1: the pages that lead to a route, and the first link that fits it", () => {
  const all = ["/", "/quinielas", "/quinielas/[c]", "/quinielas/[c]/boleta", "/quinielas/grupo/[id]", "/retos/[id]"];
  assert.deepEqual(F.sourcesOf("/quinielas/[c]", all, []), ["/quinielas"], "its parent screen");
  assert.deepEqual(F.sourcesOf("/quinielas/[c]/boleta", all, [{ from: "/", to: "/quinielas/[c]/boleta" }]), ["/", "/quinielas/[c]"]);
  assert.deepEqual(F.sourcesOf("/retos/[id]", all, []), ["/"], "the nearest ancestor that is a screen");
  const fixed = new Set(["/quinielas/nueva"]);
  assert.equal(F.addressFrom("/quinielas/[c]", ["/", "/quinielas/nueva", "/quinielas/oscar-2027/", "/quinielas/globos"], fixed), "/quinielas/oscar-2027");
  assert.equal(F.addressFrom("/quinielas/grupo/[id]", ["/quinielas/oscar-2027"], fixed), null);
});

describe("I115-1: a pass that follows links", () => {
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
  /** A capture whose pages link where `links` says (by the path asked). */
  const capturing = (links: Record<string, string[]>, asked: CaptureInput[], held?: Promise<void>) => async (_db: unknown, input: CaptureInput): Promise<CaptureSummary> => {
    asked.push(input);
    await held;
    const stills = input.views!.map((v) => ({ page: v.key, viewport: "desktop", status: "ok" as const, id: v.key, ...(links[v.path] ? { links: links[v.path] } : {}) }));
    return { run_id: "r", project: "tienda", task_key: null, commit: null, branch: "main", base_url: copy.base_url, ok: stills.length, failed: 0, stills };
  };

  test("a value route is photographed at the address a page links to, and the next one in the chain after it", async () => {
    const asked: CaptureInput[] = [];
    let release!: () => void;
    const held = new Promise<void>((res) => (release = res));
    F.setFotosDeps({ live: () => copy, capture: capturing({ "/": ["/cesta", "/producto/7"], "/producto/7": ["/producto/7/opiniones", "/cesta"] }, asked, held) });
    const r = await F.takeMapPhotos(handle.db, "tienda");
    assert.ok(r.ok);
    assert.deepEqual(r.fotos.needExample, []);
    assert.deepEqual([...r.fotos.searching!].sort(), ["/producto/[id]", "/producto/[id]/opiniones"]);
    release();
    await F.fotosSettled("tienda");
    assert.equal(asked.length, 3, "three rounds: the fixed screens, then the product, then its reviews");
    assert.deepEqual(asked[1]!.views!.map((v) => [v.label, v.path]), [["/producto/[id]", "/producto/7"]]);
    assert.deepEqual(asked[2]!.views!.map((v) => [v.label, v.path]), [["/producto/[id]/opiniones", "/producto/7/opiniones"]]);
    const done = F.fotosOf("tienda")!;
    assert.equal(done.state, "done");
    assert.equal(done.taken, 9);
    assert.equal(done.total, 9);
    assert.deepEqual(done.needExample, []);
    assert.deepEqual(done.searching, []);
  });

  test("pages opened only for their links do not count; a route no page leads to ends needing an address, not failed", async () => {
    const asked: CaptureInput[] = [];
    F.setFotosDeps({ live: () => copy, capture: capturing({ "/buscar": ["/producto/3"] }, asked) });
    const r = await F.takeMapPhotos(handle.db, "tienda", { routes: ["/producto/[id]", "/producto/[id]/opiniones"] });
    assert.ok(r.ok);
    await F.fotosSettled("tienda");
    // Round 1 opens the two pages that link to products, round 2 the product (which links to no reviews).
    assert.deepEqual(asked[0]!.views!.map((v) => v.path).sort(), ["/", "/buscar"]);
    assert.deepEqual(asked[1]!.views!.map((v) => v.path), ["/producto/3"]);
    assert.equal(asked.length, 2);
    const done = F.fotosOf("tienda")!;
    assert.equal(done.taken, 1, "only the product counts");
    assert.equal(done.failed, 0);
    assert.deepEqual(done.needExample, ["/producto/[id]/opiniones"]);
  });
});

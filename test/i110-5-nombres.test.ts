// PLA-I110-5: the parts' names and the agents' read. The product owner proposes names (name_map_parts, name_by po), the
// owner renames from «Renombrar partes» (POST …/mapa/partes, name_by owner), a proposal never replaces the owner's name
// and every name survives the next read. app_map gives agents the map, a screen's files and the screens a list of files
// reaches (screensReached). The kit tells the PO to propose names. Throwaway DB, a neutral shop.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { saveMap, mapRead } = await import("../src/screen/map/store.js");
const { screensReached } = await import("../src/screen/map/reach.js");
const { SAMPLE_MAP } = await import("../src/screen/map/sample.js");
const { PART_NAME_MAX } = await import("../src/screen/map/names.js");
const ui = await import("../ui/src/lib/mapa.js");

type Json = Record<string, any>;
const ROOT = path.resolve(import.meta.dirname, "..");
let raw: TestDb;
let handle: ReturnType<typeof makeDb>;
let client: Client;
let projectId: string;
const PO = { actor: { agent: "Claude Code", session_id: "po-tienda-mapa" } };
const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });

async function call(name: string, args: Json): Promise<Json> {
  const r = (await client.callTool({ name, arguments: { project: "tienda", ...args } })) as { isError?: boolean; content: { text: string }[] };
  const data = JSON.parse(r.content[0]!.text) as Json;
  return r.isError ? { __error: data.error, ...data } : data;
}
const rename = (names: { part: string; name: string | null }[], slug = "tienda") => app.request(`/api/company/projects/${slug}/mapa/partes`, { method: "POST", headers: owner(), body: JSON.stringify({ names }) });
const partsNow = async () => Object.fromEntries((await mapRead(handle.db, "tienda"))!.read!.parts.map((p) => [p.key, [p.name, p.nameBy]]));

before(async () => {
  raw = await resetTestDb();
  handle = makeDb();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(handle.db).connect(serverSide);
  client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
});
after(async () => {
  await client?.close();
  await handle?.close();
  await raw?.end();
});
beforeEach(async () => {
  await raw.query("delete from projects");
  projectId = (await raw.query("insert into projects (slug, title, key_prefix) values ('tienda', 'Tienda', 'TND') returning id")).rows[0].id;
});

describe("the parts' names", () => {
  test("the PO proposes, the owner sees proposals, renames, and his name survives the next read", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    assert.deepEqual((await partsNow()).cuenta, ["Cuenta", "reader"]);
    // The PO proposes names in the owner's words.
    const proposed = await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "  Tu   cuenta " }, { part: "producto", name: "Ficha del producto" }] });
    assert.deepEqual(proposed, { named: [{ part: "cuenta", name: "Tu cuenta", name_by: "po" }, { part: "producto", name: "Ficha del producto", name_by: "po" }], cleared: [], kept: [] });
    let parts = await partsNow();
    assert.deepEqual(parts.cuenta, ["Tu cuenta", "po"], "the owner sees it as a proposal");
    // «Renombrar partes»: the owner renames one and confirms the other as it is.
    let res = await rename([{ part: "cuenta", name: "Mi perfil" }, { part: "producto", name: "Ficha del producto" }]);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { read: { parts: { key: string; name: string; nameBy: string }[] } };
    assert.deepEqual(body.read.parts.find((p) => p.key === "cuenta"), { key: "cuenta", name: "Mi perfil", nameBy: "owner", place: "barra", menuOrder: 3, screens: 2 });
    // A later proposal never replaces the owner's name.
    const again = await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "Cuenta y pedidos" }, { part: "cesta", name: "Tu cesta" }] });
    assert.deepEqual(again.kept, ["cuenta"]);
    assert.deepEqual(again.named.map((n: Json) => n.part), ["cesta"]);
    // The next read replaces the map whole; the names stay.
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    parts = await partsNow();
    assert.deepEqual([parts.cuenta, parts.producto, parts.cesta, parts.buscar], [["Mi perfil", "owner"], ["Ficha del producto", "owner"], ["Tu cesta", "po"], ["Buscar", "reader"]]);
    // A read where the part is gone hides its name; when it comes back, so does the name.
    await saveMap(handle.db, projectId, { status: "sin_pantallas" });
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    assert.deepEqual((await partsNow()).cuenta, ["Mi perfil", "owner"]);
    // null gives a part back the reader's name.
    res = await rename([{ part: "cuenta", name: null }]);
    assert.equal(res.status, 200);
    assert.deepEqual((await partsNow()).cuenta, ["Cuenta", "reader"]);
    // Each write is one project event.
    const { rows } = await raw.query("select payload->>'by' as by from events where type = 'map.parts_named' order by created_at");
    assert.deepEqual(rows.map((r) => r.by), ["po", "owner", "po", "owner"]);
  });

  test("refusals: no map yet, an unknown part, an empty or long name, null from an agent, no session", async () => {
    assert.equal((await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "Tu cuenta" }] })).__error, "MAP_NOT_READ");
    assert.equal((await rename([{ part: "cuenta", name: "Mi perfil" }])).status, 409);
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const unknown = await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "Tu cuenta" }, { part: "nada", name: "Nada" }] });
    assert.equal(unknown.__error, "MAP_PART_UNKNOWN");
    assert.ok(unknown.parts.includes("cuenta"));
    assert.deepEqual((await partsNow()).cuenta, ["Cuenta", "reader"], "nothing was named");
    assert.equal((await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "   " }] })).__error, "MAP_PART_NAME");
    assert.equal((await call("name_map_parts", { ...PO, names: [{ part: "cuenta", name: "x".repeat(PART_NAME_MAX + 1) }] })).__error, "MAP_PART_NAME");
    let res = await rename([{ part: "nada", name: "Nada" }]);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as Json).error, "MAP_PART_UNKNOWN");
    res = await rename([{ part: "cuenta", name: "" }]);
    assert.equal(((await res.json()) as Json).error, "MAP_PART_NAME");
    res = await app.request("/api/company/projects/tienda/mapa/partes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names: [{ part: "cuenta", name: "X" }] }) });
    assert.ok(res.status === 401 || res.status === 403);
    assert.equal((await rename([{ part: "cuenta", name: "X" }], "nada")).status, 404);
  });

  test("the door's words for proposals and renaming are plain Spanish", () => {
    const es = ui.mapaWords("es");
    assert.equal(es.rename, "Renombrar partes");
    assert.equal(es.proposed, "Propuesto por el equipo");
    for (const s of [es.rename, es.proposed, es.reread, es.noRepo]) assert.doesNotMatch(s, /PLA-|\bmain\b|sandbox|_/);
  });
});

describe("app_map, the agents' read", () => {
  test("parts, screens and links; one screen's files; the screens a list of files reaches", async () => {
    assert.equal((await call("app_map", {})).__error, "MAP_NOT_READ");
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    await call("name_map_parts", { ...PO, names: [{ part: "cesta", name: "Tu cesta" }] });
    const m = await call("app_map", {});
    assert.equal(m.status, "ok");
    assert.equal(m.home, "/");
    assert.deepEqual(m.parts.find((p: Json) => p.key === "cesta"), { key: "cesta", name: "Tu cesta", name_by: "po", place: "barra", menu_order: 2, screens: 1 });
    assert.equal(m.screens.length, 9);
    assert.deepEqual(m.screens.find((s: Json) => s.route === "/cesta"), { route: "/cesta", part: "cesta", file: "src/app/cesta/page.tsx", file_count: 3 });
    assert.equal(m.links.length, 6);
    assert.equal(m.screen, undefined);
    assert.equal(m.reached, undefined);
    const one = await call("app_map", { screen: "/producto/[id]" });
    assert.deepEqual(one.screen.files, ["src/app/producto/[id]/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"]);
    assert.equal((await call("app_map", { screen: "/nada" })).__error, "INVALID_FILTER");
    // The screens a change's files reach.
    const r = await call("app_map", { files: ["./src/lib/precio.ts", "README.md"] });
    assert.deepEqual(
      r.reached.map((s: Json) => [s.route, s.part, s.files]),
      [
        ["/buscar", "buscar", ["src/lib/precio.ts"]],
        ["/cesta", "cesta", ["src/lib/precio.ts"]],
        ["/cuenta/pedidos", "cuenta", ["src/lib/precio.ts"]],
        ["/producto/[id]", "producto", ["src/lib/precio.ts"]],
      ],
    );
    assert.deepEqual((await call("app_map", { files: ["README.md"] })).reached, []);
  });

  test("screensReached reads only the project's own map", async () => {
    await saveMap(handle.db, projectId, SAMPLE_MAP);
    const other = (await raw.query("insert into projects (slug, title, key_prefix) values ('otra', 'Otra', 'OTR') returning id")).rows[0].id;
    await saveMap(handle.db, other, { ...SAMPLE_MAP, screens: SAMPLE_MAP.screens!.map((s) => ({ ...s, files: [...s.files, "src/otra.ts"] })) });
    assert.deepEqual(await screensReached(handle.db, projectId, ["src/otra.ts"]), []);
    assert.equal((await screensReached(handle.db, other, ["src/otra.ts"])).length, 9);
    const both = await screensReached(handle.db, projectId, ["src/components/tarjeta.tsx", "src/app/admin/page.tsx"]);
    assert.deepEqual(both.map((s) => [s.route, s.files]), [
      ["/", ["src/components/tarjeta.tsx"]],
      ["/admin", ["src/app/admin/page.tsx"]],
      ["/buscar", ["src/components/tarjeta.tsx"]],
    ]);
    assert.deepEqual(await screensReached(handle.db, projectId, []), []);
  });
});

describe("the kit", () => {
  test("the PO's prompt asks for names in the owner's words, and its run is offered both tools", () => {
    const prompt = readFileSync(path.join(ROOT, "kit/roles/product-owner.md"), "utf8");
    assert.match(prompt, /`name_map_parts`/);
    assert.match(prompt, /`app_map`/);
    assert.match(prompt, /owner's words|his words/);
    const tools = JSON.parse(readFileSync(path.join(ROOT, "kit/tools.json"), "utf8")) as { roles: Record<string, string[]> };
    for (const t of ["app_map", "name_map_parts"]) assert.ok(tools.roles["product-owner"]!.includes(t), t);
  });
});

// Marca redesign (canvas «Todo, Mapa y Marca redesign»): the rules the new screen reads its words from. A face's line
// and tone, where the logo stands as a whole (the bar's count and the Logo pill), the Estilo pill, «hace 5 min», and
// which picture a face shows. Pure functions over a read; no database.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

const ui = await import("../ui/src/lib/marca.js");
const { setLanguageForTests: setLanguage } = await import("../ui/src/lib/i18n.js");
type Read = import("../ui/src/lib/marca.js").MarcaRead;
type Row = import("../ui/src/lib/marca.js").MarcaRow;

const row = (id: string, face: string, state: Row["state"], o: Partial<Row> = {}): Row =>
  ({ id, face, state, path: state === "falta" ? null : `public/${id}.png`, optional: false, checks: [], ...o }) as Row;
const LOGO = { v: 3, source: "upload", variant: "icon", colors: ["#12343b"], theme: "#12343b", versions: 3, chosen: true, at: "2026-12-01T10:00:00Z" };
const read = (rows: Row[], o: Partial<Read> = {}): Read =>
  ({ slug: "p", repo: "ok", logo: LOGO, rows, pedido: null, trip: null, surfaces: {}, commit: "abc", ...o }) as unknown as Read;

beforeEach(() => setLanguage("es"));

describe("a face's line", () => {
  test("everything in the repo says how many, and the optional ones apart", () => {
    const r = read([row("mask", "and", "ok"), row("a192", "and", "ok"), row("mono", "and", "falta", { optional: true })]);
    assert.deepEqual(ui.faceSay(r, "and"), { tone: "green", text: "2 de 2 en el repo · 1 opcional" });
  });
  test("old and missing files are amber, the old ones first", () => {
    const r = read([row("mask", "and", "viejo"), row("a192", "and", "falta")]);
    assert.deepEqual(ui.faceSay(r, "and"), { tone: "amber", text: "1 del logo anterior · 1 falta" });
  });
  test("a file that does not pass the review turns the face red", () => {
    const r = read([row("og", "share", "mal")]);
    assert.deepEqual(ui.faceSay(r, "share"), { tone: "red", text: "1 no pasa la revisión" });
  });
  test("with no logo every face waits for it, and with no repo none is in it", () => {
    const rows = [row("apple", "ios", "falta")];
    assert.deepEqual(ui.faceSay(read(rows, { logo: null }), "ios"), { tone: "gray", text: "espera al logo" });
    assert.deepEqual(ui.faceSay(read(rows, { repo: "none" as Read["repo"] }), "ios"), { tone: "gray", text: "no está en el repo" });
  });
  test("English", () => {
    setLanguage("en");
    const r = read([row("mask", "and", "viejo"), row("a192", "and", "falta")]);
    assert.equal(ui.faceSay(r, "and").tone, "amber");
    assert.doesNotMatch(ui.faceSay(r, "and").text, /logo anterior|falta/);
  });
});

describe("where the logo stands: the bar's count and the Logo pill", () => {
  test("files to bring are counted", () => {
    const r = read([row("mask", "and", "viejo"), row("a192", "and", "falta"), row("apple", "ios", "ok")]);
    assert.deepEqual(ui.logoState(r), { k: "todo", n: 2 });
    assert.equal(ui.marcaDoorSay(r), "2 POR LLEVAR");
    assert.equal(ui.logoTabSay(r), "2 POR LLEVAR");
  });
  test("a request on its way, then all in the repo", () => {
    const way = read([row("mask", "and", "viejo")], { pedido: { key: "X-1", rows: ["mask"] } as unknown as Read["pedido"] });
    assert.equal(ui.marcaDoorSay(way), "EN CAMINO");
    const done = read([row("mask", "and", "ok")]);
    assert.equal(ui.marcaDoorSay(done), "COMPLETA");
    assert.equal(ui.logoTabSay(done), "AL DÍA");
  });
  test("nothing to say without a logo or a repo, or before the read", () => {
    assert.equal(ui.marcaDoorSay(read([], { logo: null })), null);
    assert.equal(ui.marcaDoorSay(read([], { repo: "none" as Read["repo"] })), null);
    assert.equal(ui.marcaDoorSay(undefined), null);
  });
});

describe("the Estilo pill", () => {
  test("changes, on its way, the same as the repo, unknown", () => {
    assert.equal(ui.estiloTabSay(2, false), "2 CAMBIOS");
    assert.equal(ui.estiloTabSay(2, true), "EN CAMINO");
    assert.equal(ui.estiloTabSay(0, false), "AL DÍA");
    assert.equal(ui.estiloTabSay(null, false), null);
  });
});

describe("how long ago", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  test("a moment, minutes, hours, days", () => {
    assert.equal(ui.agoSay("2026-12-20T11:59:40Z", now), "hace un momento");
    assert.equal(ui.agoSay("2026-12-20T11:55:00Z", now), "hace 5 min");
    assert.equal(ui.agoSay("2026-12-20T10:00:00Z", now), "hace 2 horas");
    assert.equal(ui.agoSay("2026-12-19T12:00:00Z", now), "hace 1 día");
    assert.equal(ui.agoSay("not a date", now), "hace un momento");
  });
});

describe("the picture a face shows", () => {
  test("the repo's file when it has one, else what Plania would make", () => {
    const inRepo = ui.facePicture(read([row("apple", "ios", "viejo", { path: "public/apple-touch-icon.png" })]), "ios", "s");
    assert.equal(inRepo?.from, "repo");
    assert.match(inRepo!.src, /apple-touch-icon\.png/);
    const missing = ui.facePicture(read([row("apple", "ios", "falta")]), "ios", "s");
    assert.equal(missing?.from, "plania");
    assert.equal(ui.facePicture(read([], { logo: null }), "ios", "s"), null);
    assert.equal(ui.facePicture(read([]), "cia", "s"), null);
  });
});

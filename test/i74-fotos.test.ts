// PLA-I74-10: photo truth and empty states in the sample. Each sampled page declares the URL it must land on; a photo
// taken on another URL is marked wrong and holds «Aceptar» back with a plain Spanish reason (on the card and in the
// server's accept). Artist's empty-state frames become sample cases, photographed before the muestra's rows load.
// Fake browser, fake copies, test DB only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i74-fotos-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const settings = await import("../src/captures/settings.js");
const { parseMuestra } = await import("../src/captures/muestra.js");
const { runCapture } = await import("../src/captures/run.js");
const prueba = await import("../src/captures/prueba.js");
type Browser = import("../src/captures/chrome.js").Browser;

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
const ctx = { actor: { agent: "t", session_id: "s-i74-10", machine: "ci" } };
const BASE = "http://localhost:3998";

function png(): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(1440, 16);
  b.writeUInt32BE(900, 20);
  return b;
}
// A pretend app: /panel lists one ficha; its link sends the browser to /panel/ajustes instead (the follow that landed on
// the wrong page in the last real run).
const fakeBrowser = (followTo: string) => async (): Promise<Browser> => {
  let at = `${BASE}/`;
  return {
    page: {
      async setViewport() {},
      async goto(url: string) {
        at = url;
        return { status: 200, url };
      },
      async evaluate<T>(js: string): Promise<T> {
        if (js === "location.href") return at as T;
        if (js === "location.pathname") return new URL(at).pathname as T;
        if (js.includes("a ? a.href")) return `${BASE}${followTo}` as T;
        if (js.includes("overlay")) return { overlay: "", body: "ok" } as T;
        throw new Error(`unexpected script ${js.slice(0, 40)}`);
      },
      async screenshot() {
        return png();
      },
    },
    async close() {},
  } as unknown as Browser;
};
const okFetch = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
const exec = async () => ({ code: 0, stdout: "x\n", stderr: "" });

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  const repo = path.join(TMP, "repo");
  mkdirSync(repo, { recursive: true });
  await raw.query(`update projects set settings = settings || jsonb_build_object('capture', $1::jsonb, 'local', jsonb_build_object('repo_path', $2::text)) where slug = 'zigzag'`, [
    JSON.stringify({ start_command: "npm run dev -- --port {port}", port: 3998, pages: [{ key: "inicio", path: "/", label: "Inicio" }] }),
    repo,
  ]);
});
after(async () => {
  prueba.stopAll();
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});

describe("each page declares the URL it must land on", () => {
  test("the default: the path (no query); a follow path: anything under it; a CSS follow: under its path (PLA-I82-3)", () => {
    assert.equal(settings.landingOf({ path: "/panel?tab=citas" }), "/panel");
    assert.equal(settings.landingOf({ path: "/panel", follow: "/panel/novias/" }), "/panel/novias/*");
    assert.equal(settings.landingOf({ path: "/panel", follow: "a.ficha" }), "/panel/**", "PLA-I82-3: a CSS follow lands under its path");
    assert.equal(settings.landingOf({ path: "/panel", follow: "a.ficha", url: "/panel/novias/:id" }), "/panel/novias/:id");
    assert.ok(settings.landsOn("/panel", "http://x/panel/?tab=1"));
    assert.ok(!settings.landsOn("/panel", "http://x/panel/ajustes"));
    assert.ok(settings.landsOn("/panel/novias/*", "http://x/panel/novias/n1"));
    assert.ok(!settings.landsOn("/panel/novias/*", "http://x/panel/novias/"), "an open prefix needs a record after it");
    assert.ok(!settings.landsOn("/panel/novias/*", "http://x/panel/ajustes"));
    assert.ok(settings.landsOn("/panel/novias/:id", "http://x/panel/novias/n1"));
    assert.ok(!settings.landsOn("/panel/novias/:id", "http://x/panel/novias/n1/editar"));
    assert.ok(settings.landsOn("/panel/nov*", "http://x/panel/novias"));
  });

  test("a view and a capture page accept url; a query or a space is refused", () => {
    const m = (url: string) => parseMuestra({ frase: "f", pasos: ["a", "b", "c"], vistas: [{ key: "v", label: "V", path: "/p", url }] });
    assert.ok(m("/p/:id").ok);
    assert.equal(m("/p?x=1").ok, false);
    assert.equal(settings.parseCaptureSettings({ start_command: "x", port: 3000, pages: [{ key: "a", path: "/", label: "A", url: "/ a" }] }).ok, false);
  });

  test("#1 a photo whose final URL differs from its page's declared URL is marked wrong; the right one is kept", async () => {
    const t = await writes.createTask(db, { project: "zigzag", title: "Ficha de la novia", scope: "s", checks: ["c"] } as never, ctx as never);
    const views = [
      { key: "ficha", label: "Ficha de la novia", path: "/panel", follow: "/panel/novias/" },
      { key: "lista", label: "Lista", path: "/panel/ajustes" },
    ];
    const sum = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, task_key: t.key, views, side: "mira", actor: ctx.actor, viewports: ["desktop"] }, { exec, fetch: okFetch, launch: fakeBrowser("/panel/ajustes") });
    const ficha = sum.stills.find((s) => s.page === "ficha")!;
    assert.equal(ficha.status, "error");
    assert.equal(ficha.wrong, true);
    assert.equal(ficha.error, "Foto equivocada: «Ficha de la novia» salió en /panel/ajustes y debía salir en /panel/novias/*");
    const lista = sum.stills.find((s) => s.page === "lista")!;
    assert.equal(lista.status, "ok");
    assert.equal(lista.wrong, undefined);
    const row = (await raw.query(`select status, url from capture_stills where id = $1`, [ficha.id])).rows[0];
    assert.deepEqual([row.status, row.url], ["error", `${BASE}/panel/ajustes`], "the wrong URL is kept with the row");
  });
});







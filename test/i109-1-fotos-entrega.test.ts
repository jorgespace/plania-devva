// PLA-I109-1: a step with no before/after pair shows the builder's own photos on its delivery review, and a clean
// photo of the step's own commit stays current after the step is joined onto the initiative's branch (its head is
// then the commit the join made). Plus the gallery's pure framing (lib/fotos-cambio.ts). Test DB only.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i109-1-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const probador = await import("../src/captures/probador.js");
const store = await import("../src/captures/store.js");
const one = await import("../src/runner/one-branch.js");
const fc = (await import(new URL("../ui/src/lib/fotos-cambio.ts", import.meta.url).href)) as typeof import("../ui/src/lib/fotos-cambio.js");

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
});
after(async () => {
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});

const OWN = "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111";
const MERGE = "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222";
const OLD = "cccc3333cccc3333cccc3333cccc3333cccc3333";
const ctx = { actor: { agent: "t", session_id: "s-i109-1", machine: "ci" } };
const builder = { agent: "taller", session_id: "run-i109-1", machine: "ci" };
const noGit = async () => ({ code: 1, stdout: "", stderr: "no git here" });

async function step(): Promise<{ key: string; id: string; project: string }> {
  const t = await writes.createTask(db, { project: "zigzag", title: "Un paso de una rama", scope: "s", checks: ["ok"] } as never, ctx as never);
  await raw.query(`update tasks set branch = 'jl/i109', status = 'In review', cambio = 'se_ve' where key = $1`, [t.key]);
  const r = (await raw.query(`select id, project_id from tasks where key = $1`, [t.key])).rows[0];
  return { key: t.key, id: r.id, project: r.project_id };
}
const look = (s: { id: string; project: string }, view: string, viewport: string, commit: string, dirty = false) =>
  store.recordStill(db, "zigzag", {
    projectId: s.project,
    taskId: s.id,
    runId: crypto.randomUUID(),
    pageKey: view,
    pageLabel: view,
    path: `/${view}`,
    viewport,
    width: viewport === "phone" ? 390 : 1440,
    height: 2400,
    commit,
    branch: "jl/i109",
    actor: builder,
    side: "mira",
    dirty,
    ok: true,
    png: Buffer.from(`${view}-${viewport}-${commit}-${dirty}`),
    url: `http://localhost:4100/${view}`,
  });
const event = (s: { id: string; project: string; key: string }, type: string, payload: object) =>
  raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) values ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`, [s.project, s.id, s.key, type, JSON.stringify(builder), JSON.stringify(payload)]);

describe("PLA-I109-1: the delivery review shows the builder's photos", () => {
  test("a joined step's clean look photos of its own commit are current; an older or dirty one is not", async () => {
    const s = await step();
    await look(s, "inicio", "desktop", OWN);
    await look(s, "inicio", "phone", OWN);
    await look(s, "lista", "desktop", OLD);
    await look(s, "lista", "phone", OWN, true);
    // The join made MERGE on the initiative's branch; finish recorded the step's range up to it.
    await event(s, one.STEP_INTEGRATED_EVENT, { own: OWN, commit: MERGE, onto: OLD, mode: "merge", branch: "jl/i109" });
    await event(s, one.STEP_COMMITS_EVENT, { from: OLD, to: MERGE, branch: "jl/i109" });
    const r = (await probador.probadorRead(db, "zigzag", s.key, { git: noGit }))!;
    assert.equal("vistas" in r, false, "no before/after pairs any more");
    const byId = Object.fromEntries(r.mira!.map((m) => [`${m.key}/${m.viewport}`, m]));
    assert.equal(byId["inicio/desktop"]!.current, true);
    assert.equal(byId["inicio/phone"]!.current, true);
    assert.equal(byId["lista/desktop"]!.current, false, "a photo of an older commit is stale");
    assert.equal(byId["lista/phone"]!.current, false, "a photo with uncommitted work is stale");
    assert.equal(byId["inicio/desktop"]!.width, 1440);
    assert.equal(byId["inicio/desktop"]!.height, 2400);
  });

  test("without a join, the head is the step's own commit as before", async () => {
    const s = await step();
    await look(s, "inicio", "desktop", OWN);
    await event(s, one.STEP_COMMITS_EVENT, { from: OLD, to: OWN, branch: "jl/i109" });
    const r = (await probador.probadorRead(db, "zigzag", s.key, { git: noGit }))!;
    assert.equal(r.mira![0]!.current, true);
    assert.equal(await one.ownCommitOf(db, s.id, OWN), null);
  });
});

const foto = (o: Partial<import("../ui/src/lib/fotos-cambio.js").Foto> = {}) => ({ id: "f", key: "inicio", label: "Inicio", path: "/", viewport: "desktop", image_url: "/x.png", width: 1440, height: 2400, part: null, current: true, ...o });

describe("PLA-I109: the gallery frames the part that changed", () => {
  test("a part below the first screen is what the thumbnail shows, outlined", () => {
    const v = fc.ventanaOf(foto({ part: { x: 100, y: 1500, w: 1240, h: 500 } }));
    assert.equal(v.whole, false);
    assert.ok(v.y0 > 800, "the window starts below the first screen");
    assert.ok(v.y0 <= 1500 && v.y1 >= 2000, "the whole part is inside the window");
    assert.ok(v.outline && v.outline.y > 0 && v.outline.h > 0.6);
  });
  test("a tall part shows from its top; a tiny one gets room around it", () => {
    const tall = fc.ventanaOf(foto({ part: { x: 0, y: 1000, w: 1440, h: 1300 } }));
    assert.equal(tall.y1 - tall.y0, Math.round(1440 * 0.75));
    assert.ok(tall.y0 >= 950 && tall.y0 <= 1000);
    const tiny = fc.ventanaOf(foto({ part: { x: 600, y: 1200, w: 80, h: 20 } }));
    assert.ok(tiny.y1 - tiny.y0 >= Math.round(1440 * 0.3));
    assert.ok(tiny.y0 < 1200 && tiny.y1 > 1220);
  });
  test("a photo with no part (an old still) shows whole, never a crop of the top", () => {
    assert.deepEqual(fc.ventanaOf(foto()), { y0: 0, y1: 2400, outline: null, whole: true });
  });
  test("a pin tapped on a thumbnail lands on the whole photo where it was tapped", () => {
    const f = foto({ part: { x: 0, y: 1500, w: 1440, h: 400 } });
    const v = fc.ventanaOf(f);
    const p = fc.puntoEnFoto(f, 0.5, 0.5);
    assert.equal(p.x, 0.5);
    assert.ok(Math.abs(p.y * 2400 - (v.y0 + (v.y1 - v.y0) / 2)) < 1);
  });
  test("photos group by page in the order the server sends them; each step keeps its own photo", () => {
    const pages = fc.paginasOf([foto({ id: "1", step: { key: "S-1", title: "Uno", frase: "Cabecera" } }), foto({ id: "2", key: "lista", label: "Lista" }), foto({ id: "3", step: { key: "S-2", title: "Dos", frase: null } }), foto({ id: "4", viewport: "phone" })]);
    assert.deepEqual(pages.map((p) => [p.key, p.fotos.map((f) => f.id)]), [["inicio", ["1", "3", "4"]], ["lista", ["2"]]]);
    assert.deepEqual(fc.widthsOf(pages[0]!), ["desktop", "phone"]);
    assert.deepEqual(fc.fotosAt(pages[0]!, "desktop").map((f) => f.id), ["1", "3"]);
    assert.equal(fc.captionOf(pages[0]!.fotos[0]!), "Cabecera");
    assert.equal(fc.captionOf(pages[0]!.fotos[1]!), "Dos");
  });
});

describe("PLA-I109 browser pass: the release card and a photo still loading", () => {
  test("the release card's reel is framed on the part that changed, like every other photo of the change", async () => {
    const f = fc.reelFoto({ key: "TND-4", label: "Agenda", image_url: "/x.png", part: { x: 0, y: 2300, w: 1440, h: 220 }, width: 1440, height: 3200 });
    assert.equal(f.viewport, "desktop");
    assert.equal(f.current, true, "never marked as an old photo");
    const v = fc.ventanaOf(f);
    assert.equal(v.whole, false);
    assert.ok(v.y0 > 1800 && v.y1 <= 3200, "the window is around the part, not the page's top");
    // Publicar's big sheet frames each step's photo from the reel (lib/publicar-hoja.ts publishSheet uses reelFoto).
    const hoja = (await import("node:fs")).readFileSync(new URL("../ui/src/lib/publicar-hoja.ts", import.meta.url), "utf8");
    assert.match(hoja, /foto: ph \? reelFoto\(ph\) : null/);
    const css = (await import("node:fs")).readFileSync(new URL("../ui/src/corriente.css", import.meta.url), "utf8");
    assert.doesNotMatch(css, /\.cor-reel img \{[^}]*object-position: top/, "the old crop of the page's top is gone");
  });

  test("a framed photo carries its own size, so it loads even though its box starts above the frame", async () => {
    // Without width and height the image has no height until it loads, the framing margin puts its empty box above the
    // frame, and a lazy image out of view never starts: the delivery review stayed on «Cargando la foto…».
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    (globalThis as { React?: unknown }).React = React;
    const { FotoMini } = (await import(new URL("../ui/src/components/corriente/fotos-cambio.tsx", import.meta.url).href)) as { FotoMini: (p: { f: unknown }) => React.ReactElement };
    const html = renderToStaticMarkup(React.createElement(FotoMini, { f: fc.reelFoto({ key: "TND-4", label: "Agenda", image_url: "/x.png", part: { x: 0, y: 2300, w: 1440, h: 220 }, width: 1440, height: 3200 }) }));
    assert.match(html, /<img [^>]*width="1440"[^>]*height="3200"/);
    assert.match(html, /margin-top:-/);
  });
});

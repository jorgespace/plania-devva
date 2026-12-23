// Publicar as one big sheet (canvas «Publicar · la herramienta nueva», approved 2026-12-21). The owner could not tell
// what a release would put in front of users: a line per change and one small photo he could not open. The sheet now
// shows the path, every step with its sentence, its screens, its tests and its photo, the changes from outside Plania,
// and only the checks that are true. Fictional data (Filmia).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const { releaseSteps } = await import("../src/captures/release-steps.js");
const hoja = (await import(new URL("../ui/src/lib/publicar-hoja.ts", import.meta.url).href)) as Record<string, any>;

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ctx = { actor: { agent: "t", session_id: "s-publicar-hoja", machine: "ci" } };

const release = (patch: Record<string, unknown> = {}) => ({
  from: "sandbox",
  into: "main",
  env: "prod",
  ahead: 1,
  tickets: [
    { key: "FIL-41", title: "Cabecera nueva de la ficha de película" },
    { key: "FIL-42", title: "Botón «Ver tráiler» en tono neutro" },
    { key: "FIL-50", title: "Índice de búsqueda más rápido" },
  ],
  open_checks: 0,
  before: 0,
  steps: [
    { key: "FIL-41", frase: "La ficha abre con una foto grande y el título en letra de cine.", where: ["Ficha de película"], se_ve: true, tests: { pass: 48, total: 48 } },
    { key: "FIL-42", frase: "Ya no hay botón naranja.", where: ["Ficha de película"], se_ve: true, tests: { pass: 48, total: 48 } },
    { key: "FIL-50", frase: null, where: [], se_ve: false, tests: { pass: 12, total: 12 } },
  ],
  reel: [{ key: "FIL-41", title: "Cabecera nueva de la ficha de película", label: "Ficha de película", image_url: "/x.png", part: { x: 0, y: 0, w: 1440, h: 400 }, width: 1440, height: 2000 }],
  deploy_host: { provider: "vercel", project: "filmia", url: "https://filmia.app" },
  ...patch,
});
const initiatives = [{ key: "FIL-I3", title: "Ficha más elegante, sin botón naranja", tickets: [{ key: "FIL-41" }, { key: "FIL-42" }] }];

describe("what the sheet lists", () => {
  test("steps go by what was asked, initiatives first; each carries its sentence, screens, tests and photo", () => {
    const s = hoja.publishSheet(release(), initiatives);
    assert.deepEqual(
      s.groups.map((g: any) => [g.title, g.steps.map((x: any) => x.key)]),
      [
        ["Ficha más elegante, sin botón naranja", ["FIL-41", "FIL-42"]],
        [null, ["FIL-50"]],
      ],
    );
    const first = s.steps[0];
    assert.equal(first.frase, "La ficha abre con una foto grande y el título en letra de cine.");
    assert.deepEqual(first.where, ["Ficha de película"]);
    assert.equal(first.foto.image_url, "/x.png", "the reel's photo, framed on its part");
    assert.equal(s.steps[1].foto, null, "a step without a photo in the reel has none");
    assert.equal(s.steps[2].seVe, false);
  });

  test("an older server (no steps) still lists every step by its title", () => {
    const s = hoja.publishSheet(release({ steps: undefined, reel: undefined }), []);
    assert.deepEqual(s.steps.map((x: any) => [x.title, x.frase, x.foto]), [
      ["Cabecera nueva de la ficha de película", null, null],
      ["Botón «Ver tráiler» en tono neutro", null, null],
      ["Índice de búsqueda más rápido", null, null],
    ]);
  });

  test("changes from outside Plania list after the steps, the unreviewed first", () => {
    const s = hoja.publishSheet(release({ extra: [{ title: "Arreglo de otro paso", reviewed: true }, { title: "Favoritos en la cuenta", reviewed: false }] }), initiatives);
    assert.deepEqual(s.outside.map((o: any) => [o.title, o.reviewed]), [
      ["Favoritos en la cuenta", false],
      ["Arreglo de otro paso", true],
    ]);
  });
});

describe("the path and the checks", () => {
  test("the path names the host that puts it live, or says nothing deploys", () => {
    assert.deepEqual(hoja.publishRoute(release(), "es").map((x: any) => x.title), ["Copia de prueba", "Versión principal", "En línea con Vercel"]);
    assert.equal(hoja.publishRoute(release({ deploy_host: null, by_branch: true }), "es")[2].title, "Sin despliegue");
    assert.equal(hoja.publishRoute(release({ deploy_host: null }), "es")[2].title, "Producción");
    assert.equal(hoja.publishRoute(release(), "es")[1].sub, "Recibe los 3 cambios al publicar");
  });

  test("only true things are listed as in order", () => {
    const r = release();
    const s = hoja.publishSheet(r, initiatives);
    assert.deepEqual(hoja.publishChecks(r, s.steps, "es"), [
      "Los 3 cambios están aceptados",
      "Pruebas en verde en los 3 cambios",
      "Los datos de la gente no cambian",
      "Todo lo que sale pasó por Plania",
      "Vercel lo pone en línea solo",
    ]);
    const held = release({ before: 1, migrations: ["0007_favoritos.sql"], extra: [{ title: "Favoritos", reviewed: false }], deploy_host: null });
    const red = release({ steps: [{ key: "FIL-41", frase: null, where: [], se_ve: true, tests: { pass: 40, total: 48 } }] });
    assert.deepEqual(hoja.publishChecks(held, hoja.publishSheet(held).steps, "es"), ["Pruebas en verde en los 3 cambios"], "a step of yours, migrations, an unreviewed change and no host: none of those is «in order»");
    assert.ok(!hoja.publishChecks(red, hoja.publishSheet(red).steps, "es").some((c: string) => c.startsWith("Pruebas")), "failing tests are never called green");
  });

  test("both languages say the same things", () => {
    for (const lang of ["es", "en"]) {
      const r = release();
      assert.equal(hoja.publishChecks(r, hoja.publishSheet(r, initiatives).steps, lang).length, 5);
      assert.equal(hoja.publishRoute(r, lang).length, 3);
    }
  });
});

describe("the sheet", () => {
  test("it is the big sheet over the project, its photo opens large, and the old checks of the sheet still hold", () => {
    const sheet = read("ui/src/components/corriente/hojas.tsx");
    assert.match(sheet, /onClose=\{onClose\} xl top=\{32\}>/);
    assert.match(sheet, /<PublicarCuerpo/);
    assert.match(sheet, /\(rows\.unreviewed > 0 && !unreviewedSeen\)/);
    assert.match(sheet, /if \(document\.querySelector\("\[data-lightbox\]"\)\) return;/, "Esc closes the large photo, not the sheet");
    const body = read("ui/src/components/corriente/publicar-hoja.tsx");
    assert.match(body, /<Grande/);
    assert.match(body, /data-control="publicar-foto"/);
    assert.doesNotMatch(body, /\{s\.key\}<|\{cur\.s\.key\}</, "no ticket key in front of the owner (rule 9)");
  });
});

describe("what the server sends per step", () => {
  let raw: TestDb;
  let db: ReturnType<typeof makeDb>["db"];
  before(async () => {
    raw = await resetTestDb();
    ({ db } = makeDb());
  });
  after(async () => {
    await raw.end();
  });

  test("the sentence, the screens, whether it shows, and the last finished QA lane's tests", async () => {
    const a = await writes.createTask(db, { project: "filmia", title: "Cabecera", scope: "s", checks: ["ok"] } as never, ctx as never);
    const b = await writes.createTask(db, { project: "filmia", title: "Índice", scope: "s", checks: ["ok"] } as never, ctx as never);
    const muestra = { frase: "La ficha abre con una foto grande.", vistas: [{ key: "ficha", label: "Ficha de película", path: "/pelicula/1" }], pasos: ["Abre una película"] };
    await raw.query(`update tasks set muestra = $2::jsonb, se_ve = true where key = $1`, [a.key, JSON.stringify(muestra)]);
    await raw.query(`update tasks set cambio = 'no_se_ve' where key = $1`, [b.key]);
    const [p] = (await raw.query(`select id from projects where slug = 'filmia'`)).rows;
    const [t] = (await raw.query(`select id from tasks where key = $1`, [a.key])).rows;
    const verify = (pass: number, fail: number) => JSON.stringify([{ name: "tests", command: "pnpm test", exit_code: fail ? 1 : 0, ok: !fail, pass, fail, duration_s: 3 }]);
    await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, verify, created_at) values ($1, $2, $3, 'pass', $4::jsonb, now() - interval '1 hour')`, [p.id, t.id, a.key, verify(40, 0)]);
    await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, verify) values ($1, $2, $3, 'pass', $4::jsonb)`, [p.id, t.id, a.key, verify(48, 0)]);
    await raw.query(`insert into qa_lanes (project_id, task_id, task_key, status, verify) values ($1, $2, $3, 'queued', $4::jsonb)`, [p.id, t.id, a.key, verify(0, 0)]);
    const got = await releaseSteps(db, p.id, [{ key: a.key }, { key: b.key }, { key: "FIL-999" }]);
    assert.deepEqual(got, [
      { key: a.key, frase: "La ficha abre con una foto grande.", where: ["Ficha de película"], se_ve: true, tests: { pass: 48, total: 48 } },
      { key: b.key, frase: null, where: [], se_ve: false, tests: null },
    ]);
    assert.match(read("src/api/company-decisions.ts"), /releaseSteps\(db, p\.id, plan\.tickets\)/);
  });
});

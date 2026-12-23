// PLA-I105-4: the photos tell the truth before delivery. A step whose commits touch screen files said «no cambia
// ninguna pantalla» until it was delivered; the builder's own photos (its looks) were stored and shown nowhere; and the
// photo pass photographed again what the builder had already photographed, clean, at the delivered commit. Here: the
// step's read says whether it touches the screen (the stored kind of change, else its diff, read once per commit),
// lists the looks, and the pass takes them as its after side only when every view and size has a clean one of the
// delivered commit. Fake git, processes and browser. Test DB only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i105-4-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const WT_ROOT = path.join(TMP, "worktrees");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const probador = await import("../src/captures/probador.js");
const store = await import("../src/captures/store.js");
const prueba = await import("../src/captures/prueba.js");
const paso = (await import(new URL("../ui/src/lib/ficha-paso.ts", import.meta.url).href)) as Record<string, any>;
type Deps = import("../src/captures/prueba.js").PruebaDeps;
type Json = Record<string, any>;

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];

const HEAD = "5a4db0c5a4db0c5a4db0c5a4db0c5a4db0c5a4db";
const OLDER = "0000111122223333444455556666777788889999";
const fakeGit = async (args: string[]) => {
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "HEAD\n", stderr: "" };
  if (args[0] === "rev-parse") return { code: 0, stdout: `${HEAD}\n`, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let nextPid = 9400;
const fakeSpawn: Deps["spawn"] = () => ({ pid: nextPid++, stdout: { on: () => undefined }, stderr: { on: () => undefined }, once: () => undefined }) as any;
let upPorts = new Set<number>();
const deps = (over: Partial<Deps> = {}): Deps => ({
  git: fakeGit,
  spawn: fakeSpawn,
  kill: () => undefined,
  alive: () => false,
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
  up: async (url) => upPorts.has(Number(new URL(url).port)),
  portBusy: async () => false,
  env: { ...process.env, PLANIA_WORKTREES_ROOT: WT_ROOT },
  pollMs: 5,
  readyMs: 2_000,
  stopGraceMs: 10,
  sweep: false,
  signals: false,
  footprints: false,
  readPg: async () => ({ ok: false }) as never,
  ...over,
});

const REPO = path.join(TMP, "repo");
const SETTINGS = { start_command: "npm run dev -- --port {port}", port: 3000, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] };
const setCapture = (capture: Json) =>
  raw.query(`update projects set settings = settings || jsonb_build_object('capture', $1::jsonb, 'local', jsonb_build_object('repo_path', $2::text)) where slug = 'zigzag'`, [JSON.stringify(capture), REPO]);

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  mkdirSync(REPO, { recursive: true });
  writeFileSync(path.join(REPO, ".env.local"), "X=1\n");
  await setCapture(SETTINGS);
});
after(async () => {
  prueba.stopAll();
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => {
  prueba.resetPrueba();
  prueba.resetPlantillasForTests();
  prueba.setPruebaDeps(deps());
  upPorts = new Set();
});

const ctx = { actor: { agent: "t", session_id: "s-i105-4", machine: "ci" } };
const builder = { agent: "taller", session_id: "run-i105-4", machine: "ci" };
const ids = async (key: string) => (await raw.query(`select t.id, t.project_id from tasks t where t.key = $1`, [key])).rows[0] as { id: string; project_id: string };

/** A step being built: a branch, no muestra, nothing delivered. */
async function building(title: string): Promise<string> {
  const t = await writes.createTask(db, { project: "zigzag", title, scope: "s", checks: ["ok"] } as never, ctx as never);
  await raw.query(`update tasks set branch = $1, status = 'In progress' where key = $2`, [`jl/${t.key.toLowerCase()}`, t.key]);
  return t.key;
}
const WIDTH: Record<string, number> = { desktop: 1440, phone: 390, tablet: 1180 };
/** A look's still, as look.ts stores it (side mira). */
async function lookStill(key: string, o: { view: string; label?: string; path: string; viewport?: string; commit?: string | null; dirty?: boolean; url?: string | null; tag?: string }) {
  const t = await ids(key);
  const vp = o.viewport ?? "desktop";
  return store.recordStill(db, "zigzag", {
    projectId: t.project_id,
    taskId: t.id,
    runId: crypto.randomUUID(),
    pageKey: o.view,
    pageLabel: o.label ?? o.view,
    path: o.path,
    viewport: vp,
    width: WIDTH[vp] ?? 1000,
    height: 900,
    commit: o.commit === undefined ? HEAD : o.commit,
    branch: "jl/x",
    actor: builder,
    side: "mira",
    dirty: Boolean(o.dirty),
    ok: true,
    png: Buffer.from(`mira-${o.view}-${vp}-${o.tag ?? ""}`),
    url: o.url === undefined ? `http://localhost:4100${o.path}` : o.url,
  });
}
/** A git that knows one branch head and what the step's commits change; every call is kept. */
const stepGit = (files: string[] | null, head: string | null = HEAD) => {
  const calls: string[][] = [];
  const git = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "rev-parse") return head ? { code: 0, stdout: `${head}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "unknown revision" };
    if (args[0] === "diff") return files ? { code: 0, stdout: files.join("\n") + "\n", stderr: "" } : { code: 128, stdout: "", stderr: "bad revision" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { git, calls };
};

// ---------------------------------------------------------------- done-when 1

describe("PLA-I105-4: a step that touches the screen never says it changes no screen", () => {
  test("the read says the step's commits touch screen files, from its diff; the page says its photos are not taken yet", async () => {
    const key = await building("Un botón nuevo en la lista");
    const g = stepGit(["src/app/panel/page.tsx", "src/lib/money.ts"]);
    const r = (await probador.probadorRead(db, "zigzag", key, { git: g.git }))!;
    assert.equal(r.toca_pantalla, true);
    assert.equal(r.muestra, null);
    assert.deepEqual(r.mira, []);
    assert.ok(!g.calls.some((a) => a[0] === "fetch"), "a page read never waits on the network");
    const said = paso.sinFotosOf(r, { icon: "now", evidence: [] });
    assert.equal(said.why, "Este paso cambia una pantalla y sus fotos todavía no se han tomado.");
    assert.doesNotMatch(said.why, /no cambia ninguna pantalla/);
    // Delivered, still without photos or a muestra: the same truth, never «no cambia ninguna pantalla».
    const delivered = paso.sinFotosOf(r, { icon: "you", evidence: [{ kind: "test", cite: "pruebas en verde" }] });
    assert.equal(delivered.why, "Este paso cambia una pantalla y sus fotos todavía no se han tomado.");
  });

  test("the diff is read once per step and commit: a page that polls does not run git again", async () => {
    const key = await building("Otro botón");
    const g = stepGit(["ui/src/pages/home.tsx"]);
    await probador.probadorRead(db, "zigzag", key, { git: g.git });
    const n = g.calls.length;
    assert.ok(n > 0);
    const again = (await probador.probadorRead(db, "zigzag", key, { git: g.git }))!;
    assert.equal(again.toca_pantalla, true);
    assert.equal(g.calls.length, n, "the second read asked git nothing");
    // No commit is recorded for a step still being built, so the answer is asked again after a minute.
    const later = (await probador.probadorRead(db, "zigzag", key, { git: g.git, now: () => Date.now() + 61_000 }))!;
    assert.equal(later.toca_pantalla, true);
    assert.ok(g.calls.length > n);
  });

  test("a diff with no screen file is known not to touch the screen; the project's own globs count", async () => {
    const key = await building("Una migración");
    const g = stepGit(["drizzle/migrations/0001_x.sql", "src/lib/db.ts", "src/app/panel/page.test.tsx"]);
    const r = (await probador.probadorRead(db, "zigzag", key, { git: g.git }))!;
    assert.equal(r.toca_pantalla, false);
    assert.equal(paso.sinFotosOf(r, { icon: "ok", evidence: [] }).why, "Este paso no cambia ninguna pantalla, así que no tiene fotos.");
    await setCapture({ ...SETTINGS, ui_globs: ["plantillas/**"] });
    const key2 = await building("Una plantilla");
    const r2 = (await probador.probadorRead(db, "zigzag", key2, { git: stepGit(["plantillas/inicio.html"]).git }))!;
    assert.equal(r2.toca_pantalla, true);
    await setCapture(SETTINGS);
  });

  test("the kind of change finish stored wins and asks git nothing; a diff nobody can read is unknown, never a guess", async () => {
    const seen = await building("Ya entregado, se ve");
    await raw.query(`update tasks set cambio = 'se_ve' where key = $1`, [seen]);
    const g = stepGit(["README.md"]);
    assert.equal((await probador.probadorRead(db, "zigzag", seen, { git: g.git }))!.toca_pantalla, true);
    assert.equal(g.calls.length, 0);
    const hidden = await building("Ya entregado, no se ve");
    await raw.query(`update tasks set cambio = 'no_se_ve' where key = $1`, [hidden]);
    assert.equal((await probador.probadorRead(db, "zigzag", hidden, { git: stepGit(["src/app/x.tsx"]).git }))!.toca_pantalla, false);

    const unknown = await building("Sin repositorio que leer");
    const r = (await probador.probadorRead(db, "zigzag", unknown, { git: stepGit(null).git }))!;
    assert.equal(r.toca_pantalla, null);
    assert.equal(paso.sinFotosOf(r, { icon: "now", evidence: [{ kind: "test", cite: "pruebas" }] }).why, "Cuando Taller entregue este paso, aquí verás las fotos del cambio.", "unknown and not delivered: the photos may still come");
    assert.equal(paso.sinFotosOf(r, { icon: "ok", evidence: [] }).why, "Este paso se entregó sin fotos.", "unknown and delivered: only the fact");
    const thrown = await building("Git que revienta");
    const boom = async () => {
      throw new Error("git is gone");
    };
    assert.equal((await probador.probadorRead(db, "zigzag", thrown, { git: boom }))!.toca_pantalla, null, "never throws");
    const noBranch = await writes.createTask(db, { project: "zigzag", title: "Sin rama", scope: "s", checks: ["ok"] } as never, ctx as never);
    assert.equal((await probador.probadorRead(db, "zigzag", noBranch.key, { git: g.git }))!.toca_pantalla, null);
  });
});

// ---------------------------------------------------------------- done-when 2

describe("PLA-I105-4: the builder's photos are on the step's read before finish", () => {
  test("the newest look per view and size, with whether it is of the step's last commit and clean", async () => {
    const key = await building("Lista con filtros");
    await lookStill(key, { view: "lista", label: "Lista", path: "/panel", commit: OLDER, tag: "old" });
    const fresh = await lookStill(key, { view: "lista", label: "Lista", path: "/panel", tag: "new" });
    const phone = await lookStill(key, { view: "lista", label: "Lista", path: "/panel", viewport: "phone", dirty: true });
    const tablet = await lookStill(key, { view: "lista", label: "Lista", path: "/panel", viewport: "tablet", commit: OLDER });
    const form = await lookStill(key, { view: "alta", label: "Alta", path: "/panel/alta" });
    const r = (await probador.probadorRead(db, "zigzag", key, { git: stepGit(["src/app/panel/page.tsx"]).git }))!;
    assert.deepEqual(
      r.mira.map((m) => [m.key, m.viewport, m.id, m.current, m.dirty]),
      [
        ["alta", "desktop", form.id, true, false],
        ["lista", "desktop", fresh.id, true, false],
        ["lista", "phone", phone.id, false, true],
        ["lista", "tablet", tablet.id, false, false],
      ],
    );
    const one = r.mira[1]!;
    assert.deepEqual(Object.keys(one).sort(), ["commit", "current", "dirty", "height", "id", "image_url", "key", "label", "part", "path", "taken_at", "viewport", "width"]);
    assert.equal(one.image_url, `/api/projects/zigzag/captures/${fresh.id}.png`);
    assert.equal(one.commit, HEAD);
    assert.equal(one.label, "Lista");
    assert.equal(one.path, "/panel");
    // Each with whether it is of the step's last commit: the gallery says so on an old one (lib/fotos-cambio.ts staleOf).
    assert.deepEqual(r.mira.map((m: Json) => [m.label, m.viewport, m.current]), [["Alta", "desktop", true], ["Lista", "desktop", true], ["Lista", "phone", false], ["Lista", "tablet", false]]);
  });

  test("an error still and another ticket's look are not listed", async () => {
    const key = await building("Con una foto fallida");
    const other = await building("Otro paso");
    const t = await ids(key);
    await store.recordStill(db, "zigzag", { projectId: t.project_id, taskId: t.id, runId: crypto.randomUUID(), pageKey: "rota", pageLabel: "Rota", path: "/rota", viewport: "desktop", width: 1440, height: null, commit: HEAD, branch: "jl/x", actor: builder, side: "mira", ok: false, error: "no salió", url: null });
    await lookStill(other, { view: "ajena", path: "/ajena" });
    const r = (await probador.probadorRead(db, "zigzag", key, { git: stepGit([]).git }))!;
    assert.deepEqual(r.mira, []);
  });
});

// ---------------------------------------------------------------- done-when 3 and 4

describe("PLA-I105-4: a look's commit and the delivered one", () => {

  test("a short commit on the still is the same commit by its prefix; seven characters at least", () => {
    assert.equal(probador.sameSha(HEAD, HEAD), true);
    assert.equal(probador.sameSha(HEAD.slice(0, 7), HEAD), true);
    assert.equal(probador.sameSha(HEAD, HEAD.slice(0, 12)), true);
    assert.equal(probador.sameSha(HEAD.slice(0, 6), HEAD), false);
    assert.equal(probador.sameSha(OLDER, HEAD), false);
    assert.equal(probador.sameSha(`${HEAD.slice(0, 39)}0`, HEAD), false, "whole names are compared whole");
    assert.equal(probador.sameSha(null, HEAD), false);
  });





});

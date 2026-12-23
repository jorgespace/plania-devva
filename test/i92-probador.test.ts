// PLA-I92-3 and PLA-I92-4 (guided test 7). Two deliveries reached the owner with «después» photos of the app's
// «Página no encontrada» while El Probador recorded a pass, and QA's photos of a copy whose database did not hold the
// capture user landed on /login. Here: a view that answers 404, or answers 200 with the app's not-found page, is a
// failed photo with its reason and never probador.pass ok; a view's path_command makes its path in the copy; every
// copy database (delivery, test, QA, initiative) runs capture.database.seed_command after its migrations, and a seed
// that fails is the copy's reason and no pass. Fake git, processes, psql and browser. Test DB only.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
const TMP = mkdtempSync(path.join(tmpdir(), "plania-i92-"));
process.env.PLANIA_CAPTURES_DIR = path.join(TMP, "captures");
const WT_ROOT = path.join(TMP, "worktrees");
const { makeDb } = await import("../src/db/client.js");
const writes = await import("../src/mcp/writes.js");
const prueba = await import("../src/captures/prueba.js");
const { runCapture } = await import("../src/captures/run.js");
const { notFoundOf, notFoundInHtml } = await import("../src/captures/not-found.js");
type Deps = import("../src/captures/prueba.js").PruebaDeps;
type Browser = Awaited<ReturnType<import("../src/captures/chrome.js").LaunchBrowser>>;
type Json = Record<string, any>;

const until = async (f: () => boolean | Promise<boolean>, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await f())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];

const HEAD = "5a4db0c5a4db0c5a4db0c5a4db0c5a4db0c5a4db";
const fakeGit = async (args: string[]) => {
  if (args[0] === "worktree" && args[1] === "add") mkdirSync(args[3]!, { recursive: true });
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return { code: 0, stdout: "HEAD\n", stderr: "" };
  if (args[0] === "rev-parse") return { code: 0, stdout: `${HEAD}\n`, stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let nextPid = 9200;
const fakeSpawn: Deps["spawn"] = () => ({ pid: nextPid++, stdout: { on: () => undefined }, stderr: { on: () => undefined }, once: () => undefined }) as any;

// psql, migrate and seed: every command is kept with its env; the seed's exit code is the test's.
let execs: { command: string; cwd: string; env: Record<string, string> }[] = [];
let seedCode = 0;
const SEED = "npm run db:seed:capture";
const MIGRATE = "npm run db:migrate";
const fakeExec: Deps["exec"] = async (command, opts) => {
  execs.push({ command, cwd: opts.cwd, env: (opts.env ?? {}) as Record<string, string> });
  if (command === SEED) return seedCode === 0 ? { code: 0, stdout: "seeded\n", stderr: "" } : { code: seedCode, stdout: "", stderr: "Error: duplicate key value violates unique constraint\n" };
  if (/datname in/.test(command)) return { code: 0, stdout: "", stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
let upPorts = new Set<number>();
const deps = (over: Partial<Deps> = {}): Deps => ({
  git: fakeGit,
  spawn: fakeSpawn,
  kill: () => undefined,
  alive: () => false,
  exec: fakeExec,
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
const APP_URL = "postgres://zz@localhost:5432/zz_dev";
const DB_CFG = { env_var: "DATABASE_URL", migrate_command: MIGRATE, seed_command: SEED };
const SETTINGS = (extra: Json = {}) => ({
  start_command: "npm run dev -- --port {port}",
  port: 3000,
  ready_path: "/",
  pages: [{ key: "inicio", path: "/", label: "Inicio" }],
  ...extra,
});
const setCapture = (capture: Json) =>
  raw.query(`update projects set settings = settings || jsonb_build_object('capture', $1::jsonb, 'local', jsonb_build_object('repo_path', $2::text)) where slug = 'zigzag'`, [JSON.stringify(capture), REPO]);

before(async () => {
  raw = await resetTestDb();
  ({ db } = makeDb());
  mkdirSync(REPO, { recursive: true });
  writeFileSync(path.join(REPO, ".env.local"), `DATABASE_URL=${APP_URL}\nAUTH_SECRET=from-the-app-file\n`);
  await setCapture(SETTINGS());
});
after(async () => {
  prueba.stopAll();
  await raw.end();
  rmSync(TMP, { recursive: true, force: true });
});
beforeEach(async () => {
  prueba.resetPrueba();
  prueba.resetPlantillasForTests();
  prueba.setPruebaDeps(deps());
  execs = [];
  seedCode = 0;
  upPorts = new Set();
  await setCapture(SETTINGS());
});

const ctx = { actor: { agent: "t", session_id: "s-i92", machine: "ci" } };

// ---------------------------------------------------------------- PLA-I92-3: the not-found page

describe("PLA-I92-3: reading the not-found page", () => {
  test("a title that says not found, or Next's 404 heading, is the not-found page; the body never counts", () => {
    assert.equal(notFoundOf({ title: "404: This page could not be found.", heads: "" }), "404: This page could not be found.");
    assert.equal(notFoundOf({ title: "Página no encontrada · Filmia", heads: "Página no encontrada" }), "Página no encontrada");
    assert.equal(notFoundOf({ title: "", heads: "", next404: true }), "404");
    assert.equal(notFoundOf({ title: "Matrix (1999) · Filmia", heads: "Matrix\nReparto" }), null);
    assert.equal(notFoundOf({ title: "Citas", heads: "¿No encuentras tu cita?" }), null);
    assert.equal(notFoundOf(null), null);
    assert.equal(notFoundInHtml(`<html><head><title>404: This page could not be found.</title></head><body><h1 class="next-error-h1">404</h1></body></html>`), "404");
    assert.equal(notFoundInHtml(`<title>No encontrada</title><h1 class="x">Página <b>no encontrada</b></h1>`), "Página no encontrada");
    assert.equal(notFoundInHtml(`<title>Matrix</title><h1>Matrix</h1><p>No se encontraron reseñas</p>`), null, "a sentence in the body is the page's own data");
  });

  test("PLA-I92-3 (review): a heading alone is a real empty state, not the not-found page; empty-state views are never read so", async () => {
    assert.equal(notFoundOf({ title: "Filmia", heads: "No se encontraron películas" }), null, "an empty search");
    assert.equal(notFoundOf({ title: "Filmia", heads: "Página no encontrada" }), null, "a heading counts only with the title");
    assert.equal(notFoundInHtml(`<title>Buscar · Filmia</title><h2>No se encontró la película</h2>`), null);
  });
});

// A browser over a pretend app: /titulos/tmdb/pelicula/603 exists; /titulos/tmdb/movie/603 answers 404;
// /compartir/titulo/x answers 200 with the app's own «Página no encontrada».
const BASE = "http://localhost:3999";
const fakeBrowser = (): (() => Promise<Browser>) => async () => {
  let at = `${BASE}/`;
  return {
    page: {
      async setViewport() {},
      async goto(url: string) {
        at = url;
        const p = new URL(url).pathname;
        return { status: p.startsWith("/titulos/tmdb/movie/") ? 404 : 200, url };
      },
      async evaluate<T>(js: string): Promise<T> {
        if (js === "location.href") return at as T;
        if (js === "location.pathname") return new URL(at).pathname as T;
        if (js.includes("__planiaHeads")) {
          const p = new URL(at).pathname;
          return (p.startsWith("/compartir/titulo/<") || p === "/compartir/titulo/%3Cenlace%3E" ? { title: "Página no encontrada · Filmia", heads: "Página no encontrada", next404: false } : p === "/buscar" ? { title: "Filmia", heads: "No se encontraron películas", next404: false } : { title: "Filmia", heads: "Matrix", next404: false }) as T;
        }
        if (js.includes("overlay")) return { overlay: "", body: "ok" } as T;
        throw new Error(`unexpected script ${js.slice(0, 40)}`);
      },
      async screenshot() {
        return Buffer.from("png");
      },
    },
    async close() {},
  } as unknown as Browser;
};

describe("PLA-I92-3: a view on the not-found page is a failed photo", () => {
  test("404 and a 200 that shows «Página no encontrada» are errors with their reason, marked not_found", async () => {
    const t = await writes.createTask(db, { project: "zigzag", title: "Compartir un título", scope: "s", checks: ["ok"] } as never, ctx as never);
    const views = [
      { key: "ficha", label: "Ficha", path: "/titulos/tmdb/pelicula/603" },
      { key: "mal", label: "Ficha mal escrita", path: "/titulos/tmdb/movie/603" },
      { key: "compartir", label: "Compartir", path: "/compartir/titulo/<enlace>" },
      // PLA-I92-3 (review): an empty search is a real page; a view with estado is never read as the not-found page.
      { key: "buscar", label: "Buscar", path: "/buscar" },
      { key: "estado", label: "Estado", path: "/compartir/titulo/<enlace>", empty_ok: true },
    ];
    const shot = await runCapture(db, { project: "zigzag", checkout: TMP, base_url: BASE, commit: HEAD, branch: "jl/x", task_key: t.key, views, side: "mira", viewports: ["desktop"], actor: ctx.actor }, { launch: fakeBrowser(), fetch: (async () => new Response("ok")) as never, exec: fakeExec as never });
    const by = Object.fromEntries(shot.stills.map((s) => [s.page, s]));
    assert.equal(by.ficha!.status, "ok");
    assert.equal(by.mal!.status, "error");
    assert.equal(by.mal!.not_found, true);
    assert.match(by.mal!.error!, /\/titulos\/tmdb\/movie\/603 muestra la página de «no encontrada» \(404\)/);
    assert.equal(by.compartir!.status, "error");
    assert.equal(by.compartir!.not_found, true);
    assert.match(by.compartir!.error!, /«no encontrada» \(Página no encontrada\)/);
    assert.equal(by.buscar!.status, "ok", "«No se encontraron películas» as a heading is the page's own empty state");
    assert.equal(by.estado!.status, "ok", "empty_ok: the 200 page is never read as not-found");
  });

});


// ---------------------------------------------------------------- PLA-I92-4: the seed on every copy

describe("PLA-I92-4: copy databases run the project's seed after their migrations", () => {
  const wtWithEnv = (name: string) => {
    const wt = path.join(TMP, name);
    mkdirSync(wt, { recursive: true });
    writeFileSync(path.join(wt, ".env.local"), `DATABASE_URL=${APP_URL}\nAUTH_SECRET=from-the-app-file\n`);
    return wt;
  };

  for (const suffix of ["_entrega", "_prueba", "_qa"] as const) {
    test(`${suffix}: migrate, then seed_command, in the checkout, on the copy's database with the app's env file`, async () => {
      const wt = wtWithEnv(`wt${suffix}`);
      const made = await prueba.makeCopyDatabase(db, { slug: "zigzag", wt, envFile: ".env.local", cfg: DB_CFG, suffix, purpose: "test", footprints: false });
      assert.ok(made.ok, JSON.stringify(made));
      const order = execs.map((e) => e.command).filter((c) => c === MIGRATE || c === SEED);
      assert.deepEqual(order, [MIGRATE, SEED]);
      const seed = execs.find((e) => e.command === SEED)!;
      assert.equal(seed.cwd, wt);
      assert.equal(seed.env.DATABASE_URL, `postgres://zz@localhost:5432/zz_dev${suffix}`);
      assert.equal(seed.env.AUTH_SECRET, "from-the-app-file");
    });
  }

  // PLA-I93-5: El mundo's blank copy (which never seeded) went with El mundo.
  test("no seed_command: nothing is guessed", async () => {
    const wt = wtWithEnv("wt-noseed");
    const plain = await prueba.makeCopyDatabase(db, { slug: "zigzag", wt, envFile: ".env.local", cfg: { env_var: "DATABASE_URL", migrate_command: MIGRATE }, suffix: "_entrega", purpose: "t", footprints: false });
    assert.ok(plain.ok);
    assert.equal(execs.filter((e) => e.command === SEED).length, 0);
  });

  test("a failing seed fails the copy with a plain reason and drops its database", async () => {
    seedCode = 1;
    const wt = wtWithEnv("wt-badseed");
    const made = await prueba.makeCopyDatabase(db, { slug: "zigzag", wt, envFile: ".env.local", cfg: DB_CFG, suffix: "_qa", purpose: "t", footprints: false });
    assert.equal(made.ok, false);
    assert.ok(!made.ok && made.error === `No se pudieron cargar los datos de prueba en la base de la copia (${SEED}); sin ellos el usuario de prueba no puede entrar`, JSON.stringify(made));
    assert.ok(!made.ok && made.tail.some((l) => /duplicate key/.test(l)));
    const seedAt = execs.findIndex((e) => e.command === SEED);
    assert.ok(execs.slice(seedAt).some((e) => /drop database if exists zz_dev_qa/.test(e.command)), "the half-made copy is dropped");
  });

  test("an initiative's copy seeds after its migrations on every start", async () => {
    await setCapture(SETTINGS({ database: DB_CFG }));
    upPorts.add(3000);
    upPorts.add(3001);
    await prueba.encenderIni(db, "zigzag", { key: "ZZ-I9", branch: "jl/zz-i9" });
    await until(() => prueba.iniRead("zigzag", "ZZ-I9")?.phase === "live");
    const order = execs.map((e) => e.command).filter((c) => c === MIGRATE || c === SEED);
    assert.deepEqual(order, [MIGRATE, SEED]);
    assert.equal(execs.find((e) => e.command === SEED)!.env.DATABASE_URL, "postgres://zz@localhost:5432/zz_dev_ini_zz_i9");
  });

  test("a failing seed: the initiative's copy fails with the reason", async () => {
    await setCapture(SETTINGS({ database: DB_CFG }));
    seedCode = 1;
    await prueba.encenderIni(db, "zigzag", { key: "ZZ-I8", branch: "jl/zz-i8" });
    await until(() => prueba.iniRead("zigzag", "ZZ-I8")?.phase === "failed");
    assert.match(prueba.iniRead("zigzag", "ZZ-I8")!.error ?? "", /No se pudieron cargar los datos de prueba/);
  });

});

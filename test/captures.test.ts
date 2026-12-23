// PLA-I46-6: capture settings, the capture pipeline and the stills read. A fake browser covers the pipeline's
// rules (both widths, the test user, errors keep the last good still); one run drives the real headless Chrome
// against a tiny local app with a login form, when Chrome is on the machine.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { notNull, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
const STORE = mkdtempSync(path.join(tmpdir(), "plania-captures-test-"));
process.env.PLANIA_CAPTURES_DIR = STORE;
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { makeDb } = await import("../src/db/client.js");
const { createTask } = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const { parseCaptureSettings } = await import("../src/captures/settings.js");
const { runCapture, pngHeight, pageError } = await import("../src/captures/run.js");
const { findChrome, launchChrome } = await import("../src/captures/chrome.js");
const { KEEP_UNTIED } = await import("../src/captures/store.js");
type Browser = import("../src/captures/chrome.js").Browser;
type Exec = import("../src/captures/run.js").Exec;

type Json = Record<string, any>;
const ctx = { actor: { agent: "t", session_id: "s1", machine: "ci" } };
const actor = ctx.actor;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}` });
const read = async (q = ""): Promise<Json> => (await (await app.request(`/api/projects/zigzag/captures${q}`, { headers: jorge() })).json()) as Json;

// Mianovia's capture settings (main wrote them with migration 0047; here they are set with set_project).
const MIANOVIA: Json = {
  start_command: "npm run dev -- --port {port}",
  port: 3000,
  ready_path: "/registro/ejemplo",
  pages: [
    { key: "formulario", path: "/registro/ejemplo", label: "Formulario de bienvenida" },
    { key: "ficha", path: "/panel", label: "Ficha de la novia", session: true, follow: 'a[href^="/panel/novias/"]' },
    { key: "panel", path: "/panel", label: "Panel del equipo", session: true },
  ],
  session: {
    login_path: "/panel/entrar",
    user: "asesora@example.com",
    user_field: "correo",
    password_field: "contrasena",
    password_command: "npm run --silent panel:usuario -- contrasena {user}",
    after_login_prefix: "/panel",
  },
};

// A PNG header is enough for the pipeline (it reads IHDR for the height).
function png(width: number, height: number, tag = ""): Buffer {
  const b = Buffer.alloc(33 + tag.length);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b.write(tag, 33, "ascii");
  return b;
}

const BASE = "http://localhost:3999";
// PLA-166: hydrateAfter: how many readiness checks the login form fails before React attaches; a submit before that is lost.
type Fake = { logins: string[]; shots: string[]; broken: Set<string>; closed: number; hydrateAfter?: number; checks?: number; dropFirstSubmit?: boolean; noFieldsFor?: number; awayWhenIn?: string };
// A browser over a pretend app: /panel/** wants the login; /panel lists one ficha at /panel/novias/n1.
function fakeBrowser(state: Fake, password: () => string | null): () => Promise<Browser> {
  return async () => {
    let at = `${BASE}/`;
    let loggedIn = false;
    let vp = { width: 0, height: 0, scale: 1 };
    return {
      page: {
        async setViewport(v) {
          vp = v;
        },
        async goto(url) {
          const u = new URL(url);
          if (state.broken.has(u.pathname)) return { status: 500, url };
          if (u.pathname.startsWith("/panel") && u.pathname !== "/panel/entrar" && !loggedIn) at = `${BASE}/panel/entrar?desde=${u.pathname}`;
          // PLA-311: an app that sends a signed-in visitor away from a public page (its login page).
          else if (loggedIn && state.awayWhenIn === u.pathname) at = `${BASE}/panel`;
          else at = url;
          return { status: 200, url: at };
        },
        async evaluate<T>(js: string): Promise<T> {
          if (js.includes("__planiaFormReady")) {
            state.checks = (state.checks ?? 0) + 1;
            return (state.checks > (state.hydrateAfter ?? 0)) as T;
          }
          if (js.includes("requestSubmit") && (state.noFieldsFor ?? 0) > 0) {
            // PLA-I87-26: a dev server still compiling the login page: no fields yet.
            state.noFieldsFor! -= 1;
            state.logins.push("nofields");
            return "missing" as T;
          }
          if (js.includes("requestSubmit") && (state.checks ?? 0) <= (state.hydrateAfter ?? 0)) {
            state.logins.push("lost");
            return "ok" as T;
          }
          if (js.includes("requestSubmit") && state.dropFirstSubmit) {
            // PLA-168: a cold dev server that never answers the first submit in time.
            state.dropFirstSubmit = false;
            state.logins.push("slow");
            return "ok" as T;
          }
          if (js.includes("requestSubmit")) {
            const pw = password();
            state.logins.push(js.includes(JSON.stringify("asesora@example.com")) ? "asesora@example.com" : "?");
            loggedIn = pw !== null && js.includes(JSON.stringify(pw));
            at = loggedIn ? `${BASE}/panel` : at;
            return "ok" as T;
          }
          if (js === "location.pathname") return new URL(at).pathname as T;
          if (js === "location.href") return at as T;
          if (js.includes("a ? a.href")) return (new URL(at).pathname === "/panel" ? `${BASE}/panel/novias/n1` : null) as T;
          throw new Error(`unexpected script ${js.slice(0, 40)}`);
        },
        async screenshot() {
          const p = new URL(at).pathname;
          state.shots.push(`${p}@${vp.width}`);
          return png(vp.width * vp.scale, 900 * vp.scale, `${p}@${vp.width}`);
        },
      },
      async close() {
        state.closed++;
      },
    };
  };
}

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let checkout: string;
let lastPassword: string | null = null;
let execCalls: { command: string; stdin?: string; cwd: string; env?: NodeJS.ProcessEnv }[] = [];
let passwordExitCode = 0;
const exec: Exec = async (command, opts) => {
  execCalls.push({ command, stdin: opts.stdin, cwd: opts.cwd, env: opts.env });
  if (command === "git rev-parse HEAD") return { code: 0, stdout: "c0ffee1234567890c0ffee1234567890c0ffee12\n", stderr: "" };
  if (command === "git branch --show-current") return { code: 0, stdout: "jl/mia-i5-3\n", stderr: "" };
  if (passwordExitCode !== 0) return { code: passwordExitCode, stdout: "", stderr: "Error: no existe la cuenta\n" };
  lastPassword = opts.stdin!.split("\n")[0]!;
  return { code: 0, stdout: "Contraseña cambiada.\n", stderr: "" };
};
let appUp = true;
const fakeFetch = (async (url: string | URL) => {
  if (!appUp) throw new TypeError("fetch failed");
  // PLA-153: the fake app sends a signed-out visit to /panel… to its login, like the real one.
  const u = new URL(String(url));
  if (u.pathname.startsWith("/panel") && u.pathname !== "/panel/entrar") return new Response(null, { status: 307, headers: { location: `/panel/entrar?desde=${u.pathname}` } });
  return new Response("ok", { status: 200 });
}) as unknown as typeof fetch;
const fake: Fake = { logins: [], shots: [], broken: new Set(), closed: 0 };
const deps = () => ({ exec, fetch: fakeFetch, launch: fakeBrowser(fake, () => lastPassword) });
const listing = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort();

before(async () => {
  store = await resetTestStore();
  ({ db } = makeDb());
  checkout = mkdtempSync(path.join(tmpdir(), "plania-capture-checkout-"));
  writeFileSync(path.join(checkout, "package.json"), "{}\n");
  const p = await findProject(db, "zigzag");
  await setProject(db, { project: "zigzag", version: p.version, settings: { capture: { ...MIANOVIA, port: 3999 } } }, ctx);
  await createTask(db, { project: "zigzag", title: "Ficha nueva", scope: "s", checks: ["c"] }, ctx);
});

after(async () => {
  await store.end();
  rmSync(STORE, { recursive: true, force: true });
  rmSync(checkout, { recursive: true, force: true });
});

describe("capture settings", () => {
  test("Mianovia's settings parse: start command, port, three pages, the seed's test user", () => {
    const r = parseCaptureSettings(MIANOVIA);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(MIANOVIA.port, 3000);
    assert.deepEqual(
      MIANOVIA.pages.map((p: Json) => [p.key, p.label, Boolean(p.session)]),
      [
        ["formulario", "Formulario de bienvenida", false],
        ["ficha", "Ficha de la novia", true],
        ["panel", "Panel del equipo", true],
      ],
    );
    assert.equal(MIANOVIA.session.user, "asesora@example.com");
    assert.ok(!JSON.stringify(MIANOVIA).match(/contrase(ñ|n)a"\s*:\s*"[^c]/), "no password stored");
  });

  test("set_project refuses a real-looking account, a session page without a session, and an unknown field", async () => {
    const p = await findProject(db, "workia");
    const bad = async (capture: Json) => {
      await assert.rejects(setProject(db, { project: "workia", version: p.version, settings: { capture } }, ctx), (e: Json) => e.code === "INVALID_FILTER" && String(e.detail.field).startsWith("settings.capture"));
    };
    await bad({ ...MIANOVIA, session: { ...MIANOVIA.session, user: "maria.lopez@gmail.com" } });
    await bad({ ...MIANOVIA, session: undefined });
    await bad({ ...MIANOVIA, password: "x" });
    await bad({ ...MIANOVIA, pages: [MIANOVIA.pages[0], MIANOVIA.pages[0]] });
  });
});

describe("capture run (fake browser)", () => {
  let firstRun: Json;

  test("every page at 1440 and 390, tied to the ticket, with commit, branch and time; the panel pages with the test user", async () => {
    const before = listing(checkout);
    firstRun = await runCapture(db, { project: "zigzag", checkout, task_key: "ZIG-01", actor }, deps());
    assert.equal(firstRun.ok, 6);
    assert.equal(firstRun.failed, 0);
    assert.equal(firstRun.commit, "c0ffee1234567890c0ffee1234567890c0ffee12");
    assert.equal(firstRun.branch, "jl/mia-i5-3");
    assert.deepEqual(fake.shots.sort(), ["/panel/novias/n1@1440", "/panel/novias/n1@390", "/panel@1440", "/panel@390", "/registro/ejemplo@1440", "/registro/ejemplo@390"].sort());
    // A fresh password on the seed's test user, typed twice on stdin in the checkout, then used to log in.
    const pw = execCalls.find((c) => c.command.includes("panel:usuario"))!;
    assert.equal(pw.command, "npm run --silent panel:usuario -- contrasena asesora@example.com");
    assert.equal(pw.cwd, checkout);
    // Plania's own database and secrets never reach the app's command.
    assert.ok(pw.env && pw.env.PATH && !("DATABASE_URL" in pw.env) && !("SESSION_SECRET" in pw.env) && !("MCP_BEARER_TOKEN" in pw.env));
    const [a, b] = pw.stdin!.split("\n");
    assert.ok(a && a.length >= 20 && a === b);
    assert.deepEqual(fake.logins, ["asesora@example.com"]);
    assert.equal(fake.closed, 1);
    // Nothing written to the checkout; the files are in the store, one folder per project.
    assert.deepEqual(listing(checkout), before);
    assert.equal(readdirSync(path.join(STORE, "zigzag")).filter((f) => f.endsWith(".png")).length, 6);
    const rows = (await store.find("captureStills")).map((r) => ({ status: r.status, viewport: r.viewport, width: r.width, height: r.height, commit: r.commit, branch: r.branch, tied: r.taskId !== null, taken_at: r.takenAt }));
    assert.equal(rows.length, 6);
    assert.ok(rows.every((r) => r.status === "ok" && r.commit && r.branch === "jl/mia-i5-3" && r.tied && r.taken_at));
    assert.deepEqual([...new Set(rows.map((r) => `${r.viewport}:${r.width}:${r.height}`))].sort(), ["desktop:1440:900", "phone:390:900"]);
  });

  test("the read: each page with its desktop and phone still, and the PNG behind the screen session", async () => {
    const r = await read();
    assert.equal(r.project, "zigzag");
    assert.equal(r.configured, true);
    assert.deepEqual(r.start, { command: "npm run dev -- --port {port}", port: 3999, url: "http://localhost:3999" });
    assert.deepEqual(r.viewports, { desktop: { width: 1440, height: 800 }, phone: { width: 390, height: 844 } });
    assert.deepEqual(
      r.pages.map((p: Json) => [p.key, p.label, p.session]),
      [
        ["formulario", "Formulario de bienvenida", false],
        ["ficha", "Ficha de la novia", true],
        ["panel", "Panel del equipo", true],
      ],
    );
    const ficha = r.pages[1];
    assert.equal(ficha.desktop.error, null);
    assert.equal(ficha.desktop.still.url, `${BASE}/panel/novias/n1`);
    assert.equal(ficha.desktop.still.task_key, "ZIG-01");
    assert.equal(ficha.desktop.still.commit, "c0ffee1234567890c0ffee1234567890c0ffee12");
    assert.equal(ficha.phone.still.width, 390);
    assert.ok(r.last_ok_at && r.last_run_at);
    const img = await app.request(ficha.phone.still.image_url, { headers: jorge() });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.match(Buffer.from(await img.arrayBuffer()).toString("latin1"), /\/panel\/novias\/n1@390/);
    assert.equal((await app.request(ficha.phone.still.image_url)).status, 401);
    assert.equal((await app.request(`/api/projects/workia/captures/${ficha.phone.still.id}.png`, { headers: jorge() })).status, 404);
    assert.equal((await read("?task=ZIG-01")).pages[0].desktop.still.task_key, "ZIG-01");
    assert.equal((await app.request("/api/projects/zigzag/captures?task=ZIG-99", { headers: jorge() })).status, 404);
  });

  test("a page that fails records the error and keeps its last good still", async () => {
    fake.broken.add("/registro/ejemplo");
    const r = await runCapture(db, { project: "zigzag", checkout, actor }, deps());
    fake.broken.clear();
    assert.equal(r.failed, 2);
    assert.deepEqual(
      r.stills.filter((s: Json) => s.status === "error").map((s: Json) => [s.page, s.error]),
      [
        ["formulario", "/registro/ejemplo respondió 500"],
        ["formulario", "/registro/ejemplo respondió 500"],
      ],
    );
    const form = (await read()).pages[0];
    assert.equal(form.desktop.still.task_key, "ZIG-01", "the last good still, from the first run");
    assert.equal(form.desktop.error.message, "/registro/ejemplo respondió 500");
    assert.equal((await read()).pages[2].desktop.error, null, "the other pages took new stills");
  });

  test("the test copy down: every page records why; every last good still stays", async () => {
    appUp = false;
    const r = await runCapture(db, { project: "zigzag", checkout, actor }, deps());
    appUp = true;
    assert.equal(r.ok, 0);
    assert.equal(r.failed, 6);
    const now = await read();
    for (const p of now.pages) {
      for (const v of ["desktop", "phone"]) {
        assert.ok(now.pages.length === 3 && p[v].still, `${p.key} ${v} keeps a still`);
        assert.equal(p[v].error.message, "La copia de prueba no responde en http://localhost:3999");
      }
    }
  });

  test("PLA-311: a page without a session is photographed signed out, before the login, at every size", async () => {
    fake.shots.length = 0;
    fake.logins.length = 0;
    fake.awayWhenIn = "/registro/ejemplo";
    try {
      const r = await runCapture(db, { project: "zigzag", checkout, actor }, deps());
      const pub = r.stills.filter((x) => x.page === "formulario");
      assert.equal(pub.length, 2);
      assert.ok(pub.every((x) => x.status === "ok"), JSON.stringify(pub.map((x) => x.error)));
      assert.deepEqual(fake.shots.slice(0, 2), ["/registro/ejemplo@1440", "/registro/ejemplo@390"], "both sizes before the session pages");
      assert.ok(r.stills.filter((x) => x.page !== "formulario").every((x) => x.status === "ok"), "the session pages still come out");
      assert.deepEqual(fake.logins, ["asesora@example.com"]);
    } finally {
      delete fake.awayWhenIn;
    }
  });

  test("the test user cannot be prepared: the session pages record it, the public page is still taken", async () => {
    passwordExitCode = 1;
    const r = await runCapture(db, { project: "zigzag", checkout, actor }, deps());
    passwordExitCode = 0;
    const of = (page: string) => r.stills.filter((s: Json) => s.page === page);
    assert.ok(of("formulario").length === 2 && of("formulario").every((s: Json) => s.status === "ok"));
    assert.ok([...of("ficha"), ...of("panel")].every((s: Json) => s.status === "error" && s.error === "No se pudo preparar el usuario de prueba: Error: no existe la cuenta"));
    const now = await read();
    assert.equal(now.pages[0].desktop.error, null, "fixed since the 500");
  });

  test("PLA-166: a login form that hydrates late is waited for, then filled once; the submit is not lost", async () => {
    fake.logins.length = 0;
    fake.checks = 0;
    fake.hydrateAfter = 3;
    const r = await runCapture(db, { project: "zigzag", checkout, pages: ["panel"], actor }, { ...deps(), launch: fakeBrowser(fake, () => lastPassword), loginWaitMs: 5000 });
    fake.hydrateAfter = 0;
    assert.equal(r.failed, 0, JSON.stringify(r.stills));
    assert.deepEqual(fake.logins, ["asesora@example.com"], "filled after the form was live, never lost");
    assert.ok((fake.checks ?? 0) >= 4, "it asked until the form was live");
  });

  test("PLA-168: a login the cold app never answers is tried once more, and the pass goes on signed in", async () => {
    fake.logins.length = 0;
    fake.dropFirstSubmit = true;
    const r = await runCapture(db, { project: "zigzag", checkout, pages: ["panel"], actor }, { ...deps(), launch: fakeBrowser(fake, () => lastPassword), loginWaitMs: 600 });
    assert.equal(r.failed, 0, JSON.stringify(r.stills));
    assert.deepEqual(fake.logins, ["slow", "asesora@example.com"]);
  });

  test("PLA-I87-26: a login page with no fields yet is loaded once more and the pass goes on signed in; twice is the error", async () => {
    fake.logins.length = 0;
    fake.noFieldsFor = 1;
    const r = await runCapture(db, { project: "zigzag", checkout, pages: ["panel"], actor }, { ...deps(), launch: fakeBrowser(fake, () => lastPassword), loginWaitMs: 600 });
    assert.equal(r.failed, 0, JSON.stringify(r.stills));
    assert.deepEqual(fake.logins, ["nofields", "asesora@example.com"]);
    fake.logins.length = 0;
    fake.noFieldsFor = 2;
    const twice = await runCapture(db, { project: "zigzag", checkout, pages: ["panel"], actor }, { ...deps(), launch: fakeBrowser(fake, () => lastPassword), loginWaitMs: 600 });
    fake.noFieldsFor = 0;
    assert.equal(twice.ok, 0);
    assert.ok(twice.stills.every((s: Json) => /no tiene los campos/.test(s.error)), JSON.stringify(twice.stills));
    assert.deepEqual(fake.logins, ["nofields", "nofields"], "tried twice, no more");
  });

  test("a wrong password is not a session: the page that asks to log in again is an error, never a still of the login", async () => {
    const r = await runCapture(db, { project: "zigzag", checkout, pages: ["panel"], actor }, { ...deps(), launch: fakeBrowser(fake, () => "not-the-one"), loginWaitMs: 800 });
    assert.equal(r.ok, 0);
    assert.ok(r.stills.every((s: Json) => /No se pudo entrar con asesora@example.com/.test(s.error)));
  });

  test("PLA-153: a view the muestra forgot to mark session, which the app sends to its login, is taken signed in", async () => {
    const views = [
      { key: "vestidos", label: "Vestidos", path: "/panel/novias/n1" },
      { key: "registro", label: "Registro", path: "/registro/ejemplo" },
    ];
    fake.logins.length = 0;
    const r = await runCapture(db, { project: "zigzag", checkout, views, viewports: ["desktop"], actor } as never, deps());
    const of = (page: string) => r.stills.find((s: Json) => s.page === page)!;
    assert.equal(of("vestidos").status, "ok", of("vestidos").error ?? "");
    const row = (await store.get("captureStills", { id: of("vestidos").id }))!;
    assert.equal(row.url, `${BASE}/panel/novias/n1`, "the panel page, not the login");
    assert.equal(of("registro").status, "ok");
    assert.deepEqual(fake.logins, ["asesora@example.com"], "signed in once, for the panel view only");
  });

  test("untied stills are pruned to the last few per page and viewport; a ticket's stills stay", async () => {
    for (let i = 0; i < KEEP_UNTIED + 2; i++) await runCapture(db, { project: "zigzag", checkout, pages: ["formulario"], viewports: ["desktop"], actor }, deps());
    const form = await store.find("captureStills", { pageKey: "formulario", viewport: "desktop", status: "ok" });
    assert.deepEqual({ untied: form.filter((r) => r.taskId === null).length, tied: form.filter((r) => r.taskId !== null).length }, { untied: KEEP_UNTIED, tied: 1 });
    const files = new Set((await store.find("captureStills", { file: notNull() })).map((r) => r.file));
    assert.deepEqual(new Set(readdirSync(path.join(STORE, "zigzag")).filter((f) => f.endsWith(".png"))), files);
  });

  test("a project without capture settings is refused; its read says so", async () => {
    await assert.rejects(runCapture(db, { project: "filmia", checkout, actor }, deps()), (e: Json) => e.code === "INVALID_FILTER");
    const r = (await (await app.request("/api/projects/filmia/captures", { headers: jorge() })).json()) as Json;
    assert.deepEqual([r.configured, r.start, r.pages, r.last_ok_at], [false, null, [], null]);
    assert.equal((await app.request("/api/projects/nope/captures", { headers: jorge() })).status, 404);
  });

  test("pngHeight reads the PNG header in CSS pixels", () => {
    assert.equal(pngHeight(png(780, 1688), 2), 844);
    assert.equal(pngHeight(Buffer.from("nope"), 1), null);
  });
});

// The real thing: headless Chrome, a login form, a cookie, a list with a link to follow.
const chrome = findChrome();
describe("capture run (real headless Chrome)", { skip: chrome ? false : "no Chrome on this machine" }, () => {
  let server: Server;
  let port = 0;
  const secrets = mkdtempSync(path.join(tmpdir(), "plania-capture-pw-"));
  const pwFile = path.join(secrets, "pw.txt");
  const page = (body: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="margin:0;font:16px sans-serif">${body}</body></html>`;

  before(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url!, "http://x");
      const authed = (req.headers.cookie ?? "").includes("sesion=ok");
      const html = (s: number, b: string, h: Record<string, string> = {}) => (res.writeHead(s, { "content-type": "text/html; charset=utf-8", ...h }), res.end(page(b)));
      if (url.pathname === "/registro/ejemplo") return html(200, `<h1>Formulario</h1><div style="height:1400px;background:#fce">x</div>`);
      if (url.pathname === "/panel/entrar" && req.method === "POST") {
        let body = "";
        req.on("data", (d) => (body += d));
        req.on("end", () => {
          const f = new URLSearchParams(body);
          const ok = f.get("correo") === "asesora@example.com" && f.get("contrasena") === readFileSync(pwFile, "utf8").trim();
          if (!ok) {
            html(200, "<p>mal</p>");
            return;
          }
          res.writeHead(303, { location: "/panel", "set-cookie": "sesion=ok; Path=/panel; HttpOnly" });
          res.end();
        });
        return;
      }
      if (url.pathname === "/panel/entrar") return html(200, `<form method="post" action="/panel/entrar"><input name="correo"><input name="contrasena" type="password"><button>Entrar</button></form>`);
      if (url.pathname.startsWith("/panel") && !authed) return (res.writeHead(307, { location: "/panel/entrar" }), res.end());
      if (url.pathname === "/panel") return html(200, `<h1>Panel</h1><a href="/panel/novias/n7?q=1">Ana Ejemplo</a>`);
      if (url.pathname === "/panel/novias/n7") return html(200, `<h1>Ficha de Ana</h1>`);
      // PLA-76: a page that answers 200 but shows Next's dev error overlay; one with only Next's badge; a sheet whose
      // button (no id, no class worth naming) opens the overlay when clicked, so a click is visible as an error.
      const portal = (inner: string) => `<nextjs-portal></nextjs-portal><script>document.querySelector('nextjs-portal').attachShadow({mode:'open'}).innerHTML = ${JSON.stringify(`<style>h1{color:red}</style>${inner}`)};</script>`;
      if (url.pathname === "/roto") return html(200, `<h1>Citas</h1>${portal(`<div><h1>Unhandled Runtime Error</h1><p>Error: relation "citas" does not exist</p></div>`)}`);
      if (url.pathname === "/badge") return html(200, `<h1>Citas</h1>${portal(`<div><button>N</button></div>`)}`);
      if (url.pathname === "/hoja")
        return html(
          200,
          `<h1>Ficha</h1><script>function abrir() { document.body.insertAdjacentHTML('beforeend', '<nextjs-portal></nextjs-portal>'); document.querySelector('nextjs-portal').attachShadow({ mode: 'open' }).innerHTML = '<div><h1>Runtime Error</h1><p>Error: clicked</p></div>'; }</script><div><button onclick="abrir()">Actualizar seguimiento</button></div>`,
        );
      // PLA-105: «Ver horas» loads the times 1.5 s later (as a server action does), then «17:00» can be clicked.
      if (url.pathname === "/tarde")
        return html(
          200,
          `<h1>Mover</h1><script>function ver() { setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<div aria-label="Hora" role="group"><button onclick="abrir()">17:00</button></div>'), 1500); } function abrir() { document.body.insertAdjacentHTML('beforeend', '<nextjs-portal></nextjs-portal>'); document.querySelector('nextjs-portal').attachShadow({ mode: 'open' }).innerHTML = '<div><h1>Runtime Error</h1><p>Error: clicked</p></div>'; }</script><button onclick="ver()">Ver horas</button>`,
        );
      // PLA-I101-2: «Siguiente» stays disabled until «Agregar» is pressed, as a real setup screen did.
      if (url.pathname === "/grupo")
        return html(
          200,
          `<h1>Grupo</h1><script>function abrir() { document.body.insertAdjacentHTML('beforeend', '<nextjs-portal></nextjs-portal>'); document.querySelector('nextjs-portal').attachShadow({ mode: 'open' }).innerHTML = '<div><h1>Runtime Error</h1><p>Error: clicked</p></div>'; }</script><input aria-label="Nombre"><button onclick="document.getElementById('sig').disabled=false">Agregar</button><button id="sig" disabled onclick="abrir()">Siguiente</button><fieldset disabled><button onclick="abrir()">Jugar</button></fieldset>`,
        );
      return html(404, "no");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as { port: number }).port;
  });
  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(secrets, { recursive: true, force: true });
  });

  test("stills at 1440 and 390, the panel and the ficha through the login with the test user", { timeout: 120_000 }, async () => {
    const p = await findProject(db, "micasa");
    await setProject(
      db,
      {
        project: "micasa",
        version: p.version,
        settings: { capture: { ...MIANOVIA, port, session: { ...MIANOVIA.session, password_command: `head -n 1 > ${JSON.stringify(pwFile)}` } } },
      },
      ctx,
    );
    const before = listing(checkout);
    const r = await runCapture(db, { project: "micasa", checkout, base_url: `http://127.0.0.1:${port}`, commit: "abc1234", branch: "sandbox", actor }, { launch: launchChrome });
    assert.equal(r.failed, 0, JSON.stringify(r.stills));
    assert.equal(r.ok, 6);
    assert.deepEqual(listing(checkout), before, "nothing written to the checkout");
    const rows = (await store.find("captureStills", { runId: r.run_id })).map((x) => ({ page_key: x.pageKey, viewport: x.viewport, url: x.url!, file: x.file! }));
    const ficha = rows.find((x) => x.page_key === "ficha" && x.viewport === "phone")!;
    assert.equal(new URL(ficha.url).pathname, "/panel/novias/n7");
    for (const row of rows) {
      const b = readFileSync(path.join(STORE, "micasa", row.file));
      assert.equal(b.readUInt32BE(0), 0x89504e47, "a PNG");
      assert.equal(b.readUInt32BE(16), row.viewport === "desktop" ? 1440 : 780, `${row.page_key} ${row.viewport} width in device pixels`);
    }
    // The panel pages are not the login page: their stills differ from each other and from the form's.
    assert.equal(new Set(rows.filter((x) => x.viewport === "desktop").map((x) => x.file)).size, 3);
  });

  test("PLA-76: a page showing Next's error overlay is an error with its first line, not a still; Next's badge alone is fine", { timeout: 120_000 }, async () => {
    const views = [
      { key: "roto", label: "Roto", path: "/roto" },
      { key: "badge", label: "Con insignia", path: "/badge" },
    ];
    const r = await runCapture(db, { project: "micasa", checkout, base_url: `http://127.0.0.1:${port}`, commit: "abc1234", branch: "sandbox", views, viewports: ["desktop"], actor }, { launch: launchChrome });
    const by = Object.fromEntries(r.stills.map((s: Json) => [s.page, s]));
    assert.equal(by.roto.status, "error");
    assert.equal(by.roto.error, '/roto muestra un error: Unhandled Runtime Error: Error: relation "citas" does not exist');
    assert.equal(by.badge.status, "ok", JSON.stringify(by.badge));
  });

  test("PLA-76: acciones.click takes a button's visible text or a CSS selector", { timeout: 120_000 }, async () => {
    const views = [
      { key: "texto", label: "Por texto", path: "/hoja", acciones: [{ click: "Actualizar seguimiento" }] },
      { key: "selector", label: "Por selector", path: "/hoja", acciones: [{ click: "div > button" }] },
      { key: "nada", label: "No existe", path: "/hoja", acciones: [{ click: "Borrar todo" }] },
    ];
    const r = await runCapture(db, { project: "micasa", checkout, base_url: `http://127.0.0.1:${port}`, commit: "abc1234", branch: "sandbox", views, viewports: ["desktop"], actor }, { launch: launchChrome });
    const by = Object.fromEntries(r.stills.map((s: Json) => [s.page, s.error]));
    // The click opens the page's (fake) error overlay, so a click that happened shows as that error.
    assert.equal(by.texto, "/hoja muestra un error: Runtime Error: Error: clicked");
    assert.equal(by.selector, "/hoja muestra un error: Runtime Error: Error: clicked");
    assert.equal(by.nada, "En /hoja no encontré «Borrar todo»");
  });

  test("PLA-105: an action waits for a target that appears after an async load; one that never appears still fails", { timeout: 120_000 }, async () => {
    const views = [
      { key: "tarde", label: "Hora tardía", path: "/tarde", acciones: [{ click: "Ver horas" }, { click: '[aria-label="Hora"] button' }] },
      { key: "nunca", label: "Nunca llega", path: "/tarde", acciones: [{ click: "Ver horas" }, { click: "18:30" }] },
    ];
    const r = await runCapture(db, { project: "micasa", checkout, base_url: `http://127.0.0.1:${port}`, commit: "abc1234", branch: "sandbox", views, viewports: ["desktop"], actor }, { launch: launchChrome });
    const by = Object.fromEntries(r.stills.map((s: Json) => [s.page, s.error]));
    assert.equal(by.tarde, "/tarde muestra un error: Runtime Error: Error: clicked");
    assert.equal(by.nunca, "En /tarde no encontré «18:30»");
  });

  test("PLA-I101-2: a click on a disabled control fails the view and names it; once enabled it clicks", { timeout: 120_000 }, async () => {
    const views = [
      { key: "antes", label: "Sin agregar", path: "/grupo", acciones: [{ click: "Siguiente" }] },
      { key: "despues", label: "Agregando", path: "/grupo", acciones: [{ click: "Agregar" }, { click: "Siguiente" }] },
      { key: "campo", label: "Fieldset", path: "/grupo", acciones: [{ click: "Jugar" }] },
    ];
    const r = await runCapture(db, { project: "micasa", checkout, base_url: `http://127.0.0.1:${port}`, commit: "abc1234", branch: "sandbox", views, viewports: ["desktop"], actor }, { launch: launchChrome });
    const by = Object.fromEntries(r.stills.map((s: Json) => [s.page, s.error]));
    assert.equal(by.antes, "En /grupo, «Siguiente» está desactivado: falta un paso antes de pulsarlo");
    assert.equal(by.despues, "/grupo muestra un error: Runtime Error: Error: clicked");
    assert.equal(by.campo, "En /grupo, «Jugar» está desactivado: falta un paso antes de pulsarlo");
  });
});

describe("PLA-76: pageError reads a framework error off the page", () => {
  test("Next's overlay, the production «Application error», a bare 500; the badge or an app's own words are not errors", () => {
    assert.equal(pageError({ overlay: "Unhandled Runtime Error\nError: relation \"citas\" does not exist\nCall Stack", body: "" }), 'Unhandled Runtime Error: Error: relation "citas" does not exist');
    assert.equal(pageError({ overlay: "1 of 2\nBuild Error\n\nModule not found: Can't resolve './x'", body: "" }), "Build Error: Module not found: Can't resolve './x'");
    assert.equal(pageError({ overlay: "", body: "Application error: a client-side exception has occurred (see the browser console for more information)." }), "Application error: a client-side exception has occurred (see the browser console for more information).");
    assert.equal(pageError({ overlay: "", body: "Internal Server Error" }), "Internal Server Error");
    assert.equal(pageError({ overlay: "N\nIssues", body: "Citas de hoy\nSin citas hoy" }), null);
    assert.equal(pageError({ overlay: "", body: "Nuestro servidor de citas tuvo un error de red ayer" }), null);
    assert.equal(pageError(null), null);
  });
});

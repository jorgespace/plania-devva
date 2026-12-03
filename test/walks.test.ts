// PLA-I3-9 (Tu uso es la ley): the owner's walk through a preview, recorded by the script Plania injects when it serves
// the preview, saved by «Así está bien» as the behaviour's scenario, replayed and repaired by a verifier. Throwaway
// store, a fake preview on a loopback port, the recorder run in node:vm with fake elements, fake git versions, no real
// browser and no real claude.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import vm from "node:vm";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TEST_BEARER, resetTestStore, useTestEnv, type TestStore } from "./helpers.js";

useTestEnv();
process.env.PLANIA_PROMPTS_PROJECT = "tienda";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { ensureTeam, ensureMember } = await import("../src/runner/team.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const writes = await import("../src/mcp/writes.js");
const { waiveCheck } = await import("../src/mcp/checks.js");
const { webCtx } = await import("../src/mcp/tx.js");
const world = await import("../src/world/world.js");
const records = await import("../src/world/records.js");
const walks = await import("../src/world/walks.js");
const { RECORDER_JS, injectRecorder, WALK_EVENTS_PATH, WALK_RECORDER_PATH } = await import("../src/world/recorder.js");
const { stopAllWalkProxies, walkProxyPort } = await import("../src/world/walk-proxy.js");
const { setWalkRouteDeps } = await import("../src/api/walks.js");
const walkWords = await import("../ui/src/lib/walk.js");

type Json = Record<string, any>;
const KEY = "TND-1";
const BRANCH = "plania/tnd-1";
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const SECRET = "s3cret-PASS-9917";
const CARD = "4111111111111111";
const OTP = "804211";
// Placed in what the owner typed, a replay note and a repair: must never reach anything a worker can read.
const MARKER = "ZQX-WALK-4410";
const BEHAVIOUR = "Cuando yo guardo un cliente, veo «Guardado»";
const AGENT = { agent: "taller-tienda", session_id: "run-walk-test", machine: "test-mac" };

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
let workerRun: string;
let verifierRun: string;
let behaviourId: string;
const clients: Client[] = [];

// The preview's running copy: a page with a form, and what each request carried.
const seenCookies: (string | undefined)[] = [];
const PAGE = `<!doctype html><html><head><title>Clientes</title></head><body><form><label for="n">Nombre</label><input id="n"><input type="password" id="p"><button>Guardar</button></form></body></html>`;
const preview = http.createServer((req, res) => {
  seenCookies.push(req.headers.cookie);
  if (req.url === "/app.js") return void res.writeHead(200, { "content-type": "application/javascript" }).end("console.log(1)");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});

const owner = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const http2 = async (method: string, url: string, body?: unknown, headers: Record<string, string> = owner()) => {
  const res = await app.request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, text, json };
};
// A real request to a loopback port (the walk's proxy).
const fetchLocal = (port: number, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: init.method ?? "GET", headers: init.headers }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => resolve({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8"), headers: r.headers }));
    });
    req.on("error", reject);
    req.end(init.body);
  });

async function mcpAs(runId: string | null): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const identity = runId ? { tokenId: "00000000-0000-4000-8000-00000000000b", agent: "taller-tienda", machine: "test-mac", scopes: ["read", "write"] as never, runId } : undefined;
  await createMcpServer(db, { identity, scopes: ["read", "write"] as never }).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  await c.connect(clientSide);
  clients.push(c);
  return c;
}
async function call(c: Client, name: string, args: Json): Promise<Json & { __raw: string }> {
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const raw = r.content.map((x) => x.text).join("\n");
  let data: Json;
  try {
    data = JSON.parse(r.content[0]!.text);
  } catch {
    return { __error: "INVALID_INPUT", __raw: raw };
  }
  return { ...(r.isError ? { __error: data.error } : {}), ...data, __raw: raw };
}

const ok = { code: 0, stdout: "", stderr: "" };
const fakeGit = async (args: string[]) => {
  if (args[0] === "rev-parse") return { ...ok, stdout: `${NEW}\n` };
  if (args[0] === "merge-base") return { ...ok, stdout: `${OLD}\n` };
  return ok;
};
const setSettings = (s: Json) => store.fix((uow) => uow.update("projects", { id: pid }, { settings: s as never }));
let repoDir = "";
const baseSettings = (on = true) => ({ world: { on }, local: { repo_path: repoDir } });

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  const actor = { agent: "test", session_id: "s" };
  pid = await store.fix(async (uow) => {
    await uow.insert("agents", { slug: "ceo", name: "CEO", role: "ceo", kind: "human" });
    const p = await uow.insert("projects", { slug: "tienda", title: "Tienda", keyPrefix: "TND", runsPaused: false });
    for (const t of ["Product owner", "Taller", "Research", "Artist", "QA"]) await uow.insert("docs", { projectId: p.id, title: `Prompt: ${t}`, markdown: `# ${t}`, actor });
    return p.id;
  });
  const proj = { id: pid, slug: "tienda", title: "Tienda" };
  await ensureTeam(db, proj);
  await ensureMember(db, proj, "qa");
  // changeVersions needs the repo folder to exist; git itself is fake.
  repoDir = process.cwd();
  await setSettings(baseSettings());
  await writes.createTask(db, { project: "tienda", key: KEY, title: "Guardar un cliente", scope: "s", checks: ["c"] }, webCtx);
  await store.fix((uow) => uow.update("tasks", { projectId: pid, key: KEY }, { branch: BRANCH, status: "Ready" }));
  world.setWorldDeps({ git: fakeGit as never, exists: () => true });
  await new Promise<void>((r) => preview.listen(0, "127.0.0.1", () => r()));
  const port = (preview.address() as AddressInfo).port;
  setWalkRouteDeps({ target: (slug, key) => (slug === "tienda" && key === KEY ? port : null) });
  const added = await http2("POST", `/api/projects/tienda/world/${KEY}/behaviours`, { text: BEHAVIOUR });
  behaviourId = added.json.behaviour.id;
  const taller = (await store.get("agents", { slug: "taller-tienda" }))!.id;
  const qa = (await store.find("agents", { projectId: pid })).find((a) => a.roleTemplate === "qa" || a.role === "qa" || a.slug.startsWith("qa"))!.id;
  workerRun = await store.fix(async (uow) => (await uow.insert("agentRuns", { agentId: taller, projectId: pid, role: "taller", status: "running", summary: "w", taskKey: KEY, workKey: `task:${KEY}`, trigger: "event", lane: "work" })).id);
  verifierRun = await store.fix(async (uow) => (await uow.insert("agentRuns", { agentId: qa, projectId: pid, role: "qa", status: "running", summary: "v", taskKey: KEY, workKey: `task:${KEY}`, trigger: "qa", lane: "work" })).id);
});
after(async () => {
  await stopAllWalkProxies();
  setWalkRouteDeps(null);
  world.setWorldDeps(null);
  for (const c of clients) await c.close().catch(() => undefined);
  await new Promise<void>((r) => preview.close(() => r()));
  await closeDb();
  await store.end();
});

// ---- The recorder at its own level: the very script the browser runs, in node:vm with fake elements

type Fake = Json;
function fakePage() {
  const listeners: Record<string, (ev: Json) => void> = {};
  const observers: ((records: Json[]) => void)[] = [];
  const posts: { url: string; body: string }[] = [];
  const labels: Record<string, Fake> = {};
  const byId: Record<string, Fake> = {};
  const doc = {
    addEventListener: (type: string, fn: (ev: Json) => void) => (listeners[type] = fn),
    getElementById: (id: string) => byId[id] ?? null,
    querySelector: (sel: string) => {
      const m = /^label\[for="(.+)"\]$/.exec(sel);
      return m ? (labels[m[1]!] ?? null) : null;
    },
    documentElement: {},
  };
  const win: Json = {
    document: doc,
    location: { pathname: "/clientes/nuevo", search: `?token=${MARKER}`, hash: "#x" },
    fetch: (url: string, init: { body: string }) => posts.push({ url, body: init.body }),
    MutationObserver: class {
      constructor(cb: (records: Json[]) => void) {
        observers.push(cb);
      }
      observe() {}
    },
    setInterval: () => 0,
    addEventListener: () => undefined,
    history: { pushState: () => undefined },
  };
  vm.runInNewContext(RECORDER_JS, { window: win });
  return { win, listeners, observers, posts, labels, byId, api: win.__planiaWalk as Json };
}
const el = (tag: string, attrs: Record<string, string> = {}, extra: Json = {}): Fake => ({ tagName: tag.toUpperCase(), nodeType: 1, parentElement: null, parentNode: null, textContent: "", getAttribute: (n: string) => (n in attrs ? attrs[n] : null), ...extra });
// A field whose value must never be read: reading it throws.
const sealed = (attrs: Record<string, string>): Fake => {
  const e = el("input", attrs);
  Object.defineProperty(e, "value", {
    get() {
      throw new Error(`the recorder read a secret field's value (${JSON.stringify(attrs)})`);
    },
  });
  return e;
};

test("I3-9 #1: the recorder turns DOM events into intent and never reads a password, one-time code or card field", () => {
  const page = fakePage();
  const { api, labels } = page;
  // A plain field: its label names it and what was typed is kept.
  labels.n = el("label", {}, { textContent: " Nombre " });
  assert.deepEqual({ ...api.eventOf("change", el("input", { id: "n" }, { value: "Ana Pérez" })) }, { action: "type", role: "textbox", name: "Nombre", text: "Ana Pérez", field_type: "", autocomplete: "" });
  // Secret fields: type=password, autocomplete credential / one-time code / card, a label that reads like one.
  labels.p = el("label", {}, { textContent: "Clave" });
  for (const attrs of <Record<string, string>[]>[{ type: "password", id: "p" }, { autocomplete: "one-time-code", "aria-label": "Código" }, { autocomplete: "cc-number", "aria-label": "Número" }, { autocomplete: "username new-password", "aria-label": "Nueva" }, { "aria-label": "Contraseña" }, { name: "card_cvc", "aria-label": "Seguridad" }]) {
    const e = api.eventOf("change", sealed(attrs));
    assert.equal(e.action, "type");
    assert.equal(e.secret, true, JSON.stringify(attrs));
    assert.equal("text" in e, false);
  }
  // A click inside a button names the button, by role and visible text; never a position.
  const button = el("button", {}, { textContent: " Guardar " });
  const span = el("span", {}, { parentElement: button, textContent: "Guardar" });
  assert.deepEqual({ ...api.eventOf("click", span) }, { action: "click", role: "button", name: "Guardar" });
  assert.deepEqual({ ...api.eventOf("click", el("a", { href: "/x", "aria-label": "Ver pedidos" })) }, { action: "click", role: "link", name: "Ver pedidos" });
  assert.equal(api.eventOf("click", el("div", {}, { textContent: "nada" })), null);
  // A click into a field says nothing: its change does.
  assert.equal(api.eventOf("click", sealed({ type: "password" })), null);
  // A select, a box.
  const opt = el("option", {}, { textContent: "Madrid" });
  assert.deepEqual({ ...api.eventOf("change", el("select", { "aria-label": "Ciudad" }, { options: [opt], selectedIndex: 0 })) }, { action: "choose", role: "combobox", name: "Ciudad", text: "Madrid" });
  assert.equal(api.eventOf("change", el("input", { type: "checkbox", "aria-label": "Acepto" }, { checked: true })).action, "check");
  // What appeared: a status, an alert, a heading; not a plain div.
  assert.deepEqual({ ...api.appearedOf(el("div", { role: "status" }, { textContent: "Guardado" })) }, { action: "see", role: "status", text: "Guardado" });
  assert.equal(api.appearedOf(el("h2", {}, { textContent: "Clientes" })).action, "see");
  assert.equal(api.appearedOf(el("div", {}, { textContent: "x" })), null);
});

test("I3-9 #1: the installed recorder posts batches of intent to its own origin, with no coordinates and no secret value", () => {
  const page = fakePage();
  const { listeners, observers, posts, labels, api } = page;
  labels.n = el("label", {}, { textContent: "Nombre" });
  listeners.change!({ target: el("input", { id: "n" }, { value: `Ana ${MARKER}` }), clientX: 10, clientY: 20 });
  listeners.change!({ target: sealed({ type: "password", "aria-label": "Contraseña" }) });
  listeners.click!({ target: el("button", {}, { textContent: "Guardar" }), clientX: 311, clientY: 422, pageX: 311, pageY: 900 });
  observers[0]!([{ type: "childList", addedNodes: [el("div", { role: "alert" }, { textContent: "Guardado" })], target: {} }]);
  api.flush();
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.url, WALK_EVENTS_PATH);
  const events = JSON.parse(posts[0]!.body).events as Json[];
  assert.deepEqual(
    events.map((e) => e.action),
    ["open", "type", "type", "click", "see"],
  );
  // The page's path only: the query string (a token) and the hash are not kept.
  assert.equal(events[0]!.path, "/clientes/nuevo");
  assert.ok(!posts[0]!.body.includes(`token=${MARKER}`));
  for (const e of events) for (const k of ["x", "y", "clientX", "clientY", "pageX", "pageY", "selector"]) assert.equal(k in e, false);
  assert.equal(events[2]!.secret, true);
});

test("I3-9: the recorder's script tag goes right after <head>, once", () => {
  const out = injectRecorder(PAGE);
  assert.match(out, new RegExp(`<head><script src="${WALK_RECORDER_PATH}"></script><title>`));
  assert.equal(injectRecorder(out), out);
  assert.ok(injectRecorder("<p>hola</p>").startsWith("<script"));
});

// ---- The server's half: every event is cleaned again

test("I3-9 #1: the server strips a secret field's value however it arrives, and keeps only intent fields", () => {
  for (const raw of [
    { action: "type", name: "Clave", text: SECRET, field_type: "password" },
    { action: "type", name: "Código", text: OTP, autocomplete: "one-time-code" },
    { action: "type", name: "Número", text: CARD, autocomplete: "cc-number" },
    { action: "type", name: "Contraseña", text: SECRET },
    { action: "type", name: "PIN", text: OTP },
    { action: "type", name: "Clave", text: SECRET, secret: true },
  ]) {
    const c = walks.cleanWalkEvent(raw);
    assert.deepEqual(c.step, { action: "type", role: "textbox", name: raw.name, secret: true }, JSON.stringify(raw));
    assert.equal(c.stripped, true);
  }
  const click = walks.cleanWalkEvent({ action: "click", role: "button", name: "Guardar", x: 311, y: 422, selector: "#app > div:nth-child(3) button", outerHTML: "<button>" });
  assert.deepEqual(click.step, { action: "click", role: "button", name: "Guardar" });
  assert.deepEqual(walks.cleanWalkEvent({ action: "open", path: `/pedidos?token=${SECRET}#a` }).step, { action: "open", path: "/pedidos" });
  assert.equal(walks.cleanWalkEvent({ action: "mousemove", x: 1, y: 2 }).step, null);
  assert.equal(walks.cleanWalkEvent("type").step, null);
  // Typing twice in the same field keeps the last value; the same step twice in a row is one.
  const a = walks.appendSteps([], [
    { action: "type", role: "textbox", name: "Nombre", text: "An" },
    { action: "type", role: "textbox", name: "Nombre", text: "Ana" },
    { action: "click", role: "button", name: "Guardar" },
    { action: "click", role: "button", name: "Guardar" },
  ]);
  assert.deepEqual(a.steps.map((s) => s.text ?? s.name), ["Ana", "Guardar"]);
});

test("I3-9: step lines and the owner's words are plain Spanish", () => {
  assert.equal(walkWords.stepLine({ action: "click", role: "button", name: "Guardar" }), 'pulsa el botón "Guardar"');
  assert.equal(walkWords.stepLine({ action: "type", role: "textbox", name: "Nombre", text: "Ana" }), 'escribe "Ana" en "Nombre"');
  assert.equal(walkWords.stepLine({ action: "type", role: "textbox", name: "Contraseña", secret: true }), 'rellena "Contraseña" (lo escrito no se guarda)');
  assert.equal(walkWords.stepLine({ action: "see", text: "Guardado" }), 'aparece "Guardado"');
  assert.equal(walkWords.WALK_WORDS.es.okButton, "Así está bien");
  assert.equal(walkWords.statusWords("needs_review", "es"), "sin revisar");
  assert.equal(walkWords.repairLine({ step: 2, before: { action: "click", role: "button", name: "Guardar" }, after: { action: "click", role: "button", name: "Guardar cliente" } }, "es"), 'Paso 3 reparado: antes «pulsa el botón "Guardar"», ahora «pulsa el botón "Guardar cliente"»');
});

// ---- Check 1 end to end: the preview through Plania, recorded, stored as intent

let walkId = "";
let proxyPort = 0;

test("I3-9 #1: the preview opens through Plania's proxy, owner only, with the recorder; a recorded walk is stored as intent with no secret value", async () => {
  // Without the world: nothing starts.
  await setSettings(baseSettings(false));
  assert.equal((await http2("POST", `/api/projects/tienda/world/${KEY}/walks`, { behaviour_id: behaviourId })).json.error, "WORLD_OFF");
  assert.equal((await store.find("walks", { projectId: pid })).length, 0);
  await setSettings(baseSettings());
  // A Bearer never opens the owner's walk routes.
  assert.equal((await http2("POST", `/api/projects/tienda/world/${KEY}/walks`, { behaviour_id: behaviourId }, { Authorization: `Bearer ${TEST_BEARER}`, "Content-Type": "application/json" })).status, 401);

  // An unknown behaviour, and a ticket whose preview is not running, start nothing.
  assert.equal((await http2("POST", `/api/projects/tienda/world/${KEY}/walks`, { behaviour_id: "00000000-0000-4000-8000-000000000000" })).json.error, "BEHAVIOUR_NOT_FOUND");
  await writes.createTask(db, { project: "tienda", key: "TND-9", title: "Sin copia", scope: "s", checks: ["c"] }, webCtx);
  const off = await http2("POST", `/api/projects/tienda/world/TND-9/walks`, { behaviour_id: behaviourId });
  assert.equal(off.json.error, "WORLD_UNAVAILABLE");
  assert.equal(off.json.reason, "no_preview_running");
  const started = await http2("POST", `/api/projects/tienda/world/${KEY}/walks`, { behaviour_id: behaviourId });
  assert.equal(started.status, 200, started.text);
  walkId = started.json.walk.id;
  proxyPort = walkProxyPort(walkId)!;
  assert.match(started.json.url, new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${proxyPort}/$`));
  // No session cookie: refused. With it: the page, with the recorder, and the preview never sees Plania's cookie.
  assert.equal((await fetchLocal(proxyPort, "/")).status, 401);
  const cookie = `${SESSION_COOKIE}=${createSession()}; app_session=abc`;
  const page = await fetchLocal(proxyPort, "/", { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.ok(page.text.includes(`<script src="${WALK_RECORDER_PATH}"></script>`), page.text);
  assert.ok(page.text.includes("<button>Guardar</button>"));
  assert.equal(seenCookies.at(-1), "app_session=abc");
  const js = await fetchLocal(proxyPort, "/app.js", { headers: { cookie } });
  assert.equal(js.text, "console.log(1)", "other files pass through untouched");
  const rec = await fetchLocal(proxyPort, WALK_RECORDER_PATH, { headers: { cookie } });
  assert.equal(rec.text, RECORDER_JS);

  // The recorder posts to the proxy's own origin; a forged event with a password value is stripped on arrival.
  const events = [
    { action: "open", path: `/clientes?token=${SECRET}` },
    { action: "type", role: "textbox", name: "Nombre", text: `Ana ${MARKER}`, x: 12, y: 40 },
    { action: "type", role: "textbox", name: "Clave", text: SECRET, field_type: "password" },
    { action: "type", role: "textbox", name: "Tarjeta", text: CARD, autocomplete: "cc-number" },
    { action: "click", role: "button", name: "Guardar", x: 311, y: 422, selector: "form > button" },
  ];
  assert.equal((await fetchLocal(proxyPort, WALK_EVENTS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) })).status, 401);
  const posted = await fetchLocal(proxyPort, WALK_EVENTS_PATH, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ events }) });
  assert.equal(posted.status, 200, posted.text);
  assert.equal(JSON.parse(posted.text).stripped, 2);
  // The owner's route takes the same events (a «see» here).
  const more = await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${walkId}/events`, { events: [{ action: "see", role: "status", text: "Guardado" }] });
  assert.equal(more.status, 200, more.text);

  const row = (await store.get("walks", { id: walkId }))!;
  assert.deepEqual(row.steps, [
    { action: "open", path: "/clientes" },
    { action: "type", role: "textbox", name: "Nombre", text: `Ana ${MARKER}` },
    { action: "type", role: "textbox", name: "Clave", secret: true },
    { action: "type", role: "textbox", name: "Tarjeta", secret: true },
    { action: "click", role: "button", name: "Guardar" },
    { action: "see", role: "status", text: "Guardado" },
  ]);
  assert.equal(row.stripped, 2);
  const stored = JSON.stringify(await store.find("walks", { projectId: pid }));
  for (const bad of [SECRET, CARD, '"x":', '"y":', "selector", "token="]) assert.ok(!stored.includes(bad), `the stored walk holds ${bad}`);
  // An agent cannot post into a walk, start one, or save one.
  await assert.rejects(walks.appendWalkEvents(db, { project: "tienda", key: KEY, walk_id: walkId, events }, { actor: AGENT }), (e: Json) => e.code === "VERIFIER_ONLY");
  await assert.rejects(walks.startWalk(db, { project: "tienda", key: KEY, behaviour_id: behaviourId }, { actor: AGENT }), (e: Json) => e.code === "VERIFIER_ONLY");
});

// ---- Check 2: «Así está bien» creates or replaces the behaviour's scenario

let verifierScenario = "";
let walkScenario = "";

test("I3-9 #2: «Así está bien» makes the walk the behaviour's scenario, superseding the verifier's (kept, results kept); only the owner's screen can", async () => {
  const verifier = await mcpAs(verifierRun);
  const written = await call(verifier, "write_scenario", { project: "tienda", key: KEY, behaviour_id: behaviourId, steps: ["Guardar un cliente"], check: "node check.js", actor: AGENT });
  assert.equal(written.__error, undefined, written.__raw);
  verifierScenario = written.scenario.id;
  assert.equal((await call(verifier, "record_scenario_result", { project: "tienda", scenario_id: verifierScenario, version: "old", commit: OLD, passed: false, actor: AGENT })).proof, "unproven");

  // No MCP tool saves a walk: the only walk tools are the verifier's.
  const worker = await mcpAs(workerRun);
  const names = (await worker.listTools()).tools.map((t) => t.name).filter((n) => /walk/.test(n));
  assert.deepEqual(names.sort(), ["record_walk_replay", "repair_walk_step"]);
  await assert.rejects(walks.approveWalk(db, { project: "tienda", key: KEY, walk_id: walkId }, { actor: AGENT }), (e: Json) => e.code === "VERIFIER_ONLY");

  const saved = await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${walkId}/ok`);
  assert.equal(saved.status, 200, saved.text);
  walkScenario = saved.json.scenario.id;
  assert.deepEqual(saved.json.superseded, [verifierScenario]);
  assert.equal(saved.json.replaced, true);
  assert.equal(walkProxyPort(walkId), null, "the walk's proxy stops once saved");
  assert.equal((await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${walkId}/ok`)).json.error, "WALK_CLOSED");
  const s = (await store.get("scenarios", { id: walkScenario }))!;
  assert.equal(s.behaviourId, behaviourId);
  assert.equal(s.check, `plania:replay-walk ${walkId}`);
  assert.deepEqual(s.steps.slice(0, 3), ["abre la página /clientes", `escribe "Ana ${MARKER}" en "Nombre"`, 'rellena "Clave" (lo escrito no se guarda)']);
  // The verifier's scenario and its result are kept, marked superseded, and no longer counted.
  assert.ok(await store.get("scenarios", { id: verifierScenario }));
  assert.equal((await store.find("scenarioResults", { scenarioId: verifierScenario })).length, 1);
  const ownerSees = (await http2("GET", `/api/projects/tienda/world/${KEY}`)).json;
  const b = ownerSees.behaviours.find((x: Json) => x.id === behaviourId);
  assert.equal(b.scenarios, 1);
  assert.equal(b.hidden.find((h: Json) => h.id === verifierScenario).superseded, true);
  const mine = b.hidden.find((h: Json) => h.id === walkScenario);
  assert.equal(mine.walk.id, walkId);
  assert.equal(mine.walk.lines[4], 'pulsa el botón "Guardar"');

  // On a behaviour with no scenario yet, «Así está bien» creates its first one; an empty walk is refused.
  const second = (await http2("POST", `/api/projects/tienda/world/${KEY}/behaviours`, { text: "Cuando yo busco un cliente, lo veo en la lista" })).json.behaviour.id;
  const w2 = (await http2("POST", `/api/projects/tienda/world/${KEY}/walks`, { behaviour_id: second })).json.walk.id;
  assert.equal((await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${w2}/ok`)).json.error, "WALK_EMPTY");
  await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${w2}/events`, { events: [{ action: "type", name: "Buscar", text: "Ana" }, { action: "see", text: "Ana Pérez" }] });
  const created = await http2("POST", `/api/projects/tienda/world/${KEY}/walks/${w2}/ok`);
  assert.equal(created.status, 200, created.text);
  assert.deepEqual(created.json.superseded, []);
  assert.equal(created.json.replaced, false);
  // That behaviour is retired again so the rest of the file is about the first one.
  await http2("POST", `/api/projects/tienda/world/${KEY}/behaviours/${second}`, { state: "retired" });
});

// ---- Check 3: a walk that no longer replays is «sin revisar», never passing

const replay = (version: string, commit: string, outcome: string, extra: Json = {}) => ({ project: "tienda", scenario_id: walkScenario, version, commit, outcome, actor: AGENT, ...extra });

const toReview = async () => {
  const cur = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  return writes.setTask(db, { project: "tienda", key: KEY, version: cur.version, status: "In review" }, { actor: AGENT }).then(
    () => null,
    (e: Json) => e,
  );
};

test("I3-9 #3: a replay that cannot find a step's target on the new version marks the walk «sin revisar»: not passing, not proof, no In review", async () => {
  const verifier = await mcpAs(verifierRun);
  const worker = await mcpAs(workerRun);
  assert.equal((await call(worker, "record_walk_replay", replay("new", NEW, "passed"))).__error, "VERIFIER_ONLY");
  assert.equal((await call(verifier, "record_walk_replay", { ...replay("new", NEW, "passed"), scenario_id: verifierScenario })).__error, "WALK_NOT_FOUND");
  assert.equal((await call(verifier, "record_walk_replay", replay("new", OLD, "passed"))).__error, "SCENARIO_WRONG_VERSION");
  assert.equal((await call(verifier, "record_walk_replay", { ...replay("new", NEW, "passed"), scenario_id: "00000000-0000-4000-8000-000000000000" })).__error, "SCENARIO_NOT_FOUND");
  assert.equal((await call(verifier, "record_walk_replay", replay("new", NEW, "target_not_found"))).__error, "WALK_STEP_INVALID");
  // On the old version the button is not there yet: that is the behaviour missing, a failure. On the new it passes.
  const old = await call(verifier, "record_walk_replay", replay("old", OLD, "target_not_found", { step: 4, note: `no button ${MARKER}` }));
  assert.equal(old.counted, true, old.__raw);
  const now = await call(verifier, "record_walk_replay", replay("new", NEW, "passed"));
  assert.equal(now.proof, "proven", now.__raw);
  assert.equal((await call(worker, "list_behaviours", { project: "tienda", key: KEY })).behaviours.find((x: Json) => x.id === behaviourId).status, "proven");

  // A redesign later: the new version's button is gone. Not a failure; «sin revisar», which never counts.
  const before = await store.count("scenarioResults", { scenarioId: walkScenario });
  const broke = await call(verifier, "record_walk_replay", replay("new", NEW, "target_not_found", { step: 4, note: `button gone ${MARKER}` }));
  assert.equal(broke.review, "needs_review", broke.__raw);
  assert.equal(broke.counted, false);
  assert.equal(await store.count("scenarioResults", { scenarioId: walkScenario }), before, "no result: it neither failed nor passed");
  const seen = (await call(worker, "list_behaviours", { project: "tienda", key: KEY })).behaviours.find((x: Json) => x.id === behaviourId);
  assert.equal(seen.status, "needs_review");
  assert.equal(walkWords.statusWords(seen.status, "es"), "sin revisar");
  // The superseded verifier scenario does not rescue it, and the ticket cannot reach In review on it.
  const t = (await store.get("tasks", { projectId: pid, key: KEY }))!;
  await waiveCheck(db, { project: "tienda", key: KEY, n: 1, reason: "test" }, webCtx);
  await store.fix(async (uow) => {
    await uow.update("tasks", { id: t.id }, { status: "In progress", owner: AGENT, claimedAt: new Date(Date.now() - 120_000), leaseUntil: new Date(Date.now() + 3_600_000) });
    await uow.insert("results", { taskId: t.id, kind: "test", verdict: "pass", cite: "node --test: 3 pass", actor: AGENT });
  });
  const refused = await toReview();
  assert.equal(refused?.code, "SCENARIO_NOT_PROOF", JSON.stringify(refused));
  assert.equal(refused.detail.behaviours.find((x: Json) => x.id === behaviourId).status, "needs_review");
  assert.ok(!JSON.stringify(refused.detail).includes(MARKER));
});

// ---- Check 4: a repair is recorded with before and after, and shown on the owner's data

test("I3-9 #4: a verifier repairs the step; before, after, who and when are kept and on the owner's route; results before it stop counting", async () => {
  const verifier = await mcpAs(verifierRun);
  const worker = await mcpAs(workerRun);
  const after = { action: "click", role: "button", name: `Guardar cliente ${MARKER}` };
  assert.equal((await call(worker, "repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 4, after, actor: AGENT })).__error, "VERIFIER_ONLY");
  assert.equal((await call(verifier, "repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 99, after, actor: AGENT })).__error, "WALK_STEP_INVALID");
  // A repair can never smuggle a secret value in.
  assert.equal((await call(verifier, "repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 2, after: { action: "type", role: "textbox", name: "Clave", text: SECRET }, actor: AGENT })).__error, "WALK_STEP_INVALID");
  assert.equal((await call(verifier, "repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 2, after: { action: "type", role: "textbox", name: "Acceso", text: SECRET }, actor: AGENT })).__error, "WALK_STEP_INVALID", "a secret step stays secret");
  assert.ok(!JSON.stringify(await store.find("walks", { projectId: pid })).includes(SECRET));
  const fixed = await call(verifier, "repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 4, after, note: `the button was renamed ${MARKER}`, actor: AGENT });
  assert.equal(fixed.repaired, true, fixed.__raw);
  const rows = await store.find("walkRepairs", { walkId });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]!.before, { action: "click", role: "button", name: "Guardar" });
  assert.deepEqual(rows[0]!.after, after);
  assert.equal(rows[0]!.runId, verifierRun);
  // The behaviour's words never change.
  assert.equal((await store.get("behaviours", { id: behaviourId }))!.text, BEHAVIOUR);
  // No longer «sin revisar», but the results before the repair no longer count: unproven until replayed again.
  assert.equal((await call(worker, "list_behaviours", { project: "tienda", key: KEY })).behaviours.find((x: Json) => x.id === behaviourId).status, "unproven");
  assert.equal((await toReview())?.code, "SCENARIO_NOT_PROOF");
  await new Promise((r) => setTimeout(r, 5));
  await call(verifier, "record_walk_replay", replay("old", OLD, "target_not_found", { step: 4 }));
  const proven = await call(verifier, "record_walk_replay", replay("new", NEW, "passed"));
  assert.equal(proven.proof, "proven", proven.__raw);
  assert.notEqual((await toReview())?.code, "SCENARIO_NOT_PROOF");

  // The owner's screen data: the repair with before and after, as data and as lines.
  const ownerSees = (await http2("GET", `/api/projects/tienda/world/${KEY}`)).json;
  const w = ownerSees.behaviours.find((x: Json) => x.id === behaviourId).hidden.find((h: Json) => h.id === walkScenario).walk;
  assert.equal(w.repairs.length, 1);
  assert.equal(w.repairs[0].step, 4);
  assert.equal(w.repairs[0].before_line, 'pulsa el botón "Guardar"');
  assert.equal(w.repairs[0].after_line, `pulsa el botón "Guardar cliente ${MARKER}"`);
  assert.equal(w.repairs[0].run_id, verifierRun);
  assert.ok(w.repairs[0].at);
  const list = (await http2("GET", `/api/projects/tienda/world/${KEY}/walks`)).json;
  const listed = list.walks.find((x: Json) => x.id === walkId);
  assert.equal(listed.repairs.length, 1);
  assert.deepEqual(listed.replays.map((r: Json) => r.outcome), ["target_not_found", "passed", "target_not_found", "target_not_found", "passed"]);
});

// ---- Hiding: walks, replays and repairs reach only the verifier and the owner

test("I3-9 hiding: nothing a worker token can read holds a walk's step, a replay's note or a repair", async () => {
  const worker = await mcpAs(workerRun);
  const anon = await mcpAs(null);
  const seen: string[] = [];
  const leaks: string[] = [];
  const look = (where: string, text: string) => {
    seen.push(where);
    if (text.includes(MARKER)) leaks.push(where);
  };
  const { tools } = await worker.listTools();
  const reads = tools.filter((t) => t.annotations?.readOnlyHint);
  const known: Json = { project: "tienda", key: KEY, keys: [KEY], query: "cliente", actor: AGENT, limit: 50 };
  for (const c of [worker, anon]) {
    for (const t of reads) {
      const schema = t.inputSchema as { properties?: Record<string, Json>; required?: string[] };
      const args: Json = {};
      for (const [name, prop] of Object.entries(schema.properties ?? {})) {
        if (name in known) args[name] = known[name];
        else if ((schema.required ?? []).includes(name)) args[name] = prop.type === "number" || prop.type === "integer" ? 1 : prop.type === "boolean" ? false : prop.type === "array" ? [] : prop.type === "object" ? {} : "x";
      }
      const r = await c.callTool({ name: t.name, arguments: args }).catch((e: unknown) => ({ content: [{ text: String(e) }] }));
      look(`tool ${t.name}`, JSON.stringify(r));
    }
    for (const [name, args] of [
      ["start", { project: "tienda", key: KEY, actor: AGENT }],
      ["get_context", { project: "tienda", key: KEY }],
      ["list_events", { project: "tienda", limit: 500 }],
      ["get_digest", {}],
      ["record_walk_replay", replay("new", NEW, "passed")],
      ["repair_walk_step", { project: "tienda", scenario_id: walkScenario, step: 0, after: { action: "see", text: "x" }, actor: AGENT }],
    ] as const) {
      look(`tool ${name} (again)`, JSON.stringify(await c.callTool({ name, arguments: args as Json }).catch((e: unknown) => String(e))));
    }
  }
  look("worker prompt block", String(await records.worldBlock(db, { project: (await store.get("projects", { id: pid }))!, taskKey: KEY, role: "taller" })));
  look("events", JSON.stringify(await store.find("events", { projectId: pid })));
  look("domain events", JSON.stringify(await store.find("domainEvents", { projectId: pid })));
  const bearer = { Authorization: `Bearer ${TEST_BEARER}` };
  for (const url of ["/bot/v1/digest", "/bot/v1/projects", "/bot/v1/running", "/bot/v1/inbox", "/bot/v1/events?project=tienda", "/api/export/tienda.json", "/api/export-all", `/api/projects/tienda/world/${KEY}`, `/api/projects/tienda/world/${KEY}/walks`]) {
    const r = await http2("GET", url, undefined, bearer);
    look(`GET ${url} (${r.status})`, r.text);
  }
  assert.equal((await http2("GET", `/api/projects/tienda/world/${KEY}/walks`, undefined, bearer)).status, 401);
  assert.deepEqual(leaks, [], `leaked at: ${leaks.join(", ")}`);
  assert.ok(seen.length > 40, `places scanned: ${seen.length}`);
  // Sanity: the marker is in the walk, the replay and the repair, so the scan could have found it; the verifier sees it.
  assert.ok(JSON.stringify(await store.find("walks", { projectId: pid })).includes(MARKER));
  assert.ok(JSON.stringify(await store.find("walkReplays", { projectId: pid })).includes(MARKER));
  assert.ok(JSON.stringify(await store.find("walkRepairs", { projectId: pid })).includes(MARKER));
  assert.ok((await call(await mcpAs(verifierRun), "list_behaviours", { project: "tienda", key: KEY })).__raw.includes(MARKER));
});

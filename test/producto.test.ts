// PLA-I3-18: Producto, the map of the product (GET /api/screen/producto, src/screen/producto.ts). Throwaway store; rows
// arranged directly (a verifier's results, a saved walk, a clip, a goal, a logo), no real claude, no browser.
// Checks: a part's colour and count come from scenario results only (no write path sets them, and only a result moves
// them); a behaviour with no passing scenario is never green; opening a part lists only red and amber behaviours and
// this week's changes; the route's JSON holds no scenario step, check or note, and no ticket key or branch.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import type { Actor } from "../src/db/schema.js";
import { resetTestStore, useTestEnv, TEST_BEARER, type TestStore } from "./helpers.js";

useTestEnv();
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { createMcpServer } = await import("../src/mcp/register.js");
const { setStopAllDeps } = await import("../src/api/screen.js");
const writes = await import("../src/mcp/writes.js");
const { webCtx } = await import("../src/mcp/tx.js");
const schema = await import("../src/db/schema.js");
const { partDetail, mapView } = await import("../ui/src/lib/producto.js");

type Json = Record<string, any>;
const ROOT = path.resolve(import.meta.dirname, "..");
const MARKER = "ZQX-MAPA-5521"; // in every scenario's steps, check and result note, and in a walk's steps
const NOW = new Date("2026-12-03T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const OLD = "a".repeat(40);
const HEAD = "b".repeat(40);
const EARLIER = "c".repeat(40);
const OWNER = { agent: "owner", session_id: "web" } as Actor;
const B = {
  green: "Cuando guardo una visita, la veo en mi agenda",
  red: "Cuando cambio la hora, me llega el aviso",
  none: "Cuando borro una visita, desaparece de la semana",
  stale: "Cuando abro el lunes, veo las visitas del día",
  walk: "Cuando comparto la agenda, mi socio la ve",
  passesOld: "Cuando entro, veo mi nombre arriba",
  newOnly: "Cuando busco una visita, la encuentro por nombre",
  loose: "Cuando marco una casa, aparece en favoritas",
  dropped: "Cuando pago, veo el recibo",
  proposed: "Cuando imprimo, sale en una hoja",
};

let store: TestStore;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
let pid: string;
const ids: Record<string, string> = {};
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const read = async (): Promise<{ status: number; raw: string; json: Json }> => {
  const res = await app.request("/api/screen/producto", { headers: jorge() });
  const raw = await res.text();
  return { status: res.status, raw, json: JSON.parse(raw) };
};
const micasa = (j: Json) => j.projects.find((p: Json) => p.slug === "micasa");
const partNamed = (j: Json, kind: string, name?: string) => micasa(j).parts.find((p: Json) => p.kind === kind && (name === undefined || p.name === name));
const withoutNow = (j: Json) => ({ ...j, now: null });

before(async () => {
  store = await resetTestStore();
  ({ db, close: closeDb } = makeDb());
  setStopAllDeps({ now: () => NOW });
  pid = await store.projectId("micasa");
  await store.fix(async (uow) => {
    const p = (await uow.get("projects", { id: pid }))!;
    await uow.update("projects", { id: pid }, { settings: { ...p.settings, world: { on: true } } as typeof p.settings });
  });
  await writes.createTask(db, { project: "micasa", kind: "initiative", key: "MIC-I7", title: "Agenda de visitas (MIC-I7)", scope: "s", summary: "one line", next_action: "na" } as never, webCtx);
  await writes.createTask(db, { project: "micasa", key: "MIC-I7-1", title: "Avisos de la agenda", scope: "s", checks: ["c"], parent_key: "MIC-I7" } as never, webCtx);
  await writes.createTask(db, { project: "micasa", key: "MIC-30", title: "Favoritas jl/favoritas-30", scope: "s", checks: ["c"] } as never, webCtx);
  await writes.createTask(db, { project: "micasa", key: "MIC-31", title: "Cobros", scope: "s", checks: ["c"] } as never, webCtx);
  await store.fix(async (uow) => {
    const goal = await uow.insert("goals", { projectId: pid, title: "Que la gente agende sola", why: "w" });
    ids.goal = goal.id;
    await uow.insert("goals", { projectId: pid, title: "Meta que se dejó", why: "w", status: "dropped" });
    const ini = (await uow.get("tasks", { projectId: pid, key: "MIC-I7" }))!;
    ids.ini = ini.id;
    await uow.update("tasks", { id: ini.id }, { goalId: goal.id });
    const t = (await uow.update("tasks", { projectId: pid, key: "MIC-I7-1" }, { branch: "jl/agenda-1", status: "In progress" }))[0]!;
    const loose = (await uow.get("tasks", { projectId: pid, key: "MIC-30" }))!;
    ids.loose = loose.id;
    const wont = (await uow.update("tasks", { projectId: pid, key: "MIC-31" }, { status: "Won't do" }))[0]!;
    await uow.insert("branches", { projectId: pid, name: "jl/agenda-1", headSha: HEAD, headAt: ago(1) });
    await uow.insert("projectLogos", { projectId: pid, version: 1, file: "x.svg", mime: "image/svg+xml", bytes: 10, variant: "icon", source: "upload", actor: OWNER });

    const behaviour = async (k: keyof typeof B, taskId: string, approvedDaysAgo: number, state: "approved" | "proposed" = "approved") => {
      const b = await uow.insert("behaviours", { projectId: pid, taskId, text: `${B[k]} (MIC-I7-1)`, state, recordedBy: OWNER, approvedAt: ago(approvedDaysAgo) });
      ids[k] = b.id;
      return b;
    };
    const scenario = (taskId: string, behaviourId: string, check = `node check-${MARKER}.js`) =>
      uow.insert("scenarios", { projectId: pid, taskId, behaviourId, steps: [`abre la agenda ${MARKER}`], check });
    const result = (taskId: string, scenarioId: string, version: "old" | "new", commit: string, passed: boolean, daysAgo: number) =>
      uow.insert("scenarioResults", { projectId: pid, taskId, scenarioId, version, commit, passed, note: `salida ${MARKER}`, at: ago(daysAgo) });

    // green: failed on old, passed on new at the branch's head; a clip two days ago
    const g = await behaviour("green", t.id, 20);
    const gs = await scenario(t.id, g.id);
    const go = await result(t.id, gs.id, "old", OLD, false, 3);
    const gn = await result(t.id, gs.id, "new", HEAD, true, 2);
    ids.greenScenario = gs.id;
    await uow.insert("scenarioClips", { projectId: pid, taskId: t.id, behaviourId: g.id, scenarioId: gs.id, oldResultId: go.id, newResultId: gn.id, runId: "00000000-0000-4000-8000-0000000000aa", durationMs: 4000, frames: [] });
    // red: proven once, then failed on the new version yesterday (it broke this week)
    const r = await behaviour("red", t.id, 20);
    const rs = await scenario(t.id, r.id);
    await result(t.id, rs.id, "old", OLD, false, 10);
    await result(t.id, rs.id, "new", EARLIER, true, 9);
    await result(t.id, rs.id, "new", HEAD, false, 1);
    // amber: no scenario, approved this week
    await behaviour("none", t.id, 2);
    // amber: proven, but on a commit the branch has moved past
    const s = await behaviour("stale", t.id, 20);
    const ss = await scenario(t.id, s.id);
    await result(t.id, ss.id, "old", OLD, false, 12);
    await result(t.id, ss.id, "new", EARLIER, true, 12);
    // amber: the owner's walk could not be replayed («sin revisar»), though an older result passed
    const w = await behaviour("walk", t.id, 20);
    const ws = await scenario(t.id, w.id, `plania:replay-walk ${MARKER}`);
    await uow.insert("walks", { projectId: pid, taskId: t.id, behaviourId: w.id, state: "saved", steps: [{ action: "click", role: "button", name: MARKER }], scenarioId: ws.id, review: "needs_review", reviewStep: 0, changedAt: ago(15), recordedBy: OWNER, savedAt: ago(15) });
    await result(t.id, ws.id, "old", OLD, false, 14);
    await result(t.id, ws.id, "new", HEAD, true, 14);
    // check 2: passes on the old version too (proves nothing), and passes on the new with no old result
    const po = await behaviour("passesOld", t.id, 20);
    const pos = await scenario(t.id, po.id);
    await result(t.id, pos.id, "old", OLD, true, 5);
    await result(t.id, pos.id, "new", HEAD, true, 5);
    const no = await behaviour("newOnly", t.id, 20);
    const nos = await scenario(t.id, no.id);
    await result(t.id, nos.id, "new", HEAD, true, 4);
    // a loose ticket (no initiative, no branch): its own part, green, nothing this week
    const l = await behaviour("loose", loose.id, 40);
    const ls = await scenario(loose.id, l.id);
    await result(loose.id, ls.id, "old", OLD, false, 30);
    await result(loose.id, ls.id, "new", HEAD, true, 30);
    // never on the map: a dropped change's behaviour, and one the owner has not approved
    await behaviour("dropped", wont.id, 20);
    await behaviour("proposed", t.id, 1, "proposed");
  });
});

after(async () => {
  setStopAllDeps(null);
  await closeDb?.();
  await store?.end();
});

test("PLA-I3-18: the map is the owner's screen only, and lists each part with a colour, a count and its last clip", async () => {
  assert.equal((await app.request("/api/screen/producto")).status, 401);
  assert.equal((await app.request("/api/screen/producto", { headers: { ...jorge(), Authorization: `Bearer ${TEST_BEARER}` } })).status, 403);
  const { status, json } = await read();
  assert.equal(status, 200);
  const agenda = partNamed(json, "part", "Agenda de visitas");
  assert.ok(agenda, "the initiative is a part, named by its own title without the key");
  assert.equal(agenda.id, ids.ini);
  assert.equal(agenda.color, "rojo");
  assert.equal(agenda.total, 7);
  assert.equal(agenda.green, 1);
  assert.equal(agenda.last_clip_at !== null, true);
  const fav = partNamed(json, "part", "Favoritas");
  assert.ok(fav, "a ticket with no initiative is a part of its own, its branch taken out of its name");
  assert.deepEqual([fav.color, fav.green, fav.total, fav.last_clip_at], ["verde", 1, 1, null]);
  // Goals and the brand are tiles of their own; a dropped goal is not.
  const goal = partNamed(json, "goal", "Que la gente agende sola");
  assert.deepEqual([goal.color, goal.green, goal.total], ["rojo", 1, 7]);
  assert.equal(partNamed(json, "goal", "Meta que se dejó"), undefined);
  const marca = partNamed(json, "marca");
  assert.deepEqual([marca.color, marca.green, marca.total, marca.behaviours.length], ["ambar", 0, 0, 0]);
  // Projects without the world are not on the map.
  assert.deepEqual(
    json.projects.map((p: Json) => p.slug),
    ["micasa"],
  );
});

test("PLA-I3-18 check 2: a behaviour with no passing scenario is never green; green needs proof on the code its branch is at", async () => {
  const agenda = partNamed((await read()).json, "part", "Agenda de visitas");
  const by = Object.fromEntries(agenda.behaviours.map((b: Json) => [b.id, `${b.color}:${b.reason}`]));
  assert.deepEqual(by, {
    [ids.green!]: "verde:works",
    [ids.red!]: "rojo:broken",
    [ids.none!]: "ambar:no_scenario",
    [ids.stale!]: "ambar:stale",
    [ids.walk!]: "ambar:needs_review",
    [ids.passesOld!]: "ambar:unproven",
    [ids.newOnly!]: "ambar:unproven",
  });
  assert.equal(agenda.behaviours.some((b: Json) => b.id === ids.dropped || b.id === ids.proposed), false);
});

test("PLA-I3-18 check 3: opening a part lists only its red and amber behaviours and this week's changes", async () => {
  const agenda = partNamed((await read()).json, "part", "Agenda de visitas");
  // The facts of this week: approved (none), broken (red), proven (green); nothing older than seven days.
  const changes = agenda.changes.map((c: Json) => `${c.kind}:${c.behaviour_id}`).sort();
  assert.deepEqual(changes, [`approved:${ids.none}`, `broken:${ids.red}`, `proven:${ids.green}`].sort());
  const d = partDetail(agenda, "es", "UTC");
  assert.equal(d.attention.length, 6);
  assert.equal(d.attention[0]!.text, B.red, "red first, in the owner's words");
  assert.equal(
    d.attention.some((x) => x.text === B.green),
    false,
    "a green behaviour is only the count",
  );
  assert.deepEqual(d.changes.sort(), [`Aprobaste «${B.none}».`, `Quedó probado «${B.green}».`, `Se rompió «${B.red}».`].sort());
  assert.equal(d.count, "1 de 7");
  // The green loose part: nothing to look at, nothing this week.
  const fav = partDetail(partNamed((await read()).json, "part", "Favoritas"), "es", "UTC");
  assert.deepEqual([fav.attention.length, fav.attentionEmpty, fav.changesEmpty], [0, "Todo lo de esta parte funciona.", "Nada cambió esta semana."]);
});

test("PLA-I3-18: the route's JSON holds no scenario step, check, note or walk step, and no ticket key or branch", async () => {
  const { raw, json } = await read();
  assert.equal(raw.includes(MARKER), false, "no step, check, note or walk step");
  assert.equal(raw.includes("replay-walk"), false);
  assert.doesNotMatch(raw, /"(steps|check|note|commit|scenario_id|scenarios|results)"/);
  assert.doesNotMatch(raw, /\bMIC-\d|\bMIC-I\d/, "no ticket key");
  assert.doesNotMatch(raw, /jl\/|agenda-1/, "no branch");
  const v = mapView(json as never, "", "es", "UTC");
  assert.ok(v.projects[0]!.tiles.length >= 4);
});

test("PLA-I3-18 check 1: there is no write path for a part, and only a scenario result moves its colour and count", async () => {
  // No write route: the map answers GET only.
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const res = await app.request("/api/screen/producto", { method, headers: jorge(), body: JSON.stringify({ color: "verde", green: 40, total: 40, name: "x" }) });
    assert.equal(res.status, 404, `${method} /api/screen/producto`);
  }
  // No route file names a write to the map, no table holds a part, no MCP tool sets one.
  for (const f of readdirSync(path.join(ROOT, "src/api"))) {
    const text = readFileSync(path.join(ROOT, "src/api", f), "utf8");
    assert.doesNotMatch(text, /\.(post|put|patch|delete)\(\s*["'`][^"'`]*(producto|mapa|parte)/i, f);
  }
  const tables = Object.entries(schema)
    .filter(([, v]) => is(v, PgTable))
    .map(([k]) => k);
  assert.deepEqual(
    tables.filter((t) => /^(parts?|mapa?|producto|productMap|partes?)$/i.test(t) || /part(e)?s?Color|mapParts/i.test(t)),
    [],
  );
  const [cs, ss] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db, { scopes: ["read", "write"] as never }).connect(ss);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(cs);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  await client.close();
  assert.deepEqual(
    tools.filter((t) => /map|part|producto/.test(t)),
    [],
  );

  // Writes that are not scenario results leave the map as it was: ordinary evidence, checks, status, an event and the
  // ticket's own title (the part is named by its initiative).
  const before = withoutNow((await read()).json);
  const t = (await store.get("tasks", { projectId: pid, key: "MIC-I7-1" }))!;
  await store.fix(async (uow) => {
    await uow.insert("results", { taskId: t.id, kind: "test", verdict: "pass", cite: "pnpm test", counts: { pass: 40, fail: 0 }, commit: HEAD, branch: "jl/agenda-1", actor: { agent: "taller-micasa" } as Actor });
    await uow.update("checks", { taskId: t.id }, { done: true, doneAt: uow.now });
    await uow.update("tasks", { id: t.id }, { status: "In review", title: "Otro título" });
  });
  await store.fix((uow) => uow.insert("events", { projectId: pid, taskId: t.id, taskKey: t.key, type: "comment", actor: { agent: "taller-micasa" } as Actor, payload: { body: "Todo verde, 40 de 40" } }));
  assert.deepEqual(withoutNow((await read()).json), before, "nothing but a scenario result changes the map");

  // A scenario result does: the green behaviour fails on the new version, and its tile turns red with one fewer.
  await store.fix((uow) =>
    uow.insert("scenarioResults", { projectId: pid, taskId: t.id, scenarioId: ids.greenScenario!, version: "new", commit: HEAD, passed: false, note: MARKER, at: ago(0) }),
  );
  const afterJson = (await read()).json;
  const agenda = partNamed(afterJson, "part", "Agenda de visitas");
  assert.deepEqual([agenda.color, agenda.green, agenda.total], ["rojo", 0, 7]);
  assert.equal(agenda.behaviours.find((b: Json) => b.id === ids.green).color, "rojo");
  assert.equal(partNamed(afterJson, "goal").green, 0);
  assert.equal(partNamed(afterJson, "part", "Favoritas").color, "verde", "another part is untouched");
});

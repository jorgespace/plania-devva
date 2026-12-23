// PLA-I105-3: visual Done-when items close with photos and never stop the step (src/mcp/visual-proof.ts).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { resetTestDb, useTestEnv, type TestDb } from "./helpers.js";

useTestEnv();
process.env.PLANIA_CAPTURES_DIR = mkdtempSync(path.join(tmpdir(), "plania-vp-store-"));
const { makeDb } = await import("../src/db/client.js");
const { createTask, claim } = await import("../src/mcp/writes.js");
const { setProject } = await import("../src/mcp/project.js");
const { findProject } = await import("../src/mcp/queries.js");
const { addResult } = await import("../src/mcp/evidence.js");
const { setCheck } = await import("../src/mcp/checks.js");
const { ask } = await import("../src/mcp/questions.js");
const { finish } = await import("../src/mcp/agent-surface.js");
const { recordStill, imageUrl } = await import("../src/captures/store.js");
const { stillIdsOf } = await import("../src/mcp/visual-proof.js");
const { webCtx } = await import("../src/mcp/tx.js");
const { runSession } = await import("../src/runner/run-session.js");
const { ERRORS } = await import("../src/mcp/errors.js");
const { PROTOCOL_VERSION, protocolText } = await import("../src/mcp/protocol.js");

type Json = Record<string, any>;
const P = "zigzag";
const PR = "https://github.com/acme/zigzag/pull/9";
const COMMIT = "abc1234def5678900000000000000000000000aa";
const MUESTRA = { frase: "La lista ya muestra el botón nuevo.", vistas: [{ key: "lista", label: "Lista", path: "/lista", scroll: "#boton" }], pasos: ["Abre la lista", "Mira el botón nuevo", "Tócalo"] };
const CAPTURE = { start_command: "start-app --port {port}", port: 4100, ready_path: "/", pages: [{ key: "inicio", path: "/", label: "Inicio" }] };
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);

let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let close: () => Promise<void>;
let builder: { actor: { agent: string; session_id: string; machine: string } };

async function seatRun(slug: string, template: string): Promise<string> {
  const [{ id: pid }] = (await raw.query("select id from projects where slug = $1", [P])).rows;
  await raw.query("insert into agents (slug, name, role, kind, adapter, project_id, role_template) values ($1, $1, $2, 'bot', 'claude_code', $3, $2) on conflict (slug) do nothing", [slug, template, pid]);
  const [{ id }] = (await raw.query("insert into agent_runs (agent_id, project_id, role, status, summary) select id, project_id, role_template, 'running', '' from agents where slug = $1 returning id", [slug])).rows;
  return runSession(id);
}
async function ticket(ctx = builder): Promise<string> {
  const t = (await createTask(db, { project: P, title: "Botón en la lista", scope: "s", checks: ["La lista se ve bien a 375px", "El endpoint guarda el correo"], status: "Ready" }, ctx)) as { key: string };
  await claim(db, { project: P, key: t.key, action: "claim" } as never, ctx);
  return t.key;
}
async function still(key: string, o: { dirty?: boolean; commit?: string; side?: "mira"; viewport?: string; part?: { x: number; y: number; w: number; h: number } | null } = {}): Promise<string> {
  const p = await findProject(db, P);
  const [{ id }] = (await raw.query("select id from tasks where key = $1", [key])).rows;
  const vp = o.viewport ?? "phone";
  const row = await recordStill(db, P, { projectId: p.id, taskId: id, runId: randomUUID(), pageKey: "lista", pageLabel: "Lista", path: "/lista", viewport: vp, width: vp === "phone" ? 375 : 1440, height: 812, commit: o.commit ?? COMMIT, branch: "b", actor: builder.actor, side: o.side ?? "mira", dirty: o.dirty ?? false, ok: true, png, url: null, part: o.part === undefined ? { x: 0, y: 600, w: 375, h: 120 } : o.part });
  return row.id;
}
const link = (id: string) => `http://127.0.0.1:3737${imageUrl(P, id)}`;
const checksOf = async (key: string) => (await raw.query("select n, done, waiting_photos_at is not null as waiting, evidence_id is not null as proven from checks where task_id = (select id from tasks where key = $1) order by n", [key])).rows as { n: number; done: boolean; waiting: boolean; proven: boolean }[];
const statusOf = async (key: string) => (await raw.query("select status from tasks where key = $1", [key])).rows[0].status as string;
async function code(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}
// The look tool's own record that the builder tried and the machine could not (src/captures/look.ts).
const lookFailed = (key: string) => raw.query("insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'look.failed', $2, $3 from tasks where key = $1", [key, JSON.stringify(builder.actor), JSON.stringify({ step: "database", error: "no copy" })]);
const deliver = (key: string, extra: Json = {}, ctx = builder) =>
  finish(db, { project: P, key, result: { kind: "unit", verdict: "pass", cite: "pnpm test: 3 pass", commit: COMMIT, check_ns: [1, 2] }, pr_url: PR, muestra: MUESTRA, ...extra } as never, ctx as never, { deliveryCopy: () => null }) as Promise<Json>;

before(async () => {
  raw = await resetTestDb();
  ({ db, close } = makeDb());
  const p = await findProject(db, P);
  await setProject(db, { project: P, version: p.version, settings: { capture: CAPTURE } } as never, webCtx);
  builder = { actor: { agent: "taller-zig", session_id: await seatRun("taller-zig", "taller"), machine: "ci" } };
});
after(async () => {
  await close();
  await raw.end();
});

describe("a visual item is ticked by photos", () => {
  test("a type-check result that names a visual item leaves it open and says to look; the other item is ticked", async () => {
    const key = await ticket();
    const r = (await addResult(db, { project: P, key, kind: "verify", verdict: "pass", cite: "tsc: clean", commit: COMMIT, check_ns: [1, 2] } as never, builder)) as Json;
    assert.deepEqual((await checksOf(key)).map((c) => c.done), [false, true]);
    const w = (r.warnings as Json[]).find((x) => x.code === "VISUAL_NEEDS_PHOTO");
    assert.deepEqual(w?.moved, ["1"]);
    assert.match(w!.fix_hint, /look \{views\}/);
  });

  test("a visual result with a stored clean still of the same commit ticks it", async () => {
    const key = await ticket();
    const id = await still(key);
    const r = (await addResult(db, { project: P, key, kind: "visual", verdict: "pass", cite: "375px: la lista cabe, el botón queda a la vista", commit: COMMIT.slice(0, 7), attachments: [link(id)], check_ns: [1] } as never, builder)) as Json;
    assert.equal((r.warnings ?? []).length, 0);
    assert.deepEqual((await checksOf(key))[0], { n: 1, done: true, waiting: false, proven: true });
  });

  test("a visual result with no still, a dirty still, another commit's still or another ticket's still does not", async () => {
    const key = await ticket();
    const elsewhere = await ticket();
    const tries = [[], [link(await still(key, { dirty: true }))], [link(await still(key, { commit: "ffff111" }))], [link(await still(elsewhere))], ["https://example.com/foto.png"]];
    for (const attachments of tries) {
      const r = (await addResult(db, { project: P, key, kind: "visual", verdict: "pass", cite: "se ve bien", commit: COMMIT, attachments, check_ns: [1] } as never, builder)) as Json;
      assert.ok((r.warnings as Json[]).some((x) => x.code === "VISUAL_NEEDS_PHOTO"), JSON.stringify(attachments));
    }
    assert.equal((await checksOf(key))[0]!.done, false);
  });

  test("set_check by hand is refused for the builder's run; the owner and a session that is no run keep their way", async () => {
    const key = await ticket();
    assert.equal(await code(setCheck(db, { project: P, key, n: 1, done: true }, builder)), "VISUAL_NEEDS_PHOTO");
    assert.equal(await code(setCheck(db, { project: P, key, n: 2, done: true }, builder)), null);
    assert.equal(await code(setCheck(db, { project: P, key, n: 1, done: true }, webCtx)), null);
    const desk = { actor: { agent: "Claude Code", session_id: "s-desk", machine: "mac" } };
    const k2 = await ticket(desk);
    assert.equal(await code(addResult(db, { project: P, key: k2, kind: "unit", verdict: "pass", cite: "ok", check_ns: [1] } as never, desk)), null);
    assert.equal((await checksOf(k2))[0]!.done, true);
    assert.equal(ERRORS.VISUAL_NEEDS_PHOTO[0], 409);
  });

  test("still links are read from attachments by their id", () => {
    const id = randomUUID();
    assert.deepEqual(stillIdsOf([`http://127.0.0.1:3737/api/projects/x/captures/${id}.png`, `/api/projects/x/captures/${id}.png?v=2`, "https://example.com/a.png"]), [id]);
  });
});

// PLA-I109-2: «Fotos del cambio». A screen delivery is shown with its builder's own photos, framed on the part that
// changed; no pass runs after finish, so the photos must exist when finish is called.
describe("a screen delivery brings its photos of the change", () => {
  test("no photo, or one at a single size, is refused with the views and sizes; a look that failed does not wait for a pass any more", async () => {
    const key = await ticket();
    const e = await deliver(key).catch((x) => x as Json);
    assert.equal(e.code, "CHANGE_PHOTOS_MISSING");
    assert.deepEqual(e.detail.missing, [{ key: "lista", path: "/lista", sizes: ["desktop", "phone"] }]);
    await lookFailed(key);
    assert.equal(await code(deliver(key)), "CHANGE_PHOTOS_MISSING");
    await still(key, { viewport: "phone" });
    const one = await deliver(key).catch((x) => x as Json);
    assert.deepEqual(one.detail.missing, [{ key: "lista", path: "/lista", sizes: ["desktop"] }]);
    assert.equal(await statusOf(key), "In progress");
    assert.deepEqual((await checksOf(key)).map((c) => [c.done, c.waiting]), [[false, false], [false, false]], "the refused finish wrote nothing");
  });

  test("photos of the delivered commit at both sizes, each with its part, tick the visual item at finish; nothing waits", async () => {
    const key = await ticket();
    await still(key, { viewport: "desktop" });
    await still(key, { viewport: "phone" });
    const r = await deliver(key);
    assert.equal(r.status, "In review");
    assert.deepEqual(await checksOf(key), [{ n: 1, done: true, waiting: false, proven: true }, { n: 2, done: true, waiting: false, proven: true }]);
    const { rows } = await raw.query("select probador from tasks where key = $1", [key]);
    assert.equal(rows[0].probador.initiative, true, "no pass is due after finish");
  });

  test("a photo over uncommitted changes or of another commit does not count; a photo that did not find its part is refused", async () => {
    const key = await ticket();
    await still(key, { viewport: "desktop", dirty: true });
    await still(key, { viewport: "phone", commit: "ffff000" });
    assert.equal(await code(deliver(key)), "CHANGE_PHOTOS_MISSING");
    await still(key, { viewport: "desktop", part: null });
    await still(key, { viewport: "phone" });
    const e = await deliver(key).catch((x) => x as Json);
    assert.equal(e.code, "PHOTO_PART_MISSING");
    assert.deepEqual(e.detail.missing, [{ key: "lista", path: "/lista", scroll: "#boton", sizes: ["desktop"] }]);
  });

  test("a view with no part is refused before any photo is read; a #anchor in the path names the part too", async () => {
    const key = await ticket();
    const e = await deliver(key, { muestra: { ...MUESTRA, vistas: [{ key: "lista", label: "Lista", path: "/lista" }] } }).catch((x) => x as Json);
    assert.equal(e.code, "MUESTRA_PART_REQUIRED");
    assert.deepEqual(e.detail.views, ["lista"]);
    await still(key, { viewport: "desktop" });
    await still(key, { viewport: "phone" });
    const r = await deliver(key, { muestra: { ...MUESTRA, vistas: [{ key: "lista", label: "Lista", path: "/lista#boton" }] } });
    assert.equal(r.status, "In review");
  });

  test("a step the plan marks se_ve false sends no muestra (refused if it does) and finishes with no photo; its visual item ticks like any other", async () => {
    const key = await ticket();
    await raw.query("update tasks set se_ve = false where key = $1", [key]);
    const e = await deliver(key).catch((x) => x as Json);
    assert.equal(e.code, "MUESTRA_NOT_EXPECTED");
    const r = await deliver(key, { muestra: undefined });
    assert.equal(r.status, "In review");
    assert.deepEqual((await checksOf(key)).map((c) => [c.done, c.waiting]), [[true, false], [true, false]]);
  });

  test("with no muestra (no screen change) the items tick like any other; a non-visual item left open still refuses", async () => {
    const key = await ticket();
    const r = await deliver(key, { muestra: undefined });
    assert.equal(r.status, "In review");
    assert.deepEqual((await checksOf(key)).map((c) => [c.done, c.waiting]), [[true, false], [true, false]]);
    const k2 = await ticket();
    assert.equal(await code(deliver(k2, { result: { kind: "unit", verdict: "pass", cite: "x", commit: COMMIT, check_ns: [1] } })), "CHECKS_OPEN");
    assert.equal(await statusOf(k2), "In progress");
  });
});

describe("never a question in place of photos", () => {
  test("a builder's run asking the owner to accept a visual item unseen is refused; a real question passes", async () => {
    const key = await ticket();
    const unseen = "No pude medir cómo se ve la lista en el teléfono. ¿La doy por buena con las pruebas como prueba?";
    assert.equal(await code(ask(db, { project: P, key, question: unseen, options: ["Sí, darlas por buenas", "Que alguien las mida antes en el navegador"] }, builder)), "ASK_VISUAL_UNSEEN");
    assert.equal(await statusOf(key), "In progress");
    assert.equal(await code(ask(db, { project: P, key, question: "¿El botón nuevo va arriba o abajo de la lista?", options: ["Arriba", "Abajo"] }, builder)), null);
    assert.equal(await statusOf(key), "Needs owner");
    assert.equal(ERRORS.ASK_VISUAL_UNSEEN[0], 409);
  });

  test("the protocol says it, with its new version", () => {
    assert.equal(PROTOCOL_VERSION, "2.40");
    const text = protocolText();
    assert.match(text, /look \{key, views/);
    assert.match(text, /VISUAL_NEEDS_PHOTO/);
    assert.match(text, /ASK_VISUAL_UNSEEN/);
  });
});

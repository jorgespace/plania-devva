// PLA-I111-5 («La ruta a medida»: what reaches the owner), on a throwaway DB: the four fixed kinds (payments, deleting
// data, sign-in, releases) ask the owner on every path, the older screen and every speed and switch included; the hold
// says what is missing (a behaviour to try, or what is unknown with its files); an initiative of only internal steps
// gets no module review; the initiative's read marks its internal steps. gh is faked as in pla-303-entra-sola.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import { resetTestDb, useOwnerCode, useTestEnv, type TestDb, sqlDb } from "./helpers.js";

useTestEnv();
await useOwnerCode();
process.env.PLANIA_HOME_PROJECT = "zigzag";
process.env.PLANIA_PROMPTS_PROJECT = "micasa";
const { makeDb } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { createSession, SESSION_COOKIE } = await import("../src/auth/session.js");
const { seedOrg } = await import("../scripts/seed-org.js");
const writes = await import("../src/mcp/writes.js");
const { releaseGh } = await import("../src/mcp/release-ship.js");
const { sweepAutoAccept, clearAloneCacheForTests } = await import("../src/api/auto-accept.js");
const { sweepModuleReviews } = await import("../src/api/module-review.js");
const { builtOf } = await import("../src/api/company-idea.js");
const { events, tasks } = await import("../src/db/schema.js");
const { setScreen } = await import("../src/screen/setting.js");
const { ROUTE_MISMATCH } = await import("../src/mcp/ideas.js");

type Json = Record<string, any>;
let raw: TestDb;
let db: ReturnType<typeof makeDb>["db"];
let closeDb: () => Promise<void>;
const realGh = releaseGh.run;
const jorge = () => ({ Cookie: `${SESSION_COOKIE}=${createSession()}`, "Content-Type": "application/json" });
const company = async (): Promise<Json> => (await (await app.request("/api/company", { headers: jorge() })).json()) as Json;
const HEAD = "f".repeat(40);
let n = 500;
let init = "";
const po = { actor: { agent: "po-micasa", session_id: "s" } };

async function delivery(title: string, patch: { files?: string[]; cambio?: string | null } = {}) {
  const num = ++n;
  const url = `https://github.com/example/micasa/pull/${num}`;
  const t = (await writes.createTask(db, { project: "micasa", title, scope: "s", checks: ["c"], work_type: "code", parent_key: init } as never, po)) as Json;
  await raw.query(`update tasks set status = 'In review', pr_url = $2, branch = $3, cambio = $4 where key = $1`, [t.key, url, `jl/b-${num}`, patch.cambio === undefined ? "no_se_ve" : patch.cambio]);
  await raw.query(`update checks set done = true, done_at = now() where task_id = (select id from tasks where key = $1)`, [t.key]);
  await raw.query(
    `insert into results (task_id, kind, verdict, cite, counts, commit, branch, actor) select id, 'test', 'pass', 'pnpm test', '{"pass": 42, "fail": 0}'::jsonb, $2, $3, '{"agent":"taller-micasa"}'::jsonb from tasks where key = $1`,
    [t.key, HEAD, `jl/b-${num}`],
  );
  await raw.query(
    `insert into pull_requests (project_id, repo, number, url, title, task_id, state, ci_state, head_sha, head_branch, base_branch, changed_files) select project_id, 'example/micasa', $2, $3, 'pr', id, 'open', 'success', $4, $5, 'sandbox', 3 from tasks where key = $1`,
    [t.key, num, url, HEAD, `jl/b-${num}`],
  );
  if (patch.files?.length !== 0)
    await raw.query(`insert into events (project_id, task_id, task_key, type, actor, payload) select project_id, id, key, 'task.areas_touched', '{"agent":"plania"}'::jsonb, $2::jsonb from tasks where key = $1`, [
      t.key,
      JSON.stringify({ files: patch.files ?? ["src/lib/catalogo/orden.ts"] }),
    ]);
  const thread = (await raw.query(`select id from threads where kind = 'project' and project_id = (select id from projects where slug = 'micasa')`)).rows[0].id;
  await raw.query(`insert into thread_messages (thread_id, author_agent, author_role, body, links) values ($1, 'taller-micasa', 'taller', 'Listo para revisar.', $2::jsonb)`, [thread, JSON.stringify([{ kind: "ticket", ref: t.key, title }, { kind: "pr", ref: url, title: "PR" }])]);
  return t.key as string;
}
const clean = async () => {
  await raw.query(`update tasks set status = 'Done' where kind = 'ticket' and status = 'In review'`);
  await raw.query(`update thread_messages set action_state = '{"action":"aceptar","at":"2026-01-01T00:00:00Z","result":{}}'::jsonb where action_state is null`);
};
const holdOf = (out: Awaited<ReturnType<typeof sweepAutoAccept>>, key: string) => out.held.find((h: Json) => h.ref === key)?.reason as string | undefined;

before(async () => {
  raw = await resetTestDb();
  ({ db, close: closeDb } = makeDb());
  await seedOrg(db);
  await company();
  init = ((await writes.createTask(db, { project: "micasa", kind: "initiative", title: "Catálogo" }, po)) as Json).key;
  await raw.query(`update tasks set status = 'Active' where key = $1`, [init]);
  releaseGh.run = async (args) => {
    const num = args[2]!;
    if (args[1] === "view" && args.includes("baseRefName,state,headRefOid,url")) return { ok: true, stdout: JSON.stringify({ baseRefName: "sandbox", state: "OPEN", headRefOid: HEAD, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    if (args[1] === "merge") return { ok: true, stdout: "", stderr: "" };
    if (args[1] === "view") return { ok: true, stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, url: `https://github.com/example/micasa/pull/${num}` }), stderr: "" };
    return { ok: false, stdout: "", stderr: "unexpected" };
  };
});
beforeEach(async () => {
  await raw.query(`update projects set runs_paused = (slug <> 'micasa'), settings = settings - 'auto_accept' - 'auto_accept_invisible' - 'velocidad' - 'asking'`);
  await raw.query(`update runner_settings set company_paused = false`);
  clearAloneCacheForTests();
  await clean();
});
after(async () => {
  releaseGh.run = realGh;
  await closeDb?.();
  await raw?.end();
});

test("the four fixed kinds ask the owner on every path: both screens, each speed, every switch", async () => {
  const paths: [string, Json][] = [
    ["por módulo", {}],
    ["por módulo, Aprobar sola", { auto_accept: true }],
    ["por paso, Aprobar sola", { auto_accept: true, velocidad: { revision: "por_paso" } }],
    ["por paso, solo lo que no se ve", { auto_accept_invisible: true, velocidad: { revision: "por_paso" } }],
    ["Al final", { asking: { levels: { internal: "at_end", screen: "at_end", behaviour: "at_end" } } }],
  ];
  const kinds: [string, string[]][] = [
    ["Cobrar con tarjeta", ["src/lib/payments/charge.ts"]],
    ["Iniciar sesión con correo", ["src/app/login/page.tsx"]],
  ];
  for (const screen of ["compania", "nueva"] as const) {
    await setScreen(db, screen);
    for (const [label, settings] of paths) {
      await raw.query(`update projects set settings = settings || $1::jsonb where slug = 'micasa'`, [JSON.stringify(settings)]);
      for (const [title, files] of kinds) {
        await clean();
        clearAloneCacheForTests();
        const key = await delivery(title, { files });
        const out = await sweepAutoAccept(db);
        assert.ok(!out.accepted.includes(key), `${screen} · ${label} · ${title}: never accepted without him`);
        assert.match(holdOf(out, key) ?? "", /siempre te pregunta/, `${screen} · ${label} · ${title}: says why`);
      }
      await raw.query(`update projects set settings = settings - 'auto_accept' - 'auto_accept_invisible' - 'velocidad' - 'asking' where slug = 'micasa'`);
    }
  }
  await setScreen(db, "compania");
});

test("the hold says what is missing: a behaviour to try, or what is unknown and the files to look at", async () => {
  // «Solo lo que no se ve» where every step is reviewed: the path that holds what is not plainly invisible.
  await raw.query(`update projects set settings = settings || '{"auto_accept_invisible":true,"velocidad":{"revision":"por_paso"}}'::jsonb where slug = 'micasa'`);
  const motivo = async (key: string) => ((await company()).decisions as Json[]).find((d) => d.ref === key && d.state === null)?.sola?.motivo as string | undefined;
  const job = await delivery("Aviso la víspera", { cambio: "se_comporta", files: ["src/jobs/aviso.ts"] });
  assert.equal(await motivo(job), "Cambia lo que hace la app, sin pantalla propia: pruébala tú con su prueba antes de aceptarla.");
  await clean();
  const unknown = await delivery("Algo sin marcar", { cambio: null, files: ["src/lib/orden.ts", "src/app/lista/page.tsx"] });
  assert.equal(await motivo(unknown), "No se sabe si cambia la pantalla: el paso no lo dijo. Mira los archivos que tocó (src/lib/orden.ts, src/app/lista/page.tsx) y decide tú.");
  await clean();
  const blind = await delivery("Sin archivos", { cambio: null, files: [] });
  assert.match((await motivo(blind)) ?? "", /no se pudo leer qué archivos tocó/);
  // An internal step goes in on green checks on this path too.
  await clean();
  const inner = await delivery("Índice de la tabla", { cambio: "no_se_ve" });
  assert.equal((await company()).decisions.find((d: Json) => d.ref === inner && d.state === null)?.sola?.entra, true);
});

test("an initiative of only internal steps gets no module review, and its read marks the steps internal; one visible step brings the review back", async () => {
  const mk = async (title: string, cambios: string[]) => {
    const i = ((await writes.createTask(db, { project: "micasa", kind: "initiative", title }, po)) as Json).key as string;
    await raw.query(`update tasks set status = 'Active' where key = $1`, [i]);
    const keys: string[] = [];
    for (const [k, c] of cambios.entries()) {
      const s = ((await writes.createTask(db, { project: "micasa", title: `${title} ${k + 1}`, parent_key: i, phase: k + 1, scope: "s", checks: ["c"], work_type: "code" } as never, po)) as Json).key as string;
      const [t] = await sqlDb().select().from(tasks).where(eq(tasks.key, s));
      await raw.query(`update tasks set status = 'Merged', cambio = $2 where key = $1`, [s, c]);
      await sqlDb().insert(events).values({ projectId: t!.projectId, taskId: t!.id, taskKey: s, type: "pr.merged", actor: po.actor, payload: { by: "auto", number: 1 } });
      keys.push(s);
    }
    return { i, keys };
  };
  const inner = await mk("Índices", ["no_se_ve", "no_se_ve", "no_se_ve"]);
  const mixed = await mk("Ficha nueva", ["no_se_ve", "se_ve"]);
  const missed = await mk("Orden por fecha", ["no_se_ve"]);
  const [m] = await sqlDb().select().from(tasks).where(eq(tasks.key, missed.keys[0]!));
  await sqlDb().insert(events).values({ projectId: m!.projectId, taskId: m!.id, taskKey: m!.key, type: ROUTE_MISMATCH, actor: po.actor, payload: {} });
  const asked = await sweepModuleReviews(db);
  assert.ok(!asked.includes(inner.i), "only internal steps: no review card");
  assert.ok(asked.includes(mixed.i), "a visible step: the review as before");
  assert.ok(asked.includes(missed.i), "a route mismatch: the review as before");
  const [i] = await sqlDb().select().from(tasks).where(eq(tasks.key, inner.i));
  const built = await builtOf(db, "micasa", i!);
  assert.deepEqual(built.steps.map((s) => s.internal), [true, true, true]);
  assert.equal(built.steps.filter((s) => s.internal && s.sola_at).length, 3, "the summary's «3 pasos internos entraron solos»");
});
